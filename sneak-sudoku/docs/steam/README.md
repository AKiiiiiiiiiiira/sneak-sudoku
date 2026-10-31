# Sneak Sudoku 上架 Steam

| 文档 | 内容 | 状态 |
|---|---|---|
| [release-checklist.md](release-checklist.md) | 一、发布前的程序调整（P0 / P1）与上架流程（P2） | 程序部分**已完成**，后台与上架步骤待人工操作 |
| [leaderboard.md](leaderboard.md) | 二、排行榜与 Steam 联动（规则 / 接口 / 后台配置 / 测试清单） | **已实现**，待在装了 Steam 的机器上实测 |
| [achievements-design.md](achievements-design.md) | 三、成就系统策划（32 个成就 / 13 个统计字段 / 美术要求） | **已实现**（成就图标第一版已生成，见第 5 节） |
| [achievements-steam.md](achievements-steam.md) | 四、成就与 Steam 联动（前端模块 / 启动对账 / 后台配置步骤 / 测试清单） | **已实现**，待在装了 Steam 的机器上实测 |
| [store-page.md](store-page.md) | 五、商店页素材（简介 / 标签 / 内容问卷 / 系统要求 / 截图 / 封面与预告片需求） | 文案与截图**已出初稿**，封面与预告片待做 |

## 已经做好的部分

- Rust `src-tauri/src/steam.rs`：Steam 初始化、离线降级、回调线程；成就 / 统计 / 提交 / 重置接口；排行榜上传 / 下载（结果走事件 `lb-uploaded` / `lb-entries`）。
- 前端 `ui/parts/leaderboard.js`（`LB`）：通关上传、每周带薪榜、离线补传队列、计时器悬停浮窗、摸鱼统计页好友排行。
- 前端 `ui/parts/achievements.js`（`Ach`）：成就判定、本地记录、提示条、成就墙、启动对账。
- 前端 `showToast()`：游戏内提示条（Steam 遮罩在 WebView2 上大概率不显示，成就提示由游戏自己画）。
- 前端全局 `STEAM`：`{ available, appId, language, persona }`，启动时从 Rust 取回。
- 存档文件化（Steam 云存档前提）、正式版关闭调试面板与秘籍、崩溃日志、WebView2 检测。
- 「关于」面板（托盘右键菜单 / 棋盘右键菜单 → 关于）：游戏介绍、玩法亮点、小贴士、已解锁成就数。

## 拿到正式 AppID 后要改的地方

| 位置 | 改什么 |
|---|---|
| `src-tauri/src/steam.rs` → `STEAM_APP_ID` | 480 → 正式 AppID（改完正式版才会启用"必须从 Steam 启动"） |
| `tools/steam/installscript.vdf` | `<APPID>` |
| `tools/steam/app_build.vdf` | `<APPID>`、`<DEPOTID>` |
| Steamworks 后台 | 统计 13 个、成就 32 个、排行榜 `best_d1` ~ `best_d5`，建完点「发布」（步骤见 achievements-steam.md 第 4 节、leaderboard.md 第 5 节） |
