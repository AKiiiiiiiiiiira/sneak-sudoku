//! 多显示器工作区查询。
//!
//! 为什么不用 Tauri 的 `current_monitor()`：它给的是显示器**整屏**尺寸，
//! 不含任务栏。我们需要的是 **rcWork**（已扣掉任务栏的工作区），
//! 否则窗口会贴着屏幕边缘被任务栏压住半截 —— 九宫格定位全靠它算坐标。
//!
//! 坐标系说明：Win32 的 rcWork 用**物理像素**且原点是主屏左上角；
//! 多显示器下坐标可以为负（右/下方副屏）。所以这里一律用 i32，
//! 不要 unsigned。

use windows_sys::Win32::{
    Foundation::{HWND, RECT},
    Graphics::Gdi::{GetMonitorInfoW, MonitorFromWindow, MONITORINFO},
    UI::HiDpi::GetDpiForWindow,
};

/// 矩形（四条边的物理像素坐标）。
///
/// 不用 `windows_sys::Win32::Foundation::RECT` 直接对外暴露，
/// 一是字段可变性对调用方不友好，二是要防调用方误以为它是某个具体 API 的原样返回。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, serde::Serialize)]
pub struct Rect {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
}

impl Rect {
    pub fn width(&self) -> i32 {
        self.right - self.left
    }
    pub fn height(&self) -> i32 {
        self.bottom - self.top
    }
    /// 中心点（供九宫格「居中」用）。第 ④ 步贴边动画会用到。
    #[allow(dead_code)]
    pub fn center(&self) -> (i32, i32) {
        (self.left + self.width() / 2, self.top + self.height() / 2)
    }
}

impl From<RECT> for Rect {
    fn from(r: RECT) -> Self {
        Rect {
            left: r.left,
            top: r.top,
            right: r.right,
            bottom: r.bottom,
        }
    }
}

/// 取窗口所在显示器的工作区（已扣任务栏）。
///
/// `MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST)`：窗口跨屏时取最近的屏，
/// 不会因为窗口恰好压在屏边界就返回 NULL。
pub fn work_area_of(hwnd: HWND) -> Option<Rect> {
    unsafe {
        let mon = MonitorFromWindow(hwnd, 0x00000002 /* MONITOR_DEFAULTTONEAREST */);
        if mon.is_null() {
            return None;
        }
        let mut info: MONITORINFO = std::mem::zeroed();
        info.cbSize = std::mem::size_of::<MONITORINFO>() as u32;
        if GetMonitorInfoW(mon, &mut info) == 0 {
            return None;
        }
        Some(info.rcWork.into())
    }
}

/// 取窗口所在显示器的**整屏**尺寸（未扣任务栏）。
///
/// 贴边动画的"最近边判定"要用整屏而不是工作区：
/// 往屏幕外侧滑才叫"藏起来"，若按工作区算，窗口停在任务栏边缘会显得没藏好。
pub fn full_monitor_of(hwnd: HWND) -> Option<Rect> {
    unsafe {
        let mon = MonitorFromWindow(hwnd, 0x00000002 /* MONITOR_DEFAULTTONEAREST */);
        if mon.is_null() {
            return None;
        }
        let mut info: MONITORINFO = std::mem::zeroed();
        info.cbSize = std::mem::size_of::<MONITORINFO>() as u32;
        if GetMonitorInfoW(mon, &mut info) == 0 {
            return None;
        }
        Some(info.rcMonitor.into())
    }
}

/// 窗口所在显示器的 DPI（每 96 像素 1 英寸）。
///
/// 四档窗口尺寸在设置里是以**逻辑像素**给出的（340/384/448/520），
/// 高 DPI 屏上要乘缩放才是物理像素，否则 XL 档在高 DPI 屏上会明显偏小。
pub fn dpi_of(hwnd: HWND) -> u32 {
    unsafe {
        let d = GetDpiForWindow(hwnd);
        if d == 0 {
            // 老系统或窗口尚未创建完时返回 0，兜底按 100%（1.0x）
            return 96;
        }
        d
    }
}

/// 逻辑像素 → 物理像素。
#[allow(dead_code)] // 第 ④ 步：贴边动画按帧换算物理坐标时直接用
pub fn to_physical(logical: u32, hwnd: HWND) -> i32 {
    ((logical as i64 * dpi_of(hwnd) as i64) / 96) as i32
}

/// 物理像素 → 逻辑像素（用于把 rcWork 换算回前端可用的 CSS 值）。
pub fn to_logical(physical: i32, hwnd: HWND) -> i32 {
    ((physical as i64 * 96) / dpi_of(hwnd) as i64) as i32
}

/// DPI 缩放系数（1.0 = 96 DPI）。
pub fn scale_of(hwnd: HWND) -> f64 {
    dpi_of(hwnd) as f64 / 96.0
}

/// 供 `screen_info` command 返回的工作区信息（逻辑像素，前端可直接用）。
#[derive(Debug, Clone, Copy, serde::Serialize)]
pub struct ScreenInfo {
    /// 工作区左上角（逻辑像素，可能为负）
    pub work_x: i32,
    pub work_y: i32,
    /// 工作区尺寸（逻辑像素）
    pub work_w: i32,
    pub work_h: i32,
    /// 整屏尺寸（逻辑像素）
    pub screen_w: i32,
    pub screen_h: i32,
    /// DPI 缩放系数
    pub scale: f64,
}

pub fn screen_info(hwnd: HWND) -> Option<ScreenInfo> {
    let work = work_area_of(hwnd)?;
    let full = full_monitor_of(hwnd).unwrap_or(work);
    Some(ScreenInfo {
        work_x: to_logical(work.left, hwnd),
        work_y: to_logical(work.top, hwnd),
        work_w: to_logical(work.width(), hwnd),
        work_h: to_logical(work.height(), hwnd),
        screen_w: to_logical(full.width(), hwnd),
        screen_h: to_logical(full.height(), hwnd),
        scale: scale_of(hwnd),
    })
}
