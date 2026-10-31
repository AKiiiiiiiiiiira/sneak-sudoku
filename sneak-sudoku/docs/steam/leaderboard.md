# 二、排行榜与 Steam 联动（设计稿）

> 状态：待实现。底座（`steam.rs` 初始化与回调线程）已就绪，本文件描述要新增的部分。

## 1. 排行榜规划

| 排行榜名 | 内容 | 排序 | 显示类型 | 上传方式 | 创建方式 |
|---|---|---|---|---|---|
| `best_d1` ~ `best_d5` | 各难度最快通关 | 升序 | 时间（毫秒） | 只保留最好 | 后台预建 |
| `p_<题号>`（如 `p_1000057`） | 每道题一个榜，对应游戏里已做好的"前 10 名 + 我的名次"浮窗 | 升序 | 时间（毫秒） | 只保留最好 | 代码里首次用到时自动创建 |
| `paid_<周编号>`（如 `paid_2026-10-26`） | 本周带薪数独时长（周编号 = 本周一日期，与 `weekId()` 一致） | 降序 | 数值（分钟） | 每次覆盖 | 代码里自动创建 |

每条成绩附带的整数数组（最多 64 个）：`[提示次数, 错误次数, 难度, 是否用过笔记]`，界面据此标出"纯净局"。

## 2. 上传规则（防作弊）

Steam 排行榜默认**信任客户端**，前端时间被改了它也照收。

| 规则 | 说明 |
|---|---|
| 只收零提示的局 | `S.hints === 0` 才上传到 `best_*` 和 `p_*`；用了提示的局只记本地。 |
| 最低用时门槛 | 低于门槛直接不传：菜鸟 20 秒、休闲 40 秒、标准 60 秒、专家 90 秒、大师 120 秒（上线后按真实分布调）。 |
| 开发版不上传 | `BUILD.dev === true` 时一律不传（调试面板的「立刻通关」会产生 00:0x 的成绩）。 |
| 离线补传 | 上传失败（离线 / Steam 没开）就存进 `PROG.lbQueue`，下次启动或下次通关时补传，最多保留 50 条。 |
| 进阶：可信排行榜 | 后台把排行榜设成只允许服务器写入，由自己的服务器用发行商 Web API 写分，服务器可重放操作记录验证。上线初期不做。 |

## 3. Rust 侧（steam.rs 新增）

用到的 steamworks-rs 接口：`find_or_create_leaderboard`、`upload_leaderboard_score`、`download_leaderboard_entries`
（排序 `LeaderboardSortMethod::Ascending/Descending`，显示 `LeaderboardDisplayType::TimeMilliSeconds/Numeric`，
上传 `UploadScoreMethod::KeepBest/ForceUpdate`，下载范围 `LeaderboardDataRequest::Global/GlobalAroundUser/Friends`）。

这些都是异步回调，结果在回调线程里拿到。约定：

| 命令 | 参数 | 返回 |
|---|---|---|
| `lb_upload` | `{ board, score, details, keepBest, ascending, timeDisplay }` | 立即返回；结果通过事件 `lb-uploaded` 推给前端：`{ board, ok, newBest, globalRank }` |
| `lb_fetch` | `{ board, range: "global" \| "around" \| "friends", start, end }` | 立即返回；结果通过事件 `lb-entries` 推给前端：`{ board, range, entries: [{ rank, name, score, details }] }` |

- 排行榜句柄按名字缓存在 `Mutex<HashMap<String, Leaderboard>>` 里，避免每次都查找。
- 每题一个榜的数量会随玩家覆盖面增长到几百个，`find_or_create` 只在第一次用到时调用。

## 4. 前端

```
finish()
  └─ 满足上传规则 → Bridge.call('lb_upload', { board: 'p_' + id, score: ms, details: [...] })
                   → Bridge.call('lb_upload', { board: 'best_d' + d, ... })
statTick() 每周带薪时长变化时（节流：最多 5 分钟一次）
  └─ Bridge.call('lb_upload', { board: 'paid_' + weekId(now), score: 分钟, keepBest: false, ascending: false })

fillLeaderboard()（已有，现在是"—"占位）
  ├─ 打开时：lb_fetch(global, 1..10) + lb_fetch(around, 0..0) 取"我的名次"
  ├─ 收到 lb-entries 事件 → 填表；离线 / 网页版 → 保持现在的本机最好成绩兜底
  └─ 新增「全球 / 好友」切换
```

- `best_*` 榜可在「最佳成绩和成就」页里每档显示全球名次。
- `paid_*` 好友榜放进「摸鱼统计」页："本周好友带薪排行"。

## 5. Steamworks 后台

1. 统计与成就 → 排行榜：新建 `best_d1` ~ `best_d5`（升序、时间毫秒）。`p_*`、`paid_*` 由代码自动创建，无需预建。
2. 开发期用 AppID 480 也能建排行榜、跑通上传下载，只是榜在 Spacewar 名下。

## 6. 测试清单

- [ ] 通关一局零提示 → `p_<id>`、`best_d<n>` 各出现一条，名次正确。
- [ ] 用了提示 / 开发版 / 低于门槛 → 不上传。
- [ ] 断网通关 → 进补传队列；联网重启后补传成功。
- [ ] 排行榜浮窗：全球前 10、我的名次、好友切换都正常；离线时显示本机最好成绩。
