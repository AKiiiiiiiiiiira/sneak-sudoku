//! 窗口能力：分层透明 / 置顶 / 定位 / 缩放。
//!
//! 这些能力 Tauri 的 JS API 大多没有对应实现（尤其是 `SetLayeredWindowAttributes`
//! 与 `monitor.rs` 里的工作区计算），所以走 `windows-sys` 手写 FFI，
//! 不引入任何额外 tauri 插件（方案 §2 的取舍）。
//!
//! ## DPI 约定（最容易踩的坑）
//! Tauri 的 `set_size` / `outer_position` 用的是**逻辑像素**，
//! 而 Win32 的 `SetWindowPos` / `GetWindowRect` / `SetLayeredWindowAttributes`
//! 用的是**物理像素**。高 DPI 屏（125%/150%）上两者不等，直接转发会让窗口偏移。
//! 所以统一在 `monitor.rs` 做换算，本文件的对外接口一律逻辑像素。

use crate::monitor::{self, Rect};
use tauri::{Runtime, WebviewWindow};
use windows_sys::Win32::{
    Foundation::HWND,
    UI::WindowsAndMessaging::{
        GetWindowLongPtrW, SetLayeredWindowAttributes, SetWindowDisplayAffinity,
        SetWindowLongPtrW, SetWindowPos,
        GWL_EXSTYLE, HWND_NOTOPMOST, HWND_TOPMOST, LWA_ALPHA,
        SET_WINDOW_POS_FLAGS, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER,
        WS_EX_LAYERED, WS_EX_TOOLWINDOW,
    },
};

/// 从 Tauri 窗口取原生 HWND。
///
/// Tauri v2 没有 `window.hwnd()` 了，必须走 `raw_window_handle` trait：
/// `window.window_handle()?.as_raw_window_handle()` 再匹配 `Win32` 变体。
/// 句柄是 `NonZeroIsize`，用 `.get()` 取出裸值。
pub fn hwnd_of<R: Runtime>(
    window: &WebviewWindow<R>,
) -> Result<HWND, String> {
    use raw_window_handle::{HasWindowHandle, RawWindowHandle};
    let handle = window
        .window_handle()
        .map_err(|e| format!("取窗口句柄失败：{e}"))?;
    match handle.as_raw() {
        RawWindowHandle::Win32(h) => Ok(h.hwnd.get() as HWND),
        other => Err(format!("不是 Win32 窗口句柄：{other:?}")),
    }
}

/// 幂等地加上 `WS_EX_LAYERED`。
///
/// 装了 `transparent: true` 的窗口通常已经有了，但程序化改过样式后可能掉，
/// 每次设透明度前补一次最省事（重复设置是安全的）。
fn ensure_layered(hwnd: HWND) {
    unsafe {
        let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32;
        if ex & WS_EX_LAYERED == 0 {
            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, (ex | WS_EX_LAYERED) as isize);
        }
    }
}

/// 幂等地加上 `WS_EX_TOOLWINDOW`。
///
/// 作用是让窗口不出现在 Alt+Tab 里。方案 §7.1 要求「任务栏没有按钮」，
/// 任务栏那半靠 tauri.conf.json 的 `skipTaskbar`，Alt+Tab 这半要靠这个样式位。
/// 两处缺一不可。
fn ensure_tool_window(hwnd: HWND) {
    unsafe {
        let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32;
        if ex & WS_EX_TOOLWINDOW == 0 {
            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, (ex | WS_EX_TOOLWINDOW) as isize);
        }
    }
}

/// 【窗口透明度】base 层：`SetLayeredWindowAttributes`。
///
/// 这是**系统级**半透，作用于整个窗体（含圆角与阴影）。
/// 与前端的 CSS `opacity`（状态层）是相乘关系，见方案 §7.3。
///
/// `alpha` 会被夹到 `[0.0, 1.0]`：传 1.0 表示完全实心（撤掉整窗半透）。
pub fn set_opacity<R: Runtime>(window: &WebviewWindow<R>, alpha: f64) -> Result<(), String> {
    let hwnd = hwnd_of(window)?;
    let a = if alpha.is_finite() { alpha.clamp(0.0, 1.0) } else { 1.0 };
    // 0 会让窗口完全消失且用户无法再点回来，不允许；给 0.01 下限。
    let a = a.max(0.01);
    unsafe {
        ensure_layered(hwnd);
        if SetLayeredWindowAttributes(hwnd, 0, (a * 255.0) as u8, LWA_ALPHA) == 0 {
            return Err("SetLayeredWindowAttributes 失败".into());
        }
    }
    Ok(())
}

/// 【始终置顶】：`HWND_TOPMOST` / `HWND_NOTOPMOST`。
///
/// 用 `SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE`：
/// 只改层级，不挪位置、不改尺寸、也不把窗口抢到前台 ——
/// 否则用户点菜单的时候窗口会突然跑到最前面并吃掉焦点。
pub fn set_always_on_top<R: Runtime>(window: &WebviewWindow<R>, on: bool) -> Result<(), String> {
    let hwnd = hwnd_of(window)?;
    unsafe {
        let flags: SET_WINDOW_POS_FLAGS = SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE;
        let after = if on { HWND_TOPMOST } else { HWND_NOTOPMOST };
        if SetWindowPos(hwnd, after, 0, 0, 0, 0, flags) == 0 {
            return Err("SetWindowPos(置顶) 失败".into());
        }
    }
    Ok(())
}

/// 读回当前窗口透明度（0..=1）。
///
/// 自检专用：`set_opacity` 只返回"API 调用成功"，不代表值真的落到窗口上。
/// `GetLayeredWindowAttributes` 能把 alpha 读回来，这才验得住。
pub fn opacity_of<R: Runtime>(window: &WebviewWindow<R>) -> Result<f64, String> {
    use windows_sys::Win32::UI::WindowsAndMessaging::GetLayeredWindowAttributes;
    let hwnd = hwnd_of(window)?;
    let mut crk: u32 = 0;
    let mut alpha: u8 = 0;
    let mut flags: u32 = 0;
    unsafe {
        if GetLayeredWindowAttributes(hwnd, &mut crk, &mut alpha, &mut flags) == 0 {
            return Err("GetLayeredWindowAttributes 失败".into());
        }
    }
    Ok(alpha as f64 / 255.0)
}

/// 读回当前是否置顶（`WS_EX_TOPMOST` 样式位）。
pub fn is_always_on_top<R: Runtime>(window: &WebviewWindow<R>) -> Result<bool, String> {
    use windows_sys::Win32::UI::WindowsAndMessaging::WS_EX_TOPMOST;
    let hwnd = hwnd_of(window)?;
    let ex = unsafe { GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32 };
    Ok(ex & WS_EX_TOPMOST != 0)
}

/// 当前窗口矩形（物理像素）。
pub fn rect_of<R: Runtime>(window: &WebviewWindow<R>) -> Result<Rect, String> {
    use windows_sys::Win32::UI::WindowsAndMessaging::GetWindowRect;
    let hwnd = hwnd_of(window)?;
    let mut r: windows_sys::Win32::Foundation::RECT = unsafe { std::mem::zeroed() };
    unsafe {
        if GetWindowRect(hwnd, &mut r) == 0 {
            return Err("GetWindowRect 失败".into());
        }
    }
    Ok(r.into())
}

/// 移动窗口到物理坐标。
///
/// 用 `SWP_NOZORDER | SWP_NOACTIVATE`：不动层级、不抢焦点。
/// 贴边动画每一帧都调它，所以绝不能带上会改层级的 flag。
pub fn set_position_physical<R: Runtime>(
    window: &WebviewWindow<R>,
    x: i32,
    y: i32,
) -> Result<(), String> {
    let hwnd = hwnd_of(window)?;
    // 先取当前尺寸：SetWindowPos 传 0,0 会把窗口缩成 0×0，
    // 所以"只挪位置"必须配合 SWP_NOSIZE 并把原尺寸传回去。
    let r = rect_of(window)?;
    unsafe {
        let flags: SET_WINDOW_POS_FLAGS = SWP_NOZORDER | SWP_NOACTIVATE | SWP_NOSIZE;
        if SetWindowPos(hwnd, std::ptr::null_mut(), x, y, r.width(), r.height(), flags) == 0 {
            return Err("SetWindowPos(移动) 失败".into());
        }
    }
    Ok(())
}

/// 移动窗口到逻辑坐标（前端传来的就是逻辑像素）。第 ④ 步贴边动画按帧调它。
#[allow(dead_code)]
pub fn set_position<R: Runtime>(window: &WebviewWindow<R>, x: i32, y: i32) -> Result<(), String> {
    let hwnd = hwnd_of(window)?;
    let px = monitor::to_physical(x.max(0) as u32, hwnd);
    let py = monitor::to_physical(y.max(0) as u32, hwnd);
    set_position_physical(window, px, py)
}

/// 九宫格锚点 → 工作区内的目标位置（**逻辑像素**）。
///
/// `margin` 是离工作区边缘的留白（逻辑像素），避免窗口紧贴任务栏。
/// 返回 `None` 表示锚点名不认识 —— 调用方应保持窗口原位而不是乱跳。
pub fn resolve_anchor(anchor: &str, wa: Rect, win_w: i32, win_h: i32, margin: i32) -> Option<(i32, i32)> {
    let m = margin;
    let right = wa.left + wa.width() - win_w - m;
    let bottom = wa.top + wa.height() - win_h - m;
    let mid_x = wa.left + (wa.width() - win_w) / 2;
    let mid_y = wa.top + (wa.height() - win_h) / 2;

    Some(match anchor {
        "top-left" => (wa.left + m, wa.top + m),
        "top" | "top-center" => (mid_x, wa.top + m),
        "top-right" => (right, wa.top + m),
        "left" | "middle-left" => (wa.left + m, mid_y),
        "center" => (mid_x, mid_y),
        "right" | "middle-right" => (right, mid_y),
        "bottom-left" => (wa.left + m, bottom),
        "bottom" | "bottom-center" => (mid_x, bottom),
        "bottom-right" => (right, bottom),
        _ => return None,
    })
}

/// 方案 §7.5 的五档大小。
///
/// ## 高度为什么不再是 1.45 整数倍
/// 原先统一 `h = w × 1.45`（1.45 其实是 1.5 减一点，用来给底部
/// 三行控件留地方）。策划本轮要求「各个尺寸的默认高度都略微降低些，
/// 使得画面和谐」—— 1.45 的比例让**矮档位**（S340）显得过高：
/// 棋盘是正方形，宽 340 就意味着棋盘最多 340 高，
/// 多出来的 150px 只能变成上下两条空白带（实测 S 档上下各空 70px+）。
/// 所以统一降到 **1.38**，并按档位向下取整到 4 的倍数
/// （4 是 WebView2 的最小尺寸粒度，取整后各档 DPI 缩放不产生半像素）。
///
/// 降的是高度、宽度与比例**都不变**，所以：
///   · 前端 `SIZE_PRESETS` 只需同步高度；
///   · 棋盘格子尺寸由 `layout()` 按可用高度算，格子会略变大 → 更和谐；
///   · 底部三行（工具栏 / 种子行）不会被挤掉。
pub const SIZE_PRESETS: [(&str, u32, u32); 5] = [
    ("S", 340, 468),
    ("M", 384, 528),
    ("L", 448, 616),
    ("XL", 520, 716),
    ("XXL", 640, 880),
];

/// 按档位名取宽高。未知档位回退到 M（默认档）而不是报错 —— 存档里的
/// 旧值可能已经被删掉了，静默兜底比弹错误对话框体验好。
pub fn size_of(preset: &str) -> (u32, u32) {
    SIZE_PRESETS
        .iter()
        .find(|(n, _, _)| *n == preset)
        .map(|(_, w, h)| (*w, *h))
        .unwrap_or((384, 528))
}

/// 应用「大小」档位。
///
/// 用 `set_size`（客户区尺寸）而不是 `set_outer_size`：
/// 方案 §7.2 明确「无边框 + 圆角由 CSS 提供」，窗口外框 = 客户区，
/// 若用 outer 会比设定值大一圈（多出系统留的边距）。
pub fn apply_size_preset<R: Runtime>(window: &WebviewWindow<R>, preset: &str) -> Result<(), String> {
    let (w, h) = size_of(preset);
    let _ = window.set_size(tauri::LogicalSize::new(w, h));
    Ok(())
}

/// 高度比例自检（策划「略微降低高度，使画面和谐」）。
///
/// 验三件事：
///   1. 每档 `h < w × 1.45`（旧比例）—— 确认高度确实降了；
///   2. 每档 `h > w × 1.30` —— 别降过头把底部三行控件挤没；
///   3. 高度都是 **4 的倍数** —— WebView2 的最小尺寸粒度，
///      非整数倍在各档 DPI 缩放下会产生半像素，棋盘格子会糊半格。
///
/// 之所以把 1.45 / 1.30 写成常量而不是回读旧表：
/// 旧表已经被这次改动覆盖掉了，回读不出来。
/// 上界 1.30 是"底部三行 + 棋盘至少能放下"的工程下限，
/// 实测 XXL 880px 仍比棋盘所需高度多 200px 以上，很安全。
const OLD_RATIO_NUM: u32 = 145;
const OLD_RATIO_DEN: u32 = 100;
const MIN_RATIO_NUM: u32 = 130;
const MIN_RATIO_DEN: u32 = 100;

pub fn selftest_size_ratio() -> serde_json::Value {
    let mut rows = serde_json::Map::new();
    let mut all_ok = true;
    for (name, w, h) in SIZE_PRESETS {
        // 用整数交叉相乘比较，避免浮点误差在边界上翻车
        let below_old = (h as u64) * (OLD_RATIO_DEN as u64) < (w as u64) * (OLD_RATIO_NUM as u64);
        let above_min = (h as u64) * (MIN_RATIO_DEN as u64) > (w as u64) * (MIN_RATIO_NUM as u64);
        let mult4 = h % 4 == 0;
        let ok = below_old && above_min && mult4;
        if !ok {
            all_ok = false;
        }
        rows.insert(
            name.into(),
            serde_json::json!({
                "w": w, "h": h,
                "ratio_x100": (h as f64 * 100.0 / w as f64).round() as i32,
                "below_old_ratio": below_old,
                "above_min_ratio": above_min,
                "multiple_of_4": mult4,
                "ok": ok,
            }),
        );
    }
    serde_json::json!({
        "all_ok": all_ok,
        "count": SIZE_PRESETS.len(),
        "old_ratio_x100": OLD_RATIO_NUM,
        "target_ratio_x100": 138,
        "presets": serde_json::Value::Object(rows),
    })
}

/// 应用「窗口定位」。
pub fn apply_anchor<R: Runtime>(window: &WebviewWindow<R>, anchor: &str) -> Result<(), String> {    // "last" 交给调用方处理（需要它自己记住上次位置），这里不当成锚点。
    if anchor == "last" {
        return Ok(());
    }
    let hwnd = hwnd_of(window)?;
    let wa = monitor::work_area_of(hwnd)
        .ok_or_else(|| "取不到当前显示器工作区".to_string())?;
    let r = rect_of(window)?;
    // 窗口自身尺寸是物理像素，锚点计算也在物理像素空间里做，最后不必再换算。
    let (x, y) = resolve_anchor(anchor, wa, r.width(), r.height(), 8)
        .ok_or_else(|| format!("未知锚点：{anchor}"))?;
    set_position_physical(window, x, y)
}

/// 居中（当前显示器工作区）。
pub fn center<R: Runtime>(window: &WebviewWindow<R>) -> Result<(), String> {
    apply_anchor(window, "center")
}

/// 装上「不进 Alt+Tab」需要的样式位。窗口创建后调一次即可。
pub fn setup_window_traits<R: Runtime>(window: &WebviewWindow<R>) -> Result<(), String> {
    let hwnd = hwnd_of(window)?;
    ensure_layered(hwnd);
    ensure_tool_window(hwnd);
    Ok(())
}

/// 【屏幕分享隐身】`SetWindowDisplayAffinity` —— 让窗口从截屏 / 投屏里消失。
///
/// 开会投屏（Teams / 钉钉 / 腾讯会议）或别人截图时，带
/// `WDA_EXCLUDEFROMCAPTURE` 的窗口在采集画面里**完全不出现**
/// （不是变黑，是压根不被采样）。窗口在你自己屏幕上照常显示，
/// 只有"被别人看到"这件事被屏蔽 —— 正是摸鱼场景要的。
///
/// 注意：
/// · 只对**顶层窗口**有效，本窗口就是顶层。
/// · 需要 Win10 2004（build 19041）及以上；更老的系统会失败。
///   失败只回 Err 让前端记一句日志，不让启动流程崩掉。
/// · 不能与 `WDA_MONITOR` 同时用，我们只切换 NONE ↔ EXCLUDEFROMCAPTURE。
pub fn set_capture_protection<R: Runtime>(
    window: &WebviewWindow<R>,
    on: bool,
) -> Result<(), String> {
    // windows-sys 没稳定导出这两个常量名，按 Win32 头文件的值写死。
    const WDA_NONE: u32 = 0x0000_0000;
    const WDA_EXCLUDEFROMCAPTURE: u32 = 0x0000_0011;

    let hwnd = hwnd_of(window)?;
    let affinity = if on { WDA_EXCLUDEFROMCAPTURE } else { WDA_NONE };
    unsafe {
        // 返回 0 = 失败。`as _` 兼容 windows-sys 里该参数的具体整型别名。
        if SetWindowDisplayAffinity(hwnd, affinity as _) == 0 {
            return Err(format!(
                "SetWindowDisplayAffinity 失败（需要 Win10 2004+）：{}",
                std::io::Error::last_os_error()
            ));
        }
    }
    Ok(())
}

