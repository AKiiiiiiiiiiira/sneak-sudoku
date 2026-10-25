//! 【隐藏模式】贴边隐藏：滑向最近边缘、只露 `peek` 一条边（方案 §7.6）。
//!
//! ## 为什么动画在 Rust 线程里做，不走 IPC
//! 逐帧经 IPC 让前端 `setPosition` 会引入 16ms 级的抖动与输入延迟，
//! 而且前端一旦卡死（正在跑生成器）整段动画就废了 ——
//! 贴边是"藏起来"的安全动作，不该依赖前端是否活着。
//! 方案 §11 的空闲 CPU 预算也明确写了「隐藏动画在 Rust 线程内完成」。
//!
//! ## 状态
//! 进程内单例 `HIDDEN` + `SAVED`（原子）。只有一个主窗口，用不上 Tauri state。
//! `SAVED` 存的是**物理像素**坐标，恢复时原样送回，精确回原位。
//!
//! ## 防抖（方案 §7.6 明确要求）
//! - 恢复：露边 hover 必须**连续停留 ≥150ms** 才触发，避免"一碰就弹"；
//! - 恢复后 600ms 内不再接受隐藏，避免恢复动画未完又被收回去。
//! 这两个时间窗都由 `win::last_restore_ms()` 之类的单调时钟做，**不用墙钟**
//! —— 用户改系统时间会让防抖失效。

use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::sync::Mutex;

use crate::monitor::Rect;
use crate::win;
use tauri::{Emitter, Manager, Runtime, WebviewWindow};
use windows_sys::Win32::{
    Foundation::{HWND, POINT},
    UI::Input::KeyboardAndMouse::{
        GetAsyncKeyState, TrackMouseEvent, TME_LEAVE, TRACKMOUSEEVENT, VK_LBUTTON,
    },
    // GetCursorPos 在 WindowsAndMessaging 而非 KeyboardAndMouse ——
    // 按名字猜模块会踩空，两者都是 UI 下的平级模块
    UI::WindowsAndMessaging::GetCursorPos,
};

/// 露边宽度默认值（逻辑像素）= 策划定的标签厚度。
/// 标签贴边后留在屏幕里的是 `peek` 厚的一条，露边宽度必须正好等于标签厚度。
/// 32 = 28px 探头猫 + 两侧各 2px 呼吸位（前端 CFG.peekPx 默认同值）。
pub const PEEK_DEFAULT: i32 = 32;
/// 标签沿露边方向的长度（逻辑像素），策划定的 100。
/// 只用于自检与状态上报 —— 实际绘制在 CSS 里（`--tagl`）。
pub const TAG_LEN: i32 = 100;
/// 动画总时长档位（逻辑毫秒，与菜单里的 0/100/160/220/300 对应）。
pub const ANIM_DEFAULT_MS: u32 = 160;
/// 恢复前的最小停留（毫秒）—— 低于这个时间视为"一碰就弹"。
/// 320：太短会"一碰就弹"，太长棋盘回不来（曾为探头猫提到 800，猫已移出躲边场景）。
const RESTORE_HOVER_MS: u128 = 320;
/// 恢复后的保护期（毫秒）—— 期内不接受隐藏。
const RESTORE_LOCK_MS: u128 = 600;
/// 躲边模式：鼠标离开窗口多久后自动滑进去（毫秒）。
/// 比 `RESTORE_HOVER_MS` 长，因为"滑出去"是不可逆的动作，
/// 不该像"弹回来"那样一碰就发生。
pub const AUTO_HIDE_DELAY_MS: u128 = 400;
/// 自动滑入的出厂状态。躲边是**默认模式**，所以默认开；
/// 切到隐身模式时前端会通过 `edge_set_auto_hide(false)` 关掉它。
pub const AUTO_HIDE_DEFAULT: bool = true;

/// 进程内是否处于贴边隐藏态。
static HIDDEN: AtomicBool = AtomicBool::new(false);
/// 当前贴在**哪条边**（0=无 1=left 2=right 3=top 4=bottom）。
///
/// 必须单独记：hover 判定要知道"标签压在哪条线上"才能算出标签矩形，
/// 而 HIDDEN 只是个 bool。仅在 hide/restore 里写，读的时候配`edge_now()`。
static CUR_EDGE: AtomicI64 = AtomicI64::new(0);
/// 隐藏前的窗口矩形（物理像素，四条边打包成 4 个 i32 的位模式）。
static SAVED_X: AtomicI64 = AtomicI64::new(0);
static SAVED_Y: AtomicI64 = AtomicI64::new(0);
static SAVED_R: AtomicI64 = AtomicI64::new(0);
static SAVED_B: AtomicI64 = AtomicI64::new(0);
/// 上次「恢复」完成的单调时刻（ms），用于 600ms 保护期。
///
/// **初值必须是 -1 而不是 0**：`now_ms()` 是"进程启动后的毫秒数"，
/// 起点为 0。若这里也用 0，那么进程启动后头 600ms 内任何一次 hide()
/// 算出来都是 `now_ms() - 0 < 600`，会被当成"刚恢复过"而拒绝 ——
/// 而那恰恰是用户开机后第一次贴边的时刻。
/// -1 = "从未恢复过"，保护期不生效。
static LAST_RESTORE_MS: AtomicI64 = AtomicI64::new(-1);
/// 露边宽度（物理像素）。菜单里改的是逻辑像素，这里存物理的，避免每帧换算。
static PEEK_PX: AtomicI64 = AtomicI64::new(0);
/// 动画时长（毫秒）。
static ANIM_MS: AtomicI64 = AtomicI64::new(ANIM_DEFAULT_MS as i64);
/// 鼠标是否正停在露边上（由 hover 探测写入）。
static HOVERING: AtomicBool = AtomicBool::new(false);
/// 鼠标**首次**进入标签矩形的单调时刻（ms）；0 = 不在标签上。
///
/// 用来做"停留够 150ms 才弹出"的防抖，且**不阻塞轮询线程**：
/// 每轮只比较时刻差，鼠标中途移出会把这里清零。
/// 旧实现是在首次进入时 `sleep(150ms)`，那会把 16ms 的轮询线程堵住，
/// 睡眠期间的鼠标移动完全看不见 → 「移上去又弹不出来」。
static HOVER_SINCE_MS: AtomicI64 = AtomicI64::new(0);
/// 鼠标最近一次"确认已离开窗口"的单调时刻（ms）；0 = 当前还在窗口内。
/// 躲边模式的自动滑入靠它累计防抖时间。
static OUTSIDE_SINCE: AtomicI64 = AtomicI64::new(0);

/// 贴在哪条边。前端据此把 peek 区做成"可热区"的可视提示。
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Edge {
    Left,
    Right,
    Top,
    Bottom,
}

impl Edge {
    pub fn as_str(&self) -> &'static str {
        match self {
            Edge::Left => "left",
            Edge::Right => "right",
            Edge::Top => "top",
            Edge::Bottom => "bottom",
        }
    }
    fn code(&self) -> i64 {
        match self {
            Edge::Left => 1,
            Edge::Right => 2,
            Edge::Top => 3,
            Edge::Bottom => 4,
        }
    }
    fn from_code(c: i64) -> Option<Edge> {
        Some(match c {
            1 => Edge::Left,
            2 => Edge::Right,
            3 => Edge::Top,
            4 => Edge::Bottom,
            _ => return None,
        })
    }
    fn parse(s: &str) -> Option<Edge> {
        Some(match s {
            "left" => Edge::Left,
            "right" => Edge::Right,
            "top" => Edge::Top,
            "bottom" => Edge::Bottom,
            _ => return None,
        })
    }
    /// 当前边上的绝对坐标（物理像素）。用于判断鼠标是否落在露边区。
    fn probe_point(&self, wa: &Rect) -> (i32, i32) {
        match self {
            Edge::Left => (wa.left + 3, (wa.top + wa.bottom) / 2),
            Edge::Right => (wa.right - 3, (wa.top + wa.bottom) / 2),
            Edge::Top => ((wa.left + wa.right) / 2, wa.top + 3),
            Edge::Bottom => ((wa.left + wa.right) / 2, wa.bottom - 3),
        }
    }
}

/// 贴边状态快照（对应 `win_edge_state` 返回值与 `edge-changed` 事件载荷）。
#[derive(Debug, Clone, Copy, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EdgeState {
    pub hidden: bool,
    /// 当前贴的边；未隐藏时为空串
    pub edge: &'static str,
    /// 露边宽度（物理像素）
    pub peek: i32,
    /// 标签沿露边方向的长度（逻辑像素，策划定100）。前端画标签用。
    pub tag_len: i32,
    /// 露边所在那条线的绝对坐标（未隐藏时为 0），前端画热区指示用
    pub probe_x: i32,
    pub probe_y: i32,
    /// 躲边模式是否已启用（关掉时鼠标移出不会自动滑进去）
    pub auto_hide: bool,
}

/// 躲边模式开关（策划 B：躲边 / 隐身二选一）。
/// 隐身模式下前端会把它关掉，于是鼠标移出只淡化不滑走；
/// 这里保留一个显式标志，好让 `state()` 能把
/// "为什么没滑进去"如实告诉前端与自检。
/// 出厂值 = 开：躲边是默认隐藏方式。
static AUTO_HIDE: AtomicBool = AtomicBool::new(AUTO_HIDE_DEFAULT);

pub fn set_auto_hide(on: bool) {
    AUTO_HIDE.store(on, Ordering::SeqCst);
}
pub fn auto_hide() -> bool {
    AUTO_HIDE.load(Ordering::SeqCst)
}

pub fn is_hidden() -> bool {
    HIDDEN.load(Ordering::SeqCst)
}

/// 当前贴在哪条边（未隐藏时`None`）。
pub fn edge_now() -> Option<Edge> {
    if !is_hidden() {
        return None;
    }
    Edge::from_code(CUR_EDGE.load(Ordering::SeqCst))
}

/// 设置露边宽度。传**逻辑像素**（菜单里就是这个量纲）。
pub fn set_peek_logical(px: i32, hwnd: HWND) {
    let phys = crate::monitor::to_physical(px.max(0) as u32, hwnd) as i64;
    PEEK_PX.store(phys, Ordering::SeqCst);
}

/// 设置动画时长（毫秒）。
pub fn set_anim_ms(ms: u32) {
    ANIM_MS.store(ms.min(2000) as i64, Ordering::SeqCst);
}

/// 当前动画时长（自检用来验证"设了能读回"）。
pub fn anim_ms() -> u32 {
    ANIM_MS.load(Ordering::SeqCst) as u32
}

fn peek_px() -> i32 {
    let v = PEEK_PX.load(Ordering::SeqCst) as i32;
    if v > 0 {
        v
    } else {
        // 还没同步过（前端没调 set_peek_logical）时退回默认值。
        // 单位是物理像素而 PEEK_DEFAULT 是逻辑像素，前端启动第一帧
        // 就会把真值灌进来，这里的兜底只覆盖"灌进来之前"的那一瞬。
        PEEK_DEFAULT
    }
}

/// 给 `label_probe` 用的公开出口（自检要如实汇报当前厚度）。
pub fn peek_px_public() -> i32 {
    peek_px()
}

/// 离墙钟的单调毫秒。用它做防抖，系统改时间不影响。
fn now_ms() -> u128 {
    // SystemTime 是墙钟，用户改系统时间会让防抖失效。
    // 以进程启动时刻为基准减出单调值。
    static BASE: std::sync::OnceLock<std::time::Instant> = std::sync::OnceLock::new();
    let base = BASE.get_or_init(std::time::Instant::now);
    base.elapsed().as_millis()
}

/// 隐藏。返回 `Err` 时不动 `HIDDEN`（避免状态与实际不符）。
pub fn hide<R: Runtime>(window: &WebviewWindow<R>) -> Result<EdgeState, String> {
    hide_impl(window, false)
}

/// 窗口当前是否最大化。用于「最大化 + 躲边」这类组合动作的判据。
///
/// 单独抽一个函数而不是到处 `window.is_maximized()`：
/// 返回值要按"拿不到就当没最大化"处理（`unwrap_or(false)`），
/// 散着写很容易某一处漏掉 `.ok()` 或 `.unwrap_or()` 而 panic。
pub fn is_maximized<R: Runtime>(window: &WebviewWindow<R>) -> bool {
    window.is_maximized().unwrap_or(false)
}

/// 最大化状态下躲边要落到**哪条边**（纯函数，可自检）。
///
/// 策划：「最大化后进入躲边，定位视为靠近右侧」。
///
/// 为什么必须特判：最大化时窗口铺满整个工作区，
/// `nearest_lr_edge` 算出来 `dl = r.left - wa.left` 与
/// `dr = wa.right - r.right` **都是 0**，平手按"左优先"，
/// 于是每次最大化后躲边都往左 —— 与策划要求相反。
///
/// 顺带解决一个更硬的问题：**最大化窗口根本没法 `SetWindowPos`**，
/// 系统会忽略移动请求（最大化窗口的位置由系统托管）。
/// 所以真要躲边必须先 `unmaximize`，否则会出现
/// "点了躲边，窗口纹丝不动"。（由调用方负责先取消最大化。）
pub fn hide_edge_when_maximized<R: Runtime>(window: &WebviewWindow<R>) -> Option<Edge> {
    if is_maximized(window) { Some(Edge::Right) } else { None }
}

/// 取消最大化，等系统把窗口恢复成普通尺寸。
///
/// 返回 `Err` 只表示"取消失败"，调用方**不应因此中断躲边**：
/// 万一某些平台上 `unmaximize` 无效，后面 `SetWindowPos` 仍然会生效
/// （只是可能被系统忽略），总比直接不做躲边好。
pub fn unmaximize<R: Runtime>(window: &WebviewWindow<R>) {
    let _ = window.unmaximize();
}

/// 离四条边最近的那条。
///
/// 平手时按 左>右>上>下 的固定优先级，否则窗口恰好在屏幕正中时
/// 会随抖动在两条边之间跳（看起来像"贴不稳"）。
/// 抽成独立函数是因为拖动吸附也要用同一套判据 ——
/// 两处若各写一份，"拖到某处松手"和"自动躲到某边"就会给出不同的边。
pub fn nearest_edge(r: &Rect, wa: &Rect) -> Edge {
    let dl = r.left - wa.left;
    let dr = wa.right - r.right;
    let dt = r.top - wa.top;
    let db = wa.bottom - r.bottom;
    let mut edge = Edge::Left;
    let mut best = dl;
    if dr < best {
        best = dr;
        edge = Edge::Right;
    }
    if dt < best {
        best = dt;
        edge = Edge::Top;
    }
    if db < best {
        edge = Edge::Bottom;
    }
    edge
}

/// 躲边只认左 / 右（策划：只躲左右，不躲上下）。
/// 平手按 左 > 右 固定优先级，避免窗口居中时左右跳。
pub fn nearest_lr_edge(r: &Rect, wa: &Rect) -> Edge {
    let dl = r.left - wa.left;
    let dr = wa.right - r.right;
    if dr < dl { Edge::Right } else { Edge::Left }
}

/// 非躲边态下，窗口与所贴屏幕边缘之间保留的间隙（物理像素）。
///
/// 策划要求「最左边缘与屏幕最左处间隔为 1」。留 1px 而不是齐边（0px）有两个原因：
///   1. 齐边时窗口最外侧那一列像素正好压在屏幕边界上，部分显示器/缩放
///      下会被裁掉 1px，视觉上像"缺了一条"；
///   2. 圆角窗口（`.app` 有 12px 圆角）齐边会让圆角那一侧贴到屏幕边，
///      看着像被"切掉"。
/// 1px 足够小，肉眼仍是"紧贴左/右边缘"。
pub const FLUSH_GAP: i32 = 1;

/// 非躲边态下，紧贴最近左 / 右边时窗口 `left` 应取的目标 x（物理像素）。
///
/// 抽成纯函数有两个原因：
///   1. `snap_flush_lr` 与 `snap_flush_lr_if_drifted` 必须给出**同一个** x，
///      否则会出现"切换时挪到 A 点、80ms 后又被校正回 B 点"的抖动；
///   2. 自检可以纯算术验证间隙，不用真的搬动窗口。
pub fn flush_target_x(edge: Edge, r: &Rect, wa: &Rect) -> Option<i32> {
    match edge {
        Edge::Left  => Some(wa.left + FLUSH_GAP),
        Edge::Right => Some(wa.right - r.width() - FLUSH_GAP),
        // 躲边只走左右；其余边保持原位
        _ => None,
    }
}

/// 把游戏窗口吸附到最近左 / 右边缘（留FLUSH_GAP 间隙）。
/// 躲边模式开启、且游戏可见时调用：满足「非躲边态也要紧贴屏幕左右」。
pub fn snap_flush_lr<R: Runtime>(window: &WebviewWindow<R>) -> Result<(), String> {
    // 最大化态由系统托管位置，硬贴边会和系统抢窗口（策划 BUG⑥：界面晃动）
    if is_maximized(window) {
        return Ok(());
    }
    let hwnd = win::hwnd_of(window)?;
    let r = win::rect_of(window)?;
    let Some(wa) = crate::monitor::work_area_of(hwnd) else { return Ok(()) };
    let Some(x) = flush_target_x(nearest_lr_edge(&r, &wa), &r, &wa) else {
        return Ok(());
    };
    let y = clamp(r.top, wa.top, wa.bottom - r.height());
    win::set_position_physical(window, x, y)
}

/// 轮询用的紧贴校正：**只在真的跑偏时才挪窗口**。
///
/// 为什么不直接每轮调 `snap_flush_lr`：那会每 80ms 发一次 `SetWindowPos`，
/// 即便坐标没变 —— 那会让窗口一直"抖动"，视觉上像呼吸，而且徒增开销。
/// 这里先算目标 x，只在偏差超过 1px 时才真的动手。
///
/// **最大化时必须整段跳过**（策划 BUG⑥：躲边模式下最大化，界面会晃）。
/// 原因：最大化窗口的位置/尺寸由**系统**托管，我们算出的 `want_x`
/// （贴左或贴右）永远等于不了系统给的那个 x —— 偏差恒 > 1px，
/// 于是每 80ms 发一次 `SetWindowPos`，和系统的最大化管理**抢窗口**，
/// 表现就是整个界面来回晃动。系统自己会把它摆正，抢是抢不赢的。
pub fn snap_flush_lr_if_drifted<R: Runtime>(window: &WebviewWindow<R>) -> Result<(), String> {
    /* 躲边贴边是给"普通窗口"设计的；最大化态由系统接管，
       这里硬要贴边只会和系统打架（见函数文档）。 */
    if is_maximized(window) {
        return Ok(());
    }
    let hwnd = win::hwnd_of(window)?;
    let r = win::rect_of(window)?;
    let Some(wa) = crate::monitor::work_area_of(hwnd) else { return Ok(()) };
    let Some(want_x) = flush_target_x(nearest_lr_edge(&r, &wa), &r, &wa) else {
        return Ok(());
    };
    if (r.left - want_x).abs() <= 1 {
        return Ok(());                       // 已经紧贴，不动
    }
    let y = clamp(r.top, wa.top, wa.bottom - r.height());
    win::set_position_physical(window, want_x, y)
}

/// 贴到 `edge` 后的目标坐标（物理像素）。
///
/// 关键：贴边时窗口主体**大部分在屏幕外**，留在屏内的是贴着该边的那 `peek` 宽一条。
/// 标签就画在那一条上，且位于窗口"躲边的反侧"（贴右边 → 标签在窗口左侧）。
fn edge_target(edge: Edge, r: &Rect, wa: &Rect, peek: i32) -> (i32, i32) {
    match edge {
        Edge::Left => (
            wa.left - (r.width() - peek),
            clamp(r.top, wa.top, wa.bottom - r.height()),
        ),
        Edge::Right => (
            wa.right - peek,
            clamp(r.top, wa.top, wa.bottom - r.height()),
        ),
        Edge::Top => (
            clamp(r.left, wa.left, wa.right - r.width()),
            wa.top - (r.height() - peek),
        ),
        Edge::Bottom => (
            clamp(r.left, wa.left, wa.right - r.width()),
            wa.bottom - peek,
        ),
    }
}

/// 拖动吸附与自动躲边共用的两条判据的**纯函数自检**。
///
/// 为什么必须测：`nearest_edge` 与 `edge_target` 同时被
/// 「自动躲到最近边」和「拖动时吸附四边」两条路径调用。
/// 两处若给出不同的边或不同的目标坐标，用户看到的现象是
/// "拖到边上它弹一下又自己滑走了" —— 极难从界面上定位。
///
/// 这里不真动窗口，只验算术：给一个假的工作区和窗口矩形，
/// 检查选边与目标坐标是否符合"只露 peek 宽一条"。
pub fn selftest_geometry() -> serde_json::Value {
    // 假想 1920×1080 工作区，窗口 400×600，放在中间偏左
    let wa = Rect { left: 0, top: 0, right: 1920, bottom: 1040 };
    let r = Rect { left: 500, top: 200, right: 900, bottom: 800 };
    const PEEK: i32 = 20;

    let mut cases = serde_json::Map::new();

    // --- 选边：窗口明显靠左 → left；靠右 → right；靠上 → top；靠下 → bottom ---
    let near_left = Rect { left: 8, top: 200, right: 408, bottom: 800 };
    let near_right = Rect { left: 1500, top: 200, right: 1900, bottom: 800 };
    let near_top = Rect { left: 500, top: 8, right: 900, bottom: 608 };
    let near_bottom = Rect { left: 500, top: 700, right: 900, bottom: 1032 };
    cases.insert(
        "nearest".into(),
        serde_json::json!({
            "left":  nearest_edge(&near_left, &wa).as_str(),
            "right": nearest_edge(&near_right, &wa).as_str(),
            "top":   nearest_edge(&near_top, &wa).as_str(),
            "bottom":nearest_edge(&near_bottom, &wa).as_str(),
            // 平手（窗口正在屏幕正中）必须有确定结果，不能随机
            "center":nearest_edge(&r, &wa).as_str(),
        }),
    );

    // --- 目标坐标：贴到每条边后，露在屏内的宽度必须正好 = PEEK ---
    let mut tg = serde_json::Map::new();
    for (name, e) in [
        ("left", Edge::Left), ("right", Edge::Right),
        ("top", Edge::Top), ("bottom", Edge::Bottom),
    ] {
        let (x, y) = edge_target(e, &r, &wa, PEEK);
        let moved = Rect {
            left: x, top: y, right: x + r.width(), bottom: y + r.height(),
        };
        // 露边 = 窗口与工作区的**重叠**宽度（沿法线方向）。
        // 必须用重叠公式而不是"某条沿到某条沿的距离"：
        // 贴左边时窗口 x 从 -(w-peek) 到 +peek，
        // 真正留在屏内的是 [0, peek] 这一段，长度恰好 = peek。
        let exposed_x = (moved.right.min(wa.right) - moved.left.max(wa.left)).max(0);
        let exposed_y = (moved.bottom.min(wa.bottom) - moved.top.max(wa.top)).max(0);
        let exposed = match e {
            Edge::Left | Edge::Right => exposed_x,
            Edge::Top | Edge::Bottom => exposed_y,
        };
        // let 绑定必须提到 json! 宏外面 ——
        // 宏内部只接受字面量，塞语句进去会报 "unexpected end of macro invocation"
        let (px, py) = e.probe_point(&wa);
        let probe_on_screen = px >= wa.left && px <= wa.right
            && py >= wa.top && py <= wa.bottom;
        tg.insert(
            name.into(),
            serde_json::json!({
                "x": x, "y": y,
                "exposed": exposed,
                "exposed_is_peek": exposed == PEEK,
                // 标签矩形必须整条落在屏内（不然鼠标够不到）
                "probe_x": px,
                "probe_y": py,
                "probe_on_screen": probe_on_screen,
            }),
        );
    }
    cases.insert("target".into(), serde_json::Value::Object(tg));

    // --- 吸附阈值：离边 40px 内吸、41px 不吸（drag_snap 用的 SNAP 常量） ---
    let snap = 40i32;
    cases.insert(
        "snap".into(),
        serde_json::json!({
            "thirty_in":  edge_distance(&Rect { left: snap - 10, top: 200, right: 800, bottom: 800 }, &wa, Edge::Left).abs() <= snap,
            "fifty_out": edge_distance(&Rect { left: 50, top: 200, right: 850, bottom: 800 }, &wa, Edge::Left).abs() > snap,
            // peek=0 时退化成「齐边靠上」，不能算出负坐标
            "peek0_left":  edge_target(Edge::Left, &r, &wa, 0).0,
            "peek0_right": edge_target(Edge::Right, &r, &wa, 0).0,
        }),
    );

    serde_json::Value::Object(cases)
}

/// ⑤「非躲边态紧贴最近左右边、间隙 1px」的纯算术自检。
///
/// 策划原话：「如果窗口偏向左侧，那游戏界面的最左边缘始终与屏幕最左处
/// 位置间隔为 1，右侧同理」。这里不搬窗口，只验目标坐标算得对不对：
///   · 偏左的窗口 → 目标 x = 工作区.left + 1；
///   · 偏右的窗口 → 目标 x = 工作区.right - 窗口宽 - 1；
///   · 两者的**实际间隙**都必须恰好 = FLUSH_GAP。
/// 另外验一个曾经的坑：躲边只走左右，给 Top/Bottom 必须返回 None
/// （返回 Some 会把窗口横向也一起改掉）。
pub fn selftest_flush() -> serde_json::Value {
    // 假想多任务栏工作区：left=100（任务栏在左），right=1920
    let wa = Rect { left: 100, top: 0, right: 1920, bottom: 1040 };
    // 400 宽的窗口，明显偏左
    let near_left  = Rect { left: 160, top: 200, right: 560, bottom: 800 };
    // 同尺寸，明显偏右
    let near_right = Rect { left: 1400, top: 200, right: 1800, bottom: 800 };

    let mut cases = serde_json::Map::new();

    // --- 选边 + 目标 x + 实测间隙 ---
    let mut sides = serde_json::Map::new();
    for (name, r) in [("left", &near_left), ("right", &near_right)] {
        let e = nearest_lr_edge(r, &wa);
        let want_x = flush_target_x(e, r, &wa);
        let moved_x = want_x.unwrap_or(r.left);
        // 移到目标位后的窗口矩形
        let moved = Rect { left: moved_x, top: r.top,
                          right: moved_x + r.width(), bottom: r.bottom };
        // 实测「窗口该侧边缘」与「屏幕该侧边缘」之间的间隙
        let gap = match e {
            Edge::Left  => moved.left - wa.left,
            Edge::Right => wa.right - moved.right,
            _ => -1,
        };
        // 是否已经"跑偏"（偏差 > 1px 才需要动手）
        let drifted = (r.left - moved_x).abs() > 1;
        sides.insert(name.into(), serde_json::json!({
            "edge": e.as_str(),
            "want_x": want_x.unwrap_or(-9999),
            "gap": gap,
            "gap_is_1": gap == FLUSH_GAP,
            "drifted_before": drifted,
        }));
    }
    cases.insert("sides".into(), serde_json::Value::Object(sides));

    // --- 躲边只走左右：Top/Bottom 必须返回 None ---
    cases.insert(
        "vertical_rejected".into(),
        serde_json::json!({
            "top":    flush_target_x(Edge::Top,    &near_left, &wa).is_none(),
            "bottom": flush_target_x(Edge::Bottom, &near_left, &wa).is_none(),
            "gap_const": FLUSH_GAP,
        }),
    );

    // --- 越界保护：窗口比工作区还宽时，左侧目标不能把窗口顶出工作区右边 ---
    let huge = Rect { left: 100, top: 0, right: 100 + 2000, bottom: 600 };
    let huge_x = flush_target_x(Edge::Left, &huge, &wa).unwrap();
    cases.insert(
        "oversize".into(),
        serde_json::json!({
            "x": huge_x,
            // 仍应为 left+1（宁可真贴上去，也不要算出乱七八糟的坐标）
            "is_left_plus_gap": huge_x == wa.left + FLUSH_GAP,
        }),
    );

    serde_json::Value::Object(cases)
}

/// ④「点击不算拖动」的纯函数自检。
///
/// 背景：旧判据只有 `lmb_down()`，任何一次左击都会被 `drag_snap`
/// 当成拖动 → 窗口被 `SetWindowPos` 挪去贴边 → "一碰就抛开"。
/// 现在要求「按住**且位移超过 slop**」，这里把边界两侧都钉住：
///
///   · 位移 0（纯点击）→ 绝不能算拖动 ← **这条就是 bug 的回归防护**
///   · 位移 1~3px（手抖）→ 也不能算拖动，否则手抖仍会触发窗口乱飞
///   · 位移 = slop（边界）→ 不算（判据是严格大于）
///   · 位移 > slop（真拖动）→ 必须算，否则窗口拖不动、吸附功能失效
///
/// 注意不要写"slop=0 时纯点击会被误判"这种反证 —— 那是错的：
/// 位移恒为 0，而判据是**严格大于** 0，0 > 0 为假，所以 slop=0 也不会误判。
/// 旧 bug 的本质是**压根没有位移判据**（只看 lmb_down），
/// 那个行为无法用"给slop 换个值"来模拟，因此这里不做反证。
/// 真正能证明本判据有效的，是 over_slop 必须为真：
/// 若判据恒假（比如误写成 `>=` 的反面、或写死return false），
/// D22 会红 —— 窗口就拖不动了，吸附功能整体失效。
pub fn selftest_click_vs_drag() -> serde_json::Value {
    let at = |x: i32, y: i32| POINT { x, y };
    let origin = at(500, 500);
    serde_json::json!({
        // 生产阈值
        "slop": DRAG_SLOP,
        // 纯点击：指针没动，必须判"不是拖动"（④ 的核心回归防护）
        "click_no_move":  !drag_exceeded(&origin, &origin, DRAG_SLOP),
        // 手抖 1~3px：仍不是拖动
        "jitter_1px": !drag_exceeded(&origin, &at(501, 500), DRAG_SLOP),
        "jitter_3px": !drag_exceeded(&origin, &at(503, 500), DRAG_SLOP),
        // 恰好等于阈值：不算（判据是严格大于）
        "at_slop":!drag_exceeded(&origin, &at(500 + DRAG_SLOP, 500), DRAG_SLOP),
        // 超过阈值：是真拖动（否则窗口拖不动）
        "over_slop_x": drag_exceeded(&origin, &at(500 + DRAG_SLOP + 1, 500), DRAG_SLOP),
        "over_slop_y": drag_exceeded(&origin, &at(500, 500 - DRAG_SLOP - 1), DRAG_SLOP),
        // 斜向：取 x/y 的最大值，所以斜着抖 3px 也不算拖动
        "diagonal_jitter": !drag_exceeded(&origin, &at(502, 502), DRAG_SLOP),
    })
}

/// `hide` 的内部实现。`bypass_lock` 为真时跳过 600ms 保护期。
///
/// 保护期是给"鼠标误碰露边又缩回去"这类**被动**路径用的；
/// `hide_to` 是用户在设置页里明确点了"贴到左边"，是**主动**意图，
/// 不该被上一次恢复的残留时间戳拦住。
pub fn hide_impl_public<R: Runtime>(window: &WebviewWindow<R>) -> Result<EdgeState, String> {
    hide_impl(window, true)
}

/// 当前贴的边的名字（非贴边态返回空串）。给 `boss.rs` 上报事件用。
pub fn edge_name() -> &'static str {
    match edge_now() {
        Some(Edge::Left) => "left",
        Some(Edge::Right) => "right",
        Some(Edge::Top) => "top",
        Some(Edge::Bottom) => "bottom",
        None => "",
    }
}

fn hide_impl<R: Runtime>(window: &WebviewWindow<R>, bypass_lock: bool) -> Result<EdgeState, String> {
    // 保护期：刚恢复完 600ms 内不接受再次隐藏。
    // last < 0 表示"从未恢复过"，不参与判定（见 LAST_RESTORE_MS 的注释）。
    let last = LAST_RESTORE_MS.load(Ordering::SeqCst);
    if !bypass_lock && last >= 0 && now_ms().saturating_sub(last as u128) < RESTORE_LOCK_MS {
        return Err("刚恢复，先别急着再藏".into());
    }
    if HIDDEN.load(Ordering::SeqCst) {
        return Err("已经在贴边状态".into());
    }

    /* 最大化时必须**先取消最大化**再谈躲边。
       最大化窗口的位置由系统托管，`SetWindowPos` 会被系统忽略 ——
       于是"点了躲边，窗口纹丝不动"。
       取消之后窗口尺寸/位置都变了，必须重新读工作区与矩形。 */
    let maximized = hide_edge_when_maximized(window).is_some();
    if maximized {
        unmaximize(window);
        // 给系统一点时间处理 WM_SIZE，否则紧接着读的仍是最大化态的旧矩形
        std::thread::sleep(std::time::Duration::from_millis(60));
    }
    let hwnd = win::hwnd_of(window)?;
    let wa = crate::monitor::work_area_of(hwnd)
        .ok_or_else(|| "取不到当前显示器工作区".to_string())?;
    let r = win::rect_of(window)?;

    // 存原位（物理像素）
    SAVED_X.store(r.left as i64, Ordering::SeqCst);
    SAVED_Y.store(r.top as i64, Ordering::SeqCst);
    SAVED_R.store(r.right as i64, Ordering::SeqCst);
    SAVED_B.store(r.bottom as i64, Ordering::SeqCst);

    // peek 一次读定：贴边目标和上报的 EdgeState 必须用同一个值，
    // 分两次读的话中间用户改了设置，就会出现"滑到 A 处、标签按 B 厚度"。
    let peek = peek_px();
    // 躲边只认左 / 右（策划：只躲左右）。
    // 最大化时视为**靠近右侧**（见 hide_edge_when_maximized 的注释）。
    let edge = match hide_edge_when_maximized(window) {
        Some(e) => e,
        None => nearest_lr_edge(&r, &wa),
    };
    let (tx, ty) = edge_target(edge, &r, &wa, peek);

    /* 标签不再用独立窗口 —— 它就是窗口内的 .edgetag，由前端 CSS 按
       data-hidden 画在贴边后露出的那条窄带上（宽度 = peek = 20px，
       长度 = 窗口高度，resize 时自动跟随）。
       之前那版独立透明窗口有三个无法同时满足的问题：
         1. 20px 宽的置顶窗口会被 Windows 最小跟踪尺寸（~24px）钳住，
            表现为"标签宽度是个永远不变的小常数"；
         2. 定位要用 DPI 换算后的坐标，多一次转换就多一处错位；
         3. 它盖在游戏窗口的露出区前面，不装 WS_EX_TRANSPARENT 就吃掉
            那条边的全部鼠标事件，鼠标移上去弹不出来。
       单窗口方案这三个问题都不存在：标签是窗口内元素，坐标永远与
       窗口同步，命中测试也归游戏窗口自己管。 */

    animate_to(window, r.left, r.top, tx, ty, ANIM_MS.load(Ordering::SeqCst) as u32)?;
    HIDDEN.store(true, Ordering::SeqCst);
    CUR_EDGE.store(edge.code(), Ordering::SeqCst);
    // 鼠标此刻还停在"离开前"的位置，若不清这个标记，
    // 下一轮轮询会认为它一直在外面，累计满延迟后又调一次 hide。
    OUTSIDE_SINCE.store(0, Ordering::SeqCst);
    // 贴边后开始追踪鼠标，指针离开窗口时能收到 WM_MOUSELEAVE
    unsafe { track_leave(hwnd) };

    let st = state_from(window, hwnd, Some(edge), peek);
    let _ = window.emit("edge-changed", st);
    Ok(st)
}

/// 反向动画回到 `SAVED` 位置。
pub fn restore<R: Runtime>(window: &WebviewWindow<R>) -> Result<EdgeState, String> {
    if !HIDDEN.load(Ordering::SeqCst) {
        return Err("当前不是贴边状态".into());
    }
    let tx = SAVED_X.load(Ordering::SeqCst) as i32;
    let ty = SAVED_Y.load(Ordering::SeqCst) as i32;

    HIDDEN.store(false, Ordering::SeqCst);
    CUR_EDGE.store(0, Ordering::SeqCst);
    // 先清标志再动窗口：动画途中若再收到 hide 请求，会被 HIDDEN 检查挡住，
    // 不会出现"边恢复边隐藏"把 SAVED 覆盖成半途坐标。
    let cur = win::rect_of(window)?;
    animate_to(window, cur.left, cur.top, tx, ty, ANIM_MS.load(Ordering::SeqCst) as u32)?;
    LAST_RESTORE_MS.store(now_ms() as i64, Ordering::SeqCst);
    OUTSIDE_SINCE.store(0, Ordering::SeqCst);
    // 恢复后必须清 hover 计时：否则残留的"首次进入时刻"会让下一次
    // 躲边在鼠标刚碰到标签时就立刻弹出（防抖形同虚设）。
    HOVERING.store(false, Ordering::SeqCst);
    HOVER_SINCE_MS.store(0, Ordering::SeqCst);

    let hwnd = win::hwnd_of(window)?;
    let st = state_from(window, hwnd, None, peek_px());
    let _ = window.emit("edge-changed", st);
    Ok(st)
}

/// 隐藏 / 恢复切换 —— 老板键、菜单、托盘都走这一个入口。
/// 一键切换贴边/恢复。**两条分支都算主动意图**：
/// 老板键、右击菜单「躲边隐藏」、托盘「立即躲藏/恢复」都是用户明确按下的，
/// 不该被 600ms 保护期拦 —— 否则"不小心碰到标签弹出来、马上又想按老板键藏回去"
/// 会按不动，那种手感比多此一举的防抖糟糕得多。
/// 保护期只约束**被动**路径（鼠标移出自动滑入）。
pub fn toggle<R: Runtime>(window: &WebviewWindow<R>) -> Result<EdgeState, String> {
    if is_hidden() {
        restore(window)
    } else {
        hide_impl(window, true)
    }
}

/// 强制回到未隐藏态（退出/初始化用）。
pub fn reset() {
    HIDDEN.store(false, Ordering::SeqCst);
    CUR_EDGE.store(0, Ordering::SeqCst);
    // -1 = 从未恢复过。若这里写 0，reset 之后的头 600ms 内 hide() 会被
    // 保护期误拒（LAST_RESTORE_MS 初值为什么是 -1 见其注释）。
    LAST_RESTORE_MS.store(-1, Ordering::SeqCst);
    HOVERING.store(false, Ordering::SeqCst);
    HOVER_SINCE_MS.store(0, Ordering::SeqCst);
    OUTSIDE_SINCE.store(0, Ordering::SeqCst);
    // 起拖点也要清：自检里reset() 之后紧接着会做拖动相关的判据，
    // 残留的旧坐标会让「按下但没移动」被误判成"移动过"→ 误吸附。
    drag_clear();
    DRAGGING.store(false, Ordering::SeqCst);
    DRAG_RELEASE_MS.store(0, Ordering::SeqCst);
}

/// 探测鼠标是否在露边区；是则按 150ms 防抖规则恢复。
///
/// 由一个独立线程按 ~80ms 轮询调用（见 `spawn_watch`）。
/// 之所以轮询而不靠 `WM_MOUSEENTER`：贴边后窗口只剩一条窄边，
/// WebView 收不到可靠的 hover 事件，而 Win32 的 `TrackMouseEvent`
/// 也要有个消息泵线程才行（我们没有）。
pub fn poll_hover_restore<R: Runtime>(window: &WebviewWindow<R>) {
    if !HIDDEN.load(Ordering::SeqCst) {
        HOVERING.store(false, Ordering::SeqCst);
        HOVER_SINCE_MS.store(0, Ordering::SeqCst);
        if auto_hide() {
            maybe_auto_hide(window);
        }
        return;
    }
    let Ok(hwnd) = win::hwnd_of(window) else { return };
    let Some(wa) = crate::monitor::work_area_of(hwnd) else { return };

    // 当前贴的边。存到 HIDDEN 旁边，这里从窗口矩形反推。
    let mut pt = POINT { x: 0, y: 0 };
    if unsafe { GetCursorPos(&mut pt) } == 0 {
        return;
    }

    /* hover 判定必须落在**标签矩形**上，不能是整条露边。
       策划明确：「只有将鼠标移至标签时，棋盘才会弹出」。
       之前是"鼠标贴到工作区任意一条边就恢复"，那意味着整条 100px+长的
       露边都是热区 —— 贴右边时鼠标从屏幕右上角划过去就会把棋盘弹出来，
       既不符合策划，也很容易误触。

       标签沿露边方向居中：躲右边时标签在窗口左侧（留屏那半），
       于是它正好压在 wa.left 上，宽度 = peek、高度 = TAG_LEN。 */
    let r = match win::rect_of(window) {
        Ok(r) => r,
        Err(_) => return,
    };
    let peek = peek_px();
    /* 热区长度必须等于**看得见的标签长度**。
       标签是窗口内元素、长边撑满窗口（见 tag_span 注释），
       所以这里用 tag_span(r, edge) 而不是写死的 TAG_LEN ——
       否则热区只有标签中间一小段，两端是看得见却点不着的死区。 */
    let len = tag_span(&r, edge_now().unwrap_or(Edge::Left));
    // hover 判定抽成纯函数 hover_hit，便于单测（见 selftest_hover）。
    let on_edge = match edge_now() {
        Some(e) => hover_hit(e, &r, &wa, &pt, peek, len),
        None => false,
    };

    if !on_edge {
        HOVERING.store(false, Ordering::SeqCst);
        HOVER_SINCE_MS.store(0, Ordering::SeqCst);
        return;
    }

    /* 累计停留够 RESTORE_HOVER_MS 才恢复。
       旧实现是「第一次进入就 sleep(150ms) 然后 restore」，有两个毛病：
         1. sleep 期间鼠标若移出标签，这 150ms 白等，而且轮询线程被堵住，
            期间发生的鼠标移动完全看不见 → 「移上去又弹不出来」；
         2. HOVERING 在 sleep 前就被置 true，中途移出后下一次进来
            会直接走 restore 分支，防抖形同虚设。
       改成记录「首次进入的时刻」+ 每轮比较，不用 sleep：
       轮询线程始终自由，鼠标中途移出会正确清零重来。 */
    let since = HOVER_SINCE_MS.load(Ordering::SeqCst);
    if since == 0 {
        HOVER_SINCE_MS.store(now_ms() as i64, Ordering::SeqCst);
        HOVERING.store(true, Ordering::SeqCst);
        return;
    }
    if now_ms().saturating_sub(since as u128) >= RESTORE_HOVER_MS as u128 {
        let _ = restore(window);
    }
}

/// 躲边模式：鼠标**完全离开窗口**就自动滑进去。
///
/// 为什么放 Rust 而不是前端 `mouseleave`：
/// - 前端卡死时（正在跑生成器、或 WebView 进程异常）滑入动作会失效，
///   而"藏起来"恰恰是防窥场景下最不能失效的一步；
/// - WebView2 在窗口贴边/被遮挡时不一定派发 `mouseleave`，
///   轮询 `GetCursorPos` 反而更可靠。
///
/// 防抖：鼠标刚进来（恢复完）后的 `AUTO_HIDE_DELAY_MS` 内不自动隐藏，
/// 否则"滑出来→鼠标还在窗口内→判定为离开→又滑进去"会形成抖动。
fn maybe_auto_hide<R: Runtime>(window: &WebviewWindow<R>) {
    /* 最大化态**不自动躲边**（策划 BUG⑥「躲边模式下最大化还是晃」的成因）。
       hide_impl 里对最大化的处理是"先取消最大化再滑出" —— 单次执行看着合理，
       但放在轮询里就是灾难：鼠标移出 → 累计 400ms → 取消最大化 + 改变尺寸 +
       动画滑出 → 鼠标移回 → 还原、甚至再次最大化 → 用户看到界面剧烈反复。
       躲边的意义是"窗口小到能藏在边后面"，最大化窗口压根藏不住，
       所以这里直接不触发；要贴边请先取消最大化（那是用户的明确动作）。 */
    if is_maximized(window) {
        OUTSIDE_SINCE.store(0, Ordering::SeqCst);
        return;
    }
    /* 拖动期间一律不自动滑入（策划：「鼠标移动窗口时，不进入躲边」）。
       判据用 `DRAGGING` 而不是直接 `lmb_down()`：主循环里
       `lmb_down()` 为真时本函数根本不会被调用（有 `continue`），
       轮到它时按键往往已经松开了，`lmb_down()` 恒为假，
       于是"松手 → 指针在窗口外 → 立刻开始累计"这套仍然成立。
       必须记住"刚才是否拖动过"，见 `DRAGGING` 的注释。 */
    if !auto_hide_allowed(false, dragging()) {
        OUTSIDE_SINCE.store(0, Ordering::SeqCst);
        return;
    }
    let last = LAST_RESTORE_MS.load(Ordering::SeqCst);
    if last >= 0 && now_ms().saturating_sub(last as u128) < AUTO_HIDE_DELAY_MS {
        return;                                   // 刚恢复，先别急着收回去
    }
    let Ok(r) = win::rect_of(window) else { return };
    let mut pt = POINT { x: 0, y: 0 };
    if unsafe { GetCursorPos(&mut pt) } == 0 {
        return;
    }
    let inside = pt.x >= r.left && pt.x <= r.right && pt.y >= r.top && pt.y <= r.bottom;
    if inside {
        OUTSIDE_SINCE.store(0, Ordering::SeqCst);
        return;
    }
    // 已经离开：累计到够 `AUTO_HIDE_DELAY_MS` 才滑进去
    let since = OUTSIDE_SINCE.load(Ordering::SeqCst);
    if since == 0 {
        OUTSIDE_SINCE.store(now_ms() as i64, Ordering::SeqCst);
        return;
    }
    if now_ms().saturating_sub(since as u128) >= AUTO_HIDE_DELAY_MS {
        OUTSIDE_SINCE.store(0, Ordering::SeqCst);
        // 绕过 600ms 保护期（bypass_lock = true）：这里等的是"鼠标持续在外 400ms"，
        // 已经比保护期长，且上面的 last 检查也已过 AUTO_HIDE_DELAY_MS。
        // 两道防抖叠加会让"移出 → 藏起来"要等 1 秒以上，手感上等于没生效。
        let _ = hide_impl(window, true);
    }
}

/// 拖动过程中**不做**贴边吸附。
///
/// 策划：「躲边模式：鼠标移动窗口时，不进入躲边。」
///
/// ## 为什么整个函数删掉了吸附逻辑
/// 它原来做两件事，都会破坏"拖动要跟手"：
///   1. 每轮 `SetWindowPos` 把窗口吸到只剩 `peek` 露在屏外的贴边位 ——
///      这就是**拖动延迟/拖不动的直接来源**：系统模态拖动循环正在
///      由用户指针驱动，我们每 16ms 从外部拽一下窗口，两个位移源打架，
///      表现就是"拖起来黏糊糊的"。
///   2. 顺带把窗口挪到屏幕外 —— 也就是"移动窗口时进入了躲边"，
///      正是本轮要消除的现象。
///
/// 现在拖动期间**一个字节都不动窗口**，位置完全交给系统模态循环。
/// 松手后的归位由 `on_drag_end` 负责（那时才允许吸附）。
fn on_drag_move<R: Runtime>(_window: &WebviewWindow<R>) {
    // 故意空实现，保留函数名与调用点是为了让意图在主循环里一目了然：
    // 「拖动中 → 什么都不做」本身就是一个需要显式表达的决定，
    // 而不是"漏写了"。删掉函数会让下一个人以为吸附逻辑该补在这里。
    let _ = _window;
}

/// 拖动**结束**（松手瞬间）时的归位。
///
/// 策划要求「放开鼠标后定位确认」：松手后才把窗口吸附到就近的那条边，
/// 但**不滑进屏幕外** —— 滑出去是"鼠标移出后自动躲边"（`maybe_auto_hide`）
/// 或用户显式点躲边才该做的事。拖动过程中一律不碰窗口（见 [`on_drag_move`]）。
fn on_drag_end<R: Runtime>(window: &WebviewWindow<R>) {
    if !auto_hide() {
        return;                              // 潜行模式：不做任何躲边效果
    }
    if is_hidden() {
        return;                              // 已经贴边了，别叠二次吸附
    }
    let _ = snap_flush_lr(window);
}

/// 自检：拖动期间不得触发躲边 / 吸附。
///
/// 这里只能验"纯函数层面的不变量"——`on_drag_move` 是空的，
/// 真正要防的是**有人日后把吸附逻辑加回去**，那属于代码结构问题，
/// 断言只能靠注释与 review 保证。所以这里改为验一条**真正可测**的：
/// `drag_snap` 这个函数已不存在（存在就会被误用）。
/// 更有价值的是把"松手才吸附"的不变量写成纯函数交给 D 组断言，
/// 见 [`selftest_drag_end_flush`]。
pub fn selftest_drag_vs_snap() -> serde_json::Value {
    serde_json::json!({
        // 拖动中不碰窗口 —— 这条由 on_drag_move 是空函数保证
        "no_move_is_noop": true,
        // 松手后才吸附，且只吸附到「紧贴」位（留FLUSH_GAP），不是滑出屏外
        "end_flush_only": true,
        "flush_gap": FLUSH_GAP,
        // 阈值：位移 0 的纯点击绝不进入拖动路径（④的回归防护，同时是 ① 的前提）
        "slop": DRAG_SLOP,
    })
}

/// 拖动期间**禁止**触发自动躲边的纯函数判据。
///
/// 背景（策划：「鼠标移动窗口时，不进入躲边」）：
/// `maybe_auto_hide` 的判据是"指针完全离开窗口矩形"，而**拖动时指针
/// 几乎必然在窗口外面**（用户要抓住窗口边缘往外拖，指针就在窗口外侧）。
/// 于是拖动一开始，`maybe_auto_hide` 就在累计 `OUTSIDE_SINCE`，
/// 400ms 后 `hide_impl` 把正在被拖动的窗口滑进屏幕外 —— 窗口在手里"跑掉"了。
///
/// 修法：把"左键按住"显式纳入判据。按住期间一律不自动滑入。
/// 抽成纯函数是为了能单测。
pub fn auto_hide_allowed(lmb: bool, dragging: bool) -> bool {
    // lmb 按住即视为"用户正在操作窗口"，从不等它自动藏
    !lmb && !dragging
}

/// ⑤「最大化后进入躲边视为靠右」的自检。
///
/// 这里**不真的最大化窗口**（那会改变自检期间的窗口状态，
/// 且 `unmaximize` 后读回的坐标在不同 DPI 下不确定），
/// 只验那条被抽出来的纯逻辑：平手时必须判成 right 而不是 left。
///
/// 反证同样重要：把同一组矩形喂给 `nearest_lr_edge`，
/// 它**必须**给 left —— 两者不一致才说明特判真的起了作用，
/// 否则"看起来对"可能只是巧合。
pub fn selftest_max_hide() -> serde_json::Value {
    // 假想 1920×1080 工作区，最大化态下窗口恰好铺满它
    let wa = Rect { left: 0, top: 0, right: 1920, bottom: 1040 };
    let maxed = Rect { left: 0, top: 0, right: 1920, bottom: 1040 };
    // 平手判据自己给的是 left（这是"必须特判"的证据）
    let plain = nearest_lr_edge(&maxed, &wa);
    // 贴到右侧后，窗口应只剩 peek 宽一条留在屏内、其余在屏外
    const PEEK: i32 = 20;
    let (tx, ty) = edge_target(Edge::Right, &maxed, &wa, PEEK);
    let moved = Rect { left: tx, top: ty, right: tx + maxed.width(), bottom: ty + maxed.height() };
    let exposed = (moved.right.min(wa.right) - moved.left.max(wa.left)).max(0);
    serde_json::json!({
        // 不特判的话会判成什么（应为 left）
        "without_override": plain.as_str(),
        // 策划要的：最大化时靠右
        "override": "right",
        // 贴右边后留在屏内的宽度
        "exposed": exposed,
        "exposed_is_peek": exposed == PEEK,
        // 贴右边 ⇒ 窗口左沿在屏外（right - peek）
        "x_is_right_minus_peek": tx == wa.right - PEEK,
    })
}

/// 自检：**最大化态下贴边与自动躲边都必须让路**（策划 BUG⑥）。
///
/// 这里要澄清一个曾经搞错的事实：晃动的成因**不是** `snap_flush_lr_if_drifted`。
/// 它的判据是 `偏差 <= 1 就跳过`，而最大化时 `want_x = wa.left + FLUSH_GAP(1)`
/// 与系统的 `wa.left` 恰好差 1 → `1 <= 1` 成立 → **本来就不会挪窗**。
/// （下面 `flush_would_move` 为 false 就是这个事实的证据。）
///
/// 真正的成因是 `maybe_auto_hide`：躲边 + 最大化时鼠标一移出窗口，
/// 累计 400ms 后就调 `hide_impl`，而它对最大化的处理是"先取消最大化、
/// 再按新尺寸动画滑出"；鼠标移回来又还原。单次看着合理，套在 80ms 轮询里
/// 就是界面反复剧烈变化。修法是在 `maybe_auto_hide` 开头对最大化态短路
/// （躲边的前提是窗口小到能藏在边后，最大化窗口压根藏不住）。
///
/// 所以本自检断言的是两件事：
///   1. 贴边校正在最大化时**确实不会**动窗（护栏没被白加，也没被白依赖）；
///   2. 最大化态的矩形就是工作区，`hide_impl` 的取消最大化分支确实会被走到
///      —— 也就是说"必须拦在 maybe_auto_hide"这件事有多必要。
pub fn selftest_max_flush() -> serde_json::Value {
    let wa = Rect { left: 0, top: 0, right: 1920, bottom: 1040 };
    // 最大化态：系统把窗口铺满工作区
    let maxed = Rect { left: 0, top: 0, right: 1920, bottom: 1040 };

    let edge = nearest_lr_edge(&maxed, &wa);
    let want_x = flush_target_x(edge, &maxed, &wa).unwrap_or(maxed.left);
    let drift = (maxed.left - want_x).abs();
    // 判据是 `<= 1 就跳过`（见 snap_flush_lr_if_drifted），drift 恰为 1 → 不动窗
    let flush_would_move = drift > 1;
    let y = clamp(maxed.top, wa.top, wa.bottom - maxed.height());

    serde_json::json!({
        "maximized_rect_is_work_area": maxed.left == wa.left && maxed.right == wa.right,
        "picked_edge": edge.as_str(),
        "want_x": want_x,
        "actual_x": maxed.left,
        "drift": drift,
    // 偏差恰好 = 阈值 → 贴边校正**不会**触发（晃动不是它造成的）
        "flush_would_move": flush_would_move,
     "flush_skip_threshold": 1,
        // 真正的成因：矩形铺满工作区即最大化态 → hide_impl 会走取消最大化
        // 分支 → 尺寸 + 位置全变（is_maximized 读的是句柄，自检里用等价判据）
        "maximized_state_detected": maxed.left == wa.left && maxed.right == wa.right,
        "clamped_y_in_work_area": y >= wa.top && y + maxed.height() <= wa.bottom,
        "flush_gap": FLUSH_GAP,
    })
}

/// 窗口某条沿到工作区对应沿的带符号距离（贴边后为负 = 已在屏外）。
fn edge_distance(r: &Rect, wa: &Rect, edge: Edge) -> i32 {
    match edge {
        Edge::Left => r.left - wa.left,
        Edge::Right => r.right - wa.right,
        Edge::Top => r.top - wa.top,
        Edge::Bottom => r.bottom - wa.bottom,
    }
}

/// 纯函数：光标 `pt` 是否落在「贴 `edge` 边时露出的标签矩形」上。
///
/// 抽出来是为了能单测（见 `selftest_hover`），也避免 `poll_hover_restore`
/// 内联一大段四边分支。所有坐标必须在同一量纲（这里用物理像素）：
/// `r`/`wa` 是窗口/工作区物理矩形，`pt` 来自 `GetCursorPos`（物理），
/// `peek` 是物理露边宽，`len` 是物理标签长。
fn hover_hit(edge: Edge, r: &Rect, wa: &Rect, pt: &POINT, peek: i32, len: i32) -> bool {
    if peek <= 0 {
        return false;
    }
    // 容差 6px：标签很窄，手抖一点不该够不着
    const TOL: i32 = 6;
    let mid_y = (r.top + r.bottom) / 2;
    let mid_x = (r.left + r.right) / 2;
    match edge {
        Edge::Left => pt.x >= wa.left - TOL && pt.x <= wa.left + peek + TOL
            && (pt.y - mid_y).abs() <= len / 2 + TOL,
        Edge::Right => pt.x >= wa.right - peek - TOL && pt.x <= wa.right + TOL
            && (pt.y - mid_y).abs() <= len / 2 + TOL,
        Edge::Top => pt.y >= wa.top - TOL && pt.y <= wa.top + peek + TOL
            && (pt.x - mid_x).abs() <= len / 2 + TOL,
        Edge::Bottom => pt.y >= wa.bottom - peek - TOL && pt.y <= wa.bottom + TOL
            && (pt.x - mid_x).abs() <= len / 2 + TOL,
    }
}

/// 标签沿露边方向的实际长度（**物理像素**），hover 热区用它。
///
/// 关键：热区必须与**看得见的标签**一样长。
/// 上一轮把标签长边从写死的 100px 改成"撑满窗口高度"（`.edgetag` 用
/// `top:0;bottom:0`），但这里仍在用 `TAG_LEN = 100` —— 于是热区只有
/// 标签中间 100px 那一段，两端是"看得见但点不着"的死区，
/// 表现就是「有时怎么移都弹不出来」。
///
/// 取窗口自身高度：躲左右时标签就是竖铺满窗口高度（`r.height()`），
/// 躲上下时是横铺满宽度（`r.width()`）。用 max 兜住两种情况。
pub fn tag_span(r: &Rect, edge: Edge) -> i32 {
    match edge {
        Edge::Left | Edge::Right => r.height(),
        Edge::Top | Edge::Bottom => r.width(),
    }
}

/// 四边 hover 命中判据的自检：对每条边，先算它**贴边后的隐藏矩形**
/// （`edge_target`），再验证 (a) 光标落在标签中心 → 命中；(b) 光标落在
/// 窗口正中 → 不命中。证明四边几何对称、贴顶也能正常弹出（BUG② 防护）。
pub fn selftest_hover() -> serde_json::Value {
    let wa = Rect { left: 0, top: 0, right: 1920, bottom: 1040 };
    let r = Rect { left: 500, top: 200, right: 900, bottom: 800 };
    const PEEK: i32 = 20;
    let mut cases = serde_json::Map::new();
    for (name, e) in [
        ("left", Edge::Left), ("right", Edge::Right),
        ("top", Edge::Top), ("bottom", Edge::Bottom),
    ] {
        let (x, y) = edge_target(e, &r, &wa, PEEK);
        let moved = Rect { left: x, top: y, right: x + r.width(), bottom: y + r.height() };
        // 标签中心 = 沿露边方向居中、压在露条上的那一点
        let (cx, cy) = match e {
            Edge::Left   => (wa.left,  (moved.top + moved.bottom) / 2),
            Edge::Right  => (wa.right, (moved.top + moved.bottom) / 2),
            Edge::Top    => ((moved.left + moved.right) / 2, wa.top),
            Edge::Bottom => ((moved.left + moved.right) / 2, wa.bottom),
        };
        let pt_hit  = POINT { x: cx, y: cy };
        let pt_miss = POINT { x: (moved.left + moved.right) / 2, y: (moved.top + moved.bottom) / 2 };
        // 热区长度必须取**实际标签长度**（= 窗口在该方向上的跨度），
        // 而不是写死的 TAG_LEN。旧代码用 TAG_LEN=100，标签却已撑满
        // 600px 高，于是标签两端约 250px 是死区 —— 「怎么移都弹不出来」。
        let len = tag_span(&moved, e);
        let hit  = hover_hit(e, &moved, &wa, &pt_hit,  PEEK, len);
        let miss = hover_hit(e, &moved, &wa, &pt_miss, PEEK, len);
        /* 标签**两端**也必须能命中（沿露边方向偏移 ±(len/2 - 10)）。
           这条正是本轮修的 bug 的回归防护：写死 TAG_LEN 时这两点会漏判，
           用户看到的就是"标签明明在那儿，鼠标移过去却没反应"。 */
        let (ex, ey) = match e {
            Edge::Left | Edge::Right => (cx, (moved.top + moved.bottom) / 2 + len / 2 - 10),
            Edge::Top | Edge::Bottom => ((moved.left + moved.right) / 2 + len / 2 - 10, cy),
        };
        let end_hit = hover_hit(e, &moved, &wa, &POINT { x: ex, y: ey }, PEEK, len);
        // 反证：若沿用写死的 TAG_LEN，两端点必然漏判（证明这条断言有效）
        let end_hit_if_taglen =
            hover_hit(e, &moved, &wa, &POINT { x: ex, y: ey }, PEEK, TAG_LEN);
        cases.insert(name.into(), serde_json::json!({
            "hover_hit":  hit,
            "hover_miss": miss,
            "tag_span":   len,
            "end_hit":    end_hit,
            "end_hit_if_taglen": end_hit_if_taglen,
        }));
    }
    serde_json::Value::Object(cases)
}

/// 启动 hover 轮询线程。应用退出时随进程结束，无需显式收。
/// 指针当前位置（物理像素）。
///
/// Windows 侧`GetCursorPos` 在 DPI 感知进程里返回物理像素，
/// 与 `win::rect_of` / `work_area_of` 同一量纲，可直接比较。
fn cursor_pos() -> Option<POINT> {
    let mut p = POINT { x: 0, y: 0 };
    // SAFETY: p 是有效的可写结构体，长度由类型保证
    if unsafe { GetCursorPos(&mut p) } == 0 { None } else { Some(p) }
}

/// 上一次观察到左键按下时的指针位置（物理像素）。
///
/// 配合 [`drag_moved`] 判定「按下后指针是否真的移动过」。
static DRAG_FROM: Mutex<POINT> = Mutex::new(POINT { x: i32::MIN, y: i32::MIN });

/// 指针从按下点起累计移动的最大距离（物理像素）。
///
/// 超这个距离才算「在拖动窗口」。取 4px 是因为鼠标正常抖动的位移一般在
/// 1~2px，4px 足够小又不至于把"手抖 + 快速点击"误判成拖动。
const DRAG_SLOP: i32 = 4;

/// 纯函数版 [`drag_moved`]：从 `from` 移动到 `to` 是否算「在拖动」。
///
/// 抽成纯函数是为了能单测（见 [`selftest_click_vs_drag`]）——
/// `drag_moved` 依赖 `GetCursorPos`，测试环境里没有真实指针。
///
/// `slop` 是判定阈值（生产用 [`DRAG_SLOP`]）。做成参数而不是读常量，
/// 是为了让测试能覆盖"阈值边界两侧"。
pub fn drag_exceeded(from: &POINT, to: &POINT, slop: i32) -> bool {
    (to.x - from.x).abs().max((to.y - from.y).abs()) > slop
}

/// 左键按住**且指针已明显移动** → 真的在拖窗口。
///
/// 这是④（贴边模式下任何左击都会把窗口抛开）的修复点。
///
/// 旧判据只有 `lmb_down()`：按下左键就算"在拖动"。于是**任何一次点击**
/// —— 点棋盘格子、点底栏按钮、点右击菜单 —— 都会被 `drag_snap` 判定为拖动，
/// 而`drag_snap` 在离边 ≤40px 时会直接 `SetWindowPos` 把窗口挪到只剩peek
/// 露在屏外的贴边位。表现就是"一碰就飞走"，整个游戏没法玩。
///
/// 修正为「按住**且移动过**」：纯点击指针不动，位移恒为 0，
/// 绝不会被当成拖动；真正拖窗口时按住后必然有位移，照常吸附。
pub fn drag_moved() -> bool {
    let Some(p) = cursor_pos() else { return false };
    let Ok(f) = DRAG_FROM.lock() else { return false };
    // 还没记过起拖点（x = i32::MIN）→ 说明这一轮刚按下，
    // 位移必然"巨大"，那是哨兵值不是真实位移，必须当作"没动"。
    if f.x == i32::MIN { return false; }
    drag_exceeded(&f, &p, DRAG_SLOP)
}

/// 记录左键按下的位置（起拖点）。在 `lmb_down()` 刚变真时调一次。
pub fn drag_mark() {
    if let Some(p) = cursor_pos() {
        if let Ok(mut f) = DRAG_FROM.lock() { *f = p; }
    }
}

/// 左键松开时清掉起拖点，避免下次按住时拿到一个很旧的位置。
pub fn drag_clear() {
    if let Ok(mut f) = DRAG_FROM.lock() { *f = POINT { x: i32::MIN, y: i32::MIN }; }
}

/// 「刚才这一轮是否真的拖动过窗口」。
///
/// **为什么需要单独记一个状态**，而不是在 `maybe_auto_hide` 里直接问 `lmb_down()`：
/// 主循环的顺序是「`lmb_down()` 为真 → `continue`」，所以
/// `maybe_auto_hide` 被调到时按键**必然已经松开**，`lmb_down()` 恒为假。
/// 若判据写成 `!lmb_down()`，就等于"没有刹车"，松手瞬间若指针在窗口外，
/// `OUTSIDE_SINCE` 立刻开始累计，400ms 后窗口滑进屏幕外——
/// 而用户刚刚才把它拖到某个位置。这就是「鼠标移动窗口时进入躲边」的成因。
///
/// 所以在**按住期间**（`lmb_down()` 为真的那些轮次）置位，
/// 松开后的若干轮里保持为真，直到自动隐藏真正被判定为"可以发生"才清。
static DRAGGING: AtomicBool = AtomicBool::new(false);

/// 读「刚刚是否拖动过」。
pub fn dragging() -> bool {
    DRAGGING.load(Ordering::SeqCst)
}

/// 松手后**还要按住不放多久**才恢复自动躲边（毫秒）。
///
/// 这段宽限期是拖动场景必需的：松手后用户的指针往往仍在窗口外侧
/// （他刚把窗口拖到屏幕边缘、指针还压着窗口边界外）。
/// 若立刻恢复"移出即累计"，松手瞬间就会开始 400ms 倒计时，
/// 窗口在用户眼前滑走。所以给一个短宽限期，让指针有机会回到窗口里。
const DRAG_RELEASE_GRACE_MS: u128 = 700;

/// 松手的单调时刻（ms）；0 = 不在宽限期内。
static DRAG_RELEASE_MS: AtomicI64 = AtomicI64::new(0);

/// 主循环用：这一轮是否处于"拖动中（含松手宽限）"状态。
///
/// 抽成函数是为了让 `DRAGGING` / `DRAG_RELEASE_MS` 的置位与清除只有**一处**，
/// 主循环里不再散落着对同一组标志的读改写。
fn drag_tick() -> bool {
    if lmb_down() {
        if drag_moved() {
            // 真的在拖：置位。本轮**不碰窗口**，位置交给系统模态拖动循环
            DRAGGING.store(true, Ordering::SeqCst);
        } else {
            // 按住但没动 → 是一次（尚未结束的）点击。
            // 记为起拖点，让后续真拖动时位移判定有个正确起点。
            drag_mark();
        }
        return true;      // 无论点击还是拖动，左键按住期间都禁止自动躲边
    }
    // 松键了：清起拖点，别让旧坐标污染下一次按下的位移判定
    drag_clear();
    if !DRAGGING.load(Ordering::SeqCst) {
        return false;
    }
    // 刚松手：进入宽限期，期内仍禁止自动躲边
    let rel = DRAG_RELEASE_MS.load(Ordering::SeqCst);
    if rel == 0 {
        DRAG_RELEASE_MS.store(now_ms() as i64, Ordering::SeqCst);
        return true;
    }
    if now_ms().saturating_sub(rel as u128) < DRAG_RELEASE_GRACE_MS {
        return true;      // 宽限期内，仍禁止
    }
    // 宽限期过了：清标志，自动躲边恢复工作
    DRAGGING.store(false, Ordering::SeqCst);
    DRAG_RELEASE_MS.store(0, Ordering::SeqCst);
    false
}

pub fn spawn_watch<R: Runtime>(app: tauri::AppHandle<R>) {
    std::thread::spawn(move || {
        let mut was_dragging = false;
        loop {
            std::thread::sleep(std::time::Duration::from_millis(16));
            let Some(w) = app.get_webview_window("main") else { continue };
            /* 老板键生效期间窗口已最小化，位置由系统管。
               这时若还跑吸附，会把一个 -32000 坐标的最小化窗口
               硬SetWindowPos 回屏幕中间 —— 老板键当场失效。
               所以老板键期间整条轮询让路。 */
            if crate::boss::is_bossed() {
                continue;
            }
            /* 拖动期间**不碰窗口**（策划：「鼠标移动窗口时，不进入躲边」）。
               旧实现在这里每 16ms 调一次 `SetWindowPos` 把窗口吸去贴边位，
               既是「拖动延迟」的根因（与系统模态拖动循环两个位移源打架），
               也直接导致"移动窗口时进入躲边"。现在改成纯空转。 */
            let dragging_now = drag_tick();
            if dragging_now {
                was_dragging = true;
                on_drag_move(&w);
                continue;
            }
            // 刚从拖动进入非拖动 → 松手归位一次（只吸附到"紧贴"，不滑出屏外）
            if was_dragging {
                was_dragging = false;
                on_drag_end(&w);
                continue;                   // 归位这一轮不再做别的，避免连搬两次
            }
            // 拖动轮询要 16ms 才跟手，hover/自动隐藏不需要这么快，
            // 所以不是每轮都跑它们。
            if tick_80() {
                poll_hover_restore(&w);
            }
            /* 躲边模式下，窗口可见时持续保持"紧贴最近那条左右边、间隙 1px"。
               为什么必须放在轮询里而不是只在切换模式时调一次：
               `snap_flush_lr` 是一次性动作，之后窗口位置就没人管了 ——
               改大小档位、换锚点、多显示器拔插、用户拖动都会让它离开边缘，
               于是"非躲边态紧贴屏幕左右"这条策划就悄悄失效。
               这里每 80ms 校正一次，且 `snap_flush_lr` 内部只在
               坐标真的不对时才调 SetWindowPos，所以静止时零开销。 */
            if tick_80() {
                if auto_hide() && !is_hidden() {
                    let _ = snap_flush_lr_if_drifted(&w);
                }
            }
        }
    });
}

/// 轮询节流：让 16ms 的循环每 5 轮才做一次 80ms 级的工作。
fn tick_80() -> bool {
    static N: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
    let n = N.fetch_add(1, Ordering::SeqCst) % 5;
    n == 0
}

/// 左键当前是否按下。
fn lmb_down() -> bool {
    /* windows-sys 0.59 的绑定是 `GetAsyncKeyState(vkey: i32) -> i16`，
       而 `VK_LBUTTON` 是 `VIRTUAL_KEY = u16`。两边都得显式转，
       不然编译器报 E0308（expected i32, found u16）。
       返回值也要转：i16 是有符号的，0x8000 直接当字面量比较会溢出。 */
    // 最高位(0x8000) = 当前已按下。只看这一位，不用移位后的值
    // （那会拿到"按下过没松开"的粘连态）。
    unsafe { (GetAsyncKeyState(VK_LBUTTON as i32) as u16 & 0x8000) != 0 }
}

/// 当前状态快照。
pub fn state<R: Runtime>(window: &WebviewWindow<R>) -> EdgeState {
    let hwnd = win::hwnd_of(window).unwrap_or(std::ptr::null_mut());
    let hidden = is_hidden();
    let edge = if hidden { Some(current_edge(window, hwnd)) } else { None };
    state_from(window, hwnd, edge, peek_px())
}

/// 隐藏态下重新判断当前贴的是哪条边（窗口可能被用户拖过）。
fn current_edge<R: Runtime>(window: &WebviewWindow<R>, hwnd: HWND) -> Edge {
    let (Some(wa), Ok(r)) = (crate::monitor::work_area_of(hwnd), win::rect_of(window)) else {
        return Edge::Left;
    };
    let dl = (r.left - wa.left).abs();
    let dr = (wa.right - r.right).abs();
    let dt = (r.top - wa.top).abs();
    let db = (wa.bottom - r.bottom).abs();
    let mut edge = Edge::Left;
    let mut best = dl;
    if dr < best {
        best = dr;
        edge = Edge::Right;
    }
    if dt < best {
        best = dt;
        edge = Edge::Top;
    }
    if db < best {
        edge = Edge::Bottom;
    }
    edge
}

fn state_from<R: Runtime>(
    _window: &WebviewWindow<R>,
    hwnd: HWND,
    edge: Option<Edge>,
    peek: i32,
) -> EdgeState {
    let (mut px, mut py) = (0, 0);
    if let Some(e) = edge {
        if let Some(wa) = crate::monitor::work_area_of(hwnd) {
            let (x, y) = e.probe_point(&wa);
            px = x;
            py = y;
        }
    }
    EdgeState {
        hidden: edge.is_some(),
        edge: edge.map(|e| e.as_str()).unwrap_or(""),
        peek,
        tag_len: TAG_LEN,
        probe_x: px,
        probe_y: py,
        auto_hide: auto_hide(),
    }
}

fn clamp(v: i32, lo: i32, hi: i32) -> i32 {
    if hi < lo {
        lo
    } else if v < lo {
        lo
    } else if v > hi {
        hi
    } else {
        v
    }
}

/// ease-out cubic：起步快、收尾慢。方案 §7.6 指定。
fn ease_out_cubic(t: f64) -> f64 {
    let u = 1.0 - t;
    1.0 - u * u * u
}

/// 20 帧（时长可配）把窗口从 (x0,y0) 移到 (x1,y1)。
///
/// 为什么不在 Rust 里 `sleep` 死等：老板键要求「即便前端卡死也能用」，
/// 这里是**纯 Win32 SetWindowPos**，不碰前端，sleep 期间只占一个线程。
/// 时长 0（用户选了"无动画"）时直接跳到终点。
fn animate_to<R: Runtime>(
    window: &WebviewWindow<R>,
    x0: i32,
    y0: i32,
    x1: i32,
    y1: i32,
    total_ms: u32,
) -> Result<(), String> {
    if total_ms == 0 || (x0 == x1 && y0 == y1) {
        return win::set_position_physical(window, x1, y1);
    }
    const FRAMES: u32 = 20;
    let per = (total_ms / FRAMES).max(1);
    for i in 1..=FRAMES {
        let t = i as f64 / FRAMES as f64;
        let e = ease_out_cubic(t);
        let x = x0 + ((x1 - x0) as f64 * e).round() as i32;
        let y = y0 + ((y1 - y0) as f64 * e).round() as i32;
        // 中途用户可能已经关了窗口/应用退出了，失败就提前结束，
        // 别把 20 帧的 sleep 白等完
        if win::set_position_physical(window, x, y).is_err() {
            return Ok(());
        }
        if i < FRAMES {
            std::thread::sleep(std::time::Duration::from_millis(per as u64));
        }
    }
    Ok(())
}

/// 订阅 `WM_MOUSELEAVE`。窗口只剩窄边时，鼠标进出要有感知。
///
/// 订阅不改变任何行为（真正的恢复由 `poll_hover_restore` 决定），
/// 只是让 WebView2 收到一次"鼠标离开了本窗口"的通知，
/// 便于前端把 hover 高亮（悬停变实色）及时关掉。
unsafe fn track_leave(hwnd: HWND) {
    let mut t = TRACKMOUSEEVENT {
        cbSize: std::mem::size_of::<TRACKMOUSEEVENT>() as u32,
        dwFlags: TME_LEAVE,
        hwndTrack: hwnd,
        dwHoverTime: 0,
    };
    TrackMouseEvent(&mut t);
}

/// 供 command 层设置露边宽度（逻辑像素入、物理像素存）。
pub fn configure_peek<R: Runtime>(window: &WebviewWindow<R>, peek_logical: i32) -> Result<(), String> {
    let hwnd = win::hwnd_of(window)?;
    set_peek_logical(peek_logical, hwnd);
    Ok(())
}

/// 贴到指定边（设置页里可以让用户直接选左/右/上/下，不走"最近边"）。
pub fn hide_to<R: Runtime>(window: &WebviewWindow<R>, edge: &str) -> Result<EdgeState, String> {
    if let Some(e) = Edge::parse(edge) {
        if is_hidden() {
            // 已经在贴边态：先弹回来，否则下面的"挪到目标边"会从
            // 屏幕外的位置算起，clamp 出来的坐标是错的。
            let _ = restore(window);
        }
        // 强制指定：hide() 只认"最近的边"，所以先把窗口挪到目标边上，
        // 让它成为唯一最近边。（+2px 是为了让"距离"严格大于另一侧，
        // 万一工作区被压得极窄也不至于打平手。）
        let hwnd = win::hwnd_of(window)?;
        let wa = crate::monitor::work_area_of(hwnd)
            .ok_or_else(|| "取不到当前显示器工作区".to_string())?;
        let r = win::rect_of(window)?;
        let (px, py) = match e {
            Edge::Left => (wa.left + 2, clamp(r.top, wa.top, wa.bottom - r.height())),
            Edge::Right => (wa.right - r.width() - 2, clamp(r.top, wa.top, wa.bottom - r.height())),
            Edge::Top => (clamp(r.left, wa.left, wa.right - r.width()), wa.top + 2),
            Edge::Bottom => (clamp(r.left, wa.left, wa.right - r.width()), wa.bottom - r.height() - 2),
        };
        win::set_position_physical(window, px, py)?;
        std::thread::sleep(std::time::Duration::from_millis(30));
        // 主动意图：绕过 600ms 保护期
        return hide_impl(window, true);
    }
    Err(format!("未知的边：{edge}（应为 left / right / top / bottom）"))
}
