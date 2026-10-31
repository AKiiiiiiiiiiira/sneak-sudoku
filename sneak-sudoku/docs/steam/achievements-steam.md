# 四、成就与 Steam 联动（设计稿）

> 状态：待实现。Rust 侧的成就 / 统计接口**已经写好**（`src-tauri/src/steam.rs`），本文件描述前端怎么接、后台怎么配、怎么测。

## 1. 职责分工

| 层 | 负责 |
|---|---|
| 前端 `Ach` 模块（新增） | 判定成就是否达成（游戏规则都在前端）；维护本地成就记录 `PROG.ach`；更新本地统计；调用 Steam 接口；弹游戏内提示条 |
| Rust `steam.rs`（已有） | 只负责和 Steam 传话：`steam_unlock` / `steam_set_stat` / `steam_store` / `steam_is_unlocked` / `steam_get_stat` / `steam_reset_all`（仅开发版） |
| Steam | 保存成就与统计；离线时本地缓存、联网后自动同步；Steam 自己的弹窗（遮罩）在 WebView2 上大概率不显示，所以以游戏内提示条为准 |

## 2. 前端 `Ach` 模块

```js
var ACH = [  // 定义表：与 achievements-design.md 一一对应
  { id: 'ACH_FIRST_CLEAR', icon: '🎉', name: '入职第一天', desc: '首次通关任意一局',
    on: 'finish', test: function (e) { return true; } },
  { id: 'ACH_CLEAR_10', icon: '📄', name: '转正', desc: '累计通关 10 局',
    stat: 'games_total', goal: 10 },
  ...
];

Ach.event(type, payload)   // type: finish / combo / bossKey / edgeHide / paidTick / petCat / unlockDiff ...
  ├─ 更新本地统计（PROG.stats.*）
  ├─ 逐条检查 on === type 的成就 + 所有绑定统计的成就（stat >= goal）
  ├─ 新达成的：写 PROG.ach[id] = Date.now()；saveProg()
  │            showToast({ icon, title: tr(name), text: tr(desc) })
  │            Bridge.call('steam_unlock', { name: id })
  ├─ 统计有变化的：Bridge.call('steam_set_stat', { name, value })
  └─ 本次有任何改动：Bridge.call('steam_store')   ← 一次事件只提交一次
```

接入点：

| 事件 | 在哪里调用 |
|---|---|
| `finish` | `finish()` 末尾，payload：`{ d, ms, hints, errors, notesUsed, comboBroken, skin, stealthPct, now }` |
| `combo` | `bumpCombo()`（只在刷新本局最高连击时） |
| `bossKey` | 收到 Rust 的 `boss-key` 事件且 `bossed === true` |
| `edgeHide` | 收到 `edge-changed` 事件且变为隐藏 |
| `paidTick` | `statTick()` 里本周带薪分钟数增加时 |
| `unlockDiff` | `finish()` 里 `justUnlocked` 为真时 |
| `petCat` | 状态栏小猫的点击（新交互） |

## 3. 同步与容错

- **启动时对账**：Steam 可用时，对每个成就调一次 `steam_is_unlocked`：
  - Steam 已解锁、本地没有 → 补进 `PROG.ach`（换电脑 / 重装）。
  - 本地已解锁、Steam 没有 → 补报 `steam_unlock`（离线时解锁的、或在网页版 / 没开 Steam 时解锁的），最后统一 `steam_store`。
  - 统计取两边的较大值（只增不减），写回两边。
- **离线**：Steam 客户端在线但网络断开时，Steam 会本地缓存、联网后自动同步，前端无需处理；Steam 没开时 `available === false`，只记本地，下次启动对账补报。
- **开发版**：照常判定和上报（用 AppID 480 时上报到 Spacewar 名下会失败，属正常），方便测试；调试面板「重置 Steam 成就与统计」可反复测。

## 4. Steamworks 后台配置步骤

1. 统计与成就 → 统计：按 achievements-design.md 第 1 节逐个添加（类型 INT、只增不减、"Set By" 选 Client）。
2. 统计与成就 → 成就：逐个添加
   - API 名、显示名称、描述（简中 + 英文，其它语言后补）。
   - 上传两张 64×64 JPG（已解锁 / 未解锁）。
   - 隐藏成就勾选"隐藏"。
   - 带数量的成就："进度统计"选对应统计字段，填目标值。
3. **点"发布"**，否则改动不生效（最常见的坑）。
4. 开发期：exe 旁边放 `steam_appid.txt`（内容为 AppID），或直接用代码里的 `init_app`（已经这么做了，不需要这个文件）。

## 5. 测试清单

- [ ] 首次通关 → 提示条弹出「入职第一天」，Steam 客户端「成就」页显示已解锁。
- [ ] 累计类成就进度条在 Steam 里显示正确（如 7/10）。
- [ ] 关掉 Steam 通关 → 只记本地；打开 Steam 重启游戏 → 自动补报。
- [ ] 删除本地存档重启 → 已解锁的成就从 Steam 对账回来。
- [ ] 同一事件触发多个成就 → 提示条依次排队弹出，不互相覆盖。
- [ ] 正式版构建里「重置 Steam 成就」不可用（Rust 侧也会拒绝）。
