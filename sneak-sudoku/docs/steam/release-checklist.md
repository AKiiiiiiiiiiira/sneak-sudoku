# 一、发布前的程序调整与上架流程

> 程序部分（P0 / P1）已在代码里完成；标了 **【人工】** 的是需要你在 Steamworks 后台或本机手动做的事。
> 开发版、正式版都已在本机编译通过并启动实测（2026-10-30，Rust 1.99.1 / MSVC 2022 / SDK 10.0.26100）。
> 新机器装编译环境：`powershell -NoProfile -ExecutionPolicy Bypass -File tools\setup_toolchain.ps1`。

## P0：不做不能上线

### P0.1 接入 Steamworks ✅
- 依赖：`steamworks = "0.13"`（自带 SDK 与 `steam_api64.dll`，不用另外下载 SDK），由 Cargo feature `steam` 控制，**默认开启**。
  - 只想调界面、不想拉依赖：`cargo build --no-default-features`，Steam 接口全部返回"不可用"，游戏照常离线运行。
- `src-tauri/src/steam.rs`：
  - 启动时 `Client::init_app(STEAM_APP_ID)`；Steam 没开 / 初始化失败 → 离线运行，写一条 warn 日志。
  - 后台线程每 100ms `run_callbacks()`。
  - 正式版且已换上正式 AppID 时，不是从 Steam 启动的会交给 Steam 重新拉起（`restart_app_if_necessary`）。开发版 / AppID 480 不做这一步，双击 exe 照常能跑。
- `src-tauri/build.rs`：编译时把 `steam_api64.dll` 拷到 `target/<profile>/`（exe 旁边）。
- 前端命令（`Bridge.call`）：`steam_status`、`steam_unlock`、`steam_is_unlocked`、`steam_set_stat`、`steam_get_stat`、`steam_store`、`steam_reset_all`（仅开发版）。
- **【人工】** 拿到正式 AppID 后改 `STEAM_APP_ID`（见 README）。在那之前用 480（Spacewar）测试。

### P0.2 正式版关闭调试面板与秘籍 ✅
- Rust 新增 `app_build_info`，`dev = cfg!(debug_assertions)`：`cargo build` = 开发版，`cargo build --release` = 正式版，前端改不了。
- 正式版：不注册 `Ctrl+Alt+Shift+D`、忽略 `?debug=1`；解锁码 `20201228` 与初始化码 `20260520` 失效（当成普通的不存在的种子号）。
- 开发版与网页预览：调试面板、两个秘籍照常可用。
- 桌面版在拿到构建信息之前一律按正式版处理（宁可少开不可多开）。

### P0.3 存档改成文件（为 Steam 云存档做准备）✅
- 位置：`%APPDATA%\com.sneak.sudoku\save\<键>.json`（`sneak.save.v1` 当前局面 / `sneak.progress.v1` 进度与统计 / `sneak.settings.v1` 设置）。
- 文件是真源，localStorage 只是运行时缓存：启动时 `store_load` 把文件灌回 localStorage；每次写入同步 `store_save`（先写临时文件再改名，断电不写坏）。
- 老版本玩家只在 localStorage 里有存档：首次启动自动补写成文件。
- **【人工】Steamworks 后台 → Steam Cloud → Auto-Cloud**：
  - 字节配额 1 MB、文件数 10 足够。
  - 根目录 `WinAppDataRoaming`，子目录 `com.sneak.sudoku/save`，模式 `*.json`，不递归。

### P0.4 正式版构建 ✅
- `build.bat steam`：先重新生成 `ui\index.html` → release 编译 → 组装 `dist\steam\content\`（exe + `steam_api64.dll` + `installscript.vdf` + WebView2 安装器）。
- release 已是 GUI 子系统（没有黑窗口）、开发者工具关闭、`panic = "abort"`、LTO。
- Steam 用 depot 分发，**不需要 NSIS 安装包**；`steam_appid.txt` 只在开发期用，**不要**放进 depot。
- 上传：`tools/steam/app_build.vdf`（见 P2）。

### P0.5 WebView2 运行时 ✅
- 第一道：Steam 安装脚本 `tools/steam/installscript.vdf` 在首次启动前静默安装 WebView2（已装会直接跳过）。
  - **【人工】** 从微软官网下载 Evergreen Bootstrapper（`MicrosoftEdgeWebview2Setup.exe`，约 2MB）放到 `tools/steam/`（已加入 .gitignore，不入库）。
  - **【人工】** Steamworks 后台 → 安装 → 安装脚本，填 `installscript.vdf`。
- 第二道：`src-tauri/src/webview.rs` 启动时检查 `tauri::webview_version()`，缺失就弹原生提示框（中英双语），点「是」打开微软下载页，然后退出。

### P0.6 游戏内提示条 ✅
- 前端 `showToast({ icon, title, text, ms })`：顶部滑出、几秒后收回，多条排队。成就解锁时调用它（成就系统见三、四）。
- 调试面板「测试成就提示条」可预览。

## P1：强烈建议

| 项 | 状态 | 说明 |
|---|---|---|
| 语言跟随 Steam | ✅ | 首次启动（还没有设置存档）时，按 Steam 的游戏语言选界面语言；之后以玩家在设置里的选择为准。映射表见前端 `STEAM_LANG`。 |
| 崩溃日志 | ✅ | `%APPDATA%\com.sneak.sudoku\logs\`：`crash.log`（Rust panic）、`app.log`（前端报错、Steam 初始化失败等）。单文件 1MB 滚动。 |
| 暴露问题（好友状态 / 弹窗） | 不做 | 按决定不处理。 |

## P2：上架流程（非程序）

1. Steam Direct 付费（100 美元）→ 拿到 AppID 与 DepotID。付费后至少 30 天才能发布；"即将推出"页面至少挂 2 周。
2. 后台配置：
   - 安装 → 通用：启动选项 `sneak-sudoku.exe`，操作系统 Windows。
   - 安装 → 安装脚本：`installscript.vdf`（P0.5）。
   - Steam Cloud：Auto-Cloud（P0.3）。
   - 统计与成就、排行榜：见四、二。
3. 改 AppID（README 里的三处）→ `build.bat steam` → 上传：
   ```
   steamcmd +login <账号> +run_app_build <仓库>\sneak-sudoku\tools\steam\app_build.vdf +quit
   ```
   先推到测试分支，在另一台干净的机器上从 Steam 安装、启动、玩一局、确认存档同步，再设为 default。
4. 商店素材：主封面 / 小封面 / 大封面 / 库封面 / 库主视觉，5 张以上截图，预告片（建议录"老板来了按一下键"）、简介、标签、内容问卷、定价。
5. 提交商店页审核和构建审核（各需几个工作日）。

## 编译与实测记录

- [x] `build.bat`（开发版）编译通过：0 错误 0 警告，`steamworks 0.13.1`。
- [x] `build.bat release` 编译通过：20 条警告全部来自原有的、只在开发版使用的自检函数，新代码无警告。
- [x] `steam_api64.dll` 由 build.rs 自动拷到 `target\debug\` 与 `target\release\`。
- [x] WebView2 检测：读到运行时版本 156.0.4314.50，正常启动。
- [x] 没装 Steam 的机器：初始化失败 → 离线运行，写入 `logs\app.log` 一条 warn，游戏与老板键正常。
- [x] 存档文件化：`save\` 下生成 progress / settings / save 三个 json；正式版启动读到开发版写下的存档。
- [x] 修复 `build.bat` 原有 bug：带参数（release / clean / steam）时 `SHIFT` 连 `%0` 一起移走，`%~dp0` 失效、找不到 `src-tauri`。现在开头先存 `ROOT`。
- [ ] 开着 Steam 启动：调试面板状态行显示 `steam on(schinese)` 之类（本机没装 Steam，未测）。
- [x] 正式版里 `Ctrl+Alt+Shift+D` 没反应（`SneakDebug` 未注册）、种子号输入 `20201228` 提示"题库里没有种子号"、解锁状态不变（2026-10-31，WebView2 远程调试脚本实测，测前备份存档、测后原样还原）。
- [ ] `build.bat steam` 组装 depot（需要先放好 WebView2 安装器，未测）。
