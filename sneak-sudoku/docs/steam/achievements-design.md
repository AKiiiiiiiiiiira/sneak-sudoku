# 三、成就系统策划

> 状态：**已实现**（`ui/parts/achievements.js` 的 `ACH_DEFS` / `ACH_STATS`）。共 32 个成就、13 个统计字段。
> 成就名称一律用办公口吻：被同事瞄到也像工作软件，与游戏的伪装定位一致。名称与描述 8 种语言都已翻译（i18n/locale）。

## 1. 统计字段（Steam 后台 Stats）

全部为整数（INT）、只增不减（`streak_days` 除外，见下）、客户端写入。带数量的成就绑定到这些字段，Steam 会自动显示进度条（如"37/50"）。

| API 名 | 含义 | 本地来源 | 何时更新 |
|---|---|---|---|
| `games_total` | 总通关局数 | `games[1..5]` 之和 | 每次通关 |
| `games_d1` ~ `games_d5` | 各难度通关局数 | `PROG.stats.games[d]` | 每次通关 |
| `clean_games` | 零提示通关局数 | `PROG.stats.clean` | 零提示通关时 |
| `best_combo` | 历史最高连击 | `PROG.stats.bestCombo` | 连击刷新纪录时 |
| `boss_key_count` | 按老板键的次数 | `PROG.stats.boss` | 每次藏起（`boss-key` 且 `bossed`） |
| `edge_hide_count` | 躲边次数 | `PROG.stats.edge` | 每次滑进屏幕边 |
| `office_games` | 用办公皮肤通关的局数 | `PROG.stats.office` | 办公皮肤下通关 |
| `paid_minutes` | 累计带薪分钟数 | `PROG.stats.paidTotal / 60000` | 统计采样时，最多 10 分钟报一次 |
| `streak_days` | 当前连续打卡天数 | `PROG.stats.streak` | 每天第一次通关时（断一天重置为 1） |

> `streak_days` 会变小。Steam 后台不要勾"只增不减"（Increment Only），否则断签后写不进去。

## 2. 成就表（32 个）

### A. 职场晋升（进度类）
| API 名 | 成就名 | 解锁条件 | 判定 | 隐藏 |
|---|---|---|---|---|
| `ACH_FIRST_CLEAR` | 入职第一天 | 首次通关任意一局 | games_total ≥ 1 | |
| `ACH_CLEAR_10` | 转正 | 累计通关 10 局 | games_total ≥ 10 | |
| `ACH_CLEAR_50` | 骨干员工 | 累计通关 50 局 | games_total ≥ 50 | |
| `ACH_CLEAR_200` | 部门元老 | 累计通关 200 局 | games_total ≥ 200 | |
| `ACH_ALL_PUZZLES` | 公司合伙人 | 题库里的每一道题都通关过（当前 1000 题） | 通关时检查 `PROG.cleared` | |
| `ACH_UNLOCK_D2` | 升职：休闲 | 解锁「休闲」难度 | `unlock` 事件 | |
| `ACH_UNLOCK_D3` | 升职：标准 | 解锁「标准」难度 | `unlock` 事件 | |
| `ACH_UNLOCK_D4` | 升职：专家 | 解锁「专家」难度 | `unlock` 事件 | |
| `ACH_UNLOCK_D5` | 升职：大师 | 解锁「大师」难度 | `unlock` 事件 | |
| `ACH_ALL_D5` | 年度最佳员工 | 大师档的每一道题都通关过 | 通关时检查 | |

> 解锁码（开发版专用）解锁的难度不触发 `ACH_UNLOCK_*`：只有 `finish()` 里正常通关升档（`justUnlocked`）才发 `unlock` 事件。

### B. 工作能力（技巧类）
| API 名 | 成就名 | 解锁条件 | 判定 | 隐藏 |
|---|---|---|---|---|
| `ACH_CLEAN_1` | 零差错汇报 | 一局不用提示通关 | hints = 0 | |
| `ACH_CLEAN_20` | 质量标兵 | 累计 20 局不用提示通关 | clean_games ≥ 20 | |
| `ACH_COMBO_20` | 效率之星 | 一局里连续填对 20 格 | best_combo ≥ 20 | |
| `ACH_PERFECT_RUN` | 一气呵成 | 不用提示、不填错任何一格通关 | hints = 0 且 errors = 0 | |
| `ACH_NO_NOTES` | 心算达人 | 标准档及以上，一条笔记都不记通关 | d ≥ 3 且没用过笔记 | |
| `ACH_SPEED_D1` | 准时交付 | 菜鸟档 3 分钟内通关 | | |
| `ACH_SPEED_D3` | 提前完成 KPI | 标准档 10 分钟内通关 | | |
| `ACH_SPEED_D5` | 超额完成 | 大师档 25 分钟内通关 | | |

### C. 摸鱼艺术（主题类）
| API 名 | 成就名 | 解锁条件 | 判定 | 隐藏 |
|---|---|---|---|---|
| `ACH_BOSS_FIRST` | 反应神速 | 第一次按下老板键 | boss_key_count ≥ 1 | |
| `ACH_BOSS_100` | 老板一回头 | 累计按老板键 100 次 | boss_key_count ≥ 100 | ✓ |
| `ACH_EDGE_50` | 贴墙走 | 躲边 50 次 | edge_hide_count ≥ 50 | |
| `ACH_OFFICE_10` | Excel 高手 | 用办公皮肤通关 10 局 | office_games ≥ 10 | |
| `ACH_STEALTH_CLEAR` | 隐身术 | 潜行透明度 20% 下通关一局 | 潜行模式且透明度 ≤ 20% | |
| `ACH_PAID_1H` | 带薪练习生 | 一周之内带薪满 1 小时 | 本周带薪 ≥ 60 分钟 | |
| `ACH_PAID_10H` | 首席摸鱼官 | 一周之内带薪满 10 小时 | 本周带薪 ≥ 600 分钟 | ✓ |
| `ACH_MONDAY` | 周一综合症 | 周一 9:00–10:00 之间通关 | | |
| `ACH_FRIDAY` | 等下班 | 周五 17:00–18:00 之间通关 | | |
| `ACH_LUNCH` | 午休不午睡 | 12:00–13:00 之间通关 | | |
| `ACH_OVERTIME` | 加班也要摸 | 21:00 以后通关 | | ✓ |

### D. 彩蛋（隐藏）
| API 名 | 成就名 | 解锁条件 | 判定 | 隐藏 |
|---|---|---|---|---|
| `ACH_PET_CAT` | 撸猫 | 连续点状态栏（或标题栏）的小猫 10 次 | 每次间隔 ≤ 1.5 秒；每点一下小猫眯眼 | ✓ |
| `ACH_STREAK_7` | 全勤奖 | 连续 7 天每天至少通关一局 | streak_days ≥ 7 | ✓ |
| `ACH_TROPHY_CAT` | 奖杯在手 | 通关后把庆祝画面完整看满 5 秒 | 通关弹窗开着满 5 秒再关 | ✓ |

时间类成就（周一 / 周五 / 午休 / 加班）以**本机时钟、通关那一刻**为准。

## 3. 新增的数据

| 字段 | 位置 | 用途 |
|---|---|---|
| `PROG.ach` | 进度存档 | `{ API名: 解锁时间戳 }`，本地成就记录（离线、网页预览、展示用） |
| `PROG.stats.paidTotal` / `bestCombo` / `boss` / `edge` / `office` / `streak` / `lastDay` | 进度存档 | 统计字段的本地副本 |
| `PROG.lbQueue` | 进度存档 | 排行榜补传队列（见 leaderboard.md） |
| `S.errors`、`S.notesUsed` | 单局状态（随存档续局） | 判定一气呵成、心算达人；也写进排行榜 details |

## 4. 游戏内展示

- 「最佳成绩和成就」页底部成就墙：标题「成就 N / 32」，网格排列；已解锁彩色、未解锁灰色；隐藏成就未解锁时显示 ❔ / ???。
- 绑定统计的成就显示进度（如 7/10），悬停看描述。
- 解锁时弹游戏内提示条「成就解锁 · 成就名」+ 描述，多个依次排队；状态栏小猫开心一下。
- 「关于」面板显示「你已解锁成就 N / 32」。

## 5. 美术（已出第一版）

- 每个成就两张 **64×64** JPG（已解锁 / 未解锁），共 64 张，在 `assets/steam/achievements/`：
  `<API名>.jpg`、`<API名>_locked.jpg`；`preview.png` 是一览图，只用来检查，不上传。
- 生成：`cd tools && node make_ach_icons.js`（首次先 `npm install`）。猫头、奖杯直接读 `ui/parts/cat.js`，
  改了游戏里的猫重跑一次就同步；每个成就的场景（底色、道具、数字牌）在脚本的 `ICONS` 表里配。
- 风格：像素起司猫 + 一个道具；四类成就四种底色（职场蓝 / 能力绿 / 摸鱼紫 / 彩蛋橙，「加班也要摸」用夜色）。
  带数量的成就右下角挂数字牌（10 / 50 / 200 / 1H …）。
- 未解锁：同图去色压暗。
- 想换成正式美术：直接用同名文件覆盖即可，后台上传时按 API 名对应。
