# Sneak Sudoku — 桌面数独技术方案

> 依据 `_refer/SudokuUniverse_解构报告_经典Universe模式.md`（Unity 版 Sudoku Universe 的 CIL 解构），
> 取其**经典 Universe 内核**为蓝本，重写为 Windows 桌面端的轻量窗挂应用。

| 项 | 值 |
| --- | --- |
| **程序版本** | **0.1.0**（`sneak-sudoku/src-tauri/tauri.conf.json`） |
| **文档版本** | v2.0（以 0.1.0 程序为唯一事实源重写） |
| **程序状态** | ✅ 可构建、可运行，产物 `sneak-sudoku/dist/SneakSudoku-0.1.0-setup-x64.exe` |
| **事实源** | 本文件所有"当前行为"均来自 `sneak-sudoku/ui/index.template.html` 与 `sneak-sudoku/src-tauri/src/*.rs` 的实读，不以历史策划稿为准 |
| **最后核对** | 2026-10-04 |

**一句话**：一个只在系统托盘留一枚小图标的桌面数独 —— 左键点图标开窗、再点关窗，右键出菜单；
鼠标碰就实、走就淡；输入靠「棋盘单击选中 + 右侧**数字牌 1-9**（左击写答案、右击写笔记）+ 数字键一下笔记、两下答案」。

---

## 0. 阅读指南

### 0.1 本文档回答的三个问题

| 你想知道 | 去这里 |
| --- | --- |
| 这程序是什么、怎么跑起来 | §1 产品定义、§2.3 构建与运行 |
| 玩法规则 / 界面布局 / 快捷键的**准确定义** | §3 前端 |
| 托盘、躲边、老板键、透明这些**系统能力**怎么实现 | §4 Rust 层 |
| 数据存哪、存什么 | §5 持久化契约 |
| 怎么验证没改坏 | §6 验收与回归 |
| 还有什么没做 | §8 路线图 |

### 0.2 状态标记

| 标记 | 含义 |
| --- | --- |
| ✅ | **0.1.0 已实现**，有回归覆盖 |
| ⚠️ | 已实现但有已知缺陷或限制（见 §7） |
| ⬜ | 未实现（见 §8 路线图） |

### 0.3 术语表（全文档统一，避免同物异名）

| 术语 | 含义 | 易混点 |
| --- | --- | --- |
| **数字牌** | 棋盘右侧竖排的 1-9 方格。左击=答案，右击=笔记 | 内部代码仍叫 `numpad` / `.pad` |
| **躲边** | 窗口滑进屏幕边缘、只留一条标签的隐藏方式（`hideMode:'edge'`） | 旧文档曾称"贴边"，**已统一为躲边** |
| **潜行** | 窗口原地变半透明的隐藏方式（`hideMode:'stealth'`） | 不挪动窗口，与躲边互斥二选一 |
| **托盘收起** | `window.hide()`，进程仍在，只剩托盘图标 | 与"退出"是两回事 |
| **秘籍码** | 种子号栏输入特定数字触发的隐藏功能（全解锁 / 初始化） | 不是题号，先于题号解析拦截 |
| **提示格锁定** | 被提示填过的格子本局只读 | 橡皮 / 改答案 / 记笔记 / 撤销全部无效 |

### 0.4 本次重构做了什么

本文档上一版是"策划流水账"：v0.1–v1.2 的版本变更堆在开头，正文里夹杂已作废的方案
（两份 §8.1、两张标题栏控件表、v1.0 浮窗架构）。本版：

- **以 0.1.0 实际代码为唯一事实源**，修正了 8 处文档与代码的漂移（见附录 A.2）；
- 删掉所有作废章节与重复表格；
- v0.x 版本历史压缩进**附录 A**，正文只讲"现在是什么"；
- 全程按 ✅/⚠️/⬜ 标记状态，便于机器检索与人工核对。

---

## 1. 产品定义

### 1.1 目标

| # | 目标 | 验收口径 | 状态 |
| --- | --- | --- | --- |
| G1 | 经典 9×9 数独完整玩法（笔记、撤销重做、自动存档） | 一局从头到尾不丢状态 | ✅ |
| G2 | **桌挂属性**：透明、置顶、九宫格定位、躲边隐藏 | 不遮挡主工作流 | ✅ |
| G3 | **悬停实色 / 离开淡化**，可配置 | 鼠标进出有明确视觉契约 | ✅ |
| G4 | **提示**：点一下随机补一个正确答案格，每局限 3 次 | 卡住能破局，且成绩留痕 | ✅ |
| G5 | **计时 + 各档单人最佳** | 关掉重开也能续上 | ✅ |
| G6 | 低占用、秒开 | 见 §6.4 性能预算 | ✅ |
| G7 | **托盘驻留**：任务栏无按钮，左键开合、右键菜单 | 误点关闭也不退出 | ✅ |
| G8 | **三联输入**：鼠标选中 + 方向键移动 + 数字键/数字牌双通路 | 见 §3.5.1 / §3.5.2 | ✅ |

### 1.2 明确非目标（本期不做）

| 砍掉的 | 来源 | 理由 |
| --- | --- | --- |
| **音乐与音效**（`SoundController` 整类） | 报告 §8.4 | 需求指定移除；UI 反馈全部改为视觉（冲突红圈、填充脉冲） |
| Jigsaw / Killer 玩法线 | 报告 §1 | 只继承 Universe 经典模式 |
| 关卡列表 / 225 关解锁树 / DLC | 报告 §3.3 | 改为「难度 × 随机题」，见 §3.5.8 |
| Steam 成就 | 报告 §7.2 | 无 Steam 环境，改本地通关记录 |
| 内置关卡编辑器 | 报告 §9 | 题型由题库提供 |
| I2 Localization 第三方插件 | 报告 §8.1 | 自写字典足够中英双语 |

---

## 2. 系统总览

### 2.1 分层架构

```
┌─────────────────────────── 前端 ui/index.html（单文件，无框架） ───────────────────────────┐
│  纯逻辑层   gen / check / PEERS / notPossible / 状态机 setAnswer·toggleNote·eraseCell      │
│  状态层     S(局面) · PROG(进度) · CFG+WIN(设置)                                            │
│  渲染层     board / numpad / counts 的 DOM diff；笔记 3×3 微格                              │
│  交互层     输入绑定 · 右键菜单（自绘） · 设置面板 · 浮层                                      │
│  桥接层     Bridge：invoke 封装 + 事件监听（无桌面环境时全部 no-op，浏览器可直接预览）           │
└───────────────────────────────────┬──────────────────────────────────────────────────────┘
                        IPC（32 个 command + 4 个事件，低频）
┌───────────────────────────────────▼──────────────────────────────────────────────────────┐
│  Rust  src-tauri/src/                                                                     │
│    lib.rs      装配：托盘 + 主窗 + 热键线程 + 躲边轮询；拦截 CloseRequested（✕ ≠ 退出）      │
│    tray.rs     托盘图标 · 左键开合 · 右键原生菜单 · 退出入口                                 │
│    menu.rs     托盘菜单五项声明 + 原生菜单构建 + 自检                                        │
│    win.rs      分层透明 / 置顶 / 尺寸档 / 九宫格定位                                        │
│    edge.rs     躲边隐藏：最近边判定 · 动画 · hover 恢复 · 拖动刹车 · 标签窗口                │
│    hotkey.rs   RegisterHotKey 全局老板键（独立线程，注册/收消息/注销同线程）                   │
│    boss.rs     老板键状态机    monitor.rs  多显示器工作区    commands.rs  invoke 入口         │
└──────────────────────────────────────────────────────────────────────────────────────────┘
```

**设计取向**：设置真值**只在前端**（`localStorage`），Rust 侧不存副本；
Rust 只负责"前端做不到的事"（Win32 分层透明、全局热键、多显示器几何、托盘）。

### 2.2 目录结构（实际）

```
Sneak Sudoku/
├─ SneakSudoku_Tauri桌面方案.md        ← 本文档
├─ SneakSudoku_原型.html               ← 早期浏览器原型（历史产物，仅供对照，不再是真源）
├─ puzzles/  export/  generate.py      ← 题库来源与抽取脚本
└─ sneak-sudoku/                       ← 0.1.0 程序主体
   ├─ build.bat  play.bat  build.sh    ← 构建 / 运行（见 §2.3）
   ├─ ui/
   │  ├─ index.template.html           ← 前端唯一真源（221 KB，含 CSS+JS，未注入题库）
   │  ├─ index.html                    ← 构建产物，勿手改（400 KB，题库已内联）
   │  └─ data/puzzles.json             ← 题库源（64 KB）
   ├─ src-tauri/
   │  ├─ tauri.conf.json               ← version 0.1.0 / frontendDist ../ui / 无边框+透明+skipTaskbar
   │  ├─ capabilities/default.json     ← windows: ["main"]，逐条放行 window/tray/app 权限
   │  ├─ icons/                        ← 32/128/ico 三件（bundle 需要，即便 active=false）
   │  └─ src/                          ← 见 §4.1
   ├─ tools/
   │  ├─ build_index.py                ← 模板 → index.html（注入题库）
   │  ├─ verify_index.js               ← 前端自检（Node）
   │  ├─ verify_tauri.js               ← 真机自检（读 debug 构建落盘的 selftest）
   │  ├─ smoke_proto.js / browser_verify.js   ← 玩法内核回归（见 §6）
   │  └─ make_icons.py / nsiss/ …      ← 图标与安装包
   └─ dist/SneakSudoku-0.1.0-setup-x64.exe
```

> ⚠️ **改前端必须走两步**：改 `ui/index.template.html` → 跑 `python tools/build_index.py` → 再 `build.bat`。
> 直接改 `ui/index.html` 会在下次构建被覆盖；只改模板不构建，则 exe 里仍是旧前端。

### 2.3 构建与运行

```bat
:: 构建（Windows）
cd sneak-sudoku
python tools\build_index.py      :: ① 模板 + 题库 → ui/index.html
build.bat                        :: ② cargo build（含 MSVC 环境注入）

:: 运行
play.bat                         :: 直接跑 debug exe
```

**本机环境三条硬约束**（写在此防复发）：

1. `rustc/cargo` 不在 PATH，构建脚本要显式调
   `%USERPROFILE%\.rustup\toolchains\stable-x86_64-pc-windows-msvc\bin\`；
2. `vcvars64.bat` 在本机探不到 SDK（`reg.exe` 被沙箱封禁，vcvars 靠它枚举版本）→
   脚本手工拼 `LIB/INCLUDE/LIBPATH`，用 `for /d` 扫 `Windows Kits\10\Lib\*` 取版本；
3. `[build-dependencies]` 必须有 `indexmap = { version="1.9", default-features=false, features=["std"] }`，
   否则 Rust 1.99 上 `autocfg` 探测失败 → `schemars` E0107。

> 构建日志里会出现 `reg.exe 被 Program Blacklist 拦截`，**这是沙箱噪音，不代表构建失败**——
> 以脚本打印的 `[OK]` 和 exe 时间戳为准。

---

## 3. 前端（`ui/index.template.html`）

单文件、无框架、无打包器。模板内按注释分为 10 段（0 题库 / 1 纯逻辑 / 2 状态与存档 / 2.5 设置真值 /
3 局面操作 / 4 计时 / 5 存档·进度·秘籍 / 6 渲染 / 7 取题与装载 / 8 右键菜单 / 9 输入绑定）。

### 3.1 题库

| 项 | 值 |
| --- | --- |
| 规模 | **1000 题 = 5 档 × 200** |
| 注入 | `tools/build_index.py` 把题库替换进模板的 `/*__PUZZLES__*/` 锚点 |
| 格式 | 一行一题的对象字面量 `{"id":"1000001","d":1,"dn":"菜鸟⭐","ser":1.2,"clues":44,"p":"…","s":"…"}` |
| 体积 | 注入后约 228 KB，随 `index.html` 内联，**完全离线** |

> 模板注释里"500 题（5 档 × 100）"是**过时注释**，以实测 1000 题为准。
> 曾为省体积压成数组 `[id,d,ser,p,s]`，因可读性差且改读取方会静默出错（随机池恒空）而改回对象。

### 3.2 状态模型

四份状态，职责不重叠：

```js
S      // 当前局面（内存，随落子写 sneak.save.v1）
PROG   // 跨局进度：通关次数 / 最佳成绩 / 已通关题号 / 当前难度 / 全解锁标记
CFG    // 玩法 + 图形 + 桌面行为设置（21 项）
WIN    // 窗口透明度两件套（opacityBase / fadeMs）—— 与 CFG 分开存，见下
```

```js
var S = {
  puz: null,                    // 当前题（id/d/dn/ser/p/s）
  val:    new Int8Array(81),    // 当前答案 0-9
  given:  new Uint8Array(81),   // 预设，不可改
  notes:  new Uint16Array(81),  // 笔记位掩码 bit0..8 → 数字 1..9
  hinted: new Uint8Array(81),   // 由提示填入 → 该格锁定
  sol:    new Int8Array(81),    // 标准答案
  sel: -1, conflicts: {}, hoverN: 0,
  undo: [], redo: [],
  acc: 0, t0: 0, running: false, timerId: 0,
  begun: false,                 // 本局是否已落过第一手（见 §3.5.7）
  hints: 0, hintsLeft: 3, finished: false
};
```

> **为什么 `CFG` / `WIN` 要拆两份**：`opacityBase` 与 `fadeMs` 是"窗口级"值，
> 通过 `SET_FIELDS` 的 `store:'win'` 声明归属。读值一律走 `getSet(key)`，
> **直读 `CFG.opacityBase` 会得到 `undefined`**。

### 3.3 设置字段（`SET_FIELDS`，共 22 项 / 5 组）

一处声明，四处复用：渲染设置面板、读真值、写真值、取默认值。
`hidden:true` 的项不进 UI，但**必须保留在表里**——表还驱动 `loadSettings()` 的归一循环，
删条目会让旧存档里的对应字段失去自愈能力。

| 组 | 字段 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| 外观 | `theme` | enum | `classic` | 7 套：经典 / 午夜 / 纸张 / 玻璃 / 办公1 / 办公2 / 办公3 |
| 外观 | `size` | enum | `m` | S 340 ｜ M 384 ｜ L 448 ｜ XL 520 ｜ XXL 640（高度见 §4.4） |
| 外观 | `lang` | enum | `zh-CN` | en-US 词条待补 |
| 图形 | `showError` | bool | 1 | 冲突红圈 / 红字 |
| 图形 | `showHL` | bool | 1 | 行列宫荧光（spec 名 `showHighlight`） |
| 图形 | `showRemaining` | bool | 1 | 数字牌外侧 ×N 剩余计数 |
| 图形 | `thickBlocks` | bool | 1 | 粗宫线 |
| 图形 | `noteCompact` | bool(hidden) | 0 | 笔记紧凑模式 |
| 窗口 | `alwaysOnTop` | bool | 1 | 始终置顶 |
| 窗口 | `opacityBase` | pct(win) | 1.00 | 窗口底色不透明度 30%~100%，Win32 层 |
| 窗口 | `fadeMs` | int(win) | 160 | 淡入淡出时长 |
| 窗口 | `anchor` | enum | `top-right` | 九宫格定位 |
| 窗口 | `showTrayOnStart` | bool | 1 | 0 = 启动静默到托盘 |
| 隐藏与热键 | `hideMode` | enum | **`stealth`** | 潜行（原地透明）/ 躲边（滑进屏边） |
| 隐藏与热键 | `stealthPct` | enum | 60 | 潜行淡化档位 80/60/40/20 |
| 隐藏与热键 | `edgeLabel` | bool(hidden) | 1 | 躲边标签上写「Sneak Sudoku」 |
| 隐藏与热键 | `peekPx` | int(hidden) | 20 | 标签露出宽度 |
| 隐藏与热键 | `hideAnimMs` | int | 160 | 滑进滑出动画 |
| 隐藏与热键 | `bossKey` | combo | `Ctrl+Alt+F9` | 全局热键 |
| 计时与操作 | `hidePause` | bool | 0 | 托盘 / 躲边期间停表（默认否） |
| 计时与操作 | `pauseOnBlur` | bool(hidden) | 0 | **已并入 `hidePause`，仅留作旧存档兼容，不参与判断** |
| 计时与操作 | `crossBoundary` | bool(hidden) | 0 | 方向键到边界折行 |

> ⚠️ `CFG` 字面量里的 `hideMode:'edge'` 是**初始值**，权威默认值在 `defaultCfg()` 里是 **`stealth`**。
> 测"出厂默认"必须读 `defOf(key)`，不能读 `CFG` 或 `getSet()`。

### 3.4 玩法内核

#### 3.4.1 输入通道矩阵

| 输入 | 作用于 | 行为 |
| --- | --- | --- |
| 鼠标左键单击 | 棋盘任意格 | **选中**（同行列宫荧光），不改值 |
| 鼠标右键单击 | **除数字牌外的任何区域** | 弹通用菜单 |
| 鼠标左键单击 | 数字牌 1-9 | 选中格答案 == n → **删除**；否则写答案 n（清空该格笔记） |
| 鼠标右键单击 | 数字牌 1-9 | 选中格已有笔记 n → **删除该笔记**；否则加笔记 n（先删答案） |
| ↑ ↓ ← → | — | 移动选中格（默认到边即停） |
| 1-9 / 小键盘 | — | **一下 = 加笔记**；该笔记已存在时再按 = **变答案** |
| Delete / Backspace | — | 橡皮：清空答案**与**全部笔记 |
| Esc | — | 取消选中 |
| Ctrl+Z / Ctrl+Y | — | 撤销 / 重做（**底栏无重做按钮**，仅键盘） |
| 底栏 `↺ 重开` / 菜单「重开本局」 | — | 同一题清空重填，计时归零 |

> **所有输入都作用于「当前选中格」**；无选中格时数字键无效（状态栏轻提示，非阻塞）。
> **笔记模式（Space / ✏️ 按钮）已整体删除** —— 键盘本身一下笔记 / 两下答案，不需要模式开关。

**命中测试兜底**：数字牌键之间有 4px 缝隙，缝隙在 DOM 上属于容器，
`closest('.key')` 会返回 `null` 而误落进"弹菜单"分支。统一入口 `padKeyFrom(e)`：
`closest` 失败但坐标在牌矩形内时，按 Y 取**纵向中心最近**的键；`.kn/.kc` 一律 `pointer-events:none`。

#### 3.4.2 格子状态机（答案与笔记**互斥**）

```
状态：EMPTY | ANSWER(n) | NOTES(集合)      —— 同一时刻答案与笔记至多存在一个

setAnswer(n)      // 数字牌左击（不同数字）/ 键盘第二下
    answer = n; notes = ∅

toggleNote(n)     // 数字牌右击 / 键盘第一下
    answer = 0                              // 有答案 → 直接删掉（不降级为笔记）
    notes.has(n) ? notes.delete(n) : notes.add(n)

padAnswer(n)      // 数字牌左击入口
    answer === n ? clear() : setAnswer(n)   // 同数字再击 = 删除

keyDigit(n)       // 键盘数字入口
    notes.has(n) ? setAnswer(n) : toggleNote(n)

erase()           // Delete / Backspace / 橡皮
    answer = 0; notes = ∅
```

**连按示例**（选中格状态 → 操作 → 结果）：

```
EMPTY      按 7     → NOTES {7}      一下 = 加笔记
NOTES {7}  按 7     → ANSWER 7       两下 = 变答案，笔记清空
ANSWER 7   按 7     → NOTES {7}      有答案时加笔记 = 删答案，回到笔记
ANSWER 5   按 7     → NOTES {7}      答案 5 被直接删掉，不降级
NOTES{3,5} 按 3     → ANSWER 3       已有笔记 3 → 变答案，3、5 清空
EMPTY      左击 7   → ANSWER 7
ANSWER 7   左击 7   → EMPTY          同数字再击 = 删除答案
ANSWER 5   右击 7   → NOTES {7}      删答案 + 加笔记
NOTES{3,5} 右击 5   → NOTES {3}      toggle 移除
任意非空   Del/⌫    → EMPTY          橡皮
HINTED x   任意写/擦 → 不变 + 状态栏   提示格锁定，见 §3.4.5
```

#### 3.4.3 数字牌反馈三条

| # | 规则 | 触发 | 表现 |
| --- | --- | --- | --- |
| **R-1** | 不可填淡显 | 选中某格后 | 同行/列/宫已出现的数字，`opacity .26`；取消选中恢复 |
| **R-2** | 悬停数字高亮 | 悬停数字牌某键 | 棋盘内答案 = 该数的格加底 + 主色字；**笔记含该数**的小字同步变主色 |
| **R-3** | 剩余计数 | 常驻 | 数字牌**外侧**独立窄列 `×(9 − 已填入答案数)`；**笔记不计入**；余 0 → 删除线置灰 |

```js
left(n)       = 9 - count{ cell.value === n }      // 只统计答案，笔记不算
impossible(n) = n ∈ { 同行 ∪ 同列 ∪ 同宫 的非空格值 }
dim(n)        = impossible(n) && left(n) > 0        // 已耗尽交给 done（删除线）表达
```

**验收例**：预设 8 有 3 个，玩家又写 3 个 8，另有 2 个 8 在笔记里 → `left(8) = 9−6 = 3`，显示 **3** ✓

视觉优先级：**冲突红 > 悬停高亮 > 同行列宫荧光**（`.cell.match:not(.err)`，`.err` 永远压过 `.match`）。

#### 3.4.4 笔记：数据模型与「九分之一」渲染

| 项 | 设计 |
| --- | --- |
| 存储 | `Uint16Array(81)` 位掩码，bit0..8 对应 1..9；存档转 3 位 hex |
| DOM | 每格开局生成 9 个 `<i class="mk mk-N">`，后续只切 class，**绝不 `innerHTML` 重建** |
| 排版 | 格内 CSS Grid 3×3，`1fr` 均分；字号 `calc((var(--cell) - 6px) / 3 * .9)` |
| 联动 | 落答案后自动从同行列宫的笔记掩码中剔除该数 |

```css
.notes{ position:absolute; inset:2px; display:grid;
        grid-template-columns:repeat(3,1fr); grid-template-rows:repeat(3,1fr);
        font-size:calc((var(--cell) - 6px) / 3 * .9); line-height:1; }
.notes i{ display:flex;align-items:center;justify-content:center;
          min-width:0;min-height:0; line-height:1; overflow:hidden; }
```

| 陷阱 | 现象 | 对策 |
| --- | --- | --- |
| `line-height` 继承 body 的 1.5 | 微格高度变 1.5em，撑破 `1fr` → 7/8/9 溢出被裁 | 容器与子项都写 `line-height:1` |
| 网格项 `min-height:auto` | min-content 顶开 `1fr` 行 | `min-width:0; min-height:0` |
| 字体 ascent/descent 多出的 1px | `scrollHeight` 比 `clientHeight` 大 1 | `overflow:hidden` 兜住 |

> 实测五档（Playwright 无头 Chrome，9 字全在盒内）：
> S `cell=34` → 微格 9.7²、字号 8.4px；M `42` → 12.3²、10.8px；L `50` → 15.0²、13.2px；
> XL `58` → 17.7²、15.6px。**不要用固定算式算微格边长**，交给 `1fr` 均分——
> 单格边框粗细不一（宫线 2px / 普通 1px）会让容器在 29/28px 间浮动。

#### 3.4.5 提示（每局限 3 次）+ 提示格锁定

```
hint():
  if hintsLeft <= 0: 状态栏「提示已用完」+ 灯泡抖一下; return    // 不弹窗
  target = 当前选中格（若为空或填错） ?? 随机挑一个「空/错」格
  val[target] = sol[target];  hinted[target] = 1
  从同行列宫笔记掩码中移除该数
  hints++; hintsLeft--; 入撤销栈（标记 hintFlag）
  视觉：该格 240ms 填充脉冲（替代原作音效反馈）
```

- **UI 就是 3 个灯泡**：泡 10px + 灯座 3px（共 10×13px），纯 CSS 伪元素绘制，无图标字体 / SVG。
  亮着的个数 = 剩余次数（亮 `#f7c445` → 灭 `var(--line)`），全灭时按钮 `.empty` 置灰。
- **提示格锁定**：`hinted[i] = 1` 的格子本局只读 ——
  `setAnswer` / `toggleNote` / `eraseCell` 三个原子操作开头统一拦截，
  于是键盘 / 数字牌左右击 / Delete·Backspace **全部入口失效**，只给状态栏一句说明；
  `undo()` 额外加闸：栈顶若是 `hintFlag` 命令则拒绝（不弹栈、不跳过）。
  `restart()` / 换局不受影响。

#### 3.4.6 计时与停表

```
tick        250ms 一次（不用 rAF，空闲 CPU ≈ 0）
hideWatch   1s 兜底轮询（**独立于 tick** —— 表停时 tick 也被 clearInterval）
win         停表 → clears[d]++ / cleared[pid]=1 → 解锁判定 → 刷新单人最佳 → 结算浮层
```

**停表唯一执行点**是 `syncHidePause()`，判据三个 or：

| 条件 | 来源 | 覆盖场景 |
| --- | --- | --- |
| `!windowVisible` | Rust `window-shown { visible, via }` | 托盘左键、托盘菜单、右上角 ✕ |
| `document.hidden` | WebView2 | 最小化、切标签页 |
| `Bridge.hidden` | `edge-changed` | 躲边滑出屏幕、老板键 |

- **失焦永不停表**（策划明确："当前窗口不是本游戏时也走表"）。要"藏起来才停"请开 `hidePause`。
- 恢复走表要判 **`S.begun`**：开局瞬间 `running`/`finished` 都是 `false`，
  只看这两个会把还没落第一手的空白棋盘凭空拉起来计时。
- **契约反转**：前端不直信 `document.hidden`（WebView2 在窗口被 Win32 隐藏时更新不保证及时），
  改存 `windowVisible` 副本由 Rust 事件回灌 —— **Rust 是唯一权威**。

#### 3.4.7 取题、解锁、秘籍

| 场景 | 行为 |
| --- | --- |
| 首次进入 / 无存档 | 当前难度（默认菜鸟⭐）下的**随机关卡** |
| 点「⟳ 随机一局」/ 换难度 | 该档随机、**排除已通关**的题 |
| 有未完成对局 | 启动**恢复续玩**（断点续玩只影响新局抽题范围） |
| 种子号 ✓ / 回车 | 直达该题——**前提是该难度已解锁**，否则状态栏提示还差几局并停在原局 |
| 已通关的题 | 随机永远抽不到；**唯一入口是种子号手动输入** |

**难度与解锁**（`unlockAt(d)` = 在 d 档需通关几次才解锁 d+1）：

| 档 | 名称 | 解锁条件 |
| --- | --- | --- |
| 1 | 菜鸟⭐ | 常开 |
| 2 | 休闲⭐⭐ | 菜鸟通关 **3** 次 |
| 3 | 标准⭐⭐⭐ | 休闲通关 **5** 次 |
| 4 | 专家⭐⭐⭐⭐ | 标准通关 **10** 次 |
| 5 | 大师⭐⭐⭐⭐⭐ | 专家通关 **10** 次 |

下拉框 5 档全列，未解锁 `disabled` 置灰并注明「还差 N 局」。

**两条秘籍**（都在 `gotoPid()` 里**先于题号解析**拦截，所以永远不会误当成题号）：

| 输入 | 名称 | 清什么 | 留什么 | 确认 |
| --- | --- | --- | --- | --- |
| `20201228` | 全解锁 | — | 全部，并把 2-5 档 `clears` 补足到解锁阈值 | 输码即生效，**不换题** |
| `20260520` | 游戏初始化 | `clears` / `best` / `cleared` / `all` / 当前局面存档 | **主题 / 大小 / 语言 / 透明度 / 老板键 / 隐藏方式等全部个人设置** | 输码即执行，**不换题** |

```js
function doInit() {
  PROG.clears = {1:0,2:0,3:0,4:0,5:0}; PROG.best = {}; PROG.cleared = {}; PROG.diff = 1; PROG.all = 0;
  saveProg();
  dropSave();          // removeItem(STORE_SAVE)，否则刷新后 tryRestore() 又恢复出旧局面
  el.diff.value = '1'; paintDiff();
  newGame(1, '初始化完成 · 已回到 菜鸟⭐ · …（设置与主题保留）');
}
```

- **幂等**：重复输码不报错、不叠加；初始化后仍可用 `20201228` 重新解锁。
- **不二次确认**（已拍板）：兜底靠状态栏把"清了什么"讲清楚，而不是弹窗拦一道。

#### 3.4.8 撤销 / 重做

Command 模式：每次 `setAnswer` / `toggleNote` / `erase` / `hint` 各入一条栈记录，
于是「答案 ↔ 笔记」互转、toggle 移除单个笔记这类细粒度操作都能逐步撤回。
底栏**只有撤销按钮**，重做走 `Ctrl+Y`。

### 3.5 布局与视觉

```
┌──────────────────────────────────────────────────────────┐
│ ● Sneak Sudoku                            —  ▢  ✕       │  顶栏第 1 行
│ 难度▾  ⟳  ⚙设置            [ 潜行 | 躲边 ]              │  顶栏第 2 行
├──────────────────────────────┬────────┬─────────────────┤
│ ┌──┬──┬──┬───┬──┬──┬───┬──┐  │ 数字牌 │ ×N 列          │  棋盘 + 数字牌
│ │ 5│  │  │ 7 │  │  │   │  │  │   1   │  ×4            │
│ ├──┼──┼──┼───┼──┼──┼───┼──┤  │   4◌   │  ×7            │
│ │  │  │⒈3│   │  │  │   │  │  │   9   │  ×4            │
│ └──┴──┴──┴───┴──┴──┴───┴──┘  │        │                │
├──────────────────────────────┴────────┴─────────────────┤
│ ⌫橡皮  ↶撤销  ↺重开  提示●●●                            │  底栏
│ #1000002 ⧉ ✓    ⏱ 00:00   ❓指南                        │  脚行（全部靠左）
└──────────────────────────────────────────────────────────┘
```

| 区块 | 元素 | 要点 |
| --- | --- | --- |
| 顶栏 1 行 | `.barrow1` 品牌 + `— ▢ ✕` | 窗口控制；✕ = **收进托盘**（≠ 退出） |
| 顶栏 2 行 | `.barrow2` 难度▾ + `⟳` 随机一局 + `⚙设置` … `[潜行\|躲边]` | 隐藏方式开关靠右 |
| 棋盘区 | `.stage` → `.board` + `.numpad`（`.pad` + `.counts`）+ `.guidepop` | 悬停「❓ 指南」浮出操作说明 |
| 底栏 | `.tools` → 橡皮 / 撤销 / 重开 / **提示●●●** | 提示灯泡紧贴「重开」右侧 |
| 脚行 | `.footrow` → 种子号(`⧉` `✓`) + 计时 + ❓指南 | 全部靠左，右边留空 |

- **三段式**：顶栏下、底栏上各 1px `--line` 分隔线，把「顶栏 / 棋盘 / 底栏」切开。
- **拖动**：`.bar` / `.stage` / `.tools` 都带 `data-dragbar`，**自绘拖拽**（不用 Tauri 的
  `data-tauri-drag-region`——它在 mousedown 阶段 `stopImmediatePropagation()`，会掐掉 dblclick）。
  判据 = **按下 + 位移 > 4px** 才算拖动（零定时器，避免纯点击也被拖）；`input/button/select` 被 `hitDragArea()` 排除。
- **隐藏方式开关** `#hideSw`：`role=radiogroup`，`aria-checked` 是**唯一真源**（不额外维护 `.on` class），
  `←` `→` 可切换；重画走全局 `syncHideSwitch()` 挂在 `applyHideMode()` 上——那是 `hideMode` 的唯一状态出口。

**格子内三层内容**

| 类型 | 渲染 | 样式 |
| --- | --- | --- |
| 答案（手填） | 整格大字 | `--ink`，字重 600 |
| 答案（预设） | 整格大字 | `--given`，字重 400 |
| 答案（提示填入） | 整格大字 | `--hint` 蓝紫斜体 + **该格锁定** |
| 笔记 | 格内 3×3 微格，仅命中位显示 | `--ink-dim` |

选中格用**描边**不用背景色（避免和行列宫荧光打架）。

**主题**：`--bg --panel --ink --ink-dim --accent --cell --cell-alt --given --hint --error --line
--line-block --hl --hl-strong`；7 套（经典 / 午夜 / 纸张 / 玻璃 / 办公1 / 办公2 / 办公3）。

### 3.6 菜单体系（三份，各管各的）

| 菜单 | 触发 | 渲染 | 数据源 | 项数 |
| --- | --- | --- | --- | --- |
| **托盘右键** | 托盘图标右键 | Win32 原生 `Menu` | Rust `menu::tray_menu_spec` | **5（固定）** |
| **窗口内右击** | 除数字牌外任何区域 | 前端自绘 `#menu` | 前端 `MENU_ITEMS` | 十余项（含二级） |
| **种子号输入框** | 输入框右键 | 前端自绘（复用 `renderMenu`） | 前端 `INPUT_MENU` | 5 |

**① 托盘右键（原生五项，顺序固定）**

| # | 项 | id | 行为 |
| --- | --- | --- | --- |
| 1 | 打开/关闭游戏界面 | `tray.toggle` | Rust 直接 `toggle_window()`，随后 `rebuild_menu()` 刷新文案 |
| 2 | 潜行模式 | `hidemode.stealth` | 回灌前端 `menuAction` → `setSet('hideMode','stealth')` |
| 3 | 躲边模式 | `hidemode.edge` | 同上 |
| 4 | 关于 | `tray.about` | 回灌前端 → `openAbout()`（版本号实时取 `app_version`） |
| 5 | 退出 Sneak Sudoku | `quit` | Rust `app.exit(0)`，**直接结束进程** |

潜行 / 躲边用**两个 `CheckMenuItem`** 表达互斥单选（原生菜单没有 radio）。

**② 窗口内右击（自绘）**

```
新局（当前难度随机） / 重开本局 / 提示一格
──────────
冲突红圈 / 红字  ✓      行列宫荧光 ✓
──────────
窗口大小      ▶  S 340 ｜ M 384 ✓ ｜ L 448 ｜ XL 520 ｜ XXL 640
隐藏方式      ▶  躲边 ｜ 潜行 ✓
潜行模式透明度 ▶  80% ｜ 60% ✓ ｜ 40% ｜ 20%
窗口底色不透明度 ▶ 100% ✓ ｜ 80% ｜ 60% ｜ 40%
始终置顶      ✓
──────────
🏆 最佳成绩和成就   ❓ 帮助   退出 Sneak Sudoku
```

- 「设置」**不在菜单里**（已抽成顶栏 `⚙设置` 按钮，避免重复）。
- 「滑动动画」项 `hidden:true`，保留数据、不进 UI。
- `menuAction` 有 `opacity.` 前缀分支处理透明度档位（值域护栏 30~100）。

**③ 种子号输入框菜单**（浏览器原生菜单样式不可控，故自绘）

| # | 项 | 快捷键 | 行为 |
| --- | --- | --- | --- |
| 1 | **粘贴** | Ctrl+V | `navigator.clipboard.readText()`，失败退 `execCommand('paste')` |
| 2 | 全选 | Ctrl+A | `input.select()` |
| 3 | 剪切 | Ctrl+X | 写剪贴板后清空 |
| 4 | 复制 | Ctrl+C | 写剪贴板 |
| 5 | 清空 | — | 置空并聚焦 |

**右击命中测试**（三分支，顺序不可换）

```js
document.addEventListener('contextmenu', e => {
  e.preventDefault();
  const key = padKeyFrom(e);                 // ① 数字牌（含 4px 缝隙的坐标兜底）→ 记笔记
  if (key) { padNote(S.sel, +key.dataset.n); return; }
  if (e.target === el.pidInput) {            // ② 种子号输入框 → 输入框菜单
    openMenu(e.clientX, e.clientY, INPUT_MENU); return;
  }
  openMenu(e.clientX, e.clientY);            // ③ 其余一切 → 通用菜单
});
```

> 输入框判定必须**严格 `===`**。若放宽成 `closest('.idbox')`，`⧉✓` 两个键也会弹"粘贴"，语义就乱了。

---

## 4. Rust 层（`src-tauri/`）

### 4.1 模块分工

| 文件 | 职责 | 关键点 |
| --- | --- | --- |
| `lib.rs` | 装配：托盘 + 主窗 + 热键线程 + 躲边轮询；**拦截 `CloseRequested`** | `TRAY_ID="main"`、`BOSS_KEY_DEFAULT="Ctrl+Alt+F9"` |
| `tray.rs` | 托盘图标 / 左键开合 / 右键原生菜单 / 退出入口 | `show_menu_on_left_click(false)`，只在 `MouseButtonState::Up` 处理 |
| `menu.rs` | 托盘五项菜单声明 + 构建 + 自检 | `tray_menu_spec(&Flags)` |
| `win.rs` | 分层透明 / 置顶 / 尺寸档 / 九宫格定位 | `SIZE_PRESETS` 5 档 |
| `edge.rs` | 躲边隐藏：最近边判定 · 动画 · hover 恢复 · 拖动刹车 · 标签窗口 | 体量最大（70 KB） |
| `hotkey.rs` | `RegisterHotKey` 全局老板键 | **注册 / 收消息 / 注销必须同线程** |
| `boss.rs` | 老板键状态机 | `reset()` 清残留 |
| `monitor.rs` | `GetMonitorInfoW` 多显示器工作区 | `ScreenInfo` / `Rect` |
| `commands.rs` | 32 个 invoke 入口 | 见 §4.2 |

### 4.2 Command 契约（32 个）

| 组 | Command | 参数 | 返回 | 说明 |
| --- | --- | --- | --- | --- |
| 托盘 | `tray_show` | — | `()` | 唤出窗口（show + unminimize + set_focus） |
| 托盘 | `tray_hide` | — | `()` | 收进托盘（**不停表**） |
| 托盘 | `tray_toggle` | — | `visible: bool` | 左键开合，返回操作后可见状态 |
| 托盘 | `tray_status` | — | `TrayStatus` | 自检用 |
| 托盘 | `tray_set_menu` | `lang` | `()` | 按语言重建原生菜单 |
| 托盘 | `tray_set_title` | `text` | `()` | 改 tooltip |
| 窗口 | `win_set_opacity` | `alpha: f64` | `()` | `SetLayeredWindowAttributes` 分层 alpha |
| 窗口 | `win_set_always_on_top` | `on: bool` | `()` | 置顶 |
| 窗口 | `win_set_size` | `preset: String` | `()` | 按档位改尺寸（含 DPI 换算） |
| 窗口 | `win_set_size_raw` | `w,h: u32` | `()` | 自定义尺寸 |
| 窗口 | `win_snap` | `anchor: String` | `()` | 九宫格 / center |
| 窗口 | `win_center` | — | `()` | 当前显示器居中 |
| 窗口 | `win_toggle_maximize` | — | `()` | 最大化 / 还原 |
| 窗口 | `win_minimize` | — | `()` | 最小化 |
| 窗口 | `win_rect` | — | `Rect` | 当前窗口矩形 |
| 窗口 | `screen_info` | — | `ScreenInfo` | 当前显示器工作区 |
| 躲边 | `win_toggle_hide` | — | `EdgeState` | 隐藏 / 恢复 |
| 躲边 | `win_hide_to` | `edgeName` | `EdgeState` | 指定边隐藏 |
| 躲边 | `win_edge_state` | — | `EdgeState` | 当前边 / 是否隐藏 / 露边宽度 |
| 躲边 | `edge_set_peek` | `peek: i32` | `()` | 标签露出宽度 |
| 躲边 | `edge_set_anim` | `animMs: u32` | `()` | 动画时长 |
| 躲边 | `edge_set_auto_hide` | `on: bool` | `()` | 鼠标移出自动躲边总开关 |
| 躲边 | `edge_set_mode` | `mode` | `()` | 切换躲边 / 潜行 |
| 躲边 | `label_probe` | — | `Value` | 标签配色探测 |
| 老板键 | `boss_register` | `combo: String` | `HotkeyStatus` | 注册 / 更换，返回是否降级 |
| 老板键 | `boss_unregister` | — | `()` | 注销 |
| 老板键 | `boss_status` | — | `HotkeyStatus` | 当前生效组合 |
| 元信息 | `settings_sync` | `flags` | `()` | 设置变更回灌 Rust（托盘菜单勾选是真值） |
| 元信息 | `app_get_menu_spec` | `lang` | `SpecItem[]` | 拉菜单定义 |
| 元信息 | `app_version` | — | `String` | 版本号（「关于」面板实时取） |
| 元信息 | `app_quit` | — | `()` | 真正的退出 |
| 验收 | `selftest_fill` | — | — | 验收辅助 |

**前端封装**：`Bridge.*`（`Bridge.call(cmd, args)`），`isDesktop === false` 时全部返回 `Promise.resolve(null)`，
所以同一份 `index.html` 在浏览器里也能直接打开预览。

### 4.3 事件契约（Rust → 前端，4 个）

| 事件 | 载荷 | 场景 | 前端处理 |
| --- | --- | --- | --- |
| `edge-changed` | `{ hidden, edge, peek }` | 躲边动画完成 / 恢复 | `Bridge.hidden` 更新 → `syncHidePause()` |
| `boss-key` | — | 全局热键按下 | 同步 UI 角标 |
| `tray-menu-action` | `{ id, value }` | 托盘菜单点击 | 回灌前端走 `menuAction(id)` |
| `window-shown` | `{ visible, via }` | 托盘开合 / ✕ 关闭 | `windowVisible` 副本 → `syncHidePause()` |

> ⚠️ 是 `tray-menu-action`（**连字符**）。曾存在过 `traymenu-action`（无连字符，已随浮窗方案删除），
> 两者名字极像，回灌只认连字符那个。

`window-shown` **无条件双向发送**（show 和 hide 两个方向都发，方向由 payload 的 `visible` 表达），
比再加一个 `window-hidden` 少一个分支、少一处漏网。

### 4.4 关键机制

**托盘生命周期**

```
启动 → 建托盘图标 → 按 showTrayOnStart 决定开窗与否 → 恢复存档与计时
窗口 ✕ → prevent_close() + hide()（**不是退出**）
托盘左键 → toggle_window()（show_menu_on_left_click(false)）
托盘右键 → 原生五项菜单
退出 → 只认托盘菜单「退出」/ 窗口菜单「退出」→ app.exit(0)
```

- 必须拦 `CloseRequested`，否则 Tauri v2 默认"关最后一窗即停 app"会让 ✕ 直接结束进程；
- 唤醒时 `unminimize()` + `set_focus()`，否则可能藏在别的窗口后面"点了没反应"；
- `edge::reset()` / `boss::reset()` 在 setup 里先清原子量——万一上次是隐藏态被强杀，`HIDDEN` 会残留 `true`，
  导致本次启动轮询线程一上来就误判"已隐藏"而永不工作。

**躲边（edge.rs）**

| 场景 | 规定 |
| --- | --- |
| 触发 | 顶栏开关 / 菜单 / 老板键 / 自动（鼠标移出累计 400ms） |
| 最近边 | 比较到四条边距离取最小 → `Left \| Right \| Top \| Bottom` |
| 动画 | 20 帧 ease-out（Rust 线程内完成，不走 IPC 逐帧） |
| **最大化后躲边** | 视为**靠近右侧**（最大化时左右距离都是 0，平手按左优先会恒往左）；且必须先 `unmaximize()` 再读矩形——最大化窗口 `SetWindowPos` 被系统忽略 |
| **拖动中不躲边** | 删掉原每 16ms 的 `drag_snap()`；`on_drag_move()` 空实现，`on_drag_end()` 松手才紧贴（不滑出屏外） |
| **自动躲边刹车** | `DRAGGING` 状态 + `DRAG_RELEASE_GRACE_MS=700`，判据抽成纯函数 `auto_hide_allowed(lmb, dragging)` |
| 防误触 | 贴边态 hover 需连续停留 ≥150ms 才恢复；恢复后 600ms 内不再接受隐藏 |

> 为什么必须单列 `DRAGGING`：主循环里 `lmb_down()` 为真时有 `continue`，
> 所以轮到 `maybe_auto_hide()` 时按键**必然已松开**，`lmb_down()` 恒假，写它等于没刹车。
> 而原判据"指针离开窗口矩形"在拖动时几乎恒真（用户抓着边缘往外拖），400ms 后窗口就被滑走了。

**潜行（stealth）**
不挪窗口，鼠标移出后棋盘原地降到 `stealthPct`（80/60/40/20%）。
改档后开 **1400ms 预览窗口** 把新档位当场显示出来（否则用户刚点完菜单、鼠标还在窗口内，画面纹丝不动）；
`onEnter()` 必须撤掉预览。优先级：`forceSolid`（菜单/模态开着）> 预览窗口 > 常态。

**老板键**
默认 `Ctrl+Alt+F9`，候选表 6 项。
⚠️ **注册 / 收消息 / 注销必须同线程**：`RegisterHotKey(NULL,…)` 把热键绑到**调用线程**，
若 `GetMessageW` 跑在另起的 pump 线程，`WM_HOTKEY` 会进没人处理的消息队列；
且跨线程 `UnregisterHotKey` **静默失败**，系统占用不释放，换键/重注册必然失败。
退出路径要 `PostThreadMessageW(WM_QUIT)` + `UnregisterHotKey`，否则下次启动会误判"被占用"。

**透明度（两层，不是三层）**

```
实际观感 = Win32 分层 alpha（opacityBase） × CSS 状态透明度（--st）
```

| 层 | 实现 | 说明 |
| --- | --- | --- |
| `opacityBase` | `SetLayeredWindowAttributes(LWA_ALPHA)` | 整个窗体，系统级半透 |
| `--st` | CSS `opacity` + `transition` | GPU 合成，零 IPC、零 CPU |

> 早期的 `opacityHover` / `opacityIdle` 两层已合并：鼠标在窗口内恒为 100%，
> 移出后的淡化度由 `stealthPct` 表达（仅潜行模式）。

**尺寸与定位**

| 档 | 宽 × 高 |
| --- | --- |
| S | 340 × 468 |
| M | 384 × 528（默认） |
| L | 448 × 616 |
| XL | 520 × 716 |
| XXL | 640 × 880 |

高度比例 = 宽 × 1.38（v0.9 由 1.45 下调——1.45 让矮档过高，棋盘是正方形，多出的高度只能变成上下空白带），
并按 4 的倍数取整避开 DPI 半像素。定位走 `MonitorFromWindow → GetMonitorInfoW.rcWork`，自动避开任务栏。

---

## 5. 持久化契约

三个 `localStorage` 键（WebView2 持久化到 AppData）：

| 键 | 内容 | 写入时机 |
| --- | --- | --- |
| `sneak.save.v1` | 当前局面 | 每次落子 / 10s 心跳 / `onbeforeunload` |
| `sneak.progress.v1` | 跨局进度 | 通关、解锁、秘籍 |
| `sneak.settings.v1` | 个人设置 | 设置变更（含批量恢复默认） |

### 5.1 `sneak.save.v1`（局面）

```jsonc
{
  "pid": "3000042",           // 题号
  "d": 3,                     // 难度 1..5
  "val":  "530070000600195…", // 81 字符：当前可见值，0=空
  "given":"111010001000111…", // 81 字符：1 = 预设不可改
  "hint": "000000000000000…", // 81 字符：1 = 提示填入（该格锁定）
  "mark": "0ff1a2…",          // 81 × 3 位 hex：笔记掩码 bit0..8
  "ms": 245700,               // 已用时
  "hints": 2,                 // 本局已用提示
  "hintsLeft": 1,             // 本局剩余提示（续玩不刷新）
  "undo": [ /* 最近 200 步 Command 快照 */ ]
}
```

### 5.2 `sneak.progress.v1`（进度）

```jsonc
{
  "clears":  { "1": 12, "2": 0, "3": 0, "4": 0, "5": 0 },  // 各档通关次数（解锁计数）
  "best":    { "3": 412300 },                 // 各档单人最佳用时（ms）
  "cleared": { "3000042": 1 },                // 已通关题号 → 随机池剔除
  "diff": 1,                                  // 上次玩的难度
  "all": 0                                    // 全解锁标记（输过 20201228）
}
```

- 解锁判定：`unlocked(d) = d === 1 || all || clears[d-1] >= unlockAt(d-1)`；
- 「最佳成绩和成就」里的 `X / N`：**X = 该档已通关的题数**（数 `cleared` 里属于该档的条目），
  N = 该档总题数（1000 / 5 = 200）。注意与"通关次数"是两回事。

### 5.3 `sneak.settings.v1`（设置）

`CFG` 21 项 + `WIN` 2 项的扁平 JSON，字段与默认值见 §3.3。
`loadSettings()` 逐字段**归一化**（补缺、夹范围、校验老板键组合）—— 这条自愈循环由 `SET_FIELDS` 驱动，
所以**删表条目 = 让旧存档字段失去自愈能力**。

---

## 6. 验收与回归

### 6.1 三层回归

| 层 | 脚本 | 覆盖 |
| --- | --- | --- |
| Node 沙箱 | `tools/smoke_proto.js` | 纯逻辑：唯一解、状态机、提示锁定、秘籍、菜单归属（极简 DOM 桩真跑 boot） |
| 真实浏览器 | `tools/browser_verify.js` | Playwright + Chrome 无头：几何、真鼠标右击、键盘规则、笔记装盒、灯泡计数 |
| 真机 | `tools/verify_index.js` / `verify_tauri.js` | 前端自检 + 读 debug 构建落盘的 Rust selftest（托盘 / 菜单 / 躲边 / 老板键） |

```bat
node tools\smoke_proto.js                 :: Node 层
node tools\browser_verify.js              :: 浏览器层（需 NODE_PATH 指向 playwright-core）
build.bat && node tools\verify_tauri.js   :: 真机层
```

### 6.2 回归纪律

1. **改完 `ui/index.template.html` 必须先 `python tools/build_index.py` 再测**，
   否则测的是旧产物；真机层还要再 `build.bat`，否则 exe 里仍是旧前端，新 selftest 字段会**集体假红**。
2. 改完测试脚本先 `node -c` 过一遍语法再看输出（同一文件里 `const` 重名会直接 SyntaxError）。
3. 文档里的用例数要 `grep -c '^✓'` 实测，不写估算值。

### 6.3 测试脚手架的已知坑

| 坑 | 现象 | 对策 |
| --- | --- | --- |
| 手写的 `peersOf()` 宫列基少乘 3 | "淡显"用例随机翻车——**错在测试不在实现** | 把实现的 `notPossible()` / `PEERS` 暴露到 `_t`，800 轮随机对拍先证明实现对 |
| DOM 桩 `textContent` 只返回 `_text` | 菜单项断言拿到空串 | 桩的 getter 要把 `innerHTML` 的标签剥掉 |
| `clipboard.readText()` 返回 Promise | 粘贴用例同步拿不到结果 | 测试函数改 `async` 并 `await`（顶层 await 要包 IIFE） |
| 变量名撞车 | `after` / `lockMsg` / `dirty` 各声明过两次 → SyntaxError | 复制粘贴一段测试时必查重名 |
| 淡显断言混淆 `dim` 与 `done` | 数字填满 9 个后走 `done`（划线）而非 `dim` | 用例用 `cnt(n) >= 9` 排除 |

### 6.4 性能预算

| 指标 | 目标 | 手段 |
| --- | --- | --- |
| release 体积 | ≤ 4 MB | 静态前端 + 无额外 crate + `opt-level="s"; lto; strip; panic="abort"` |
| 工作集 | ≤ 70 MB | 单窗口单 WebView |
| 空闲 CPU | ≈ 0% | 计时 250ms DOM 更新（非 rAF）；淡入淡出走 CSS 合成；躲边动画在 Rust 线程内完成 |
| 冷启动到可玩 | ≤ 800 ms | 题库内联，无框架 hydration |
| 输入延迟 | < 16 ms | 键盘 / 落子全在前端，不经 Rust |

---

## 7. 已知问题与风险

| # | 问题 | 状态 | 对策 / 说明 |
| --- | --- | --- | --- |
| 1 | 分层窗口 + WebView2 透明在部分显卡 / 远程会话下黑边 | ⚠️ | 提供「兼容性：不透明背景」退路，退回 CSS 半透 |
| 2 | S 档笔记小字 8.4px 偏小 | ⚠️ | `noteCompact` 紧凑模式已埋点（当前 hidden）；或把 S 档提到 360px |
| 3 | `RegisterHotKey` 被其它软件占用 | ⚠️ | 6 项候选表 + 退化为窗口内 keydown，设置页显示**实际生效**的组合 |
| 4 | 某些全屏独占应用（游戏 / 远程桌面）会盖住置顶窗口 | ⚠️ | 系统行为，帮助文案说明 |
| 5 | 题库 1000 题内联后 `index.html` 约 400 KB | ⚠️ | 冷启动仍 <800ms；若需瘦身可按档懒加载 |
| 6 | localStorage 写频繁可能卡顿 | ✅ 已控 | 落子写 + 10s 心跳，且仅在 JSON 变化时序列化 |
| 7 | 81 格全量重绘掉帧 | ✅ 已控 | DOM diff：签名不变不碰 DOM，class 用 `classList` 增量 |
| 8 | 多显示器跨屏后位置错乱 | ✅ 已控 | `MonitorFromWindow(MONITOR_DEFAULTTONEAREST)` 实时取当前屏工作区 |

---

## 8. 路线图

| 版本 | 主题 | 内容 |
| --- | --- | --- |
| **0.1.0**（当前） | 可用基线 | 完整玩法 + 托盘 + 躲边 / 潜行 + 老板键 + 设置页 + 5 档难度 + 1000 题库 + 三层回归 |
| 0.2 候选 | 题库与成绩 | ① 单机**生成器**（`gen.js` 回溯 + 唯一解守望）无限模式；② 成绩面板支持导出 / 清空单档 |
| 0.2 候选 | 交互补强 | ① 方向键跨边界折行开关转正；② 笔记紧凑模式转正；③ 撤销栈持久化后的容量策略 |
| 0.3 候选 | 打磨 | ① en-US 词条补全（现仅 zh-CN）；② 安装包签名；③ 多显示器 DPI 切换跟随 |

> 路线图按**候选**罗列，未排期；进入下一版前需重新拍板优先级。

---

## 附录 A. 版本历史

### A.1 v0.x 策划演进（已全部并入 0.1.0）

| 版本 | 主要变更 |
| --- | --- |
| v0.1–0.3 | 初稿架构 → 托盘常驻 → 输入三通道定型 → 数字牌反馈三条（R-1 淡显 / R-2 悬停高亮 / R-3 余量） |
| v0.4 | 「1-9 方格」定名**数字牌**；左击同数字删除 / 右击笔记 toggle；键盘一下笔记两下答案；**答案与笔记互斥**；删除笔记模式 |
| v0.5 | 底栏去「重做」加「重开本局」；笔记严格跟随单格（9 字装盒） |
| v0.6 | 提示限 3 次 = 3 灯泡；单人最佳；解锁进度；已通关不再随机；种子号可编辑；**提示格锁定**；精简排版（去 SER 徽章 / 底栏提示钮 / 底部提示栏）；全解锁秘籍 |
| v0.7 | 初始化秘籍；提示灯泡搬到底栏；随机一局移到种子号组内（三键等宽）；种子号右击菜单（首项粘贴）；三段式布局 |
| v0.8 | 自绘拖拽区（修双击不最大化）；**修"任何左击都会把窗口抛开"**（改为按下 + 位移 > 4px）；**修老板键完全无效**（注册/收消息/注销同线程）；新增 XXL 档 |
| v0.9 | 修拖动延迟与闪烁（去定时器）；修拖动中误躲边（`DRAGGING` + 700ms 宽限）；顶栏两行；隐藏方式左右开关；高度比例 1.45 → 1.38 |
| v1.0 | 修隐藏方式开关不跟随；修潜行透明度"调了没反应"（预览窗口）；托盘浮窗方案（**下一版撤销**）；菜单文案调整 |
| v1.1 | 默认潜行模式；**撤销托盘浮窗**回退原生五项菜单；「设置」抽成顶栏按钮；修潜行透明度真根因（`===` 比数字/字符串）；新增「关于」面板 |
| v1.2 | 「贴边」→「躲边」文案统一；**停表判据收口到 `syncHidePause`**（失焦永不停表）；`window-shown` 双向无条件发送；新增 `S.begun` |

### A.2 本版修正的文档↔代码漂移（重要）

上一版文档以下 8 处与 0.1.0 代码不一致，本版已按代码纠正：

| # | 文档旧值 | **代码实际值** |
| --- | --- | --- |
| 1 | 全解锁码 `20201220` | **`20201228`** |
| 2 | 难度名「轻松 / 休闲 / 标准 / 挑战 / 大师」 | **菜鸟⭐ / 休闲⭐⭐ / 标准⭐⭐⭐ / 专家⭐⭐⭐⭐ / 大师⭐⭐⭐⭐⭐** |
| 3 | 解锁"每档 10 次" | **3 / 5 / 10 / 10（非均匀）** |
| 4 | 主题 4~5 套 | **7 套**（经典 / 午夜 / 纸张 / 玻璃 / 办公1 / 办公2 / 办公3） |
| 5 | 三层透明度（含 `opacityHover` / `opacityIdle`） | **两层**：`opacityBase` × CSS `--st`；淡化度归 `stealthPct` |
| 6 | 题库 300 题 / 63 KB | **1000 题（5 档 × 200）/ 228 KB 内联** |
| 7 | 目录为 `ui/js/*.js` 多模块 | **单文件** `ui/index.template.html` → `build_index.py` → `index.html` |
| 8 | Rust command 15 个 | **32 个**（见 §4.2） |

---

## 附录 B. 工程踩坑清单

按"复发代价"排序，改这块代码前先看一眼。

### B.1 前端

1. **`CFG` 初始值 ≠ 默认值**：权威默认在 `defaultCfg()`（`hideMode:'stealth'`），`CFG` 字面量里的 `'edge'` 只是初值。
   测默认值用 `defOf(key)`，不要用 `getSet()`。
2. **`opacityBase` / `fadeMs` 在 `WIN` 不在 `CFG`**：直读 `CFG.opacityBase` 得 `undefined`；一律走 `getSet()`。
3. **`normVal()` 的 enum 比对**：`STEALTH_OPTS` 值是数字，`<select>.value` 是字符串 → 严格 `===` 恒 false，
   写入被拒表现为"调了没反应"。要宽松比对并**回写规范的 `o[0]`（数字）**，否则下游除法出 `NaN`。
4. **`SET_FIELDS` 不要为了"从 UI 隐藏"而删条目**：表还驱动 `loadSettings()` 的归一循环，删了旧存档就失去自愈。
5. **`effect` 里不许抛错**：它由用户输入直接触发，抛出去会中断后续字段持久化；一律 `Bridge.*` 自带 `.catch()`。
6. **预览窗口要自己收尾**：`syncOpacity()` 只在事件里被调，预览到期必须自己再 `setTimeout` 调一次，否则 `--st` 永远停在预览档。
7. **笔记 3×3 装盒**三件套：`line-height:1` + `min-*:0` + `overflow:hidden`，少一个就会在 7/8/9 上溢出。
8. **输入框右击判定必须 `===`**，放宽到 `.idbox` 会让 `⧉✓` 也弹"粘贴"。

### B.2 Rust / 桌面层

9. **老板键三者同线程**：注册 / `GetMessageW` / 注销。跨线程 `UnregisterHotKey` 静默失败，系统占用不释放。
10. **`CloseRequested` 必须拦**：不拦则 Tauri v2 关最后一窗即停 app，✕ 会直接退出进程。
11. **最大化躲边**：先 `unmaximize()` 再读矩形（最大化窗口 `SetWindowPos` 被系统忽略）；
    且左右距离都 = 0 时**视为靠近右侧**，否则平手按左优先会恒往左。
12. **自动躲边的刹车要单列 `DRAGGING`**：主循环里 `lmb_down()` 为真有 `continue`，轮到判定时按键必然已松开。
13. **拖动判定用"位移 > 4px"而不是定时器**：定时器方案会让纯点击也进入模态拖动循环（光标闪一下、点击落空）。
14. **`edge::reset()` / `boss::reset()` 要在 setup 里先跑**：上次被强杀会残留 `HIDDEN=true`。
15. **`data-tauri-drag-region` 会掐掉 `dblclick`**（mousedown 阶段 `stopImmediatePropagation`）→ 自绘拖拽区。

### B.3 构建与环境

16. **改模板后必须 `build_index.py`**（真机还要 `build.bat`），否则测的是旧产物 / exe 里是旧前端。
17. `rustc/cargo` 不在 PATH；`vcvars64.bat` 探不到 SDK（`reg.exe` 被封）→ 手工拼 `LIB/INCLUDE/LIBPATH`。
18. `[build-dependencies]` 必须有 `indexmap` 补丁，否则 Rust 1.99 上 `schemars` E0107。
19. 构建日志里的 `reg.exe 被 Program Blacklist 拦截` 是**沙箱噪音**，以 `[OK]` 和 exe 时间戳为准。
20. `icons/icon.ico` 必须存在，即便 `bundle.active = false`。

### B.4 测试脚手架

21. **先证明实现对，再怀疑测试**：把实现的判定函数暴露给测试做随机对拍。
22. 改完测试脚本先 `node -c` 查语法（重名 `const` 是高频事故）。
23. DOM 桩要能处理 `innerHTML` → `textContent`；`clipboard.readText()` 要 `await`。
24. Node 在 Windows 下不认 MSYS 的 `/tmp`，临时文件放工作区用相对路径读。

---

*本文档以 0.1.0 程序为唯一事实源。若发现文档与代码不符，**以代码为准并回来改这一行所在的小节**。*
