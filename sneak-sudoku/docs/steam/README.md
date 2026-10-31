# Sneak Sudoku 上架 Steam

| 文档 | 内容 | 状态 |
|---|---|---|
| [release-checklist.md](release-checklist.md) | 一、发布前的程序调整（P0 / P1）与上架流程（P2） | 程序部分**已完成**，后台与上架步骤待人工操作 |
| [leaderboard.md](leaderboard.md) | 二、排行榜与 Steam 联动 | 设计稿，待实现 |
| [achievements-design.md](achievements-design.md) | 三、成就系统策划（成就表 / 统计字段 / 美术要求） | 设计稿，待实现 |
| [achievements-steam.md](achievements-steam.md) | 四、成就与 Steam 联动（程序结构 / 后台配置 / 测试） | 设计稿，待实现 |

## 已经做好的底座（二三四直接在上面接）

- Rust `src-tauri/src/steam.rs`：Steam 初始化、离线降级、回调线程，以及成就 / 统计 / 提交 / 重置接口。
- 前端 `showToast()`：游戏内提示条（Steam 遮罩在 WebView2 上大概率不显示，成就提示由游戏自己画）。
- 前端全局 `STEAM`：`{ available, appId, language, persona }`，启动时从 Rust 取回。
- 存档文件化（Steam 云存档前提）、正式版关闭调试面板与秘籍、崩溃日志、WebView2 检测。

## 拿到正式 AppID 后要改的地方

| 位置 | 改什么 |
|---|---|
| `src-tauri/src/steam.rs` → `STEAM_APP_ID` | 480 → 正式 AppID（改完正式版才会启用"必须从 Steam 启动"） |
| `tools/steam/installscript.vdf` | `<APPID>` |
| `tools/steam/app_build.vdf` | `<APPID>`、`<DEPOTID>` |
