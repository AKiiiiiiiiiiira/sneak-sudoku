# Sneak Sudoku · i18n 工作流

中文是**唯一真源**。你只管改中文（`ui/index.template.html` / `src-tauri/src/*.rs`），
跑几条命令就能知道**哪些语言的哪些词条需要新增 / 改译 / 废弃**，翻完一键回写。

核心约定：**中文原文就是词条 key**（`"设置": "Settings"`），
所以现有代码不需要改写成 `t('xxx')`，中文一改就自然产生 diff。

---

## 1. 目录结构

```
i18n/
├── config.json          # 语言列表、锁定项、源文件清单、排除规则   ← 手改
├── source/
│   └── zh-CN.json       # 中文真源（extract.py 生成，勿手改）
├── locale/              # 最终语言包，运行时读的就是它
│   ├── en-US.json  ja-JP.json  zh-TW.json  ko-KR.json
│   └── es-ES.json  fr-FR.json  de-DE.json  ru-RU.json
├── outbox/              # sync.py 生成的「待翻译清单」（t 为空）   ← 生成物
├── translate/           # 人工翻译稿（不会被 sync 覆盖）          ← 你在这填
├── state/
│   ├── report.json      # 各语言覆盖率 / 缺失 / 废弃统计
│   ├── order.txt        # 序号↔中文原文对照，翻译时按序号配对
│   └── glossary.txt     # 术语表，标记 F=碎片 / L=含游戏名 / I=内部串
└── tools/
    ├── extract.py       # 源码 → 中文真源
    ├── sync.py          # 真源 vs 语言包 对账
    ├── apply.py         # 译文 → 写回语言包
    └── glossary.py      # 生成术语表
```

`outbox/` 每次 `sync.py` 都会**整体重写**；`translate/` **不会**被任何脚本碰，是安全的人工区。

---

## 2. 标准流程（改完中文后一次性更新所有语言）

所有命令在 `sneak-sudoku/` 目录下执行。

### Step 1 — 重新抽取中文

```bash
python i18n/tools/extract.py
```

扫描 `config.json → sources` 列出的文件（HTML / JS / Rust 三种扫描器），
重建 `source/zh-CN.json`。幂等，同一文案多处出现会合并成一条，`src` 记录所有 `文件:行号`。

想先看看抽到了什么、不落盘：

```bash
python i18n/tools/extract.py --dry-run --dump
```

### Step 2 — 对账，看看各语言差多少

```bash
python i18n/tools/sync.py
```

输出示例：

```
[en-US] 已翻 260 / 263（98.9%）  缺 3  废弃 1
   outbox -> i18n\outbox\en-US.json（3 条待翻）
```

* **缺（missing）**：中文新增/改过，译文还没跟上 → 进 `outbox/<lang>.json`
* **废弃（obsolete）**：中文已删除/改掉，语言包里残留的旧 key → 用 `apply.py --prune` 清掉
* 结果同时写入 `state/report.json`

只想看统计、不想动 `outbox/`：

```bash
python i18n/tools/sync.py --no-outbox
python i18n/tools/sync.py --lang ja-JP        # 只看某一种语言
```

### Step 3 — 填译文

二选一：

* **A（推荐）**：把 `outbox/<lang>.json` 里每条的 `t` 填成译文，然后直接 apply；
* **B**：译稿存到 `translate/<lang>.json`（不会被下次 sync 冲掉），apply 时用 `--from` 指定。

```jsonc
// outbox/en-US.json
{
  "_meta": { "lang": "en-US", "keepVerbatim": ["Sneak Sudoku"] },
  "items": {
    "设置": { "t": "Settings", "frag": false, "keep": [], "src": ["ui\\index.template.html:2100"] }
  }
}
```

`t` 留空 = 跳过该条（不会写入语言包）。

### Step 4 — 回写语言包

```bash
python i18n/tools/apply.py --lang en-US                                  # 读 outbox/
python i18n/tools/apply.py --lang en-US --from i18n/translate/en-US.json # 读 translate/
python i18n/tools/apply.py --prune                                       # 顺带删掉废弃 key
```

回写前会做校验，**任何一条不通过就整包不落盘**：

* 锁定项必须原样（见下节）
* 占位符数量/名字必须一致：`{n}`、`%s`、`{{x}}`、`${x}`
* 空 `t` 跳过不写

### Step 5 — 复查

```bash
python i18n/tools/sync.py --no-outbox
```

看到 8 种语言都是 `已翻 263 / 263（100.0%）  缺 0  废弃 0` 就齐了。

---

## 3. 硬规则：`Sneak Sudoku` 永不翻译

游戏名在**所有语言、所有位置**都必须是 `Sneak Sudoku`，包括窗口标题栏、贴边标签、
菜单里的「关于 / 退出」、版权行。

`config.json` 里双重锁定：

```json
"lockedExact":   ["Sneak Sudoku"],   // 整条等于它 → 译文必须一字不差
"lockedContains":["Sneak Sudoku"]    // 原文含它   → 译文也必须含它
```

所以正确/错误示范：

| 中文 | ✅ | ❌ |
|---|---|---|
| 退出 Sneak Sudoku | `Quit Sneak Sudoku` / `Sneak Sudoku を終了` | `退出数独潜行` |
| 关于 Sneak Sudoku | `About Sneak Sudoku` | `数独について` |
| © 2026 Sneak Sudoku · 保留所有权利。 | `© 2026 Sneak Sudoku · All rights reserved.` | `© 2026 潜行数独` |

`apply.py` 还会**强制**往每个语言包写一条 `"Sneak Sudoku": "Sneak Sudoku"`，防止漏网。

---

## 4. 词条类型（看 `state/glossary.txt` 里的标记）

| 标记 | 含义 | 怎么处理 |
|---|---|---|
| `L` | 含锁定项 `Sneak Sudoku` | 译文必须保留游戏名原文 |
| `F` | 拼接碎片（如 `用了`、 ` 次`、`）`、`」`） | **首尾空格有语义**，别 trim；英文常译为空或保留原样 |
| `I` | 内部错误串（Win32 / 日志） | 默认**不进语言包**，不用翻 |

碎片例子：`` `用了 ${n} 次` `` 被拆成 `用了 ` / ` 次` 两段，
英文若译成 `" 次" → "times"`（去掉前导空格）就会渲染成 `Used5times`。**别改空格。**

### 新文案一律用整句模板 `trf()`，不要再拼碎片

碎片有两个改不掉的毛病：
- **语序**：各语言里数字 / 题号的位置不同。`tr('已重开本局 #') + id` 在德语里渲染成
  `Runde # neu gestartet1000057`——题号只能接在句尾。
- **串词**：同一个短碎片在不同语境下复用。` 次` 在"剩 N 次"里译成 `left`，
  拿到"带薪如厕 N 次"里就变成了 `paid bathroom 120 left`。

所以前端新文案写成**整句 + 具名占位符**：

```js
setStatus(trf('已重开本局 #{id}（{d}，计时归零）', { id: id, d: DNAME[d] }));
```

- 词条 key 就是整句（含 `{id}` / `{d}`），译文里把占位符放到该语言自然的位置即可，例如德语
  `Puzzle Nr. {id} neu gestartet ({d}, Timer zurückgesetzt)`。
- 占位符名字原样保留、不翻译；同一个占位符可以出现多次或不出现。
- 老代码里现存的碎片先不动（译文已经对好了），改到哪一句就顺手换成 `trf()`。

被标 `internal: true` 的源文件（`commands.rs` / `lib.rs` / `win.rs`）里的中文属于内部串，
如 `SetWindowPos(置顶) 失败`、`取窗口句柄失败：{e}`，不参与翻译统计。

---

## 5. 加语言 / 改范围

编辑 `config.json`：

```json
"targetLangs": ["en-US", "ja-JP", "zh-TW", "ko-KR", "es-ES", "fr-FR", "de-DE", "ru-RU", "pt-BR"]
```

加完后跑 `sync.py` 会自动生成新的 `outbox/pt-BR.json`（全量待翻），照 Step 3→4 走即可。

新增要扫描的源文件 → 往 `sources` 里加一条：

```json
{ "path": "../src-tauri/src/newfile.rs", "ns": "new", "kind": "rust" }
```

`kind` 支持 `html` / `rust`（JS 与 HTML 共用 html 扫描器）。

其他可调项：

* `manualExclude` — 点名排除某几条（注释里误抓的中文）
* `excludePatterns` — 排除正则（CSS 选择器、纯 ASCII、HTML 标签片段等）
* `maxLen` — 超过该长度的文本不收（默认 120）

> ⚠️ `excludePatterns` 是 JSON 字符串里的正则，**反斜杠必须写成 `\\s`、`\\d`**，
> 否则 `config.json` 会 `Invalid \escape` 解析失败。

---

---

## 6. 运行时接线（已完成）

词条表已接进**前端**和 **Rust 后端**两端，各自内嵌一份，互不依赖。

### 前端 `ui/index.template.html`

| 部件 | 作用 |
|---|---|
| `I18N_PACKS` | 由 `tools/build_index.py` 从 `locale/*.json` 内联（`/*__I18N__*/` 占位符） |
| `tr(s)` | 翻译。**两级查找**：整串 → trim 后；命中 trim 那次补回原文首尾空格 |
| `useLang(lang)` | 切语言，同时把 `<html lang>` 改掉 |
| `translateStatic(root)` | 静态 HTML 的中文走 DOM walker 替换（**逐行**匹配，跳过 script/style） |

三条容易踩的：

1. **`useLang()` 必须抢在脚本求值的最前面**。`DNAME`、各选项表、`SET_FIELDS` 的
   label/hint、`MENU_ITEMS` 都是在 `var` 初始化时就把 `tr()` 算完的，
   语言晚一步定它们就会冻结成中文。所以语言是**在 IIFE 开头直接读 localStorage**
   拿到的（不能复用下面才声明的 `STORE_SET`）。
2. **切语言 = 整页 reload**。`setSet('lang', …)` 落盘后 `location.reload()`。
   与其做一个"重画一切"的通路，不如重启——设置已存盘，`boot()` 会用新语言重跑同一套流程。
3. **语言下拉框一律显示本名**（`简体中文 / 日本語 / 한국어 …`），不跟界面语言变。
   这些值在 `wrap.py` 的 skip 名单里，也不进词条表。

### 后端 `src-tauri/src/i18n.rs`

* `include_str!("../../i18n/locale/<lang>.json")` 在**编译期**内联，运行时不读盘。
* `t(zh) -> String`，规则与前端 `tr()` 完全一致（两级查找 + 补空格）。
* `set_lang()` 由 `commands.rs::settings_sync` 调用 —— 前端把 `CFG.lang` 回灌过来，
  之后 `tray::rebuild_menu` 重建托盘菜单就是新语言，**不用重启**。
* `menu.rs` 里所有标签走 `crate::i18n::t()`；`LANGS` 常量即「语言」子菜单的清单，
  加语言只改这一处（前端 `LANG_OPTS` 同步加一条）。

### 自动包 `tr()`：`tools/wrap.py`

新增中文文案后不想手工加 `tr()`，就跑：

```bash
python i18n/tools/wrap.py            # 改写 ui/index.template.html
python i18n/tools/wrap.py --dry-run  # 只看会改什么
```

逐字符扫描（不是正则替换），能分辨注释、模板字面量、对象键、三元、已包过的 `tr()`。
幂等，重复跑不会变成 `tr(tr('中文'))`。

> 函数名必须是 `tr` 不能是 `t`：源码里已有 7 处 `var t = …` / `function setStatus(t)`
> 会把全局 `t` 遮蔽掉，表现是 `TypeError: t is not a function`。
模板字面量里的中文它不会动，会在输出里点名，需要手工拆成拼接。

### 验证

```bash
python tools/build_index.py                   # 词条内联进 ui/index.html
node tools/verify_i18n.js                     # 前端多语言接线回归（23 项）
node tools/verify_index.js                    # 原有完整回归（395 项）
cmd //c test.bat                              # Rust 侧单测（i18n 6 项）
```

* `verify_i18n.js` 验的是**接线**不是译文质量：8 种语言依次装载、静态/动态文案都换掉、
  `Sneak Sudoku` 不被翻译、拼接碎片没粘连（不出现 `Used5times`）。
* `test.bat` 是 `build.bat` 的同款 MSVC/SDK 引导 + `cargo test`。
  `src-tauri/src/i18n.rs` 底部 6 个用例覆盖：中文原样、切英文后托盘全换、
  游戏名永不翻译、八种语言装载、语言码归一化（`en-GB`→`en-US`）、首尾空格不丢。
  用例里**所有**断言都得待在 `with_lang()` 里 —— `LANG` 是全局的，
  锁外的断言会读到其他用例残留的语言，表现为"时好时坏"。

---

## 7. 改完中文后的完整一次流程

```bash
python i18n/tools/extract.py                 # ① 重建中文真源
python i18n/tools/wrap.py                    # ② 新文案自动包上 tr()
python i18n/tools/sync.py                    # ③ 对账 + 生成 outbox/<lang>.json
# ④ 把 outbox 里每条的 t 填成译文
python i18n/tools/apply.py --lang en-US      # ⑤ 回写 locale/<lang>.json
python i18n/tools/sync.py --no-outbox        # ⑥ 复查 100%
python tools/build_index.py                  # ⑦ 词条内联进 index.html
cmd //c build.bat                            # ⑧ Rust 重新编译（词条是编译期内联的）
```

② 只在前端加了中文文案时才需要跑；⑧ 只在 `locale/*.json` 内容变了时才需要跑。

---

## 8. 当前状态

* 中文真源：**308** 条（可翻 296 + 内部 12）
* 8 种语言 **全部 296/296，覆盖率 100.0%，缺 0 废弃 0**
* 前端 + Rust 后端**均已接入运行时**
* 回归：`verify_i18n.js` **23/23**、`verify_index.js` **366/395**（余 29 项失败均因 UI 重排、
  非 i18n，见下）、`cargo test --lib i18n` **6/6**、词条覆盖率 8 语言均 **100.0%**

> ⚠️ `verify_index.js` 的 29 项失败来自**最新 UI 重排**（指南移到底栏、设置移到顶栏 logo
> 按钮、滑动动画改进设置页、隐身透明度增档、SET_FIELDS 增删、底栏出血改版等），与多语言无关，
> 也非本次译文改动引起（译文只改文本不改布局）。本次只修了 P26（动画菜单项被移除导致
> `page.evaluate` 抛错中断整条链）与 P11（贴边标签文字改为「Sneak Sudoku 摸鱼数独」，
> 品牌锁判定由精确匹配放宽为 `contains`）。其余 UI 断言的同步更新属 UI 回归测试范畴，未擅动。
