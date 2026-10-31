# 二、排行榜与 Steam 联动

> 状态：**已实现**。Rust：`src-tauri/src/steam.rs`（`lb_upload` / `lb_fetch`）、`commands.rs`；前端：`ui/parts/leaderboard.js`（`LB` 模块）。
> 还没在真 Steam 上跑过（开发机没装 Steam），上架前按第 6 节测试清单走一遍。

## 1. 排行榜规划

| 排行榜名 | 内容 | 排序 | 显示类型 | 上传方式 | 创建方式 |
|---|---|---|---|---|---|
| `best_d1` ~ `best_d5` | 各难度最快通关 | 升序 | 时间（毫秒） | 只保留最好（KeepBest） | 后台预建（代码也会 find_or_create 兜底） |
| `p_<题号>`（如 `p_1000057`） | 每道题一个榜，对应计时器悬停的"前 10 名 + 我的名次"浮窗 | 升序 | 时间（毫秒） | 只保留最好 | 代码里首次用到时自动创建 |
| `paid_<周编号>`（如 `paid_2026-10-26`） | 本周带薪数独分钟数（周编号 = 本周一日期，与 `weekId()` 一致） | 降序 | 数值 | 每次覆盖（ForceUpdate） | 代码里自动创建 |

每条成绩附带 details：`[提示次数, 填错次数, 难度, 是否记过笔记(0/1)]`。

## 2. 上传规则（防作弊）

| 规则 | 实现 |
|---|---|
| 只收零提示的局 | `hints === 0` 才上传 `p_*` / `best_*`；用了提示只记本地 |
| 最低用时门槛 | `LB_MIN_MS`：菜鸟 20 秒、休闲 40 秒、标准 60 秒、专家 90 秒、大师 120 秒 |
| 开发版不上传 | `BUILD.dev === true` 时一律不传（含带薪榜） |
| 离线补传 | 上传失败 / Steam 不可用 → `PROG.lbQueue`（最多 50 条，随进度存档落盘）。启动时（`LB.flush()`）和每次通关后补传；补传失败就原样放回，下次再试。覆盖型（带薪榜）同一个榜只留最新一条 |
| 带薪榜节流 | 分钟数涨了才传，同一周最多 5 分钟一次 |
| 进阶：可信排行榜 | 后台把榜设成只允许服务器写入，由自己的服务器用发行商 Web API 写分。上线初期不做 |

## 3. Rust 侧

| 命令 | 参数 | 结果事件 |
|---|---|---|
| `lb_upload` | `spec: { board, ascending, timeDisplay }`、`score: i32`、`details: i32[]`、`keepBest`、`req` | `lb-uploaded`：`{ req, board, ok, error, score, changed, rankNew, rankPrev }` |
| `lb_fetch` | `spec`、`range: "global" \| "around" \| "friends"`、`start`、`end`、`req` | `lb-entries`：`{ req, board, range, ok, error, entries: [{ rank, name, score, details, me }] }` |

- 两个命令都立即返回，结果在 Steam 回调线程里拿到后用 `app.emit` 推回前端；前端按 `req` 对上是哪一次调用，10 秒没回来按失败处理。
- 排行榜句柄按名字缓存在 `Mutex<HashMap<String, Leaderboard>>`，`find_or_create` 每个榜只调一次。
- `global` 范围起点钳到 ≥1；`around` 的 `start/end` 可以为负（-2..2 = 我上下各 2 名）。
- 好友名字取 `friends().get_friend(id).name()`；`me` 由 `user().steam_id()` 比出来。
- 没编 `steam` 特性（stub）或 Steam 不可用时命令直接报错，前端 `LB.call` 把它当成 `ok:false`（进补传队列）。

## 4. 前端

```
finish() → LB.onFinish({ d, id, ms, hints, errors, notesUsed })
  └─ 满足上传规则 → 上传 p_<id> 与 best_d<d>；p_ 榜名次变化 → 状态栏「🏆 本题全球第 N 名」
statTick() → LB.onPaidTick(weekId, 本周带薪分钟)        （内部节流）
fillLeaderboard()（计时器悬停浮窗）
  ├─ 先画本机最好成绩占位
  └─ LB.fillPopup(id)：global 1..10 + around 0..0（我的名次），60 秒缓存；离线 / 网页版保持占位
showStats()（摸鱼统计页，非办公皮肤且 Steam 可用时）
  └─ LB.fillFriendsPaid()：本周好友带薪排行前 10
启动 → LB.flush() 补传
```

悬停浮窗是 `pointer-events:none`（不挡鼠标），所以没做"全球 / 好友"切换按钮：好友维度放在摸鱼统计页的带薪榜里。

## 5. Steamworks 后台配置步骤

1. 统计与成就 → 排行榜 → 新建 5 个：`best_d1`、`best_d2`、`best_d3`、`best_d4`、`best_d5`
   - 排序方式：升序（Ascending）
   - 显示类型：时间（毫秒）
   - 社区可见：按需勾选
   - 写入：允许客户端写入（不要勾"仅受信任的写入"，否则客户端上传会失败）
2. `p_*`、`paid_*` 不用预建，代码首次用到时自动创建。
3. 点**发布**。
4. 开发期用 AppID 480 也能建榜、跑通上传下载，只是榜在 Spacewar 名下。

## 6. 测试清单

前提：正式版构建（开发版不上传），Steam 已登录。

- [ ] 零提示、用时超过门槛通关 → `p_<id>`、`best_d<n>` 各出现一条；状态栏出现「🏆 本题全球第 N 名」。
- [ ] 再通关同一题但更慢 → 榜上成绩不变（KeepBest），不弹名次。
- [ ] 用了提示 / 低于门槛 / 开发版 → 不上传（`PROG.lbQueue` 也不增加）。
- [ ] 断网或关掉 Steam 通关 → 进补传队列；联网重启后自动补传，队列清空。
- [ ] 计时器悬停：先显示本机最好成绩，1 秒内换成全球前 10 + 我的名次；60 秒内再悬停不重复请求。
- [ ] 题库里没人玩过的题 → 浮窗显示「还没有人上榜，来当第一个」。
- [ ] 摸鱼统计页：好友带薪排行能列出好友名字和时长，自己那行高亮；没有数据时显示提示文案。
- [ ] 工作日 9:00–18:00 挂机计时 5 分钟以上 → `paid_<本周一>` 榜分数随之增加。
- [ ] 网页预览（`ui/index.html?debug=1`）里所有排行榜入口都不报错，只显示本机数据。
