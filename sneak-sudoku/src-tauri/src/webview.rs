//! WebView2 运行时检测（上架 Steam 的 P0.5）。
//!
//! Tauri 在 Windows 上靠系统里的 Microsoft Edge WebView2 运行时渲染界面。
//! Win11 自带；Win10 绝大多数随 Edge 更新装上了，但老的 LTSC / 精简系统可能没有。
//! 缺了它，窗口建出来是空白或者直接起不来，玩家只会以为"游戏坏了"。
//!
//! 两道保险：
//! 1. Steam 安装脚本（installscript.vdf）首次启动前静默安装 WebView2
//!    （配置见 docs/steam/release-checklist.md）—— 绝大多数情况在这里就解决了。
//! 2. 本模块：启动时再查一次，真的没有就弹一个原生提示框（不依赖 WebView2），
//!    点「是」打开微软的下载页，然后退出。

const DOWNLOAD_URL: &str = "https://developer.microsoft.com/microsoft-edge/webview2/";

/// 运行时可用返回 true；缺失时弹框并返回 false（调用方应直接退出）。
pub fn ensure() -> bool {
    match tauri::webview_version() {
        Ok(v) => {
            eprintln!("[WebView2] 运行时版本 {}", v);
            true
        }
        Err(e) => {
            crate::applog::write("error", &format!("WebView2 运行时缺失：{}", e));
            show_missing_dialog();
            false
        }
    }
}

#[cfg(windows)]
fn show_missing_dialog() {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::UI::Shell::ShellExecuteW;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        MessageBoxW, IDYES, MB_ICONWARNING, MB_YESNO, SW_SHOWNORMAL,
    };

    fn wide(s: &str) -> Vec<u16> {
        OsStr::new(s).encode_wide().chain(std::iter::once(0)).collect()
    }

    let text = wide(
        "缺少 Microsoft Edge WebView2 运行时，Sneak Sudoku 无法显示界面。\n\
         是否打开微软官网下载？安装完成后重新启动游戏即可。\n\n\
         Microsoft Edge WebView2 Runtime is missing.\n\
         Open the download page now? Restart the game after installing.",
    );
    let title = wide("Sneak Sudoku");
    let r = unsafe {
        MessageBoxW(std::ptr::null_mut(), text.as_ptr(), title.as_ptr(), MB_ICONWARNING | MB_YESNO)
    };
    if r == IDYES {
        let op = wide("open");
        let url = wide(DOWNLOAD_URL);
        unsafe {
            ShellExecuteW(
                std::ptr::null_mut(),
                op.as_ptr(),
                url.as_ptr(),
                std::ptr::null(),
                std::ptr::null(),
                SW_SHOWNORMAL,
            );
        }
    }
}

#[cfg(not(windows))]
fn show_missing_dialog() {}
