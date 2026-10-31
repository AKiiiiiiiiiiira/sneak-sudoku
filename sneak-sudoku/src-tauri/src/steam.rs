//! Steamworks 接入（上架 Steam 的 P0.1）。
//!
//! 职责只有三件：
//! 1. 启动时初始化 Steam 客户端；没开 Steam / 不是 Steam 账号拥有的副本时
//!    **降级为离线模式**，游戏照常玩，只是不和 Steam 通信。
//! 2. 后台线程定时 `run_callbacks()`（Steam 的异步结果都靠它派发）。
//! 3. 给前端暴露一组最小接口：状态 / 语言 / 成就 / 统计 / 提交。
//!    成就判定与排行榜逻辑在前端（游戏规则都在前端），这里只做"传话"。
//!
//! 编译开关：Cargo feature `steam`（默认开）。关掉后本模块只剩空壳，
//! 所有命令都返回"Steam 不可用"，方便在没有网络拉依赖的机器上编译。
//!
//! 运行时依赖：exe 旁边必须有 `steam_api64.dll`（build.rs 会自动从
//! steamworks-sys 的构建产物里拷到 target/<profile>/）。

use serde::Serialize;

/// Steam AppID。
///
/// ⚠ 还没在 Steamworks 后台拿到正式 AppID 前，用 Valve 的公共测试应用
/// 480（Spacewar）跑通流程 —— 它能初始化、能读语言、能建排行榜，
/// 但成就/统计是 Spacewar 自己的那几个，不是我们的。
/// 拿到正式 AppID 后**只改这一处**。
pub const STEAM_APP_ID: u32 = 480;

/// 返回给前端的 Steam 状态。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SteamStatus {
    /// Steam 客户端初始化成功（在线或离线缓存都算）
    pub available: bool,
    pub app_id: u32,
    /// Steam 的游戏语言（如 "schinese" / "english"），不可用时为空串
    pub language: String,
    /// 当前 Steam 用户昵称，不可用时为空串
    pub persona: String,
}

/// 前端描述一个排行榜：名字 + 排序 + 显示方式（只在第一次创建时生效，
/// 之后以 Steamworks 后台 / 已存在的榜为准）。
#[derive(Debug, Clone, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LbSpec {
    pub board: String,
    /// true = 升序（用时越短越靠前），false = 降序（分钟数越多越靠前）
    pub ascending: bool,
    /// true = 按毫秒时间显示，false = 普通数值
    pub time_display: bool,
}

#[cfg(feature = "steam")]
mod imp {
    use super::{SteamStatus, STEAM_APP_ID};
    use std::sync::OnceLock;
    use std::time::Duration;

    /// 进程内只允许初始化一次（steamworks 的约定）。None = 初始化失败、离线运行。
    static CLIENT: OnceLock<Option<steamworks::Client>> = OnceLock::new();

    /// 不是从 Steam 启动的正式版：交给 Steam 重新拉起，自己立刻退出。
    /// 只在 release 且已换上正式 AppID 时生效 —— 开发期（debug 构建 / 480）
    /// 直接双击 exe 也要能跑。
    pub fn restart_if_needed() -> bool {
        if cfg!(debug_assertions) || STEAM_APP_ID == 480 {
            return false;
        }
        steamworks::restart_app_if_necessary(STEAM_APP_ID.into())
    }

    pub fn init() {
        CLIENT.get_or_init(|| match steamworks::Client::init_app(STEAM_APP_ID) {
            Ok(client) => {
                // 回调泵：100ms 一次足够（成就弹窗、排行榜结果都不需要更快）。
                // Client 是 Send + Sync + Clone，克隆一份给后台线程。
                let pump = client.clone();
                std::thread::Builder::new()
                    .name("steam-callbacks".into())
                    .spawn(move || loop {
                        pump.run_callbacks();
                        std::thread::sleep(Duration::from_millis(100));
                    })
                    .ok();
                eprintln!("[Steam] 已初始化，AppID {}", STEAM_APP_ID);
                Some(client)
            }
            Err(e) => {
                eprintln!("[Steam] 初始化失败，离线运行：{:?}", e);
                crate::applog::write("warn", &format!("Steam 初始化失败，离线运行：{:?}", e));
                None
            }
        });
    }

    fn client() -> Option<&'static steamworks::Client> {
        CLIENT.get().and_then(|c| c.as_ref())
    }

    // ------------------------------------------------------------------
    // 排行榜（docs/steam/leaderboard.md）
    //
    // Steam 的排行榜接口全是异步回调，结果在回调线程（run_callbacks 那个）里到。
    // 所以命令本身立即返回，结果通过事件推给前端：
    //   lb-uploaded { req, board, ok, error, score, changed, rankNew, rankPrev }
    //   lb-entries  { req, board, range, ok, error, entries: [{ rank, name, score, details, me }] }
    // req 是前端自带的请求号，原样带回，前端靠它对上是哪一次请求。
    // ------------------------------------------------------------------
    use super::LbSpec;
    use std::collections::HashMap;
    use std::sync::Mutex;
    use tauri::Emitter;

    static APP: OnceLock<tauri::AppHandle> = OnceLock::new();
    /// 排行榜句柄按名字缓存：find_or_create 只在第一次用到某个榜时调用。
    static BOARDS: OnceLock<Mutex<HashMap<String, steamworks::Leaderboard>>> = OnceLock::new();

    pub fn attach(app: &tauri::AppHandle) {
        let _ = APP.set(app.clone());
    }

    fn emit(event: &str, payload: serde_json::Value) {
        if let Some(app) = APP.get() {
            let _ = app.emit(event, payload);
        }
    }

    fn boards() -> &'static Mutex<HashMap<String, steamworks::Leaderboard>> {
        BOARDS.get_or_init(|| Mutex::new(HashMap::new()))
    }

    /// 拿到排行榜句柄后执行 f；拿不到时把错误交给 on_err。
    fn with_board<F, E>(spec: &LbSpec, f: F, on_err: E)
    where
        F: FnOnce(&'static steamworks::Client, steamworks::Leaderboard) + Send + 'static,
        E: FnOnce(String) + Send + 'static,
    {
        let c = match client() {
            Some(c) => c,
            None => return on_err("Steam 不可用".into()),
        };
        if let Some(lb) = boards().lock().ok().and_then(|m| m.get(&spec.board).cloned()) {
            return f(c, lb);
        }
        let name = spec.board.clone();
        let sort = if spec.ascending {
            steamworks::LeaderboardSortMethod::Ascending
        } else {
            steamworks::LeaderboardSortMethod::Descending
        };
        let display = if spec.time_display {
            steamworks::LeaderboardDisplayType::TimeMilliSeconds
        } else {
            steamworks::LeaderboardDisplayType::Numeric
        };
        c.user_stats().find_or_create_leaderboard(&spec.board, sort, display, move |res| match res {
            Ok(Some(lb)) => {
                if let Ok(mut m) = boards().lock() {
                    m.insert(name, lb.clone());
                }
                f(c, lb)
            }
            Ok(None) => on_err(format!("排行榜不存在：{}", name)),
            Err(e) => on_err(format!("查找排行榜失败：{}", e)),
        });
    }

    pub fn lb_upload(spec: LbSpec, score: i32, details: Vec<i32>, keep_best: bool, req: String) -> Result<(), String> {
        client().ok_or_else(|| "Steam 不可用".to_string())?;
        let board = spec.board.clone();
        let (board2, req2) = (board.clone(), req.clone());
        with_board(
            &spec,
            move |c, lb| {
                let method = if keep_best {
                    steamworks::UploadScoreMethod::KeepBest
                } else {
                    steamworks::UploadScoreMethod::ForceUpdate
                };
                let details: Vec<i32> = details.into_iter().take(64).collect();
                c.user_stats().upload_leaderboard_score(&lb, method, score, &details, move |res| {
                    let v = match res {
                        Ok(Some(u)) => serde_json::json!({
                            "req": req, "board": board, "ok": true, "score": u.score,
                            "changed": u.was_changed, "rankNew": u.global_rank_new, "rankPrev": u.global_rank_previous,
                        }),
                        Ok(None) => serde_json::json!({ "req": req, "board": board, "ok": false, "error": "上传无结果" }),
                        Err(e) => serde_json::json!({ "req": req, "board": board, "ok": false, "error": e.to_string() }),
                    };
                    emit("lb-uploaded", v);
                });
            },
            move |err| emit("lb-uploaded", serde_json::json!({ "req": req2, "board": board2, "ok": false, "error": err })),
        );
        Ok(())
    }

    pub fn lb_fetch(spec: LbSpec, range: String, start: usize, end: usize, req: String) -> Result<(), String> {
        client().ok_or_else(|| "Steam 不可用".to_string())?;
        let board = spec.board.clone();
        let (board2, range2, req2) = (board.clone(), range.clone(), req.clone());
        with_board(
            &spec,
            move |c, lb| {
                let request = match range.as_str() {
                    "around" => steamworks::LeaderboardDataRequest::GlobalAroundUser,
                    "friends" => steamworks::LeaderboardDataRequest::Friends,
                    _ => steamworks::LeaderboardDataRequest::Global,
                };
                c.user_stats().download_leaderboard_entries(&lb, request, start, end, 8, move |res| {
                    let v = match res {
                        Ok(list) => {
                            let me = c.user().steam_id();
                            let friends = c.friends();
                            let entries: Vec<serde_json::Value> = list
                                .iter()
                                .map(|e| {
                                    serde_json::json!({
                                        "rank": e.global_rank,
                                        "name": friends.get_friend(e.user).name(),
                                        "score": e.score,
                                        "details": e.details,
                                        "me": e.user == me,
                                    })
                                })
                                .collect();
                            serde_json::json!({ "req": req, "board": board, "range": range, "ok": true, "entries": entries })
                        }
                        Err(e) => serde_json::json!({ "req": req, "board": board, "range": range, "ok": false, "error": e.to_string() }),
                    };
                    emit("lb-entries", v);
                });
            },
            move |err| emit("lb-entries", serde_json::json!({ "req": req2, "board": board2, "range": range2, "ok": false, "error": err })),
        );
        Ok(())
    }

    pub fn status() -> SteamStatus {
        match client() {
            Some(c) => SteamStatus {
                available: true,
                app_id: STEAM_APP_ID,
                language: c.apps().current_game_language(),
                persona: c.friends().name(),
            },
            None => SteamStatus {
                available: false,
                app_id: STEAM_APP_ID,
                language: String::new(),
                persona: String::new(),
            },
        }
    }

    fn need() -> Result<&'static steamworks::Client, String> {
        client().ok_or_else(|| "Steam 不可用".to_string())
    }

    pub fn unlock(name: &str) -> Result<(), String> {
        need()?
            .user_stats()
            .achievement(name)
            .set()
            .map_err(|_| format!("解锁成就失败：{}", name))
    }

    pub fn is_unlocked(name: &str) -> Result<bool, String> {
        need()?
            .user_stats()
            .achievement(name)
            .get()
            .map_err(|_| format!("读取成就失败：{}", name))
    }

    pub fn set_stat_i32(name: &str, value: i32) -> Result<(), String> {
        need()?
            .user_stats()
            .set_stat_i32(name, value)
            .map_err(|_| format!("写统计失败：{}", name))
    }

    pub fn get_stat_i32(name: &str) -> Result<i32, String> {
        need()?
            .user_stats()
            .get_stat_i32(name)
            .map_err(|_| format!("读统计失败：{}", name))
    }

    /// 把本地改动提交给 Steam。成就弹窗是在这一步出现的。
    pub fn store() -> Result<(), String> {
        need()?
            .user_stats()
            .store_stats()
            .map_err(|_| "提交统计失败".to_string())
    }

    /// 仅开发版：清空本账号在本游戏下的统计（可选连成就一起）。
    pub fn reset_all(achievements_too: bool) -> Result<(), String> {
        if !cfg!(debug_assertions) {
            return Err("只在开发版可用".into());
        }
        let us = need()?.user_stats();
        us.reset_all_stats(achievements_too)
            .map_err(|_| "重置失败".to_string())?;
        us.store_stats().map_err(|_| "提交失败".to_string())
    }
}

/// 关掉 `steam` feature 时的空壳：所有接口都报"不可用"，游戏照常离线运行。
#[cfg(not(feature = "steam"))]
mod imp {
    use super::{SteamStatus, STEAM_APP_ID};
    const OFF: &str = "本构建未启用 Steam（cargo feature `steam`）";
    pub fn restart_if_needed() -> bool { false }
    pub fn init() {}
    pub fn status() -> SteamStatus {
        SteamStatus { available: false, app_id: STEAM_APP_ID, language: String::new(), persona: String::new() }
    }
    pub fn attach(_: &tauri::AppHandle) {}
    pub fn lb_upload(_: super::LbSpec, _: i32, _: Vec<i32>, _: bool, _: String) -> Result<(), String> { Err(OFF.into()) }
    pub fn lb_fetch(_: super::LbSpec, _: String, _: usize, _: usize, _: String) -> Result<(), String> { Err(OFF.into()) }
    pub fn unlock(_: &str) -> Result<(), String> { Err(OFF.into()) }
    pub fn is_unlocked(_: &str) -> Result<bool, String> { Err(OFF.into()) }
    pub fn set_stat_i32(_: &str, _: i32) -> Result<(), String> { Err(OFF.into()) }
    pub fn get_stat_i32(_: &str) -> Result<i32, String> { Err(OFF.into()) }
    pub fn store() -> Result<(), String> { Err(OFF.into()) }
    pub fn reset_all(_: bool) -> Result<(), String> { Err(OFF.into()) }
}

pub use imp::*;
