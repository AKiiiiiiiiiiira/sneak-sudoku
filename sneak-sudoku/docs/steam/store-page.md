# 五、商店页素材

> 文案是可直接粘贴的初稿；Steamworks 后台「商店页面」各栏位对应写在小标题里。
> 截图由 `tools/shot_store.js` 生成，在 `assets/steam/store/`；封面与预告片需要美术或录屏，下面写了需求。

## 1. 游戏名称

- 英文：**Sneak Sudoku**
- 简体中文：**摸鱼数独**
- 繁体中文：**摸魚數獨**

## 2. 简短描述（≤ 300 字符，显示在封面右侧）

**简体中文**

> 一个藏在桌面角落的数独。表格皮肤看起来就是一张普通的工作表，老板路过时按一下 Ctrl+Alt+S 就藏进托盘。五档难度、1000 道唯一解题目、三十多个职场成就，外加一份「本周带薪数独」统计。

**English**

> A sudoku that hides in the corner of your desktop. The spreadsheet skins look like an ordinary work file, and one press of Ctrl+Alt+S sends it to the tray when the boss walks by. Five difficulty levels, 1,000 unique-solution puzzles, 30+ office-themed achievements and a weekly "paid sudoku time" report.

## 3. 详细描述（「关于这款游戏」）

Steam 支持 `[h2]`、`[list]`、`[*]`、`[b]` 等 BBCode，下面已写好。

**简体中文**

```
[h2]上班摸鱼，从一个小窗口开始[/h2]
摸鱼数独是一个小小的桌面数独窗口：可以缩到屏幕角落、始终置顶，鼠标一移开就自己藏起来。

[h2]老板来了？[/h2]
[list]
[*][b]老板键[/b]：Ctrl+Alt+S，一键藏进托盘，再按一次原样回来，计时同步暂停
[*][b]潜行[/b]：鼠标移出窗口，棋盘原地变透明
[*][b]躲边[/b]：鼠标移出窗口，棋盘滑进最近的屏幕边，只留一只打盹的小猫
[*][b]办公皮肤[/b]：三套皮肤伪装成电子表格，远看就是在填报表
[/list]

[h2]认真做的数独[/h2]
[list]
[*]五档难度、1000 道题，每一道都只有唯一解
[*]候选数笔记、撤销 / 重做、每局三次提示
[*]冲突标红、行列宫高亮、数字用完自动变淡（都可以在设置里开关）
[*]按难度逐档解锁，已通关的题不会再随机到
[/list]

[h2]摸鱼也要有成就感[/h2]
[list]
[*]32 个职场成就：从「入职第一天」到「首席摸鱼官」
[*]每档难度一张全球排行榜，还有每周好友「带薪」排行
[*]摸鱼统计：看看这周在工作时间里下了多久数独
[/list]

[h2]其他[/h2]
[list]
[*]支持 Steam 云存档
[*]界面支持简体中文、繁體中文、English、日本語、한국어、Español、Français、Deutsch、Русский
[*]单机游戏，不需要联网也能玩
[/list]
```

**English**

```
[h2]A tiny sudoku window for your workday[/h2]
Sneak Sudoku is a small desktop sudoku window: shrink it into a corner, keep it on top, and it hides itself the moment your mouse leaves.

[h2]Boss incoming?[/h2]
[list]
[*][b]Boss key[/b]: Ctrl+Alt+S sends it to the tray; press again to bring it back exactly as it was. The timer pauses too.
[*][b]Stealth[/b]: move the mouse away and the board fades to transparent.
[*][b]Edge hide[/b]: move the mouse away and the board slides into the nearest screen edge, leaving only a napping cat.
[*][b]Office skins[/b]: three skins that look like a spreadsheet. From across the room you're just filling in a report.
[/list]

[h2]Sudoku done properly[/h2]
[list]
[*]Five difficulty levels and 1,000 puzzles, each with exactly one solution
[*]Pencil marks, undo / redo, three hints per game
[*]Conflict highlighting, row/column/box highlight, used-up digits fade out (all optional)
[*]Unlock the levels one by one; puzzles you've solved won't come up again at random
[/list]

[h2]Slacking off, with achievements[/h2]
[list]
[*]32 office-themed achievements, from "First Day on the Job" to "Chief Slacking Officer"
[*]A global leaderboard for every difficulty, plus a weekly friends ranking of "paid" playtime
[*]Slacking stats: see how long you played during working hours this week
[/list]

[h2]Also[/h2]
[list]
[*]Steam Cloud saves
[*]Interface in English, Simplified Chinese, Traditional Chinese, Japanese, Korean, Spanish, French, German and Russian
[*]Single-player; plays fine offline
[/list]
```

> 英文版里的成就名用的是 `i18n/locale/en-US.json` 现有译名；正式上传前对一遍，保证和游戏内一致。

## 4. 标签建议（后台「标签」最多 20 个，前几个权重最高）

按顺序：`Puzzle`、`Casual`、`Logic`、`Relaxing`、`Minimalist`、`Singleplayer`、`Cute`、`Cats`、`Pixel Graphics`、`Comedy`、`Short`、`2D`、`Indie`、`Family Friendly`、`Mouse only`（可选）、`Board Game`。

- 「Sudoku」不是 Steam 官方标签，玩家靠名称和描述搜到，所以名称里保留 Sudoku。
- 不建议打 `Simulation` / `Strategy`，会把不对口的玩家引进来。

## 5. 内容问卷（后台「内容调查」）参考答案

| 题目 | 建议答案 |
|---|---|
| 暴力 / 血腥 | 无 |
| 裸露 / 性内容 | 无 |
| 成人主题 | 无 |
| 粗俗语言 | 无 |
| 赌博 / 抽卡 / 内购 | 无 |
| 用户生成内容 | 无 |
| 收集个人数据 | 不收集（成绩与统计只通过 Steam 的成就 / 排行榜接口上传） |
| 联网功能 | 可选：Steam 排行榜、成就、云存档；不联网也能完整游玩 |
| 年龄分级 | 全年龄 |
| 是否用到 AI 生成内容 | **据实填写**（代码、文案、图标若有 AI 参与，按 Steam 当前规则如实申报） |

## 6. 系统要求

| | 最低 |
|---|---|
| 操作系统 | Windows 10 64 位 |
| 处理器 | 任意双核 |
| 内存 | 2 GB |
| 显卡 | 任意支持 DirectX 11 的显卡 |
| 存储空间 | 50 MB |
| 附注 | 需要 Microsoft Edge WebView2 运行时（Windows 11 自带；Windows 10 首次启动时由 Steam 自动安装） |

## 7. 截图（`assets/steam/store/`）

Steam 要求至少 5 张、建议 1920×1080。`node tools/shot_store.js` 生成下面 8 张（样例进度，不碰真实存档）：

| 文件 | 场景 |
|---|---|
| `01_classic.png` | 经典皮肤正在解题（笔记、行列宫高亮、选中格） |
| `02_office.png` | 办公 1 皮肤：看起来像一张表格 |
| `03_office2.png` | 办公 2 皮肤 |
| `04_celebrate.png` | 通关结算 + 喇叭猫 / 奖杯猫 + 成就提示条 |
| `05_achievements.png` | 最佳成绩和成就（成就墙） |
| `06_stats.png` | 摸鱼统计（纸张皮肤） |
| `07_midnight.png` | 午夜皮肤 |
| `08_glass.png` | 玻璃皮肤 |

截图是游戏真实画面放大 1.8 倍后居中放在浅色底上。下面两类网页版拍不出来，需要在真实桌面上手动截：

- 躲边：棋盘藏进屏幕边，只露出打盹的小猫
- 「桌面上开着 Excel、角落里藏着数独」的场景图（最能说明卖点，建议做第 1 张）

## 8. 需要美术 / 手工做的部分

### 封面（全部 PNG，不能有 Steam 以外的评分 / 奖项字样）

| 名称 | 尺寸 | 用途 | 要求 |
|---|---|---|---|
| 主封面 Header Capsule | 920×430 | 商店页顶部、推荐位 | 游戏名清晰可读；起司猫 + 数独格 + 一点办公元素（表格线 / 工牌） |
| 小封面 Small Capsule | 462×174 | 列表、搜索结果 | 缩小后只看得清标题，图案要极简 |
| 大封面 Main Capsule | 1232×706 | 首页大推荐位 | 同主封面，构图可更舒展 |
| 竖版封面 Vertical Capsule | 748×896 | 季节促销页 | 竖构图 |
| 库封面 Library Capsule | 600×900 | 玩家库里的竖版封面 | 竖构图，带标题 |
| 库主视觉 Library Hero | 3840×1240 | 玩家库详情页顶部 | **不带文字**，中间留空给 Logo |
| 库 Logo | 1280×720 内，透明 PNG | 叠在库主视觉上 | 标题字样，透明底 |
| 页面背景（可选） | 1438×810 | 商店页背景 | 低对比度 |

风格建议：沿用游戏里的像素起司猫（`ui/parts/cat.js` 和成就图标同源），底色偏办公室的浅灰 / 浅蓝，加一个「Excel 绿」点缀，梗一眼能看懂。

### 预告片（建议 30–60 秒，1920×1080，MP4）

分镜建议：

1. 0–5 秒：正常办公桌面，Excel 开着，角落一个小表格窗口（办公皮肤），看不出在玩。
2. 5–15 秒：放大，原来是数独：填数、笔记、连击。
3. 15–25 秒：脚步声 / 门响 → 按 Ctrl+Alt+S，窗口瞬间消失 → 老板走过 → 再按一次，原样回来、计时没走。
4. 25–35 秒：潜行变透明、躲边缩进屏幕边的小猫。
5. 35–45 秒：通关庆祝、成就提示条、排行榜。
6. 结尾：Logo + 「摸鱼一时爽，一直摸鱼一直爽」+ 愿望单按钮提示。

录制：Windows 自带 Xbox Game Bar（Win+G）或 OBS 即可；只录主显示器，提前关掉通知。
