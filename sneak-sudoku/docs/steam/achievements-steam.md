# 四、成就与 Steam 联动

> 状态：**已实现**。前端 `ui/parts/achievements.js`（`Ach` 模块），Rust `src-tauri/src/steam.rs`。
> 网页预览里已验证本地判定、提示条排队、成就墙；Steam 在线路径（上报 / 对账）待装了 Steam 的机器上按第 5 节实测。

## 1. 职责分工

| 层 | 负责 |
|---|---|
| 前端 `Ach` 模块 | 判定成就（游戏规则都在前端）；维护本地记录 `PROG.ach` 与统计；调 Steam 接口；弹游戏内提示条 |
| Rust `steam.rs` | 只负责和 Steam 传话：`steam_unlock` / `steam_set_stat` / `steam_get_stat` / `steam_is_unlocked` / `steam_store` / `steam_reset_all`（仅开发版） |
| Steam | 保存成就与统计；断网时本地缓存、联网后自动同步。Steam 遮罩在 WebView2 上大概率不显示，以游戏内提示条为准 |

## 2. 前端 `Ach` 模块

```
Ach.event(type, e)      type: finish / unlock / combo / bossKey / edgeHide / paid / petCat / celebrate
  ├─ bumpStats：更新本地统计（PROG.stats.*），返回改动过的统计名
  ├─ check：逐条判定 —— stat 型看统计 ≥ goal；事件型只在 on === type 时判 test(e)
  ├─ 新达成：PROG.ach[id] = 时间戳；saveProg()；提示条「成就解锁 · 名称」（排队）
  └─ pushSteam：steam_unlock(新成就) + steam_set_stat(改动统计) → 最后只 steam_store 一次
```

接入点（都在 `ui/index.template.html`）：

| 事件 | 调用位置 | 数据 |
|---|---|---|
| `finish` | `finish()` 末尾 | `{ d, id, ms, hints, errors, notesUsed, justUnlocked }`（`Ach` 内部补 `now / day / hour`，皮肤与潜行设置直接读 `CFG`） |
| `unlock` | `finish()` 里 `justUnlocked` 为真 | `{ d: 新档位 }` |
| `combo` | `bumpCombo()` → `onComboChanged()`，只在刷新历史最高时 | `{ combo }` |
| `bossKey` | Rust 事件 `boss-key` 且 `bossed && !error` | — |
| `edgeHide` | Rust 事件 `edge-changed` 且变为隐藏 | — |
| `paid` | `statTick()` 里带薪时长增加时（同一分钟去重；统计每 10 分钟才上报一次） | `{ weekMin }` |
| `petCat` | 状态栏 / 标题栏小猫连点 10 下 | — |
| `celebrate` | 通关弹窗开满 5 秒后关闭（`onWinClosed()`） | — |

启动：`bootInner()` 末尾 `LB.flush(); Ach.boot();` —— `boot` 绑定撸猫点击并发起对账。

## 3. 启动对账与容错

`Ach.reconcile()`（Steam 可用时才跑）：

| 情况 | 处理 |
|---|---|
| 成就：Steam 已解锁、本地没有 | 补进 `PROG.ach`，不弹提示（换电脑 / 重装 / 删了存档） |
| 成就：本地已解锁、Steam 没有 | 补报 `steam_unlock`（Steam 没开时解锁的、网页版解锁的） |
| 成就：Steam 后台没有这个 API 名 | `steam_is_unlocked` 报错 → 跳过（例如测试 AppID 480） |
| 统计：Steam 更大 | 写回本地（只增不减） |
| 统计：本地更大 | 报给 Steam |
| `streak_days` | 例外：以本地为准，不同就报给 Steam（断签会变小） |
| 对账后 | 按统计再判一遍 stat 型成就（统计从 Steam 回来可能刚好够了），静默补记并补报；最后一次 `steam_store` |

- **Steam 没开**：`STEAM.available === false`，只记本地；下次带着 Steam 启动时由对账补报。
- **开发版**：照常判定和上报，方便测试；调试面板有「🛠 清空本地成就」和「🛠 重置 Steam 成就与统计」可反复测。正式版没有调试面板，Rust 也拒绝 `steam_reset_all`。
- 排行榜**不**在开发版上传（见 leaderboard.md），成就会。

## 4. Steamworks 后台配置步骤

1. **统计**（统计与成就 → 统计 → 新建）：按 achievements-design.md 第 1 节的 13 个 API 名逐个建
   - 类型：INT；Set By：Client；默认值 0
   - 除 `streak_days` 外都勾"只增不减"（Increment Only）
   - 最大值留空即可；`best_combo` 可填 81
2. **成就**（统计与成就 → 成就 → 新建），共 32 个，逐个填：
   - API 名：与 `ACH_DEFS` 的 `id` 完全一致（大小写敏感）
   - 显示名称、描述：简中 + 英文起步（各语言翻译直接取 `i18n/locale/<语言>.json` 里同名词条）
   - 图标：64×64 JPG，已解锁 / 未解锁各一张，用 `assets/steam/achievements/<API名>.jpg` 与 `<API名>_locked.jpg`
   - 隐藏：`ACH_BOSS_100`、`ACH_PAID_10H`、`ACH_OVERTIME`、`ACH_PET_CAT`、`ACH_STREAK_7`、`ACH_TROPHY_CAT`
   - 进度统计（让 Steam 显示进度条）：

     | 成就 | 统计 | 最小 → 最大 |
     |---|---|---|
     | ACH_FIRST_CLEAR / CLEAR_10 / CLEAR_50 / CLEAR_200 | games_total | 0 → 1 / 10 / 50 / 200 |
     | ACH_CLEAN_20 | clean_games | 0 → 20 |
     | ACH_COMBO_20 | best_combo | 0 → 20 |
     | ACH_BOSS_FIRST / ACH_BOSS_100 | boss_key_count | 0 → 1 / 100 |
     | ACH_EDGE_50 | edge_hide_count | 0 → 50 |
     | ACH_OFFICE_10 | office_games | 0 → 10 |
     | ACH_STREAK_7 | streak_days | 0 → 7 |

3. 排行榜：见 leaderboard.md 第 5 节（`best_d1` ~ `best_d5`）。
4. **点"发布"**，否则改动不生效（最常见的坑）。
5. 把 `src-tauri/src/steam.rs` 的 `STEAM_APP_ID` 从 480 改成正式 AppID 再打正式版。

## 5. 测试清单

用 Steam 已登录的机器、正式 AppID 的开发版（可用调试面板）跑：

- [ ] 首次通关 → 提示条「成就解锁 · 入职第一天」；Steam 客户端「成就」页显示已解锁。
- [ ] 一局零提示零失误 → 同时解锁入职第一天 / 零差错汇报 / 一气呵成，三条提示依次弹出不互相覆盖。
- [ ] 累计类成就进度条在 Steam 里显示正确（如 games_total 7/10）。
- [ ] 老板键藏起 1 次 → 反应神速；躲边、办公皮肤通关计数正确累加。
- [ ] 状态栏小猫快速连点 10 下 → 撸猫（隐藏成就在墙上从 ??? 变成正常显示）。
- [ ] 通关弹窗停留 5 秒以上再关 → 奖杯在手；不到 5 秒关不解锁。
- [ ] 关掉 Steam 通关解锁成就 → 只记本地；打开 Steam 重启游戏 → 自动补报到 Steam。
- [ ] 调试面板「清空本地成就」后重启 → 已解锁成就从 Steam 对账回来，不弹提示。
- [ ] 「重置 Steam 成就与统计」→ Steam 那边清零；重启后本地成就再补报回 Steam。
- [ ] 断签一天后通关 → `streak_days` 变回 1，重启后不会被 Steam 的旧值覆盖。
- [ ] 正式版构建：没有调试面板；`steam_reset_all` 被 Rust 拒绝。
- [ ] 切换到英文 / 日文等界面 → 成就墙、提示条、关于面板文字都是对应语言。
- [ ] 网页预览（无 Steam）→ 成就照常本地解锁，控制台无报错。
