//! invoke 入口汇总 —— 前后端契约（方案 §9）。
//!
//! 命名严格对齐 §9 表格，前端 `Bridge` 里的方法名也是同一套。
//! 两边不同步只会**静默失效**（invoke 找不到命令不报错，只是调用失败），
//! 所以改任何一边都要同步另一边。

use tauri::{AppHandle, Emitter, WebviewWindow};

use crate::{boss, edge, hotkey, main_window, menu, monitor, tray, win};

type R = Result<(), String>;

// ======================================================================
// 托盘
// ======================================================================

/// 从托盘唤出窗口（show + unminimize + set_focus）。
///
/// 三个动作缺一不可：只 show 的话，最小化过的窗口会"点了没反应"。
#[tauri::command]
pub fn tray_show(app: AppHandle) -> R {
    let w = main_window(&app).map_err(|e| e.to_string())?;
    // 托盘唤醒也是一次"从藏起来的状态回来"，必须清掉老板键标记，
    // 否则菜单会一直显示成"隐藏窗口"，而窗口其实已经在屏幕上了。
    boss::clear();
    w.unminimize().map_err(|e| e.to_string())?;
    w.show().map_err(|e| e.to_string())?;
    w.set_focus().map_err(|e| e.to_string())?;
    // 补一遍 Win32 样式：老板键期间动过窗口状态的话，这里是无害的幂等操作
    boss::after_external_show(&w);
    tray::rebuild_menu(&app, &tray::flags()).ok();
    emit_shown(&w);
    Ok(())
}

/// 收进托盘。**不停表** —— 计时由前端维护，隐藏不等于暂停对局。
#[tauri::command]
pub fn tray_hide(app: AppHandle) -> R {
    let w = main_window(&app).map_err(|e| e.to_string())?;
    w.hide().map_err(|e| e.to_string())?;
    // 窗口可见性变了，托盘菜单里「显示窗口 / 隐藏窗口」文案要跟着换
    tray::rebuild_menu(&app, &tray::flags()).ok();
    // 同样要让前端知道窗口藏起来了 —— 窗口右上角的「关闭」按钮走这里，
    // 它和托盘左键是两条独立路径，只补 toggle_window 的话自绘关闭键
    // 在「托盘 / 躲边期间停表」打开时仍会继续走表。
    let _ = w.emit("window-shown", serde_json::json!({ "visible": false, "via": "close-btn" }));
    Ok(())
}

/// 左键开合，返回操作后的可见状态。
#[tauri::command]
pub fn tray_toggle(app: AppHandle) -> bool {
    let r = tray::toggle_window(&app);
    tray::rebuild_menu(&app, &tray::flags()).ok();
    r
}

/// 自检：托盘图标注册状态 + 窗口可见性。
///
/// 托盘图标不是顶层窗口，外部工具枚举不到它，
/// 只能由进程自己回答"到底注册上没有"。
#[tauri::command]
pub fn tray_status(app: AppHandle) -> tray::TrayStatus {
    tray::status(&app)
}

/// 按语言重建原生菜单。
///
/// 语言走 `set_flags_and_rebuild` → `menu::*`，标签统一由 `crate::i18n::t()`
/// 按当前语言翻译；`Flags.lang` 只是把语言持久化下来，供下次重建使用。
#[tauri::command]
pub fn tray_set_menu(app: AppHandle, lang: String) -> R {
    let mut f = tray::flags();
    f.lang = lang;
    tray::set_flags_and_rebuild(&app, f).map_err(|e| e.to_string())
}

/// 改 tooltip（显示难度 / 计时）。改标题即可，无需重建图标。
#[tauri::command]
pub fn tray_set_title(app: AppHandle, text: String) -> R {
    let Some(t) = app.tray_by_id(crate::TRAY_ID) else {
        return Err("托盘图标不存在".into());
    };
    t.set_tooltip(Some(text)).map_err(|e| e.to_string())
}

// ======================================================================
// 窗口
// ======================================================================

/// 【窗口透明度】base 层（`SetLayeredWindowAttributes`）。
#[tauri::command]
pub fn win_set_opacity(app: AppHandle, alpha: f64) -> R {
    let w = main_window(&app).map_err(|e| e.to_string())?;
    win::set_opacity(&w, alpha)
}

/// 【始终置顶】。
#[tauri::command]
pub fn win_set_always_on_top(app: AppHandle, on: bool) -> R {
    let w = main_window(&app).map_err(|e| e.to_string())?;
    win::set_always_on_top(&w, on)
}

/// 【屏幕分享隐身】on = 窗口从截屏 / 投屏画面里消失（WDA_EXCLUDEFROMCAPTURE）。
#[tauri::command]
pub fn win_set_capture_protection(app: AppHandle, on: bool) -> R {
    let w = main_window(&app).map_err(|e| e.to_string())?;
    win::set_capture_protection(&w, on)
}

/// 按档位设置窗口尺寸（`S`/`M`/`L`/`XL`）。
#[tauri::command]
pub fn win_set_size(app: AppHandle, preset: String) -> R {
    let w = main_window(&app).map_err(|e| e.to_string())?;
    win::apply_size_preset(&w, &preset)?;
    tray::rebuild_menu(&app, &tray::flags()).ok();
    Ok(())
}

/// 自定义尺寸（逻辑像素）。给 P6 的"自定义大小"用。
#[tauri::command]
pub fn win_set_size_raw(app: AppHandle, w: u32, h: u32) -> R {
    let win = main_window(&app).map_err(|e| e.to_string())?;
    win.set_size(tauri::LogicalSize::new(w, h))
        .map_err(|e| e.to_string())
}

/// 九宫格定位 / `center` / `last`。
#[tauri::command]
pub fn win_snap(app: AppHandle, anchor: String) -> R {
    let w = main_window(&app).map_err(|e| e.to_string())?;
    if anchor == "last" {
        // "last" 的真值在前端（它记得上次位置），这里不动
        return Ok(());
    }
    win::apply_anchor(&w, &anchor)
}

/// 当前显示器居中。
#[tauri::command]
pub fn win_center(app: AppHandle) -> R {
    let w = main_window(&app).map_err(|e| e.to_string())?;
    win::center(&w)
}

/// 双击窗口切换「最大化 / 还原」（全屏显示）。Tauri 原生
/// `maximize` / `unmaximize` 已在 capabilities/default.json 放行，无需新增权限。
#[tauri::command]
pub fn win_toggle_maximize(app: AppHandle) -> R {
    let w = main_window(&app).map_err(|e| e.to_string())?;
    if w.is_maximized().map_err(|e| e.to_string())? {
        w.unmaximize().map_err(|e| e.to_string())
    } else {
        w.maximize().map_err(|e| e.to_string())
    }
}

/// 最小化窗口（不退出，仍在任务栏）。关闭按钮另走 `tray_hide`（收进托盘）。
#[tauri::command]
pub fn win_minimize(app: AppHandle) -> R {
    let w = main_window(&app).map_err(|e| e.to_string())?;
    w.minimize().map_err(|e| e.to_string())
}

/// 当前显示器信息（工作区 / 整屏 / 缩放系数，逻辑像素）。
#[tauri::command]
pub fn screen_info(app: AppHandle) -> Result<monitor::ScreenInfo, String> {
    let w = main_window(&app).map_err(|e| e.to_string())?;
    let hwnd = win::hwnd_of(&w)?;
    monitor::screen_info(hwnd).ok_or_else(|| "取不到显示器信息".to_string())
}

/// 当前窗口矩形（逻辑像素），供前端算贴边 UI 与拖动保存。
#[tauri::command]
pub fn win_rect(app: AppHandle) -> Result<monitor::Rect, String> {
    let w = main_window(&app).map_err(|e| e.to_string())?;
    let hwnd = win::hwnd_of(&w)?;
    let r = win::rect_of(&w)?;
    Ok(monitor::Rect {
        left: monitor::to_logical(r.left, hwnd),
        top: monitor::to_logical(r.top, hwnd),
        right: monitor::to_logical(r.right, hwnd),
        bottom: monitor::to_logical(r.bottom, hwnd),
    })
}

// ======================================================================
// 贴边隐藏（方案 §7.6）
// ======================================================================

/// 隐藏 / 恢复切换。返回切换后的贴边状态。
///
/// 失败（保护期内、已在贴边态）也**照实返回**错误字符串，不吞 ——
/// 前端要在状态栏显示"刚恢复，先别急着再藏"这类反馈。
#[tauri::command]
pub fn win_toggle_hide(app: AppHandle) -> Result<edge::EdgeState, String> {
    let w = main_window(&app).map_err(|e| e.to_string())?;
    let st = edge::toggle(&w)?;
    tray::rebuild_menu(&app, &tray::flags()).ok();
    Ok(st)
}

/// 贴到指定边（设置页用）。`edge` 取 `left|right|top|bottom`。
#[tauri::command]
pub fn win_hide_to(app: AppHandle, edge_name: String) -> Result<edge::EdgeState, String> {
    let w = main_window(&app).map_err(|e| e.to_string())?;
    let st = edge::hide_to(&w, &edge_name)?;
    tray::rebuild_menu(&app, &tray::flags()).ok();
    Ok(st)
}

/// 当前贴边状态（前端启动时读一次做 UI 初始化）。
#[tauri::command]
pub fn win_edge_state(app: AppHandle) -> edge::EdgeState {
    match main_window(&app) {
        Ok(w) => edge::state(&w),
        Err(_) => edge::EdgeState {
            hidden: false, edge: "", peek: 0, tag_len: edge::TAG_LEN,
            probe_x: 0, probe_y: 0, auto_hide: false,
        },
    }
}

/// 设置露边宽度（**逻辑**像素，菜单/设置页传的都是逻辑像素）。
#[tauri::command]
pub fn edge_set_peek(app: AppHandle, peek: i32) -> R {
    let w = main_window(&app).map_err(|e| e.to_string())?;
    edge::configure_peek(&w, peek)
}

/// 设置动画时长（毫秒，0 = 无动画直接到位）。
#[tauri::command]
pub fn edge_set_anim(anim_ms: u32) -> R {
    edge::set_anim_ms(anim_ms);
    Ok(())
}

/// 开关躲边模式的"鼠标移出即自动滑进去"。
///
/// 潜行模式（棋盘原地变透明）不需要挪窗口，所以关掉它 ——
/// 否则鼠标移出会同时触发"变透明"和"滑出屏幕"两个动作。
#[tauri::command]
pub fn edge_set_auto_hide(on: bool) -> R {
    edge::set_auto_hide(on);
    Ok(())
}

/// 切换隐藏方式（策划：躲边 / 潜行 二选一）。
/// - 躲边：开自动滑入，且游戏立刻吸附到最近左 / 右边（齐边）。
/// - 潜行：关自动滑入，且游戏自动居中（不触发任何躲边效果）。
#[tauri::command]
pub fn edge_set_mode(app: AppHandle, mode: String) -> R {
    let w = main_window(&app).map_err(|e| e.to_string())?;
    if mode == "edge" {
        edge::set_auto_hide(true);
        if !edge::is_hidden() {
            let _ = edge::snap_flush_lr(&w);
        }
    } else {
        edge::set_auto_hide(false);
        if !edge::is_hidden() {
            let _ = win::center(&w);
        }
    }
    tray::rebuild_menu(&app, &tray::flags()).ok();
    Ok(())
}

/// 真机诊断：把主窗口的**实际**几何与贴边状态读出来。
///
/// 为什么需要：躲边涉及 Win32 物理像素、Tauri 逻辑像素与前端 CSS 变量
/// 三套坐标，任何一步错位都**不会报错**，只会静默地显示成错的尺寸。
/// 自动化脚本读不到跨进程窗口信息（沙箱禁止 OpenProcess），
/// 所以由前端在躲边后调一次，把结果写进 `.tauri-selftest.json`。
#[tauri::command]
pub fn label_probe(app: AppHandle) -> serde_json::Value {
    let mut out = serde_json::Map::new();

    if let Ok(w) = main_window(&app) {
        if let Ok(hwnd) = win::hwnd_of(&w) {
            if let Ok(r) = win::rect_of(&w) {
                out.insert("main_rect".into(), serde_json::json!([r.left, r.top, r.right, r.bottom]));
                out.insert("main_wh".into(), serde_json::json!([r.width(), r.height()]));
            }
            out.insert("main_dpi".into(), serde_json::json!(monitor::dpi_of(hwnd)));
        }
        if let Ok(s) = w.inner_size() {
            out.insert("main_inner_px".into(), serde_json::json!([s.width, s.height]));
        }
        out.insert("main_scale".into(), serde_json::json!(w.scale_factor().unwrap_or(0.0)));
        out.insert("main_visible".into(), serde_json::json!(w.is_visible().unwrap_or(false)));
    }
    out.insert("edge_now".into(), edge::edge_name().into());
    out.insert("auto_hide".into(), edge::auto_hide().into());
    out.insert("peek_px".into(), edge::peek_px_public().into());
    serde_json::Value::Object(out)
}

// ======================================================================
// 老板键（方案 §7.7）
// ======================================================================

/// 注册 / 更换老板键。返回实际生效的组合与是否降级。
///
/// 不会失败返回"错误"——被占用时自动降级到候选表里的下一个，
/// 全被占用才 `occupied: true`，此时前端应退化为窗口内监听并明示用户。
#[tauri::command]
pub fn boss_register(app: AppHandle, combo: String) -> hotkey::HotkeyStatus {
    hotkey::register(&app, &combo)
}

#[tauri::command]
pub fn boss_unregister() {
    hotkey::shutdown();
}

#[tauri::command]
pub fn boss_status() -> hotkey::HotkeyStatus {
    hotkey::status()
}

// ======================================================================
// 设置 / 元信息
// ======================================================================

/// 前端把设置真值回灌 Rust，并据此重建托盘菜单（方案 §8.1「状态同步」）。
#[tauri::command]
pub fn settings_sync(app: AppHandle, flags: menu::Flags) -> R {
    /* 界面语言先落地，再重建菜单 —— 顺序反了的话这一轮菜单还是旧语言，
       要等下一次 settings_sync 才生效（用户点完语言要再点个别的才看到变化）。 */
    crate::i18n::set_lang(&flags.lang);
    tray::set_flags_and_rebuild(&app, flags).map_err(|e| e.to_string())
}

/// 拉取菜单定义，供窗口内自绘菜单用（同一棵树的另一份渲染）。
///
/// `lang` 参数保留是为了兼容旧前端（它每次都会带上 CFG.lang）；
/// 真正的语言状态由 `settings_sync` 设置，这里顺手再对齐一次，
/// 免得前端只在启动后调过一次 settings_sync、之后又直接来要菜单。
#[tauri::command]
pub fn app_get_menu_spec(lang: String) -> Vec<menu::SpecItem> {
    if !lang.is_empty() {
        crate::i18n::set_lang(&lang);
    }
    menu::spec(&tray::flags(), false)
}

/// 真正退出进程。托盘菜单「退出」与窗口菜单「退出」共用这一个入口。
#[tauri::command]
pub fn app_quit(app: AppHandle) {
    app.exit(0);
}

/// 版本号。
#[tauri::command]
pub fn app_version(app: AppHandle) -> String {
    app.package_info().version.to_string()
}

/// 构建信息：前端据此决定是否开放调试面板与秘籍（只在开发版）。
///
/// `dev` 直接取编译期的 `debug_assertions`：`cargo build` 出的是开发版，
/// `cargo build --release`（上 Steam 的那个）一律视为正式版，前端没有办法改。
#[tauri::command]
pub fn app_build_info(app: AppHandle) -> serde_json::Value {
    serde_json::json!({
        "dev": cfg!(debug_assertions),
        "version": app.package_info().version.to_string(),
        "steamFeature": cfg!(feature = "steam"),
    })
}

// ======================================================================
// 存档落盘（store.rs）—— 文件是真源，localStorage 只是运行时缓存
// ======================================================================

/// 读出全部存档：{ "sneak.save.v1": "<json>", … }
#[tauri::command]
pub fn store_load() -> std::collections::BTreeMap<String, String> {
    crate::store::load_all()
}

#[tauri::command]
pub fn store_save(key: String, json: String) -> R {
    crate::store::save(&key, &json)
}

#[tauri::command]
pub fn store_remove(key: String) -> R {
    crate::store::remove(&key)
}

// ======================================================================
// 日志（applog.rs）
// ======================================================================

/// 前端报错落盘：window.onerror / unhandledrejection 都走这里。
#[tauri::command]
pub fn log_write(level: String, msg: String) {
    let level = match level.as_str() {
        "error" | "warn" | "info" => level.as_str(),
        _ => "info",
    };
    crate::applog::write(level, &format!("[ui] {}", msg));
}

// ======================================================================
// Steam（steam.rs）—— 成就判定在前端，这里只负责和 Steam 传话
// ======================================================================

#[tauri::command]
pub fn steam_status() -> crate::steam::SteamStatus {
    crate::steam::status()
}

/// 解锁一个成就（只改本地状态，要 steam_store 之后才真正上报并弹窗）。
#[tauri::command]
pub fn steam_unlock(name: String) -> R {
    crate::steam::unlock(&name)
}

#[tauri::command]
pub fn steam_is_unlocked(name: String) -> Result<bool, String> {
    crate::steam::is_unlocked(&name)
}

#[tauri::command]
pub fn steam_set_stat(name: String, value: i32) -> R {
    crate::steam::set_stat_i32(&name, value)
}

#[tauri::command]
pub fn steam_get_stat(name: String) -> Result<i32, String> {
    crate::steam::get_stat_i32(&name)
}

/// 把成就 / 统计的改动提交给 Steam。
#[tauri::command]
pub fn steam_store() -> R {
    crate::steam::store()
}

/// 上传排行榜成绩。立即返回；结果通过事件 `lb-uploaded` 推给前端（带回 req）。
/// keep_best = true：只保留最好成绩（用时榜）；false：每次覆盖（每周带薪榜）。
#[tauri::command]
pub fn lb_upload(spec: crate::steam::LbSpec, score: i32, details: Vec<i32>, keep_best: bool, req: String) -> R {
    crate::steam::lb_upload(spec, score, details, keep_best, req)
}

/// 下载排行榜。range：global（start..=end 为名次）/ around（以自己为中心，start..=end 为偏移）
/// / friends（忽略 start/end）。结果通过事件 `lb-entries` 推给前端（带回 req）。
#[tauri::command]
pub fn lb_fetch(spec: crate::steam::LbSpec, range: String, start: i64, end: i64, req: String) -> R {
    // Steam 的 around 范围用负偏移（-2..2）。steamworks 的参数是 usize，内部用 `as _`
    // 截断成 32 位 int 传给 SDK，所以 -2 经 isize → usize → i32 原样还原成 -2。global 名次从 1 开始。
    let (s, e) = if range == "around" { (start, end) } else { (start.max(1), end.max(1)) };
    crate::steam::lb_fetch(spec, range, s as isize as usize, e as isize as usize, req)
}

/// 仅开发版：重置本账号的统计（可连成就一起），用于反复测试。
#[tauri::command]
pub fn steam_reset_all(achievements_too: bool) -> R {
    crate::steam::reset_all(achievements_too)
}

// ======================================================================
// 内部
// ======================================================================

/// 通知前端"窗口现在可见"（托盘 / 菜单把窗口捞回来时用）。
///
/// payload.visible 显式给 true：不靠"事件名隐含方向"，
/// 前端就能把 windowVisible 同步成确定值，不必猜这次是显示还是隐藏。
fn emit_shown(window: &WebviewWindow) {
    let _ = window.emit("window-shown", serde_json::json!({ "visible": true, "via": "show" }));
}

/// P0 真机验收：把前端侧观测到的状态合并进 `.tauri-selftest.json`。
///
/// 为什么分两段（Rust 自检 + 前端回填）：
/// 托盘图标、窗口形态只有 Rust 看得见；棋盘格数、题库条数、
/// `data-shell` 是否切过来只有 DOM 看得见。两边各写自己能看到的那一半。
#[tauri::command]
pub fn selftest_fill(app: AppHandle, info: serde_json::Value) {
    #[cfg(debug_assertions)]
    {
        use std::io::Write;

        let path = crate::tray::selftest_path();

        // 读回 Rust 侧已写的那一半
        let mut map: serde_json::Map<String, serde_json::Value> =
            match std::fs::read_to_string(&path) {
                Ok(s) => serde_json::from_str(&s).unwrap_or_default(),
                Err(_) => serde_json::Map::new(),
            };

        if let serde_json::Value::Object(front) = info {
            for (k, v) in front {
                map.insert(k, v);
            }
        }

        map.insert(
            "app_version".into(),
            app.package_info().version.to_string().into(),
        );

        if let Ok(mut f) = std::fs::File::create(&path) {
            let _ = f.write_all(serde_json::to_string_pretty(&map).unwrap_or_default().as_bytes());
        }
    }
    #[cfg(not(debug_assertions))]
    {
        let _ = (app, info);
    }
}
