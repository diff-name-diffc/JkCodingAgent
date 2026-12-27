//! 架构画板文件管理：画板统一保存到应用资源目录
//! `~/.jkcodingagent/architecture-canvases/`，替代 Excalidraw 内置的
//! 「下载到本地目录」原生保存。
//!
//! 目录布局：
//! - `{canvas_id}.excalidraw`：标准 Excalidraw 场景 JSON
//!   （type/version/source/elements/appState/files），展示名写入
//!   `appState.name`，文件单独拷走也不丢名字；
//! - `index.json`：轻量元数据索引（id/name/createdAt/updatedAt），列表
//!   不必逐个解析可能含内联图片的大场景文件。索引以文件系统为事实源
//!   做调和：文件缺失剔条目、孤儿场景文件补条目。
//!
//! 命令只接受画板 id（白名单字符集）与展示名，不接受任何路径参数，
//! 目录穿越在 id 校验处封堵。

use crate::shared::{atomic_write, path::managed_path};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

const CANVAS_DIR_NAME: &str = "architecture-canvases";
const INDEX_FILE_NAME: &str = "index.json";
const CANVAS_FILE_EXT: &str = "excalidraw";
const INDEX_VERSION: u32 = 1;
const MAX_CANVAS_NAME_CHARS: usize = 80;
const DEFAULT_CANVAS_NAME: &str = "未命名画板";

/// 画板文件元数据（前端契约，camelCase）。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ArchitectureCanvasMeta {
    pub id: String,
    pub name: String,
    pub created_at: i64,
    pub updated_at: i64,
}

/// 画板文件完整载荷：元数据 + `.excalidraw` 场景 JSON 原文（前端契约）。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArchitectureCanvasFile {
    pub meta: ArchitectureCanvasMeta,
    pub data_json: String,
}

#[derive(Debug, Serialize, Deserialize)]
struct CanvasIndex {
    version: u32,
    #[serde(default)]
    canvases: Vec<ArchitectureCanvasMeta>,
}

fn canvases_dir() -> Result<PathBuf, String> {
    let root = crate::agent::config::resolve_home_dir().map_err(|e| e.to_string())?;
    managed_path(&root, &root.join(CANVAS_DIR_NAME))
}

/// 画板 id 白名单（防目录穿越的唯一闸门）：[0-9A-Za-z_-]{1,64}。
fn is_valid_canvas_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// 展示名归一化：去首尾空白、空值回退默认名、限长（按字符截断）。
fn sanitize_canvas_name(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return DEFAULT_CANVAS_NAME.to_string();
    }
    trimmed.chars().take(MAX_CANVAS_NAME_CHARS).collect()
}

fn canvas_file_path(dir: &Path, canvas_id: &str) -> PathBuf {
    dir.join(format!("{canvas_id}.{CANVAS_FILE_EXT}"))
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn file_mtime_ms(path: &Path) -> i64 {
    path.metadata()
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64)
        .unwrap_or_else(now_ms)
}

fn read_index(dir: &Path) -> Result<CanvasIndex, String> {
    let file = managed_path(dir, &dir.join(INDEX_FILE_NAME))?;
    let raw = match fs::read(&file) {
        Ok(raw) => raw,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            return Ok(CanvasIndex {
                version: INDEX_VERSION,
                canvases: Vec::new(),
            });
        }
        Err(e) => return Err(format!("读取画板索引失败：{e}")),
    };
    let index: CanvasIndex = serde_json::from_slice(&raw).map_err(|e| {
        format!(
            "画板索引格式无效（{}）：{e}。移走该索引后可从画板文件重建。",
            file.display()
        )
    })?;
    if index.version != INDEX_VERSION {
        return Err(format!("不支持的画板索引版本：{}", index.version));
    }
    Ok(index)
}

fn write_index(dir: &Path, index: &CanvasIndex) -> Result<(), String> {
    let content =
        serde_json::to_string_pretty(index).map_err(|e| format!("索引序列化失败：{e}"))?;
    atomic_write(&dir.join(INDEX_FILE_NAME), &content)
}

/// 从场景 JSON 尽力取展示名（appState.name）。
fn name_from_scene_json(raw: &str) -> String {
    let Ok(value) = serde_json::from_str::<Value>(raw) else {
        return DEFAULT_CANVAS_NAME.to_string();
    };
    value
        .get("appState")
        .and_then(|a| a.get("name"))
        .and_then(|n| n.as_str())
        .map(sanitize_canvas_name)
        .unwrap_or_else(|| DEFAULT_CANVAS_NAME.to_string())
}

/// 把展示名注入场景 JSON 的 appState.name；data 必须是 JSON 对象。
fn inject_scene_name(data_json: &str, name: &str) -> Result<String, String> {
    let mut data: Value =
        serde_json::from_str(data_json).map_err(|e| format!("画板数据不是合法 JSON：{e}"))?;
    let Some(obj) = data.as_object_mut() else {
        return Err("画板数据必须是 JSON 对象".to_string());
    };
    let app_state = obj
        .entry("appState".to_string())
        .or_insert_with(|| json!({}));
    if !app_state.is_object() {
        *app_state = json!({});
    }
    if let Some(app_state) = app_state.as_object_mut() {
        app_state.insert("name".to_string(), Value::String(name.to_string()));
    }
    serde_json::to_string_pretty(&data).map_err(|e| format!("画板数据序列化失败：{e}"))
}

fn imported_meta(id: &str, path: &Path, raw: &str) -> ArchitectureCanvasMeta {
    let modified = file_mtime_ms(path);
    ArchitectureCanvasMeta {
        id: id.to_string(),
        name: name_from_scene_json(raw),
        created_at: modified,
        updated_at: modified,
    }
}

/// 单次枚举真实文件，只读取尚未入索引的场景。读取失败时保留原索引。
fn list_in_dir(dir: &Path) -> Result<Vec<ArchitectureCanvasMeta>, String> {
    let mut index = read_index(dir)?;
    let count = index.canvases.len();
    let mut known: HashMap<_, _> = index
        .canvases
        .drain(..)
        .map(|m| (m.id.clone(), m))
        .collect();
    let mut changed = known.len() != count;
    for entry in fs::read_dir(dir).map_err(|e| format!("打开画板目录失败：{e}"))? {
        let entry = entry.map_err(|e| format!("读取画板条目失败：{e}"))?;
        let path = entry.path();
        if path.extension().and_then(|s| s.to_str()) != Some(CANVAS_FILE_EXT) {
            continue;
        }
        let Some(id) = path
            .file_stem()
            .and_then(|s| s.to_str())
            .filter(|s| is_valid_canvas_id(s))
        else {
            continue;
        };
        if !entry
            .file_type()
            .map_err(|e| format!("获取画板类型失败：{e}"))?
            .is_file()
        {
            return Err(format!("画板不是普通文件：{}", path.display()));
        }
        let meta = match known.remove(id) {
            Some(meta) => meta,
            None => {
                changed = true;
                let raw =
                    fs::read_to_string(&path).map_err(|e| format!("读取画板失败（{id}）：{e}"))?;
                imported_meta(id, &path, &raw)
            }
        };
        index.canvases.push(meta);
    }
    index
        .canvases
        .sort_by_key(|a| std::cmp::Reverse(a.updated_at));
    if changed || !known.is_empty() {
        write_index(dir, &index)?;
    }
    Ok(index.canvases)
}

fn existing_canvas_path(dir: &Path, canvas_id: &str) -> Result<PathBuf, String> {
    if !is_valid_canvas_id(canvas_id) {
        return Err(format!("非法的画板标识：{canvas_id}"));
    }
    let path = managed_path(dir, &canvas_file_path(dir, canvas_id))?;
    if !path.is_file() {
        return Err(format!("画板文件不存在：{canvas_id}"));
    }
    Ok(path)
}

fn load_in_dir(dir: &Path, canvas_id: &str) -> Result<ArchitectureCanvasFile, String> {
    let path = existing_canvas_path(dir, canvas_id)?;
    let data_json =
        fs::read_to_string(&path).map_err(|e| format!("读取画板文件失败（{canvas_id}）：{e}"))?;
    let meta = read_index(dir)?
        .canvases
        .into_iter()
        .find(|m| m.id == canvas_id)
        .unwrap_or_else(|| imported_meta(canvas_id, &path, &data_json));
    Ok(ArchitectureCanvasFile { meta, data_json })
}

fn save_in_dir(
    dir: &Path,
    canvas_id: Option<String>,
    name: &str,
    data_json: &str,
) -> Result<ArchitectureCanvasMeta, String> {
    let name = sanitize_canvas_name(name);
    let id = match canvas_id {
        Some(id) => {
            if !is_valid_canvas_id(&id) {
                return Err(format!("非法的画板标识：{id}"));
            }
            id
        }
        None => uuid::Uuid::new_v4().to_string(),
    };
    let content = inject_scene_name(data_json, &name)?;
    fs::create_dir_all(dir).map_err(|e| format!("创建画板目录失败：{e}"))?;
    let mut index = read_index(dir)?;
    atomic_write(&canvas_file_path(dir, &id), content)?;
    let now = now_ms();
    let meta = match index.canvases.iter_mut().find(|m| m.id == id) {
        Some(existing) => {
            existing.name = name;
            existing.updated_at = now;
            existing.clone()
        }
        None => {
            let meta = ArchitectureCanvasMeta {
                id: id.clone(),
                name,
                created_at: now,
                updated_at: now,
            };
            index.canvases.push(meta.clone());
            meta
        }
    };
    write_index(dir, &index)?;
    Ok(meta)
}

fn delete_in_dir(dir: &Path, canvas_id: &str) -> Result<bool, String> {
    if !is_valid_canvas_id(canvas_id) {
        return Err(format!("非法的画板标识：{canvas_id}"));
    }
    let mut index = read_index(dir)?;
    match fs::remove_file(canvas_file_path(dir, canvas_id)) {
        Ok(()) => {}
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(e) => return Err(format!("删除画板文件失败：{e}")),
    }
    index.canvases.retain(|m| m.id != canvas_id);
    write_index(dir, &index)?;
    Ok(true)
}

fn reveal_path_in_dir(dir: &Path, canvas_id: &str) -> Result<String, String> {
    Ok(existing_canvas_path(dir, canvas_id)?
        .to_string_lossy()
        .into_owned())
}

/// 画板列表（按更新时间倒序）；附带索引调和。
#[tauri::command]
pub async fn architecture_canvas_list() -> Result<Vec<ArchitectureCanvasMeta>, String> {
    tokio::task::spawn_blocking(|| {
        let dir = canvases_dir()?;
        fs::create_dir_all(&dir).map_err(|e| format!("创建画板目录失败：{e}"))?;
        list_in_dir(&dir)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// 读取画板文件（元数据 + 场景 JSON 原文）。
#[tauri::command]
pub async fn architecture_canvas_load(canvas_id: String) -> Result<ArchitectureCanvasFile, String> {
    tokio::task::spawn_blocking(move || load_in_dir(&canvases_dir()?, &canvas_id))
        .await
        .map_err(|e| e.to_string())?
}

/// 保存画板：canvas_id 为 None 时新建（uuid），否则覆盖既有文件。
#[tauri::command]
pub async fn architecture_canvas_save(
    canvas_id: Option<String>,
    name: String,
    data_json: String,
) -> Result<ArchitectureCanvasMeta, String> {
    tokio::task::spawn_blocking(move || save_in_dir(&canvases_dir()?, canvas_id, &name, &data_json))
        .await
        .map_err(|e| e.to_string())?
}

/// 删除画板文件与索引条目；幂等（文件已缺失也返回 true）。
#[tauri::command]
pub async fn architecture_canvas_delete(canvas_id: String) -> Result<bool, String> {
    tokio::task::spawn_blocking(move || delete_in_dir(&canvases_dir()?, &canvas_id))
        .await
        .map_err(|e| e.to_string())?
}

/// 返回画板文件绝对路径（前端「在文件夹中显示」用，不读内容）。
#[tauri::command]
pub async fn architecture_canvas_reveal_path(canvas_id: String) -> Result<String, String> {
    tokio::task::spawn_blocking(move || reveal_path_in_dir(&canvases_dir()?, &canvas_id))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests;
