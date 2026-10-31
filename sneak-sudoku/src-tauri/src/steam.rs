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
    pub fn unlock(_: &str) -> Result<(), String> { Err(OFF.into()) }
    pub fn is_unlocked(_: &str) -> Result<bool, String> { Err(OFF.into()) }
    pub fn set_stat_i32(_: &str, _: i32) -> Result<(), String> { Err(OFF.into()) }
    pub fn get_stat_i32(_: &str) -> Result<i32, String> { Err(OFF.into()) }
    pub fn store() -> Result<(), String> { Err(OFF.into()) }
    pub fn reset_all(_: bool) -> Result<(), String> { Err(OFF.into()) }
}

pub use imp::*;
