//! 存档落盘（上架 Steam 的 P0.3）。
//!
//! 为什么不只用 localStorage：WebView2 把它存在
//! `%LOCALAPPDATA%\com.sneak.sudoku\EBWebView\…\Local Storage\leveldb` 里，
//! 是一个随时在写的 LevelDB 目录，Steam 云存档（Auto-Cloud）同步它既不可靠
//! 也会和 WebView2 抢文件。所以改成：
//!
//! - **文件是唯一真源**：`%APPDATA%\com.sneak.sudoku\save\<key>.json`，
//!   每个键一个小 JSON 文件，写入用"先写临时文件再改名"，断电也不会写坏。
//! - localStorage 降级为**运行时缓存**：启动时前端先 `store_load` 把文件
//!   灌回 localStorage，之后照旧同步读写；每次写 localStorage 时同步调
//!   `store_save` 落盘。前端改动最小，网页预览（没有 Rust）也照常工作。
//!
//! Steam 后台的 Auto-Cloud 配置：根目录 `WinAppDataRoaming`，
//! 子目录 `com.sneak.sudoku/save`，模式 `*.json`（见 docs/steam/release-checklist.md）。

use std::collections::BTreeMap;
use std::fs;
use std::path::PathBuf;

/// 与 tauri.conf.json 的 identifier 一致。Tauri 的 app_data_dir 在 Windows 上
/// 就是 %APPDATA%\<identifier>，这里自己拼一遍是为了在 Builder 起来之前
/// （panic hook、日志）也能用同一个目录。
pub const APP_DIR_NAME: &str = "com.sneak.sudoku";

/// %APPDATA%\com.sneak.sudoku
pub fn app_dir() -> PathBuf {
    let base = std::env::var_os("APPDATA")
        .map(PathBuf::from)
        .or_else(|| std::env::current_exe().ok().and_then(|p| p.parent().map(|d| d.to_path_buf())))
        .unwrap_or_else(|| PathBuf::from("."));
    base.join(APP_DIR_NAME)
}

fn save_dir() -> PathBuf {
    app_dir().join("save")
}

/// 只认前端那几个固定的键（`sneak.save.v1` 这种）：字母、数字、点、横线、下划线。
/// 键直接拼成文件名，必须挡住 `..\` 之类的路径穿越。
fn file_of(key: &str) -> Result<PathBuf, String> {
    let ok = !key.is_empty()
        && key.len() <= 64
        && key.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == '_')
        && !key.starts_with('.');
    if !ok {
        return Err(format!("非法的存档键：{}", key));
    }
    Ok(save_dir().join(format!("{}.json", key)))
}

/// 读出全部存档：{ 键: JSON 文本 }。目录不存在 = 首次运行，返回空表。
pub fn load_all() -> BTreeMap<String, String> {
    let mut out = BTreeMap::new();
    if let Ok(rd) = fs::read_dir(save_dir()) {
        for ent in rd.flatten() {
            let p = ent.path();
            if p.extension().and_then(|e| e.to_str()) != Some("json") {
                continue;
            }
            let key = match p.file_stem().and_then(|s| s.to_str()) {
                Some(k) => k.to_string(),
                None => continue,
            };
            if file_of(&key).is_err() {
                continue;
            }
            if let Ok(text) = fs::read_to_string(&p) {
                // 坏文件（手改坏了 / 写一半）直接跳过，前端会按"没有存档"处理
                if serde_json::from_str::<serde_json::Value>(&text).is_ok() {
                    out.insert(key, text);
                }
            }
        }
    }
    out
}

/// 原子写入：先写 `<key>.json.tmp`，再改名覆盖。
pub fn save(key: &str, json: &str) -> Result<(), String> {
    let path = file_of(key)?;
    serde_json::from_str::<serde_json::Value>(json).map_err(|e| format!("不是合法 JSON：{}", e))?;
    fs::create_dir_all(save_dir()).map_err(|e| e.to_string())?;
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, json).map_err(|e| e.to_string())?;
    fs::rename(&tmp, &path).map_err(|e| e.to_string())
}

pub fn remove(key: &str) -> Result<(), String> {
    let path = file_of(key)?;
    match fs::remove_file(&path) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}
