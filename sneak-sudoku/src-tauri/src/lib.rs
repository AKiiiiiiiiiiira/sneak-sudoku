//! Sneak Sudoku 应用装配。
//!
//! 进度：P0 骨架 / P1 托盘+桌面层 / P2 贴边隐藏 / 老板键 / 设置页。
//! 模块分工见各自文件头注释。

mod applog;
mod boss;
mod commands;
mod edge;
mod hotkey;
mod i18n;
mod menu;
mod monitor;
mod steam;
mod store;
mod tray;
mod webview;
mod win;

use tauri::Manager;

/// 托盘图标 ID，全局唯一。菜单项与窗口唤醒都靠它反查 TrayIcon。
pub const TRAY_ID: &str = "main";

/// 老板键默认组合。改这里要同步 `hotkey::CANDIDATES` 与前端 SETTINGS。
pub const BOSS_KEY_DEFAULT: &str = "Ctrl+Alt+S";

pub fn run() {
    // 崩溃也要留下记录：最先装（后面任何一步 panic 都能被记到 crash.log）
    applog::install_panic_hook();

    // 正式版不是从 Steam 启动的：交给 Steam 重新拉起，本进程立刻退出
    if steam::restart_if_needed() {
        return;
    }
    // 没有 WebView2 运行时界面出不来：弹原生提示框引导安装，然后退出
    if !webview::ensure() {
        return;
    }
    // Steam 初始化失败不影响游戏，只是离线运行（成就/排行不上报）
    steam::init();

    tauri::Builder::default()
        .setup(|app| {
            // 排行榜等异步结果要通过事件推给前端，Steam 模块得拿到 AppHandle
            steam::attach(app.handle());
            tray::install(app.handle())?;
            // 装上「不进 Alt+Tab」需要的样式位（任务栏那半靠 skipTaskbar）
            if let Ok(w) = main_window(app.handle()) {
                let _ = win::setup_window_traits(&w);
            }

            // ---- 老板键：独立线程 RegisterHotKey，不经 JS ----
            // 放在窗口创建之后注册：热键触发时会 get_webview_window("main")，
            // 窗口还不存在的话第一次按会落空。
            let hk = hotkey::register(app.handle(), BOSS_KEY_DEFAULT);
            if hk.occupied {
                eprintln!(
                    "[老板键] 候选表（F9/F12/S/Q 各档）全被占用，\
                     已退化为窗口内监听（聚焦窗口时可用）"
                );
            } else {
                eprintln!("[老板键] 已生效：{}", hk.active);
            }

            // ---- 贴边隐藏：启动 hover 轮询线程 ----
            // reset() 先把三个原子量清干净：万一上次是"隐藏态"被强杀的
            // （任务管理器结束进程 / 崩溃），HIDDEN 会残留 true，
            // 导致本次启动后轮询线程一上来就误判为"已隐藏"而永不工作。
            edge::reset();
            boss::reset();
            edge::spawn_watch(app.handle().clone());

            // P0 真机验收：debug 构建下把托盘/窗口自检结果落盘，供
            // tools/verify_tauri.js 读取。release 不做任何写盘动作。
            #[cfg(debug_assertions)]
            tray::selftest(app.handle());
            Ok(())
        })
        .on_window_event(|window, event| {
            // 关闭按钮不退出，而是收进托盘 —— Tauri v2 默认「关最后一窗即停 app」，
            // 不拦住 CloseRequested 的话进程会直接结束。
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
                // 可见性变了，托盘菜单的「显示/隐藏窗口」要跟着换文案
                let app = window.app_handle().clone();
                tray::rebuild_menu(&app, &tray::flags()).ok();
            }
        })
        .invoke_handler(tauri::generate_handler![
            // 托盘
            commands::tray_show,
            commands::tray_hide,
            commands::tray_toggle,
            commands::tray_status,
            commands::tray_set_menu,
            commands::tray_set_title,
            // 窗口
            commands::win_set_opacity,
            commands::win_set_always_on_top,
            commands::win_set_capture_protection,
            commands::win_set_size,
            commands::win_set_size_raw,
            commands::win_snap,
            commands::win_center,
            commands::win_toggle_maximize,
            commands::win_minimize,
            commands::win_rect,
            commands::screen_info,
            // 贴边隐藏（§7.6）
            commands::win_toggle_hide,
            commands::win_hide_to,
            commands::win_edge_state,
            commands::edge_set_peek,
            commands::edge_set_anim,
            commands::edge_set_auto_hide,
            commands::edge_set_mode,
            commands::label_probe,
            // 老板键（§7.7）
            commands::boss_register,
            commands::boss_unregister,
            commands::boss_status,
            // 设置 / 元信息
            commands::settings_sync,
            commands::app_get_menu_spec,
            commands::app_quit,
            commands::app_version,
            commands::app_build_info,
            // 存档落盘 / 日志（上架 Steam：云存档、崩溃记录）
            commands::store_load,
            commands::store_save,
            commands::store_remove,
            commands::log_write,
            // Steam
            commands::steam_status,
            commands::steam_unlock,
            commands::steam_is_unlocked,
            commands::steam_set_stat,
            commands::steam_get_stat,
            commands::steam_store,
            commands::steam_reset_all,
            commands::lb_upload,
            commands::lb_fetch,
            // 验收辅助
            commands::selftest_fill,
        ])
        .build(tauri::generate_context!())
        .expect("Sneak Sudoku 启动失败")
        .run(|_app, event| match event {
            // 退出路径：一定要注销热键，否则 Ctrl+Alt+S 会被系统一直占着，
            // 下次启动会误判成"被别的软件占用"而降级。
            // 两种事件都处理：ExitRequested 是"要退"，Exit 是"退完了"，
            // 前者可能随后被 prevent_exit 取消，所以两个都要接。
            tauri::RunEvent::ExitRequested { .. } | tauri::RunEvent::Exit => {
                hotkey::shutdown();
            }
            _ => {}
        });
}

/// 取主窗口。托盘可能在窗口隐藏时被点击，所以每次都要现查而不是缓存。
pub fn main_window<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
) -> tauri::Result<tauri::WebviewWindow<R>> {
    app.get_webview_window("main")
        .ok_or_else(|| tauri::Error::WindowNotFound)
}
