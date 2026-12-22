//! 多媒体业务工具组（`ToolGroup::Media`）：直连图片模型 API / HTTP 下载并落会话图片库。

use std::path::PathBuf;

use base64::Engine as _;
use serde_json::json;

use crate::agent::tool_error::ToolError;
use crate::agent::tool_policy::effective_timeout_secs;
use crate::agent::tools_core::dispatcher::ToolDispatcher;
use crate::agent::tools_core::image_api::{self, ImageGenerationInput};
use crate::agent::tools_core::image_fetch::fetch_and_sniff;
use crate::agent::tools_core::{BusinessToolSpec, ToolGroup, ToolOutput};
use crate::chat_images::SaveChatImageParams;
use crate::shared::path::{bounded_dimension_arg, resolve_path, string_arg, u64_arg};

pub(super) fn register(dispatcher: &mut ToolDispatcher) {
    dispatcher.register_tool(
        BusinessToolSpec {
            name: "generate_image",
            group: ToolGroup::Media,
            description: "根据文本描述调用已配置的图片生成模型生成图片，保存到会话图片库并返回 chat-image:// 引用（同时作为视觉附件附加到本轮）。图中文字默认需简体中文并在 prompt 中写明具体内容。",
            input_schema: json!({
                "type": "object",
                "properties": {
                    "prompt": { "type": "string", "description": "详细图片描述（场景、构图、配色、风格及需出现的文字内容）" },
                    "width": { "type": "integer", "minimum": 256, "maximum": 4096 },
                    "height": { "type": "integer", "minimum": 256, "maximum": 4096 },
                    "style": { "type": "string" },
                    "negative_prompt": { "type": "string" },
                    "model": { "type": "string", "description": "可选覆盖模型名，默认用设置中的图片模型" },
                    "timeout_secs": { "type": "integer", "minimum": 30, "maximum": 300 }
                },
                "required": ["prompt"]
            }),
        },
        |ctx| {
            Box::pin(async move {
                let prompt = string_arg(&ctx.args, "prompt")
                    .ok_or_else(|| ToolError::new("错误：缺少必填参数 prompt"))?;
                let width =
                    bounded_dimension_arg(&ctx.args, "width").map_err(ToolError::new)?;
                let height =
                    bounded_dimension_arg(&ctx.args, "height").map_err(ToolError::new)?;
                let timeout_secs = effective_timeout_secs(
                    "generate_image",
                    u64_arg(&ctx.args, "timeout_secs"),
                    ctx.deps.tool_timeouts.for_tool("generate_image"),
                );
                let creds = ctx
                    .deps
                    .db
                    .get_settings_v2()
                    .map_err(|e| ToolError::new(format!("错误：读取图片模型配置失败：{e}")))?
                    .shared
                    .image_model_credentials();
                let input = ImageGenerationInput {
                    prompt: prompt.clone(),
                    width,
                    height,
                    style: string_arg(&ctx.args, "style"),
                    negative_prompt: string_arg(&ctx.args, "negative_prompt"),
                    model: string_arg(&ctx.args, "model"),
                    seed: u64_arg(&ctx.args, "seed"),
                };
                let output = image_api::generate_image(
                    input,
                    ctx.deps.db.clone(),
                    ctx.deps.workspace_id.clone(),
                    &creds.api_key,
                    &creds.url,
                    &creds.model,
                    timeout_secs,
                    None,
                )
                .await
                .map_err(|e| ToolError::new(format!("错误：图片生成失败：{e:#}")))?;
                build_saved_image_output(
                    &ctx.deps.db,
                    &output.image_id,
                    output.width,
                    output.height,
                    json!({ "generationPrompt": output.generation_prompt }),
                )
                .await
            })
        },
    );

    dispatcher.register_tool(
        BusinessToolSpec {
            name: "edit_image",
            group: ToolGroup::Media,
            description: "基于参考图与编辑提示词调用图片编辑模型，输出保存到会话图片库并返回 chat-image:// 引用。image_path 支持 chat-image://、本地绝对路径或授权工作区内相对路径。",
            input_schema: json!({
                "type": "object",
                "properties": {
                    "image_path": { "type": "string", "description": "chat-image://uuid、本地路径或授权目录内相对路径" },
                    "prompt": { "type": "string" },
                    "width": { "type": "integer", "minimum": 256, "maximum": 4096 },
                    "height": { "type": "integer", "minimum": 256, "maximum": 4096 },
                    "timeout_secs": { "type": "integer", "minimum": 30, "maximum": 300 }
                },
                "required": ["image_path", "prompt"]
            }),
        },
        |ctx| {
            Box::pin(async move {
                let raw_path = string_arg(&ctx.args, "image_path")
                    .ok_or_else(|| ToolError::new("错误：缺少必填参数 image_path"))?;
                let prompt = string_arg(&ctx.args, "prompt")
                    .ok_or_else(|| ToolError::new("错误：缺少必填参数 prompt"))?;
                let width =
                    bounded_dimension_arg(&ctx.args, "width").map_err(ToolError::new)?;
                let height =
                    bounded_dimension_arg(&ctx.args, "height").map_err(ToolError::new)?;
                let timeout_secs = effective_timeout_secs(
                    "edit_image",
                    u64_arg(&ctx.args, "timeout_secs"),
                    ctx.deps.tool_timeouts.for_tool("edit_image"),
                );
                let path = resolve_image_source_path(
                    raw_path,
                    ctx.deps.session_root.clone(),
                    ctx.deps.extra_allowed_dirs.clone(),
                )
                .await?;
                let path_str = path
                    .to_str()
                    .ok_or_else(|| ToolError::new("错误：图片路径包含非 UTF-8 字符"))?
                    .to_string();
                let creds = ctx
                    .deps
                    .db
                    .get_settings_v2()
                    .map_err(|e| ToolError::new(format!("错误：读取图片模型配置失败：{e}")))?
                    .shared
                    .image_model_credentials();
                let default_model = if creds.edit_model.trim().is_empty() {
                    creds.model.as_str()
                } else {
                    creds.edit_model.as_str()
                };
                let output = image_api::edit_image(
                    &path_str,
                    prompt,
                    width,
                    height,
                    ctx.deps.db.clone(),
                    ctx.deps.workspace_id.clone(),
                    &creds.api_key,
                    &creds.url,
                    default_model,
                    timeout_secs,
                    None,
                )
                .await
                .map_err(|e| ToolError::new(format!("错误：图片编辑失败：{e:#}")))?;
                build_saved_image_output(
                    &ctx.deps.db,
                    &output.image_id,
                    output.width,
                    output.height,
                    json!({}),
                )
                .await
            })
        },
    );

    dispatcher.register_tool(
        BusinessToolSpec {
            name: "fetch_image",
            group: ToolGroup::Media,
            description: "下载图片 URL（http/https，支持局域网/内网地址）到会话图片库，做魔数校验后返回 chat-image:// 引用，并作为视觉附件附加到当前回合供查看与分析。",
            input_schema: json!({
                "type": "object",
                "properties": {
                    "url": { "type": "string", "description": "图片的完整 URL（http/https）" },
                    "timeout_secs": { "type": "integer", "minimum": 10, "maximum": 300 }
                },
                "required": ["url"]
            }),
        },
        |ctx| {
            Box::pin(async move {
                let url = string_arg(&ctx.args, "url")
                    .ok_or_else(|| ToolError::new("错误：缺少必填参数 url"))?;
                let timeout_secs = effective_timeout_secs(
                    "fetch_image",
                    u64_arg(&ctx.args, "timeout_secs"),
                    ctx.deps.tool_timeouts.for_tool("fetch_image"),
                );
                let fetched = fetch_and_sniff(&url, timeout_secs, None)
                    .await
                    .map_err(ToolError::new)?;
                let byte_len = fetched.bytes.len();
                let saved = crate::chat_images::save_image(
                    &ctx.deps.db,
                    SaveChatImageParams {
                        workspace_id: &ctx.deps.workspace_id,
                        bytes: fetched.bytes,
                        mime_type: fetched.mime,
                        source: "tool_fetch",
                        generation_prompt: None,
                        width: None,
                        height: None,
                    },
                    None,
                )
                .await
                .map_err(|e| ToolError::new(format!("错误：保存图片失败：{e}")))?;
                build_saved_image_output(
                    &ctx.deps.db,
                    &saved.image_id,
                    0,
                    0,
                    json!({
                        "downloadedByteLength": byte_len,
                        "sourceUrl": url,
                    }),
                )
                .await
            })
        },
    );
}

async fn resolve_image_source_path(
    raw: String,
    workspace: PathBuf,
    extra: Vec<PathBuf>,
) -> Result<PathBuf, ToolError> {
    if raw.starts_with("chat-image://") {
        return crate::chat_images::resolve_chat_image_id_async(raw)
            .await
            .map_err(|e| ToolError::new(format!("错误：无法解析 chat-image 引用：{e}")));
    }
    let stripped = raw.strip_prefix("file://").unwrap_or(&raw).to_string();
    tokio::task::spawn_blocking(move || {
        let candidate = PathBuf::from(&stripped);
        if crate::chat_images::is_chat_image_path(&candidate) {
            return Ok(candidate);
        }
        resolve_path(&workspace, true, &extra, &stripped)
    })
    .await
    .map_err(|e| ToolError::new(format!("错误：解析图片路径任务失败：{e}")))?
    .map_err(ToolError::new)
}

async fn build_saved_image_output(
    db: &crate::agent::db::DispatcherDb,
    image_id: &str,
    width: u32,
    height: u32,
    extra: serde_json::Value,
) -> Result<ToolOutput, ToolError> {
    let db = db.clone();
    let id = image_id.to_string();
    let path = tokio::task::spawn_blocking(move || {
        crate::chat_images::resolve_chat_image_by_id(Some(&db), &id)
            .map_err(|e| format!("错误：定位已保存图片失败：{e}"))
    })
    .await
    .map_err(|e| ToolError::new(format!("错误：定位图片任务失败：{e}")))??;

    let bytes = tokio::fs::read(&path)
        .await
        .map_err(|e| ToolError::new(format!("错误：读取已保存图片失败：{e}")))?;
    let mime = path
        .extension()
        .and_then(|e| e.to_str())
        .and_then(crate::chat_images::mime_for_ext)
        .unwrap_or("image/png");
    let uri = format!("chat-image://{image_id}");
    let byte_len = bytes.len();
    let mut value = json!({
        "imageId": image_id,
        "uri": uri,
        "path": path.to_string_lossy(),
        "mimeType": mime,
        "byteLength": byte_len,
        "markdown": format!("![图片描述]({uri})"),
        "message": format!("图片已入库（{mime}，{byte_len} 字节）：{uri}。已作为视觉附件附加到当前回合；在回答中展示请使用上述 markdown。"),
    });
    if let (Some(obj), Some(extra_obj)) = (value.as_object_mut(), extra.as_object()) {
        if width > 0 && height > 0 {
            obj.insert("width".to_string(), json!(width));
            obj.insert("height".to_string(), json!(height));
        }
        for (k, v) in extra_obj {
            obj.insert(k.clone(), v.clone());
        }
    }
    let base64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
    Ok(ToolOutput::json_pretty(&value)?.with_image(base64, mime))
}
