# ui/parts — 从 index.template.html 拆出来的部件

`ui/index.template.html` 里独占一行的 `/*__INCLUDE:parts/<文件>__*/` 会在构建时被替换成该文件的**全文**
（路径相对 `ui/`，可嵌套）。构建产物 `ui/index.html` 与拆分前逐字节一致。

| 文件 | 内容 |
|---|---|
| `skin-sheet.css` | 主题「办公1·表格」（Excel 配色）的变量与基础规则 |
| `skin-office23.css` | 主题「办公2 / 办公3」：由办公1 派生，只换强调色 |
| `cat-edge-frame.css` | 趴边小猫（躲边时）的 CSS（文件名里的 frame 是历史遗留，旧的悬停边框猫已删除） |
| `cat-mascot.css` | 顶栏 / 状态栏小猫的 CSS（含办公皮肤下的灰化） |
| `cat.js` | 所有像素猫：`CAT_BASE`/`CAT_MOODS`、猫爪灯、趴边猫 `EDGE_CAT`、通关庆祝猫 `WINCAT_*`（含 `placeWinCats()`），以及 `paintCats()` |

通关庆祝猫的 CSS（`.wincat`）、统计页、调试面板的 CSS 与 JS 仍在模板里（跟结算浮层 / 菜单放在一起）。
办公皮肤里还有一部分按钮/菜单/设置页的覆盖规则（`body[data-theme="sheet"] …`）散落在模板的各功能区块中，
跟着对应控件一起维护，没有拆出来。

## 怎么构建

- 有 Python：`python tools/build_index.py`（会重新读 `puzzles/` 和 `i18n/locale/`）。
- 没有 Python：`powershell -ExecutionPolicy Bypass -File tools\rebuild_index.ps1`
  （只展开 include，沿用当前 `index.html` 里已内联的题库和词条）。
- `play.bat` 会比较模板**和 parts** 的时间戳，任何一个更新就自动重建，先试 Python，失败再退到 PowerShell。

两个构建器的 include 语法必须一致（`build_index.py` 的 `INCLUDE_RE` ↔ `rebuild_index.ps1` 的 `Resolve-Includes`）。

## i18n

- `i18n/config.json` 的 `sources` 已加入 `ui/parts/cat.js`（kind `js`），`extract.py` 会一起抽取。
- `i18n/tools/wrap.py` 默认同时处理模板和 `ui/parts/*.js`（`.js` 文件整体按 JS 区处理）。
- CSS 部件里没有界面文案，不参与抽取。**以后在部件里写中文界面文案要用 `tr()`，并确保该文件在 `sources` 里。**
- `make_icons.py` 解析 `CAT_BASE` 前会先展开 include。

## 改动注意

- 新增部件：建文件 → 在模板里放一行 include 标记 → 需要抽词条的 JS 部件加进 `i18n/config.json`。
- 部件文件末尾要有换行；include 标记必须**独占一行**。
- 拆分/合并后行号会变，`i18n/source/zh-CN.json` 里的 `src` 行号下次跑 `extract.py` 才会刷新。
