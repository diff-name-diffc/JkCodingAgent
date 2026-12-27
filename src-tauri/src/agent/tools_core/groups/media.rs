//! 多媒体业务工具组（`ToolGroup::Media`）：直连图片模型 API / HTTP 下载并落会话图片库。

use base64::Engine as _;
use serde_json::{json, Value};

use crate::agent::tool_error::ToolError;
use crate::agent::tool_policy::{FETCH_TIMEOUT, IMAGE_TIMEOUT};
use crate::agent::tools_core::dispatcher::ToolDispatcher;
use crate::agent::tools_core::image_fetch::fetch_image_bytes;
use crate::agent::tools_core::{dispatcher::ToolCallContext, image_api};
use crate::agent::tools_core::{BusinessToolDeps, BusinessToolSpec, ToolGroup, ToolOutput};
use crate::chat_images::save_image;
use crate::shared::path::{bounded_dimension_arg, string_arg, u64_arg};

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
                    "seed": { "type": "integer", "minimum": 0, "description": "可选随机种子" },
                    "negative_prompt": { "type": "string" },
                    "model": { "type": "string", "description": "可选覆盖模型名，默认用设置中的图片模型" },
                    "timeout_secs": IMAGE_TIMEOUT.schema()
                },
                "required": ["prompt"]
            }),
        },
        create_image,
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
                    "timeout_secs": IMAGE_TIMEOUT.schema()
                },
                "required": ["image_path", "prompt"]
            }),
        },
        create_image,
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
                    "timeout_secs": FETCH_TIMEOUT.schema()
                },
                "required": ["url"]
            }),
        },
        |ctx| async move {
            let url = string_arg(&ctx.args, "url").ok_or_else(|| ToolError::new("错误：缺少必填参数 url"))?;
            let timeout = FETCH_TIMEOUT.resolve(u64_arg(&ctx.args, "timeout_secs"),ctx.deps.tool_timeouts.fetch_image_secs);
            download_image(&ctx.deps,&url,timeout,None,false).await
        },
    );
}

async fn create_image(ctx: ToolCallContext) -> Result<ToolOutput, ToolError> {
    let edit = ctx.tool_name == "edit_image";
    let action = if edit { "编辑" } else { "生成" };
    let deps = &ctx.deps;
    let args = &ctx.args;
    let mut config = deps
        .image_model
        .clone()
        .ok_or_else(|| ToolError::new(format!("请先配置图片{action}模型")))?;
    let prompt =
        string_arg(args, "prompt").ok_or_else(|| ToolError::new("错误：缺少必填参数 prompt"))?;
    let size = image_api::image_size(
        bounded_dimension_arg(args, "width").map_err(ToolError::new)?,
        bounded_dimension_arg(args, "height").map_err(ToolError::new)?,
    );
    let (content, params, default_timeout) = if edit {
        let raw = string_arg(args, "image_path")
            .ok_or_else(|| ToolError::new("错误：缺少必填参数 image_path"))?;
        let image = tokio::task::spawn_blocking(move || image_api::prepare_edit_data_uri(&raw))
            .await
            .map_err(|e| ToolError::new(format!("准备图片任务失败：{e}")))?
            .map_err(|e| ToolError::new(format!("准备图片失败：{e:#}")))?;
        (
            json!([{"image":image},{"text":prompt}]),
            json!({"n":1,"size":size}),
            deps.tool_timeouts.edit_image_secs,
        )
    } else {
        if let Some(model) = string_arg(args, "model") {
            config.model = model;
        }
        let params = image_api::generation_parameters(
            size,
            string_arg(args, "style"),
            string_arg(args, "negative_prompt"),
            u64_arg(args, "seed"),
        );
        (
            json!([{"text":prompt}]),
            params,
            deps.tool_timeouts.generate_image_secs,
        )
    };
    let timeout = IMAGE_TIMEOUT.resolve(u64_arg(args, "timeout_secs"), default_timeout);
    let response = image_api::request_image(&config, content, params, timeout)
        .await
        .map_err(|e| ToolError::new(format!("图片{action}失败：{e:#}")))?;
    download_image(deps, &response.url, timeout, Some(&prompt), edit).await
}

async fn download_image(
    deps: &BusinessToolDeps,
    url: &str,
    timeout: u64,
    prompt: Option<&str>,
    edit: bool,
) -> Result<ToolOutput, ToolError> {
    let bytes = fetch_image_bytes(url, timeout)
        .await
        .map_err(ToolError::new)?;
    let downloaded = bytes.len();
    let source = if prompt.is_some() {
        "tool_generate"
    } else {
        "tool_fetch"
    };
    let saved = save_image(&deps.db, &deps.workspace_id, bytes, source, prompt)
        .await
        .map_err(|e| ToolError::new(format!("保存图片失败：{e:#}")))?;
    let image = saved.data;
    let mime = image.mime;
    let uri = format!("chat-image://{}", saved.id);
    let byte_len = image.bytes.len();
    let mut value = json!({
        "imageId":saved.id, "uri":uri, "path":saved.path.to_string_lossy(),
        "mimeType":mime, "byteLength":byte_len, "width":image.width,"height":image.height,
        "markdown":format!("![图片描述]({uri})"),
        "message":format!("图片已入库（{mime}，{byte_len} 字节）：{uri}。已作为视觉附件附加到当前回合；在回答中展示请使用上述 markdown。"),
    });
    match prompt {
        None => {
            value["sourceUrl"] = Value::String(url.to_owned());
            value["downloadedByteLength"] = json!(downloaded);
        }
        Some(text) if !edit => value["generationPrompt"] = json!(text),
        _ => {}
    }
    let base64 = tokio::task::spawn_blocking(move || {
        base64::engine::general_purpose::STANDARD.encode(image.bytes)
    })
    .await
    .map_err(|e| ToolError::new(format!("编码图片失败：{e}")))?;
    Ok(ToolOutput::json_pretty(&value)?.with_image(base64, mime))
}
