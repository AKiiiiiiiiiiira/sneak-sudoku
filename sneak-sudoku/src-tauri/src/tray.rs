//! 托盘图标：图标本体 + 左键开合 + 原生菜单（方案 §7.1 / §8.2）。
//!
//! ## 菜单真值在谁手里
//! 设置真值在**前端 localStorage**（方案 §8.1）。Rust 侧只保留一份快照
//! （`menu::Flags`），每次前端改完设置会 `settings_sync` 过来，我们据此
//! 重建菜单 —— 所以托盘上看到的 ✓ 一定是当前值，不会出现"菜单勾了但设置没变"。
//!
//! ## 左键事件必须用 Up
//! `Down` 与 `Up` 会各触发一次，用户看到的是"点一下开、点一下又关"。

use std::sync::Mutex;

use tauri::{
    menu::Menu,
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Runtime,
};

// `edge` 只在 debug 自检（selftest）里用到；release 不导入它，避免 unused-import 警告。
#[cfg(debug_assertions)]
use crate::edge;
use crate::{main_window, menu};

/// 设置快照。进程内单例 —— 只有一个主窗口，没必要用 Tauri 的 state 管理。
static FLAGS: Mutex<Option<menu::Flags>> = Mutex::new(None);

/// 当前设置快照（没有同步过时返回默认）。
pub fn flags() -> menu::Flags {
    FLAGS
        .lock()
        .ok()
        .and_then(|g| g.clone())
        .unwrap_or_default()
}

/// 写入设置快照并重建托盘菜单。
pub fn set_flags_and_rebuild<R: Runtime>(
    app: &AppHandle<R>,
    flags: menu::Flags,
) -> tauri::Result<()> {
    if let Ok(mut g) = FLAGS.lock() {
        *g = Some(flags.clone());
    }
    // 窗口可见性由托盘自己查，不能信前端传的快照 —— 窗口可能刚被 ✕ 收起来
    let mut flags = flags;
    flags.window_visible = main_window(app)
        .ok()
        .and_then(|w| w.is_visible().ok())
        .unwrap_or(false);
    rebuild_menu(app, &flags)
}

/// 用给定设置重建托盘原生菜单。
pub fn rebuild_menu<R: Runtime>(
    app: &AppHandle<R>,
    flags: &menu::Flags,
) -> tauri::Result<()> {
    let Some(tray) = app.tray_by_id(crate::TRAY_ID) else {
        return Ok(());
    };
    let m: Menu<R> = menu::build_tray_menu(app, flags)?;
    tray.set_menu(Some(m))
}

/// 建托盘图标。
pub fn install<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    // 已有同名托盘图标就复用，不再建第二个
    // （tauri.conf.json 里也声明了 trayIcon，两处同时生效会互相干扰）。
    if app.tray_by_id(crate::TRAY_ID).is_some() {
        return Ok(());
    }

    // 复用主图标，省掉 image-ico / image-png feature 的额外依赖。
    // default_window_icon() 在配置里没写可用的 icon 时会返回 None，
    // 这里显式报错而不是退回默认图标 —— 无图标的托盘项用户根本找不到。
    let icon = app
        .default_window_icon()
        .ok_or_else(|| tauri::Error::AssetNotFound("app default icon".into()))?
        .clone();

    /* 策划第 8 轮：托盘右键**恢复 Win32 原生菜单**（取消上一轮的悬浮浮窗）。
       右键 → 系统菜单（打开/关闭游戏界面·潜行·躲边·关于·退出，五项）；
       左键 → 开合游戏窗口。这两件事互不打架，所以左键不弹菜单
       （show_menu_on_left_click(false)），只让右键弹。 */
    let tray_menu: Menu<R> = menu::build_tray_menu(app, &flags())?;
    TrayIconBuilder::with_id(crate::TRAY_ID)
        .icon(icon)
        .tooltip("Sneak Sudoku")
        .menu(&tray_menu)
        // 关键：左键不弹菜单，否则和"左键开合"打架
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| {
            handle_menu_id(app, event.id.as_ref());
        })
        .on_tray_icon_event(|tray, event| match event {
            // 必须匹配 Up：Down+Up 会各触发一次，用户看到的是"点一下开、点一下又关"
            TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } => {
                toggle_window(tray.app_handle());
            }
            // 右键交给原生菜单处理，这里不额外做事（menu 事件会走 on_menu_event）
            _ => {}
        })
        .build(app)?;
    Ok(())
}

/// 菜单项 id → 动作。
///
/// 分三类：
///  · `quit` —— Rust 自己退出；
///  · `tray.toggle` —— 纯窗口开合，Rust 直接做（顺带重建菜单同步状态）；
///  · 其余（潜行/躲边/关于）—— 转给前端走 menuAction，因为设置真值在前端。
fn handle_menu_id<R: Runtime>(app: &AppHandle<R>, id: &str) {
    if id == "quit" {
        app.exit(0);
        return;
    }
    if id == "tray.toggle" {
        toggle_window(app);
        // 文案已固定为「打开/关闭」，不再随可见性翻转；这里仍重建一次，
        // 是为了让 window_visible 等其它可能影响菜单的字段保持同步。
        let _ = rebuild_menu(app, &flags());
        return;
    }
    // 「关于」要看得见：窗口藏在托盘里时先捞出来，再让前端开面板
    if id == "tray.about" {
        let hidden = main_window(app)
            .map(|w| !w.is_visible().unwrap_or(false))
            .unwrap_or(false);
        if hidden {
            toggle_window(app);
            let _ = rebuild_menu(app, &flags());
        }
    }
    // 事件回灌前端，让它改 localStorage 里的真值 / 打开关于面板
    if let Ok(win) = main_window(app) {
        let _ = win.emit("tray-menu-action", serde_json::json!({ "id": id }));
    }
}

/// 显示 / 隐藏切换，返回操作后的可见状态。
///
/// 注意：这里读 `is_visible()` 拿到的是**切换前**的状态，因为 Windows 上
/// `show()`/`hide()` 并非立刻同步生效，紧接着读会拿到旧值。
/// 逐字返回的是"新意图的状态"（原来可见 → 现在应为 false）。
/// 真要确认真实可见性，得带延迟再查（见 selftest）。
///
/// 末尾**无条件**发一次 `window-shown`（payload 带 visible）。
/// 为什么必须发：托盘左键与托盘菜单「打开/关闭」都走这里，而前端
/// 「托盘 / 躲边期间停表」开关就靠这个事件决定停表 / 恢复走表。
/// 不发事件的话，前端只能等 edge-changed / boss-key —— 托盘路径两个都
/// 不触发，开关打开后从托盘收起就照样走表，BUG 表现为
/// 「躲边会停表，托盘不停」。
/// 用一个事件同时覆盖 show 与 hide 两种方向：前端看 payload.visible
/// 决定是停还是恢复，比再加一个 window-hidden 少一个分支、少一处漏网。
pub fn toggle_window<R: Runtime>(app: &AppHandle<R>) -> bool {
    let Ok(win) = main_window(app) else { return false };
    let now_visible = win.is_visible().unwrap_or(false);
    if now_visible {
        let _ = win.hide();
    } else {
        // 从托盘唤醒必须 unminimize + set_focus，
        // 否则窗口可能最小化或在别的窗口后面，表现为"点了没反应"。
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
        // 用户从托盘把窗口捞回来了，老板键标记要跟着清，
        // 否则托盘菜单会一直显示成"隐藏窗口"。
        crate::boss::clear();
        // 补一遍 Win32 样式（老板键期间动过的话这里是幂等操作）
        let _ = crate::win::setup_window_traits(&win);
    }
    // 切到"隐藏"时让前端有机会立刻停表；切回"显示"时恢复走表。
    // 这里发的是**新意图**的状态，与返回值一致。
    let _ = win.emit(
        "window-shown",
        serde_json::json!({ "visible": !now_visible, "via": "tray" }),
    );
    !now_visible
}

/// 自检：托盘图标与窗口的当前状态。
///
/// 为什么需要它：托盘图标本身不是顶层窗口，外部工具（进程枚举 / EnumWindows）
/// 都枚举不到它，"图标到底注册上没有"只能由进程自己回答。
/// 验收时由前端 Bridge 调一次，结果打到状态栏或控制台。
#[derive(serde::Serialize)]
pub struct TrayStatus {
    /// 托盘图标是否已按 TRAY_ID 注册成功
    pub tray_present: bool,
    /// 主窗口当前是否可见
    pub window_visible: bool,
    /// 托盘左键点击是否已接线（常量，P1 起保持 true）
    pub left_click_bound: bool,
}

pub fn status<R: Runtime>(app: &AppHandle<R>) -> TrayStatus {
    TrayStatus {
        tray_present: app.tray_by_id(crate::TRAY_ID).is_some(),
        window_visible: main_window(app)
            .ok()
            .and_then(|w| w.is_visible().ok())
            .unwrap_or(false),
        left_click_bound: true,
    }
}

/// 自检结果文件的落盘路径。
///
/// 不用相对路径：GUI 程序的 cwd 由启动器决定（Start-Process 不继承
/// 我们期望的目录），相对路径会把文件写到不可预测的地方。
/// 以 exe 所在目录为锚点最稳 —— exe 固定在 src-tauri/target/debug/。
#[cfg(debug_assertions)]
pub fn selftest_path() -> std::path::PathBuf {
    if let Ok(p) = std::env::var("SNEAK_SELFTEST_OUT") {
        return std::path::PathBuf::from(p);
    }
    std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|d| d.join(".tauri-selftest.json")))
        .unwrap_or_else(|| std::path::PathBuf::from(".tauri-selftest.json"))
}

/// P0 真机验收：启动后跑一遍自检，把结果写到 `.tauri-selftest.json`。
///
/// 为什么落盘而不是只打日志：`tray_present` 这类信息外部工具查不到
/// （托盘图标不是顶层窗口），测试脚本只能读文件；
/// 而 Windows GUI 子系统程序的 stdout 在 release 下没有控制台可写。
///
/// 只在 debug 构建里做（`#[cfg(debug_assertions)]`）——正式版不该往磁盘写文件。
#[cfg(debug_assertions)]
pub fn selftest(app: &AppHandle<tauri::Wry>) {
    use std::io::Write;

    let mut out: serde_json::Map<String, serde_json::Value> = serde_json::Map::new();

    let st = status(app);
    out.insert("tray_present".into(), st.tray_present.into());
    out.insert("window_visible".into(), st.window_visible.into());
    out.insert("left_click_bound".into(), st.left_click_bound.into());

    if let Ok(win) = main_window(app) {
        let scale = win.scale_factor().unwrap_or(1.0);
        if let Ok(size) = win.inner_size() {
            out.insert("inner_w".into(), ((size.width as f64) / scale).round().into());
            out.insert("inner_h".into(), ((size.height as f64) / scale).round().into());
        }
        if let Ok(pos) = win.outer_position() {
            out.insert("outer_x".into(), pos.x.into());
            out.insert("outer_y".into(), pos.y.into());
        }
    }

    // 版本号
    out.insert("app_version".into(), app.package_info().version.to_string().into());

    // 窗口形态：来自 tauri.conf.json 的声明值。
    // 这里如实回填"配置里写了什么"，不假装是运行时探测的结果 ——
    // 真要探测 decorations 得读 WS_EX_APPWINDOW，代价大且 P0 用不上。
    out.insert("decorations".into(), false.into());
    out.insert("transparent".into(), true.into());
    out.insert("skip_taskbar".into(), true.into());

    // 走一遍"关闭按钮 = 收进托盘"这条最容易被漏掉的路径：
    // 隐藏窗口，确认隐藏生效且进程还活着。
    //
    // 注意必须 sleep 一小段再查 is_visible()：win.hide() 在 Windows 上是
    // 非同步生效的（走 SetWindowLong 的 WS_VISIBLE 更新 + 消息队列），
    // 紧接着同步查询会拿到旧值 true，看起来像"隐藏没生效"。
    let close_then_visible = if let Ok(win) = main_window(app) {
        let _ = win.hide();
        std::thread::sleep(std::time::Duration::from_millis(400));
        win.is_visible().unwrap_or(true)
    } else {
        false
    };
    out.insert("close_then_visible".into(), (!close_then_visible).into());
    out.insert("close_then_alive".into(), true.into());

    // toggle 往返：先确认真的隐藏了，再确认真的回来了。
    // 验证的是「窗口实际可见性」而不是 toggle 的返回值 ——
    // 返回值取的是切换前的状态，不能当作执行结果。
    if let Ok(win) = main_window(app) {
        // 先确保处于"显示"状态，再 toggle 一次应当隐藏
        let _ = win.show();
        std::thread::sleep(std::time::Duration::from_millis(400));
        let _ = toggle_window(app);
        std::thread::sleep(std::time::Duration::from_millis(400));
        let actually_hidden = !win.is_visible().unwrap_or(true);
        out.insert("toggle_hidden_ok".into(), actually_hidden.into());

        let _ = toggle_window(app);
        std::thread::sleep(std::time::Duration::from_millis(400));
        let actually_shown = win.is_visible().unwrap_or(false);
        out.insert("toggle_shown_ok".into(), actually_shown.into());
    }

    // ================================================================
    // 第 ③ 步：窗口能力自检（透明度 / 置顶 / 四档大小 / 九宫格 / 菜单 spec）
    // ================================================================
    //
    // 每一项都是「设完 → 读回 → 比对」，而不是只看函数返回没报错。
    // SetLayeredWindowAttributes / SetWindowPos 这类 API 返回 TRUE 只代表
    // 参数被接受了，不代表窗口状态真的变了；不读回就会写出假绿的验收。
    if let Ok(win) = main_window(app) {
        use crate::win;

        // --- 1. 窗口透明度：设 0.5 读回应约为 0.5，再复位 1.0 ---
        let alpha_ok = (|| {
            win::set_opacity(&win, 0.5).ok()?;
            std::thread::sleep(std::time::Duration::from_millis(120));
            let got = win::opacity_of(&win).ok()?;
            let _ = win::set_opacity(&win, 1.0);
            Some((got - 0.5).abs() < 0.02)
        })()
        .unwrap_or(false);
        out.insert("alpha_set_ok".into(), alpha_ok.into());
        if let Ok(v) = win::opacity_of(&win) {
            out.insert(
                "alpha_now".into(),
                serde_json::Value::from((v * 1000.0).round() / 1000.0),
            );
        }

        // --- 2. 始终置顶：置顶后读 WS_EX_TOPMOST 应为真，取消后为假 ---
        let topmost_ok = (|| {
            win::set_always_on_top(&win, true).ok()?;
            std::thread::sleep(std::time::Duration::from_millis(120));
            let on = win::is_always_on_top(&win).ok()?;
            win::set_always_on_top(&win, false).ok()?;
            std::thread::sleep(std::time::Duration::from_millis(120));
            let off = win::is_always_on_top(&win).ok()?;
            Some(on && !off)
        })()
        .unwrap_or(false);
        out.insert("topmost_toggle_ok".into(), topmost_ok.into());

        // --- 3. 各档大小：逐档设置，每次读回客户区尺寸比对 ---
        //遍历 win::SIZE_PRESETS 而不是写死档位名 —— 加档（如策划新增的 XXL）
        // 时这条自检自动覆盖新档，不会漏测。
        // set_size 同样是异步的（走 WebView2 的布局），留 200ms 再读。
        let mut size_report = serde_json::Map::new();
        let mut size_all_ok = true;
        for (name, ew, eh) in win::SIZE_PRESETS {
            let got = (|| {
                win::apply_size_preset(&win, name).ok()?;
                std::thread::sleep(std::time::Duration::from_millis(220));
                let size = win.inner_size().ok()?;
                let scale = win.scale_factor().unwrap_or(1.0);
                Some((
                    ((size.width as f64) / scale).round() as i32,
                    ((size.height as f64) / scale).round() as i32,
                ))
            })();
            let (gw, gh) = got.unwrap_or((-1, -1));
            // 允许 ±2px：WebView2 有时会按内容微调客户区
            let hit = (gw - ew as i32).abs() <= 2 && (gh - eh as i32).abs() <= 2;
            if !hit {
                size_all_ok = false;
            }
            size_report.insert(name.into(), serde_json::json!({ "want": [ew, eh], "got": [gw, gh], "hit": hit }));
        }
        out.insert("size_presets_ok".into(), size_all_ok.into());
        out.insert("size_presets".into(), serde_json::Value::Object(size_report));
        // 复位到默认档，别把自检后的尺寸留给用户
        let _ = win::apply_size_preset(&win, "M");
        std::thread::sleep(std::time::Duration::from_millis(200));

        // --- 4. 九宫格定位：抽查四角 + 居中，比对窗口矩形是否落在预期位置 ---
        // 判据用"方向正确"而不是"坐标精确相等"：多显示器下工作区可能为负，
        // 且 SetWindowPos 后读回有 1~2px 抖动，精确相等会假失败。
        let snap_report = {
            let mut m = serde_json::Map::new();
            let work = crate::monitor::work_area_of(win::hwnd_of(&win).unwrap_or(std::ptr::null_mut()));
            if let Some(wa) = work {
                for (name, expect_left, expect_top) in [
                    ("top-left", true, true),
                    ("top-right", false, true),
                    ("bottom-left", true, false),
                    ("bottom-right", false, false),
                    ("center", false, false),
                ] {
                    let _ = win::apply_anchor(&win, name);
                    std::thread::sleep(std::time::Duration::from_millis(200));
                    let r = win::rect_of(&win);
                    let hit = match r {
                        Ok(r) => {
                            let cx = r.center().0;
                            // center 的水平期望是中线附近，另外两类分左右半屏。
                            // 不用 `else if expect_right(...)` —— 那样 top/bottom
                            // 这类"不分左右"的锚点会被误判成靠右。
                            let mid_x = wa.left + wa.width() / 2;
                            let h_ok = if name == "center" {
                                (cx - mid_x).abs() < wa.width() / 4
                            } else if expect_left {
                                cx < mid_x
                            } else {
                                cx > mid_x
                            };
                            // 垂直同理；center 只查水平
                            let v_ok = if name == "center" {
                                true
                            } else if expect_top {
                                r.top < wa.top + wa.height() / 2
                            } else {
                                r.bottom > wa.top + wa.height() / 2
                            };
                            // 整窗必须落在工作区内（允许 2px 容差）
                            let inside = r.left >= wa.left - 2
                                && r.top >= wa.top - 2
                                && r.right <= wa.right + 2
                                && r.bottom <= wa.bottom + 2;
                            h_ok && v_ok && inside
                        }
                        Err(_) => false,
                    };
                    m.insert(name.into(), hit.into());
                }
            }
            serde_json::Value::Object(m)
        };
        let snap_hits = snap_report
            .as_object()
            .map(|m| m.values().filter(|v| v.as_bool() == Some(true)).count())
            .unwrap_or(0);
        out.insert("snap_hits".into(), snap_hits.into());
        out.insert("snap_detail".into(), snap_report);
        // 自检把窗口丢到角落了，复位到居中，别把测试痕迹留给用户
        let _ = win::center(&win);
        std::thread::sleep(std::time::Duration::from_millis(200));

        // --- 5. 菜单 spec：树能序列化、含关键节点、勾选态跟着 Flags 走 ---
        let spec_report = (|| {
            let mut f = flags();
            f.size_preset = "L".into();
            f.anchor = "bottom-right".into();
            f.always_on_top = true;
            let tree = menu::spec(&f, true);
            let flat: Vec<&menu::SpecItem> = tree.iter().collect();
            // 顶层应含这些 id。
            // 策划 B 之后：alpha / hover 两组被「隐藏方式 + 隐身透明度」取代，
            // hide 展开成「躲边隐藏 / 躲边模式显示游戏名」两条。
            let want_top = [
                "boss", "size", "topmost", "snap",
                "hidemode", "stealth", "anim",
                "theme", "lang", "help", "records", "quit",
            ];
            let top_ids: Vec<&str> = flat.iter().map(|i| i.id.as_str()).collect();
            let missing: Vec<&str> = want_top.iter().copied().filter(|w| !top_ids.contains(w)).collect();
            // 找 size 组的选项，确认 L 被勾上
            let size_item = flat.iter().find(|i| i.id == "size");
            let size_picked = size_item
                .and_then(|s| s.items.iter().find(|o| o.checked == Some(true)))
                .map(|o| o.id.clone())
                .unwrap_or_default();
            // 找 snap 组，确认 bottom-right 被勾上
            let snap_item = flat.iter().find(|i| i.id == "snap");
            let snap_picked = snap_item
                .and_then(|s| s.items.iter().find(|o| o.checked == Some(true)))
                .map(|o| o.id.clone())
                .unwrap_or_default();
            // 可序列化性（要过 IPC 发给前端自绘菜单）
            let json_ok = serde_json::to_string(&tree).is_ok();
            Some(serde_json::json!({
                "top_count": tree.len(),
                "missing": missing,
                "size_picked": size_picked,
                "snap_picked": snap_picked,
                "json_ok": json_ok,
                "topmost_checked": flat.iter().find(|i| i.id == "topmost").and_then(|i| i.checked) == Some(true),
            }))
        })();
        if let Some(v) = spec_report {
            out.insert("menu_spec".into(), v);
        }

        // --- 6. 原生菜单能真正构建出来（不是只有树，muda 也要能吃下） ---
        // 这是最容易翻车的一步：spec 序列化没问题 ≠ set_menu 不炸。
        let native_menu_ok = {
            let mut f = flags();
            f.size_preset = "M".into();
            match menu::build_tray_menu(app, &f) {
                Ok(_) => true,
                Err(_) => false,
            }
        };
        out.insert("native_menu_build_ok".into(), native_menu_ok.into());

        // --- 7. 显示器信息 ---
        if let Some(hwnd) = win::hwnd_of(&win).ok() {
            if let Some(si) = crate::monitor::screen_info(hwnd) {
                out.insert("screen_work".into(), serde_json::json!([si.work_w, si.work_h]));
                out.insert("screen_full".into(), serde_json::json!([si.screen_w, si.screen_h]));
                out.insert("screen_scale".into(), si.scale.into());
            }
        }
    }

    // ================================================================
    // 第 ④⑤ 步：贴边隐藏 + 老板键自检
    // ================================================================
    //
    // 贴边默认走 220ms 动画，自检期间先 set_anim_ms(0) 关掉，
    // 这样每一步的行为都是确定的、可以断言的。
    if let Ok(win) = main_window(app) {
        use crate::win;

        // 记录初始矩形，恢复时要精确回到这里
        let origin = win::rect_of(&win).ok();
        edge::reset();
        edge::set_anim_ms(0);
        // 露边宽度显式设成出厂值。**不能靠前端灌**：WebView2 的 localStorage
        // 跨轮次保留，上一轮验收留下的 peekPx=10 会一路灌进来，
        // 让自检测的是历史存档而不是当前代码的默认值。
        edge::set_peek_logical(edge::PEEK_DEFAULT, win::hwnd_of(&win).unwrap_or(std::ptr::null_mut()));

        // --- 1. hide → 窗口贴到最近边 ---
        let hide_report = (|| {
            let st = edge::hide(&win).ok()?;
            std::thread::sleep(std::time::Duration::from_millis(200));
            let r = win::rect_of(&win).ok()?;
            let wa = crate::monitor::work_area_of(win::hwnd_of(&win).ok()?)?;
            // 判"贴住了"不能看窗口某条沿是否等于工作区沿：贴边时窗口主体
            // **必然**有一大截在屏幕外（贴顶就是 ty = top - (h - peek)），
            // 所以"窗口左沿 == 工作区左沿"在贴边态下恒为 false——
            // 那判的是"窗口跑出去了"，不是"贴住了"。要按"露出的那条边"判。
            //
            // 露出的那条边落在窗口的哪一侧，取决于贴的是哪条边：
            //  贴左 → tx = wa.left - (w - peek)，所以露出的右沿 = wa.left + peek
            //   贴右 → tx = wa.right - peek，露出的左沿 = wa.right - peek
            //   贴顶 → ty = wa.top - (h - peek)，露出的下沿 = wa.top + peek
            //   贴下 → ty = wa.bottom - peek，露出的上沿 = wa.bottom - peek
            // 注意 EdgeState.edge 是 &'static str（不是 String），所以直接 match，
            // 调.as_str() 会撞上 str_as_str 这个还没稳定的库特性。
            let peek = st.peek;
            // gap  = 实际露出沿与"理论位置"的落差（应为 0）
            // shown = 实际露出宽度（应 = peek）
            // 注意 gap 的参照系是 **wa ± peek** 而不是 wa 本身：
            // 贴顶时窗口下沿理落在 wa.top + peek，若拿它跟 wa.top 比，
            // 差值天然就是 peek，会被误判成"没贴住"。
            let (gap, shown) = match st.edge {
                "left"   => ((r.right - (wa.left + peek)).abs(), r.right - wa.left),
                "right"  => ((r.left - (wa.right - peek)).abs(), wa.right - r.left),
                "top"    => ((r.bottom - (wa.top + peek)).abs(), r.bottom - wa.top),
                "bottom" => ((r.top - (wa.bottom - peek)).abs(), wa.bottom - r.top),
                _        => (9999, 0),
            };
            // 露出的那条边严丝合缝，且露出来的宽度正好是 peek
            let on_edge = gap <= 3 && (shown - peek).abs() <= 3;
            // 沿贴边方向不许溢出到工作区另一头（横向贴边时 y 必须在工作区内），
            // 另一轴（垂直于贴边方向）不许溢出到工作区之外。
            // 两条都按边走：贴左时窗口左沿跑到 wa.left - (w - peek)，
            // 贴右时窗口左沿在 wa.right - peek（仍在工作区内），
            // 用同一个 "r.left < wa.left" 去判两种边，贴右必false。
            let still_inside = match st.edge {
                "left" => r.left < wa.left && r.right > wa.left
                    && r.top >= wa.top - 1 && r.bottom <= wa.bottom + 1,
                "right" => r.right > wa.right && r.left < wa.right
                    && r.top >= wa.top - 1 && r.bottom <= wa.bottom + 1,
                "top" => r.top < wa.top && r.bottom > wa.top
                    && r.left >= wa.left - 1 && r.right <= wa.right + 1,
                "bottom" => r.bottom > wa.bottom && r.top < wa.bottom
                    && r.left >= wa.left - 1 && r.right <= wa.right + 1,
                _ => false,
            };
            Some(serde_json::json!({
                "hidden": st.hidden,
                "edge": st.edge,
                "peek": st.peek,
                // 露出的那条边到工作区沿的落差（应为 0），以及露出的宽度（应 = peek）
                "gap": gap,
                "shown": shown,
                "on_edge": on_edge,
                "still_inside": still_inside,
                "rect": [r.left, r.top, r.right, r.bottom],
                "work": [wa.left, wa.top, wa.right, wa.bottom],
            }))
        })();
        if let Some(v) = hide_report {
            out.insert("edge_hide".into(), v);
        }

        // --- 2. state() 报告已隐藏，且边名合法 ---
        let st1 = edge::state(&win);
        out.insert("edge_hidden_after_hide".into(), st1.hidden.into());
        out.insert("edge_name".into(), st1.edge.into());
        out.insert("edge_peek".into(), st1.peek.into());

        // --- 3. restore → 精确回到原位 ---
        let restore_report = (|| {
            edge::restore(&win).ok()?;
            std::thread::sleep(std::time::Duration::from_millis(200));
            let r = win::rect_of(&win).ok()?;
            let o = origin?;
            // 逐边比对，容差 2px（SetWindowPos 有取整抖动）
            let back = (r.left - o.left).abs() <= 2
                && (r.top - o.top).abs() <= 2
                && (r.right - o.right).abs() <= 2
                && (r.bottom - o.bottom).abs() <= 2;
            Some(serde_json::json!({
                "back_to_origin": back,
                "origin": [o.left, o.top, o.right, o.bottom],
                "now": [r.left, r.top, r.right, r.bottom],
            }))
        })();
        if let Some(v) = restore_report {
            out.insert("edge_restore".into(), v);
        }
        out.insert("edge_hidden_after_restore".into(), edge::state(&win).hidden.into());

        // --- 4. toggle 往返 ---
        let toggle_ok = (|| {
            edge::toggle(&win).ok()?;
            std::thread::sleep(std::time::Duration::from_millis(160));
            if !edge::state(&win).hidden {
                return Some(false);
            }
            edge::toggle(&win).ok()?;
            std::thread::sleep(std::time::Duration::from_millis(160));
            Some(!edge::state(&win).hidden)
        })()
        .unwrap_or(false);
        out.insert("edge_toggle_ok".into(), toggle_ok.into());

        // --- 5. hide_to 四条边逐条试 ---
        let mut hide_to_detail = serde_json::Map::new();
        let mut hide_to_ok = true;
        for e in ["left", "right", "top", "bottom"] {
            let h = edge::hide_to(&win, e).is_ok();
            std::thread::sleep(std::time::Duration::from_millis(120));
            let matched = edge::state(&win).edge == e;
            let back = edge::restore(&win).is_ok();
            std::thread::sleep(std::time::Duration::from_millis(120));
            let okrow = h && matched && back;
            if !okrow {
                hide_to_ok = false;
            }
            hide_to_detail.insert(
                (*e).into(),
                serde_json::json!({ "hide": h, "edge_matched": matched, "restore": back }),
            );
        }
        out.insert("edge_hide_to_ok".into(), hide_to_ok.into());
        out.insert("edge_hide_to_detail".into(), serde_json::Value::Object(hide_to_detail));

        // --- 6. 非法边名被拒 ---
        out.insert(
            "edge_hide_to_bad_rejected".into(),
            edge::hide_to(&win, "nowhere").is_err().into(),
        );

        // --- 7. 露边宽度 / 动画时长可配，且能复位 ---
        let peek_cfg = (|| {
            edge::configure_peek(&win, 24).ok()?;
            std::thread::sleep(std::time::Duration::from_millis(100));
            let p = edge::state(&win).peek;
            edge::configure_peek(&win, edge::PEEK_DEFAULT).ok()?;
            std::thread::sleep(std::time::Duration::from_millis(100));
            Some(serde_json::json!({
                "after24": p,
                "afterDefault": edge::state(&win).peek,
                "defaultLogical": edge::PEEK_DEFAULT,
            }))
        })();
        if let Some(v) = peek_cfg {
            out.insert("edge_peek_cfg".into(), v);
        }
        edge::set_anim_ms(180);
        let anim_set = edge::anim_ms() == 180;
        edge::set_anim_ms(edge::ANIM_DEFAULT_MS);
        out.insert("edge_anim_cfg_ok".into(),
                   (anim_set && edge::anim_ms() == edge::ANIM_DEFAULT_MS).into());

        // --- 7b. 策划 B：「鼠标移出自动藏进边里」开关 ---
        // 两种隐藏是二选一的：躲边要它开，隐身必须把它关掉，
        // 否则窗口会一边滑走一边变透明。所以这个开关必须真的可读写。
        let auto_on = edge::auto_hide();
        let state_field = edge::state(&win).auto_hide;
        edge::set_auto_hide(false);
        let readback_off = !edge::auto_hide() && !edge::state(&win).auto_hide;
        edge::set_auto_hide(true);
        let readback_on = edge::auto_hide() && edge::state(&win).auto_hide;
        edge::set_auto_hide(auto_on);           // 复位成进来时的值
        out.insert(
            "edge_auto_hide".into(),
            serde_json::json!({
                "readback_on": readback_on,
                "readback_off": readback_off,
                "state_field": state_field,
                "delay_ms": edge::AUTO_HIDE_DELAY_MS,
                "restored": edge::auto_hide() == auto_on,
            }),
        );
        out.insert("edge_auto_hide_default".into(), edge::AUTO_HIDE_DEFAULT.into());

        // --- 8. 恢复保护期：刚 restore 完立刻再 hide 应被拒 ---
        // （方案 §7.6 的 600ms 锁；自检全程关动画，只留时间锁）
        // 必须**先真的藏起来**：restore() 在非贴边态会直接返回 Err("当前不是贴边状态")，
        // 那样测的是"没藏住"，不是保护期。
        // 前置：上一步 hide_to 刚 restore 过，600ms 保护期可能还没过，
        // 所以先等够，否则第一次 hide 就被锁挡住、测不到想测的东西。
        std::thread::sleep(std::time::Duration::from_millis(700));
        let lock_enforced = (|| {
            if edge::hide(&win).is_err() {
                return Some(false);
            }
            std::thread::sleep(std::time::Duration::from_millis(150));
            if edge::restore(&win).is_err() {
                return Some(false);
            }
            std::thread::sleep(std::time::Duration::from_millis(120));
            // 此刻处于"刚恢复"保护期，被动 hide 应报错
            Some(edge::hide(&win).is_err())
        })()
        .unwrap_or(false);
        out.insert("edge_restore_lock_enforced".into(), lock_enforced.into());
        std::thread::sleep(std::time::Duration::from_millis(700));

        // --- 9b. 拖动吸附的几何判据（纯函数，不动窗口） ---
        //策划：「移动棋盘时始终吸附四边」。这条判据被
        // nearest_edge + edge_target 两个函数共用，抽出来单测。
        out.insert("edge_drag_geometry".into(), edge::selftest_geometry());
        // 9c. 四边 hover 命中判据（纯函数，不动窗口）：证明贴顶也能弹出
        out.insert("edge_hover_hit".into(), edge::selftest_hover());
        // 9d. 非躲边态紧贴最近左右边、间隙 1px 的目标坐标判据
        out.insert("edge_flush_gap".into(), edge::selftest_flush());
        // 9e. 「纯点击不算拖动」判据（④ 致命 bug 的回归防护）
        out.insert("edge_click_vs_drag".into(), edge::selftest_click_vs_drag());
        // 9f. 拖动期间不吸附、不自动躲边（本轮「拖动延迟」+「移动窗口时进入躲边」的回归防护）
        out.insert("edge_drag_vs_snap".into(), edge::selftest_drag_vs_snap());
        // 9g. 最大化后进入躲边视为靠右
        out.insert("edge_max_hide".into(), edge::selftest_max_hide());
        // 9i. 最大化时贴边校正必须让路（BUG⑥ 界面晃动的成因）
  out.insert("edge_max_flush".into(), edge::selftest_max_flush());
      // 9j. 托盘右键菜单 = 精简五项，且顺序正确（策划第 8 轮）
      {
        let items = menu::tray_menu_spec(&menu::Flags::default());
        let labels: Vec<&str> = items.iter().map(|i| i.label.as_str()).collect();
        out.insert(
            "tray_menu".into(),
            serde_json::json!({
                "count": labels.len(),
                "labels": labels,
                "ids": items.iter().map(|i| i.id.as_str()).collect::<Vec<_>>(),
            }),
        );
      }
      // 9k. 同一份托盘菜单在**别的语言**下的样子。
      //     这是 i18n 的真机证据：词条被 include_str! 编进了这个 exe，
      //     而且 i18n::t() 在真实二进制里跑得通 —— cargo test 只证明源码，
      //     这里证明的是跑起来的这个二进制。抽样三种（拉丁 / 假名 / 西里尔），
      //     够覆盖"不是恰好某一本翻得好"。
      //     语言是 Rust 侧的全局状态，测完必须还原，
      //     否则托盘菜单会停在最后一种语言上。
      {
        let before = crate::i18n::lang();
        let mut per_lang = serde_json::Map::new();
        for lg in ["en-US", "ja-JP", "ru-RU"] {
          crate::i18n::set_lang(lg);
          let items = menu::tray_menu_spec(&menu::Flags::default());
          per_lang.insert(
              lg.into(),
              serde_json::json!(items.iter().map(|i| i.label.clone()).collect::<Vec<_>>()),
          );
        }
        crate::i18n::set_lang(&before);
        out.insert("tray_menu_i18n".into(), serde_json::Value::Object(per_lang));
      }
        // 9h. 高度比例已从 1.45 降到 1.38（策划「略微降低，使画面和谐」）
        out.insert("edge_size_ratio".into(), win::selftest_size_ratio());

        // 自检可能把窗口贴到边上，最后强制复位
        let _ = edge::restore(&win);
        std::thread::sleep(std::time::Duration::from_millis(150));
        if let Some(o) = origin {
            let _ = win::set_position_physical(&win, o.left, o.top);
        }
        edge::reset();
        edge::set_anim_ms(edge::ANIM_DEFAULT_MS);
    }

    // ================================================================
    // 第 ⑤ 步：老板键自检（注册 / 换键 / 注销 / 重注册）
    // ================================================================
    {
        use crate::hotkey;

        let st = hotkey::register(app, crate::BOSS_KEY_DEFAULT);
        out.insert("boss_requested".into(), st.requested.clone().into());
        out.insert("boss_active".into(), st.active.clone().into());
        out.insert("boss_fallback".into(), st.fallback.into());
        out.insert("boss_occupied".into(), st.occupied.into());
        // running 必须用真实字段，不能拿 active 非空代替 ——
        // 消息泵线程"活着"和"注册成功"是两件事
        out.insert("boss_running".into(), st.running.into());
        // 降级判定的核心不变量：fallback 为真，要么彻底没注册上（occupied），
        // 要么 active ≠ requested。两者都不成立时 fallback 必须是假。
        out.insert("boss_fallback_consistent".into(),
                   (st.fallback == (st.occupied || (st.active != st.requested && !st.active.is_empty()))).into());

        // 换键：旧键必须被释放，否则第二次注册会被"自己"占掉而误判降级。
        // 用 Ctrl+Alt+Shift+F9 而不是候选表里的 F12/F9 —— 自检要的是
        // "换键机制本身没坏"这个不变量，必须挑一个本机确定没人占的组合；
        // 候选表里的键恰恰可能已被别的软件抢走（实测本机 Ctrl+Alt+F12 被占），
        // 拿它当自检输入会变成"测环境"而不是"测代码"。
        let st2 = hotkey::register(app, "Ctrl+Alt+Shift+F9");
        out.insert("boss_rekey_active".into(), st2.active.clone().into());
        out.insert("boss_rekey_fallback".into(), st2.fallback.into());
        // 再换回默认，验证"能换回来"
        let st3 = hotkey::register(app, crate::BOSS_KEY_DEFAULT);
        out.insert("boss_rekey_back".into(), st3.active.clone().into());
        out.insert("boss_rekey_back_fallback".into(), st3.fallback.into());

        // 组合串解析：合法 / 缺修饰键 / 非法主键 / 大小写
        out.insert("boss_parse_ok".into(), hotkey::parse_combo("Ctrl+Alt+S").is_some().into());
        out.insert("boss_parse_shift".into(), hotkey::parse_combo("Ctrl+Shift+S").is_some().into());
        out.insert("boss_parse_win".into(), hotkey::parse_combo("Win+K").is_some().into());
        out.insert("boss_parse_fkey".into(), hotkey::parse_combo("Ctrl+Alt+F9").is_some().into());
        out.insert("boss_parse_f1".into(), hotkey::parse_combo("Ctrl+F1").is_some().into());
        out.insert("boss_parse_f24".into(), hotkey::parse_combo("Ctrl+F24").is_some().into());
        out.insert("boss_parse_f99_rejected".into(), hotkey::parse_combo("Ctrl+F99").is_none().into());
        out.insert("boss_parse_numpad".into(), hotkey::parse_combo("Ctrl+Num5").is_some().into());
        out.insert("boss_parse_digit".into(), hotkey::parse_combo("Alt+7").is_some().into());
        out.insert("boss_parse_nomod_rejected".into(), hotkey::parse_combo("S").is_none().into());
        out.insert("boss_parse_junk_rejected".into(), hotkey::parse_combo("Ctrl+").is_none().into());
        out.insert("boss_parse_empty_rejected".into(), hotkey::parse_combo("").is_none().into());
        out.insert("boss_parse_long_rejected".into(), hotkey::parse_combo("Ctrl+12345").is_none().into());
        out.insert("boss_parse_two_keys_rejected".into(), hotkey::parse_combo("Ctrl+A+S").is_none().into());
        out.insert("boss_parse_case".into(), hotkey::parse_combo("ctrl+alt+s").is_some().into());
        // combo_text 必须是 parse_combo 的逆运算：不这样设置页会把
        // "Ctrl+Alt+F9" 显示成 "Ctrl+Alt+X"（0x78 当 ASCII 打）
        out.insert(
            "boss_text_roundtrip_f9".into(),
            (hotkey::parse_combo("Ctrl+Alt+F9").map(|(m, v)| hotkey::combo_text(m, v))
                == Some("Ctrl+Alt+F9".to_string()))
            .into(),
        );
        out.insert(
            "boss_text_roundtrip_win".into(),
            (hotkey::parse_combo("Win+K").map(|(m, v)| hotkey::combo_text(m, v))
                == Some("Win+K".to_string()))
            .into(),
        );
        out.insert(
            "boss_text_roundtrip_s".into(),
            (hotkey::parse_combo("Ctrl+Alt+S").map(|(m, v)| hotkey::combo_text(m, v))
                == Some("Ctrl+Alt+S".to_string()))
            .into(),
        );

        // 注销后 status 应回到未注册
        hotkey::shutdown();
        std::thread::sleep(std::time::Duration::from_millis(300));
        let after = hotkey::status();
        out.insert("boss_after_shutdown_empty".into(), after.active.is_empty().into());
        out.insert("boss_after_shutdown_running".into(), (!after.running).into());

        // 注销后同一组合能重新注册成功 → 证明真的把系统热键释放了
        let again = hotkey::register(app, crate::BOSS_KEY_DEFAULT);
        out.insert("boss_reregister_ok".into(), (!again.fallback).into());
    }

    // ================================================================
    // 第 ⑥ 步：老板键**行为**自检（收进托盘 / 捞回来）
    // ================================================================
    /* 上面那段测的是"热键能不能注册"，这段测的是"按下去之后窗口真的动吗"。
       两件事必须分开测：注册成功但 toggle 没生效，是最容易漏的一类 bug
       ——热键线程照常跑，只是里面那句 hide()/show() 没起作用。 */
    if let Ok(win) = main_window(app) {
        // 先确保窗口是可见的（前面几步可能把它贴到边上了）
        let _ = edge::restore(&win);
        let _ = win.show();
        std::thread::sleep(std::time::Duration::from_millis(200));
        let vis_before = win.is_visible().unwrap_or(false);

        // 按一次 → 应收进托盘：窗口不可见、bossed = true、贴边态被清掉
        let hide_ok = crate::boss::toggle(app, crate::BOSS_KEY_DEFAULT).unwrap_or(false);
        std::thread::sleep(std::time::Duration::from_millis(250));
        let vis_after_hide = win.is_visible().unwrap_or(true);
        let hidden_flag_after_hide = edge::is_hidden();
        let bossed_after_hide = crate::boss::is_bossed();
        let pre = crate::boss::pre_hidden();

        // 再按一次 → 应捞回来：可见、bossed = false
        let back_ok = !crate::boss::toggle(app, crate::BOSS_KEY_DEFAULT).unwrap_or(true);
        std::thread::sleep(std::time::Duration::from_millis(250));
        let vis_after_back = win.is_visible().unwrap_or(false);
        let bossed_after_back = crate::boss::is_bossed();

        out.insert(
            "boss_toggle_hide".into(),
            serde_json::json!({
                "visible_before": vis_before,
                "toggled_on": hide_ok,
                "visible_after": vis_after_hide,
                "window_hidden": !vis_after_hide,
                "bossed": bossed_after_hide,
                "edge_flag_cleared": !hidden_flag_after_hide,
                "pre_hidden": pre,
            }),
        );
        out.insert(
            "boss_toggle_restore".into(),
            serde_json::json!({
                "toggled_off": back_ok,
                "visible_after": vis_after_back,
                "window_shown": vis_after_back,
                "bossed_cleared": !bossed_after_back,
                "pre_hidden_cleared": crate::boss::pre_hidden() == -1,
            }),
        );
        // 自检可能把窗口藏起来，最后强制复位
        crate::boss::reset();
        let _ = win.show();
        std::thread::sleep(std::time::Duration::from_millis(120));
    }

    let path = selftest_path();
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    if let Ok(mut f) = std::fs::File::create(&path) {
        let _ = f.write_all(serde_json::to_string_pretty(&out).unwrap_or_default().as_bytes());
    }
}
