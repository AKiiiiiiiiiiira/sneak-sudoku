//! 运行日志与崩溃记录（上架 Steam 的 P1）。
//!
//! - `logs\app.log`：前端报错（window.onerror / 未处理的 Promise）和
//!   Rust 侧的告警，玩家反馈问题时让他把这个文件发过来。
//! - `logs\crash.log`：Rust panic 的位置与信息。release 是 `panic = "abort"`，
//!   panic hook 仍会在 abort 之前执行，所以崩溃也能留下记录。
//!
//! 目录：%APPDATA%\com.sneak.sudoku\logs（与存档同一个根目录，见 store.rs）。
//! 单个文件超过 1MB 时改名为 `.old` 再重新开写，最多占 2MB。

use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

const MAX_BYTES: u64 = 1024 * 1024;

fn log_dir() -> PathBuf {
    crate::store::app_dir().join("logs")
}

fn append(file: &str, line: &str) {
    let dir = log_dir();
    if fs::create_dir_all(&dir).is_err() {
        return;
    }
    let path = dir.join(file);
    if fs::metadata(&path).map(|m| m.len() > MAX_BYTES).unwrap_or(false) {
        let _ = fs::rename(&path, path.with_extension("log.old"));
    }
    if let Ok(mut f) = OpenOptions::new().create(true).append(true).open(&path) {
        let _ = writeln!(f, "{}", line);
    }
}

/// UTC 时间戳（秒）。不引入 chrono：日志只需要能排序、能对上玩家说的时间段。
fn stamp() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

/// 写一行到 app.log。level：error / warn / info。
pub fn write(level: &str, msg: &str) {
    // 一行一条：把消息里的换行压平，免得一条报错的堆栈拆成几十行难以 grep
    let msg: String = msg.chars().take(4000).map(|c| if c == '\n' || c == '\r' { ' ' } else { c }).collect();
    append("app.log", &format!("[{}] [{}] [v{}] {}", stamp(), level, env!("CARGO_PKG_VERSION"), msg));
}

/// 安装 panic hook：崩溃位置 + 信息写进 crash.log，再交给默认 hook（debug 下照常打到控制台）。
pub fn install_panic_hook() {
    let default = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let place = info
            .location()
            .map(|l| format!("{}:{}", l.file(), l.line()))
            .unwrap_or_else(|| "?".into());
        let what = info
            .payload()
            .downcast_ref::<&str>()
            .map(|s| s.to_string())
            .or_else(|| info.payload().downcast_ref::<String>().cloned())
            .unwrap_or_else(|| "(非字符串 panic)".into());
        append(
            "crash.log",
            &format!("[{}] [v{}] panic at {}: {}", stamp(), env!("CARGO_PKG_VERSION"), place, what),
        );
        default(info);
    }));
}
