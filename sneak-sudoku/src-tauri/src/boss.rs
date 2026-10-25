//! 【老板键】一键把窗口收进托盘 —— 屏幕上、任务栏上、Alt+Tab 里、
//! 任务视图里全都不见，只剩托盘那个小图标。再按一次原样捞回来。
//!
//! 为什么单独一个模块而不是塞进 `hotkey.rs`：
//! 热键线程只负责"收到组合键"，具体藏到哪儿是窗口行为。
//! 老板键要同时协调两份状态 —— Win32 的窗口可见性、以及 `edge`
//! 模块的贴边态 —— 放在一处才看得全。
//!
//! 为什么不用 `edge::hide()`（滑进屏幕边）：那个玩法在**贴边模式**下
//! 才有意义，而老板键是**任何时候**都能按的保险。它必须做到：
//! - 立刻见效（贴边有 160ms 动画，且要鼠标在窗口外才触发）；
//! - 一定点得回来（贴边后只有 20px 标签，误触就弹不回来了）。
//!
//! 为什么用 `hide()` 而不是 `minimize()`：`skipTaskbar: true` 让窗口
//! 在任务栏上没有按钮，最小化之后用户就**只剩托盘**能点回来了 ——
//! 那正是我们要的效果（策划：「其他的地方都没有」）。
//! 最小化还会留一条标题栏预览缩略图在任务栏悬停位，反而露馅。

use std::sync::atomic::{AtomicBool, AtomicI32, Ordering};

use tauri::{AppHandle, Emitter, Runtime, WebviewWindow};

use crate::{edge, win};

/// 当前是否处于「收进托盘」状态。
pub static BOSSED: AtomicBool = AtomicBool::new(false);

/// 进托盘之前窗口是不是贴边态（-1 = 还没进过）。
///
/// 老板键生效期间 `HIDDEN` 会被清掉（窗口已经不可见，不该再被贴边逻辑管），
/// 所以得把这个"进托盘之前它躲在哪条边"记下来，恢复时才回得去。
static PRE_HIDDEN: AtomicI32 = AtomicI32::new(-1);

/// 老板键切换。返回切换后的 `bossed` 真值。
pub fn toggle<R: Runtime>(app: &AppHandle<R>, combo: &str) -> Result<bool, String> {
    let w = crate::main_window(app).map_err(|e| e.to_string())?;

    let was_hidden = edge::is_hidden();
    let now = !BOSSED.load(Ordering::SeqCst);

    if now {
        // —— 收 ——
        /* 顺序：先把贴边态撤掉再收窗口。
           反过来的话，`edge` 的轮询线程下一轮看到"可见但鼠标在外"
           又会给它贴回去，老板键当场失效。 */
        if was_hidden {
            edge::restore(&w).ok();
        }
        PRE_HIDDEN.store(was_hidden as i32, Ordering::SeqCst);
        w.hide().map_err(|e| e.to_string())?;
        BOSSED.store(true, Ordering::SeqCst);
    } else {
        // —— 捞 ——
        BOSSED.store(false, Ordering::SeqCst);
        w.unminimize().map_err(|e| e.to_string())?;
        w.show().map_err(|e| e.to_string())?;
        w.set_focus().map_err(|e| e.to_string())?;
        // 进去之前是在躲边的，回原位后重新贴回去
        if PRE_HIDDEN.swap(-1, Ordering::SeqCst) == 1 {
            edge::hide_impl_public(&w).ok();
        }
    }

    let _ = app.emit(
        "boss-key",
        serde_json::json!({
            "combo": combo,
            "bossed": now,
            // 收进托盘时贴边态已被清掉，这里显式给 false，
            // 让前端把"躲边标签"收起来（它靠 Bridge.hidden 决定显不显示）。
            "hidden": edge::is_hidden(),
            "edge": if edge::is_hidden() { edge::edge_name() } else { "" },
        }),
    );
    // 托盘菜单的「显示窗口 / 隐藏窗口」文案跟随可见性
    crate::tray::rebuild_menu(app, &crate::tray::flags()).ok();
    Ok(now)
}

/// 托盘点「显示窗口」时也要清掉老板键状态，
/// 否则菜单会显示成"隐藏窗口"，而窗口其实已经出来了。
pub fn clear() {
    BOSSED.store(false, Ordering::SeqCst);
    PRE_HIDDEN.store(-1, Ordering::SeqCst);
}

/// 退出/初始化用：清干净老板键状态（不动窗口本身）。
pub fn reset() {
    clear();
}

pub fn is_bossed() -> bool {
    BOSSED.load(Ordering::SeqCst)
}

/// 自检用：进托盘前是不是贴边态（-1 = 没进过）。
pub fn pre_hidden() -> i32 {
    PRE_HIDDEN.load(Ordering::SeqCst)
}

/// 托盘把窗口捞回来之后调它：把 Win32 层的窗口样式补齐。
/// 单独抽出来是因为 `commands::tray_show` 也要走同一步。
pub fn after_external_show<R: Runtime>(window: &WebviewWindow<R>) {
    let _ = win::setup_window_traits(window);
}
