//! 【老板键】全局热键（方案 §7.7）。
//!
//! ## 为什么单独开线程
//! 方案明确要求「**不经过 JS**，即便前端卡死也能用」。
//! `RegisterHotKey(NULL, ...)` 绑定到**线程**而非窗口（hwnd 传 NULL），
//! 消息只能被注册它的那个线程取到，所以必须有自己的消息泵。
//!
//! ## 三级降级（方案 §7.7）
//! 1. 首选 `Ctrl+Alt+S`（Sneak）
//! 2. 被占用 → 试 `Ctrl+Alt+Q`
//! 3. 还被占用 → 试 `Ctrl+Shift+S`
//! 4. 全失败 → 返回 `occupied` 状态，前端退化为"窗口聚焦时的 keydown 监听"，
//!    并在状态栏明示热键被占用（不能静默失效 —— 老板键失效等于防窥失效）。
//!
//! ## 退出清理
//! 线程阻塞在 `GetMessageW`。`shutdown()` 用
//! `PostThreadMessageW(tid, WM_QUIT, ...)` 把它叫醒，醒来后
//! `UnregisterHotKey`，保证不残留系统级热键占用（这是最常见的
//! "关了程序 Ctrl+Alt+S 还被占"的原因）。

use std::sync::atomic::{AtomicBool, AtomicI32, Ordering};

// 注意：这里原来 import 了 `Manager`，只为 `app.get_webview_window("main")`。
// 老板键的窗口动作整体搬到了 `boss.rs`，本模块现在只管收发组合键，
// 不再直接取窗口 —— `Manager` 也就不需要了。
use tauri::{AppHandle, Emitter, Runtime};
use windows_sys::Win32::{
    // WPARAM / LPARAM 是**类型别名**（usize / isize），不是元组结构体 ——
    // 写成 WPARAM(0) 会报 "not found in this scope"
    Foundation::{LPARAM, WPARAM},
    System::Threading::GetCurrentThreadId,
    UI::Input::KeyboardAndMouse::{
        RegisterHotKey, UnregisterHotKey, MOD_ALT, MOD_CONTROL, MOD_NOREPEAT, MOD_SHIFT, MOD_WIN,
        VK_Q, VK_S,
    },
    UI::WindowsAndMessaging::{
        DispatchMessageW, GetMessageW, PeekMessageW, PostThreadMessageW, TranslateMessage, MSG,
        PM_NOREMOVE, WM_HOTKEY, WM_QUIT,
    },
};

/// 热键 id。传 NULL hwnd 时系统按线程消费 id，1 就够（线程只有一个热键）。
const HOTKEY_ID: i32 = 1;

/// 线程是否已启动。
static RUNNING: AtomicBool = AtomicBool::new(false);
/// 线程 id，供 `shutdown()` 投递 WM_QUIT。
static TID: AtomicI32 = AtomicI32::new(0);
/// 实际生效的组合（降级后的结果），前端要显示"当前是哪个键"。
static ACTIVE: std::sync::Mutex<Option<String>> = std::sync::Mutex::new(None);
/// 用户请求的组合，原样回显（不归一化），便于前端对照。
static REQUESTED: std::sync::Mutex<Option<String>> = std::sync::Mutex::new(None);
/// 候选表**全部**被占用，一个都没注册上 —— 前端据此退化为窗口内监听。
/// （"降级到候选表里的另一个"不是这个标志，那是 `status()` 按
/// active != requested 现算的，别存两份真相。）
static OCCUPIED: AtomicBool = AtomicBool::new(false);
/// `shutdown()` 已请求退出但消息泵线程还没记下自己的 tid 时置位，
/// 由新线程在进入 `GetMessageW` **之前**自查，避免它永远阻塞在那儿。
static QUIT_REQ: AtomicBool = AtomicBool::new(false);

/// 候选组合，按优先级。`MOD_NOREPEAT` 防长按时反复触发。
///
/// 候选表为什么必须有**若干个**：全局热键是**独占**系统资源，
/// 任何别的程序（输入法、显卡控制面板、录屏、杀软）先注册了
/// `Ctrl+Alt+S`，`RegisterHotKey` 就直接失败返回 0。
/// 国内 Windows 上`Ctrl+Alt+S` 是重灾区（QQ/微信截图、各类输入法都抢）。
/// 之前只有 3 个候选，且前两个都是 Ctrl+Alt 系 —— 一旦被占，
/// 就只剩 `Ctrl+Shift+S` 这一个独苗，被占就只能彻底失效（老板键直接失灵）。
///
/// 这次补进来的两个 F 键组合是刻意选的：`Ctrl+Alt+F9/F12` 几乎无人抢占
/// （功能键在日常软件里很少被设成全局热键），放前面当主力；
/// 字母组合留作最后手段。**注册是按顺序试的，第一个成功的就是 active。**
const CANDIDATES: [(&str, u32, u32); 6] = [
    ("Ctrl+Alt+F9", MOD_CONTROL | MOD_ALT | MOD_NOREPEAT, 0x78),
    ("Ctrl+Alt+F12", MOD_CONTROL | MOD_ALT | MOD_NOREPEAT, 0x7B),
    ("Ctrl+Alt+S", MOD_CONTROL | MOD_ALT | MOD_NOREPEAT, VK_S as u32),
    ("Ctrl+Shift+F9", MOD_CONTROL | MOD_SHIFT | MOD_NOREPEAT, 0x78),
    ("Ctrl+Alt+Q", MOD_CONTROL | MOD_ALT | MOD_NOREPEAT, VK_Q as u32),
    ("Ctrl+Shift+S", MOD_CONTROL | MOD_SHIFT | MOD_NOREPEAT, VK_S as u32),
];

/// 注册结果（对应 command 的返回类型，前端要区分成功/被占用）。
#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HotkeyStatus {
    /// 实际生效的组合；全失败时为空串
    pub active: String,
    /// 用户请求的组合
    pub requested: String,
    /// 实际生效的不是用户请求的那个（被占用后降级了），或彻底失败
    pub fallback: bool,
    /// 全部候选都被占用时为真 —— 前端在状态栏提示
    pub occupied: bool,
    /// 热键消息泵线程是否活着
    pub running: bool,
}

pub fn status() -> HotkeyStatus {
    let active = ACTIVE.lock().ok().and_then(|g| g.clone()).unwrap_or_default();
    let requested = REQUESTED.lock().ok().and_then(|g| g.clone()).unwrap_or_default();
    let occupied = OCCUPIED.load(Ordering::SeqCst);
    // "降级"的准确含义：用户要的键没生效。要么彻底没注册上（occupied），
    // 要么注册上了候选表里的另一个（active != requested）。
    // 只看 active 非空就报"未降级"是错的 —— 那会把"换了键"说成"按你设置的来了"。
    let degraded = !active.is_empty() && !requested.is_empty() && active != requested;
    HotkeyStatus {
        fallback: occupied || degraded,
        occupied,
        active,
        requested,
        running: RUNNING.load(Ordering::SeqCst),
    }
}

/// 把 "Ctrl+Alt+S" / "Ctrl+Alt+F9" 这样的文本解析成 (mods, vk)。认不出来返回 None。
///
/// 支持：
/// - 修饰键 `Ctrl` / `Alt` / `Shift` / `Win`（可任意组合，大小写不敏感）
/// - 主键：单个字母 A-Z、单个数字 0-9、`F1`~`F24`、`Num0`~`Num9`（小键盘）
///
/// **为什么必须支持 F 键**：设置页的录制控件（前端 `keyOf()`）明确允许 F1~F24，
/// 用户按下 F9 会被存成 `Ctrl+Alt+F9`。如果这里解析不了，界面显示"已保存 Ctrl+Alt+F9"，
/// 实际注册的却是候选表里的 `Ctrl+Shift+S` —— 一个静默失效的老板键。
/// F 键的虚拟码是连续区间 0x70(F1)~0x87(F24)，小键盘数字是 0x60~0x69，
/// 都是常量推算，不需要一张完整映射表。
///
/// 仍然**不支持符号键**（`/`、`;` 等）——那才需要完整映射表，与其半支持不如
/// 明确拒绝并回落到默认组合。
pub fn parse_combo(s: &str) -> Option<(u32, u32)> {
    let mut mods: u32 = 0;
    let mut vk: Option<u32> = None;
    for part in s.split(['+', '-']) {
        let p = part.trim();
        if p.is_empty() {
            continue;
        }
        let low = p.to_ascii_lowercase();
        match low.as_str() {
            "ctrl" | "control" => mods |= MOD_CONTROL,
            "alt" | "menu" => mods |= MOD_ALT,
            "shift" => mods |= MOD_SHIFT,
            "win" | "windows" | "meta" => mods |= MOD_WIN,
            _ => {
                if let Some(v) = key_token_vk(&low) {
                    // 出现第二个主键说明串是坏的（"Ctrl+A+B"），直接拒
                    if vk.is_some() {
                        return None;
                    }
                    vk = Some(v);
                } else {
                    return None;
                }
            }
        }
    }
    // 必须有至少一个修饰键，否则会抢占普通输入（"S" 会和输入法打架）
    if mods == 0 || vk.is_none() {
        return None;
    }
    mods |= MOD_NOREPEAT;
    Some((mods, vk.unwrap()))
}

/// 单个主键 token → 虚拟键码。识别不了返回 None。
fn key_token_vk(low: &str) -> Option<u32> {
    // F1~F24：VK_F1 = 0x70
    if let Some(rest) = low.strip_prefix('f') {
        if let Ok(n) = rest.parse::<u32>() {
            if (1..=24).contains(&n) {
                return Some(0x70 + n - 1);
            }
        }
        return None; // "F99" / "FOO" 之类，不猜
    }
    // 小键盘 0~9：VK_NUMPAD0 = 0x60。写 "Num5" / "Numpad5" 都认
    for pre in ["numpad", "num"] {
        if let Some(rest) = low.strip_prefix(pre) {
            if let Ok(n) = rest.parse::<u32>() {
                if (0..=9).contains(&n) {
                    return Some(0x60 + n);
                }
            }
            return None;
        }
    }
    // 单个字母 / 数字：ASCII 码即虚拟键码（A=0x41 与 VK_A 一致）
    let mut it = low.chars();
    match (it.next(), it.next()) {
        (Some(c), None) => {
            let u = c.to_ascii_uppercase();
            if u.is_ascii_alphanumeric() {
                Some(u as u32)
            } else {
                None
            }
        }
        _ => None, // 多字符主键（坏存档的产物）或空
    }
}

/// 把 mods/vk 反解成可读文本（存进 ACTIVE，供设置页显示）。
///
/// 必须是 `parse_combo` 的**逆运算**：`combo_text(parse_combo(s)) == s`
/// （模数顺序与大小写除外）。否则设置页会把 `Ctrl+Alt+F9` 显示成 `Ctrl+Alt+X`
/// —— F9 的虚拟码 0x78 直接当 ASCII 打出来就是这个。
pub(crate) fn combo_text(mods: u32, vk: u32) -> String {
    let mut s = String::new();
    if mods & MOD_CONTROL != 0 {
        s.push_str("Ctrl+");
    }
    if mods & MOD_ALT != 0 {
        s.push_str("Alt+");
    }
    if mods & MOD_WIN != 0 {
        s.push_str("Win+");
    }
    if mods & MOD_SHIFT != 0 {
        s.push_str("Shift+");
    }
    // F1~F24 → 0x70~0x87
    if (0x70..=0x87).contains(&vk) {
        s.push_str(&format!("F{}", vk - 0x70 + 1));
        return s;
    }
    // 小键盘 0~9 → 0x60~0x69
    if (0x60..=0x69).contains(&vk) {
        s.push_str(&format!("Num{}", vk - 0x60));
        return s;
    }
    // 其余按 ASCII 字符；不可打印就退化成 0xNN，别 panic 也别输出乱码
    if (0x20..0x7F).contains(&vk) {
        s.push(char::from(vk as u8));
    } else {
        s.push_str(&format!("0x{:02X}", vk));
    }
    s
}

/// 注册（或更换）老板键。
///
/// 传入的 `combo` 解析不了、或注册失败时，会**按候选表逐个降级**，
/// 成功的那个立即生效；全失败则置 `OCCUPIED`，让前端退化为窗口内监听。
/// 注意 `status().fallback` 覆盖两种降级（换键 / 全占用），
/// 所以"注册成功但换了键"也会报 fallback=true —— 这是故意的，
/// 前端要据此提示用户"你设的键被占用，实际用的是另一个"。
pub fn register<R: Runtime>(app: &AppHandle<R>, combo: &str) -> HotkeyStatus {
    shutdown();
    // 锁中毒就当没锁：老板键注册失败不该让整个应用崩掉
    if let Ok(mut g) = ACTIVE.lock() {
        *g = None;
    }
    if let Ok(mut g) = REQUESTED.lock() {
        *g = Some(combo.to_string());
    }
    OCCUPIED.store(false, Ordering::SeqCst);
    // 上一轮 shutdown() 留下的退出请求会吃掉新线程，必须在起线程前清掉
    QUIT_REQ.store(false, Ordering::SeqCst);

    // 用户指定的组合排最前，解析失败就把候选表整轮试一遍。
    // name 用 combo_text 反解（而不是 combo 原文），保证 ACTIVE 里存的是
    // "这个 mods/vk 组合的标准写法" —— 否则 "ctrl+alt+s" 和 "Ctrl+Alt+S"
    // 会被当成两个不同的键，降级判定和前端显示都会跟着错。
    let mut tries: Vec<(String, u32, u32)> = Vec::new();
    if let Some((m, v)) = parse_combo(combo) {
        tries.push((combo_text(m, v), m, v));
    }
    for (name, m, v) in CANDIDATES {
        if !tries.iter().any(|(_, mm, vv)| *mm == m && *vv == v) {
            tries.push((name.to_string(), m, v));
        }
    }

    for (name, mods, vk) in &tries {
        // 注册与收消息**必须同一个线程**，spawn_pump 内部同步等它回话
        if spawn_pump(app.clone(), name.clone(), *mods, *vk) {
            if let Ok(mut g) = ACTIVE.lock() {
                *g = Some(name.clone());
            }
            // 降级与否由 status() 按 active != requested 现算，不在这里判断
            return status();
        }
    }

    // 全被占用
    OCCUPIED.store(true, Ordering::SeqCst);
    status()
}

/// 消息泵线程。
///
/// ## 为什么注册必须发生在这个线程里
/// `RegisterHotKey(NULL, id, …)` 把热键绑定到**调用它的那个线程**，
/// `WM_HOTKEY` 也投递到**那个线程**的消息队列；`UnregisterHotKey(NULL, id)`
/// 同理，只能由注册它的线程注销。
///
/// 之前的写法是在调用方（主线程）里注册、再另起线程跑 `GetMessageW`——
/// 于是：注册**成功**、`status()` 全绿，但 `WM_HOTKEY` 进了主线程队列，
/// 没有任何代码处理它 → **老板键按下去毫无反应**；
/// 而 pump 线程里那句 `UnregisterHotKey` 是跨线程调用，**静默失败**，
/// 系统热键一直被占着 → 换键/重注册必然失败（自检里
/// "注销后同一组合能重新注册"就是这么红的）。
///
/// 现在改成：注册、收消息、注销**三者同线程**，
/// 并用通道把注册结果同步回调用方，调用方据此判断该不该试下一个候选。
///
/// ## 线程消息队列的创建时机
/// `PostThreadMessageW` 投递给**尚未创建消息队列**的线程时消息会被直接丢弃，
/// 于是 `shutdown()` 的 `WM_QUIT` 会丢 → 线程永久阻塞在 `GetMessageW`。
/// 所以先 `PeekMessageW(..., PM_NOREMOVE)` 强制建队列，再对外公布 tid。
///
/// `GetMessageW` 返回 0 表示收到 WM_QUIT（返回 -1 是错误，同样要退出，
/// 否则线程会永久空转烧 CPU）。
fn spawn_pump<R: Runtime>(app: AppHandle<R>, combo: String, mods: u32, vk: u32) -> bool {
    let (tx, rx) = std::sync::mpsc::channel::<bool>();
    std::thread::spawn(move || {
        // GetCurrentThreadId 必须在线程内调 —— 在外面拿到的会是调用者的 tid
        let tid = unsafe { GetCurrentThreadId() } as i32;

        // 强制创建本线程的消息队列（见上文"线程消息队列的创建时机"）
        unsafe {
            let mut dummy: MSG = std::mem::zeroed();
            PeekMessageW(&mut dummy, std::ptr::null_mut(), 0, 0, PM_NOREMOVE);
        }
        TID.store(tid, Ordering::SeqCst);

        // 记 tid 之后再看有没有人已经要求退出。
        //
        // 这个自查是必须的：shutdown() 靠 TID 投递 WM_QUIT，若此刻 TID 还是 0
        // （线程刚 spawn、还没跑到上一行），那条 WM_QUIT 就丢了，线程会**永久**
        // 阻塞在 GetMessageW 上 —— 既不释放系统热键，也空占着一个线程。
        //
        // 顺序也不能反：先查 QUIT_REQ 再存 tid 的话，
        // "shutdown 刚置位、本线程才存 tid"这个窗口里 WM_QUIT 就会打空。
        if QUIT_REQ.load(Ordering::SeqCst) {
            clear_tid(tid);
            let _ = tx.send(false);
            return;
        }

        // 关键：注册必须在**本线程**（tid 已就绪，消息队列也已存在）
        let ok = unsafe { RegisterHotKey(std::ptr::null_mut(), HOTKEY_ID, mods, vk) } != 0;
        // 先置 RUNNING 再回话 —— 否则调用方拿到结果后立刻读 status()
        // 可能读到 RUNNING 还是旧的 false，自检会误判"线程没起来"
        if ok {
            RUNNING.store(true, Ordering::SeqCst);
        }
        let _ = tx.send(ok);
        if !ok {
            clear_tid(tid);
            return;
        }

        unsafe {
            let mut msg: MSG = std::mem::zeroed();
            loop {
                match GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0) {
                    0 => break,                                  // WM_QUIT
                    -1 => break,                                 // 出错，别空转
                    _ => {
                        if msg.message == WM_HOTKEY && msg.wParam as i32 == HOTKEY_ID {
                            // WM_HOTKEY：直接干，不经 JS
                            on_boss(&app, &combo);
                        }
                        TranslateMessage(&msg);
                        DispatchMessageW(&msg);
                    }
                }
            }
            // 与注册同线程 → 这次注销**真的会**释放系统占用
            UnregisterHotKey(std::ptr::null_mut(), HOTKEY_ID);
        }
        clear_tid(tid);
    });
    // 等注册结果；线程若在回话前就崩了也不能把调用方永久挂住
    rx.recv_timeout(std::time::Duration::from_millis(2000)).unwrap_or(false)
}

/// 只清自己那份：万一期间又起了一个新线程，别把它的 tid 抹掉。
fn clear_tid(tid: i32) {
    if TID.load(Ordering::SeqCst) == tid {
        TID.store(0, Ordering::SeqCst);
        RUNNING.store(false, Ordering::SeqCst);
    }
}

fn on_boss<R: Runtime>(app: &AppHandle<R>, combo: &str) {
    /* 老板键现在**不是**贴边切换，而是「藏进任务栏 / 从任务栏捞回」。
       真正的动作在 `boss::toggle` 里做（不经 IPC —— 老板键必须在前端
       卡死/被遮挡时也有效），事件只用来同步前端的认知。

       关键：payload 里必须带上切换**之后**的真值。
       前端收到后只更新自己的状态，绝不能再调一次 toggle ——
       那样会立刻把它切回去（等于老板键没生效）。 */
    if let Err(e) = crate::boss::toggle(app, combo) {
        let _ = app.emit("boss-key", serde_json::json!({ "combo": combo, "error": e }));
    }
}

/// 停掉当前热键线程。`register` 内部会先调它，所以可以安全重复调用。
pub fn shutdown() {
    // 先置退出请求：即使下面投递 WM_QUIT 时线程还没记下自己的 tid，
    // 它在 GetMessageW 之前也会自查到这个标志并自我了断。
    QUIT_REQ.store(true, Ordering::SeqCst);

    let tid = TID.load(Ordering::SeqCst);
    if tid != 0 {
        // 叫醒阻塞中的 GetMessageW，让它走到 UnregisterHotKey。
        //
        // 必须用 **PostThreadMessageW**（按线程 id 投递到线程消息队列），
        // 不能用 PostMessageW —— 后者第一个参数是**窗口句柄**，
        // 拿 tid 当句柄传等于往"句柄值恰好等于这个 tid 的窗口"发消息，
        // 自己的线程队列根本收不到。结果就是线程永远阻塞、热键永不释放。
        unsafe {
            // WPARAM / LPARAM 是 usize / isize 的类型别名，不是可调用的元组结构体
            PostThreadMessageW(tid as u32, WM_QUIT, 0 as WPARAM, 0 as LPARAM);
        }
    }
    // 给它一点时间完成注销，避免"刚换键时旧键还占着"
    for _ in 0..50 {
        if !RUNNING.load(Ordering::SeqCst) {
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(10));
    }
    // 兜底：线程还没跑完也不能让它继续占着系统热键和 tid
    TID.store(0, Ordering::SeqCst);
    RUNNING.store(false, Ordering::SeqCst);
    if let Ok(mut g) = ACTIVE.lock() {
        *g = None;
    }
    OCCUPIED.store(false, Ordering::SeqCst);
}

/// 窗口内降级监听用的判定：给前端一个函数，自己判断事件是否等于老板键。
/// 前端拿到的是 mods 位 + key，转成"Ctrl+Alt+S"这种文本去比。
///
/// 目前前端 `index.template.html` 的 `bossFallbackMatch()` 自己按位算了一遍
/// （省一次 IPC 往返），所以这个 Rust 版本暂时没有调用点，先留着：
/// 将来若要把判定也搬回后端，直接 `boss_match` 暴露成 command 即可。
#[allow(dead_code)]
pub fn combo_of_event(ctrl: bool, alt: bool, shift: bool, meta: bool, key: &str) -> Option<String> {
    let s = combo_text(
        (if ctrl { MOD_CONTROL } else { 0 })
            | (if alt { MOD_ALT } else { 0 })
            | (if shift { MOD_SHIFT } else { 0 })
            | (if meta { 0x0008 } else { 0 }),
        key.to_ascii_uppercase().chars().next()? as u32,
    );
    Some(s)
}
