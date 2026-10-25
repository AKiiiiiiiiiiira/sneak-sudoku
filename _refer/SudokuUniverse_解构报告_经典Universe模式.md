# Sudoku Universe — 经典模式（Universe）结构报告

> **范围**：仅保留 **Universe（经典 9×9 数独）** 模式。Jigsaw（拼图）与 Killer（杀手）两条玩法线已**剥离**，凡为其服务的类/方法/字段一律不计入本报告。  
> **数据来源**：`Assembly-CSharp.dll`（Unity 2018.3.0f2 Mono，未混淆）CIL token 扫描调用图。  
> **对照**：完整三模式版见 `SudokuUniverse_解构报告.md`；底层调用图 `SudokuUniverse_callgraph.txt`。

---

## 一、剥离后的系统边界

### 保留（Universe 专属）

`GameController` / `LevelController` / `CellController` / `CellModel` / `NumPadController` / `NumPadNumberController` / `CheckLevelComplete` / `CheckLevelButton` / `Sudoku`(生成器) / `SudokuUtils` / `SudokuLevelProgress` / `LevelButton` / `LevelCounter` / `LevelMenuView` / `SudokuEditorPlayer` / `EditorCellController` / `GameSettingsController` / `SoundController` / `ColorTheme*`

### 剔除（Jigsaw + Killer 专属）

- **Jigsaw**：`JigsawAchievments`、拼图关卡资源 `JigsawLevels/*`、`SetSellsJigsawFromTxt` 中的拼图分支、`RemoveAngleInJigsaw` / `RemoveCurrentAngle` / `RemoveGreyLineInJigsaw`（拼图斜角/灰线渲染）、`CheckType` 里的拼图类型、`SetKillerBorder` 里的对角邻居判定（`CheckDiagonalNieghbors*` 4 个方法专供杀手笼描边）。
- **Killer**：`KillerCombinationsController` / `KillerCombinationsItem` / `KillerAvailableText`、`sectorCells` / `sectorCellsSum` / `killerCombinationsController`、`SetKillerSectorCells` / `IsKillerSectorValid` / `SetKillerSumText` / `SetKillerSumColor` / `HideKillerSum` / `UpdateKillerSumColors` / `LoadKillerSumsFrom*` / `SyncKillerCombinationsInSector`、`ConstantsNumbers.allNumbersCombination`（174 次 `Set` 的全组合表，纯粹为杀手笼穷举组合而存在）、`FindAllInSector`。
- **模式分发脚手架**：`GameType` 枚举三分支、`ChooseGameType`（含 `steam://install/`、`steam://run/`、bundle 链接 `store.steampowered.com/bundle/6448|8845`、Killer/Jigsaw 上线日期 `10/19/2018`、`09/13/2018`）、`LevelCounter` 里 3 套并行计数器、存档的 Jigsaw/Killer 键。
- **设置项**：`ShowKillerComb` / `ShowKillerAutoComb` 开关。

> **关键共性**：源码是"一套内核 + 三模式分发"。剥掉分发后，**Universe 走的是最主干的一条路径**，反而更清晰。

---

## 二、核心类结构（Universe 精简后）

```
┌──────────────────────────────────────────────────────────┐
│ GameController   单例 Instance · 全局编排                 │
│  Start → InitLevelButtons / InitColorTheme / PlayIntro   │
│  LoadLevel / LoadLevelInfinite / ShowLevel                │
│  LoadAndUpdateLevelButtons（关卡菜单刷新 + 成就解锁）        │
└──────────┬───────────────────────────────────────────────┘
           ▼
┌──────────────────────────────────────────────────────────┐
│ LevelController   单关状态机 · 事件中枢 · 撤销栈            │
│  gridCells[9,9] / sectorCells 数组                         │
│  undoMovesStack · redoMovesStack                          │
│  InitLevel → CreateCells（实例化 81 个 CellController）      │
└───┬──────────────┬───────────────┬──────────────┬────────┘
    ▼              ▼               ▼              ▼
CellController  NumPadController CheckLevelComplete  SudokuLevelProgress
（81 格 UI）    （数字盘）        （胜负判定）      （PlayerPrefs 存档）
    │              │                    │
    │              ▼                    ▼
    │      NumPadNumberController   Sudoku / SudokuUtils
    │      （1-9 键，三态）          （两套数独生成器）
    ▼
SudokuEditorPlayer / EditorCellController（内置关卡编辑器）
```

### 类职责表（仅 Universe）

| 类                              | 职责                  | 关键方法                                                                                                                                                  |
| ------------------------------ | ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GameController`               | 全局单例，菜单/关卡切换        | `LoadLevel` `LoadLevelInfinite` `ShowLevel` `InitLevelButtons` `LoadAndUpdateLevelButtons` `get_isCurrLevelInfinite`                                  |
| `LevelController`              | 单关生命周期、输入、撤销重做、网格渲染 | `InitLevel` `CreateCells` `SetCells` `SetCellsFromString` `OnCellValueUpdate` `OnNumpadValueUpdate` `Update` `UndoButton` `RedoButton` `RestartLevel` |
| `CellController`               | 单格状态与显示             | `UpdateCellValue` `SetHints` `OnLeftButtonClick` `OnRightButtonClick` `UpdateColors` `ShowError`                                                      |
| `NumPadController`             | 数字盘总控               | `SetState` `OnNumButtonPressed` `UpdateNumberStates` `ShowHide`                                                                                       |
| `CheckLevelComplete`           | 校验与提示计算             | `IsComplete` `IsColAndRowValid` `IsSquareValid` `GetNotPossibleNums` `ArrayContainsDuplicates`                                                        |
| `CheckLevelButton`             | "检查"按钮 UI 状态        | `CheckLevel` `ChangeState` `ChangeCheckButtonState`                                                                                                   |
| `SudokuLevelProgress`          | 存档序列化               | `SaveLevelProgressUniverse` `TryGetLevelProgressUniverse` `GetProgressKey` `GetTimerKey`                                                              |
| `LevelButton` / `LevelCounter` | 关卡按钮与进度计数           | `SetState` `UpdateTimer` `UpdateLevelProgressCounters`                                                                                                |
| `Sudoku`                       | 数独生成（模板变换）          | `GenerateGame` `InitialiseSet` `UnMask` `SwapData` `SwapNumberSet`                                                                                    |
| `SudokuUtils`                  | 数独生成（回溯+唯一解）        | `Generate` `Gen` `Feasible` `TestUniqueness`                                                                                                          |
| `SudokuEditorPlayer`           | 内置关卡编辑器             | `InitGrid` `SetCellsFromString` `IsComplete` `ToEditor`                                                                                               |
| `EditorCellController`         | 编辑器格子               | `OnInputFieldEndEdit` `MarkError` `ResetMark`                                                                                                         |

---

## 三、关卡数据与加载链（Universe 路径）

### 3.1 两种载入方式

```
GameController.LoadLevel
  ├─ UpdateLevelColorTheme()     按关卡切主题色
  ├─ TryGetLevelProgress()       读存档（有进度则恢复）
  └─ Universe 分支 → level.SetCells()  或  level.SetCellsFromString()
       InitLevel()  → CreateCells() 实例化 81 格 → 清空撤销栈 → 恢复计时

GameController.LoadLevelInfinite   无限模式（同样两条分支，无额外装饰）
```

- **`SetCells`**（46 调用）：从 `CellModel` 数组恢复——`InitLevel` → 遍历 `gridCells` → `SetDataFromCellModel`（含 hints 集合）→ 数字盘 `ShowHide` / `RemovedAllHints` → 胜利状态检查。这是**读存档**路径。
- **`SetCellsFromString`**（19 调用）：从文本逐字符解析——`get_Chars` → `ToString` → `Parse` → 逐格 `set_Value` / `set_Type` / `SetHints` → `UpdateColors`。这是**加载关卡资源**路径。

### 3.2 关卡资源键

- 关卡文本资产：`Levels/Level001` 形式（`InitLevelButtons` 里的 `'Levels/'` + `'Level'` + `000` 补零）。
- 无限模式：`InfiniteLevels/Level_0000` + 难度键 `inf_lvl` / `inf_lvl_m` / `inf_lvl_h`。

### 3.3 关卡进度分档（7 档 + DLC）

`LevelCounter.UpdateLevelProgressCounters`（105 调用）显示经典模式共 **7 个难度档**，每档在 3 处镜像显示（`*InMenu` / `*InButtonMenu` / `*Ininterest` + 环形进度 `set_fillAmount`）：

| 字段前缀                                             | 档位               |
| ------------------------------------------------ | ---------------- |
| `easyLevelsCounter*` / `easyImage`               | Easy             |
| `mediumLevelsCounter*` / `mediumImage`           | Medium           |
| `hardLevelsCounter*` / `hardImage`               | Hard             |
| `masterNinjaLevelsCounter*` / `masterNinjaImage` | Master Ninja（极难） |
| `proPackLevelsCounter*` / `proPackImage`         | ProPack（DLC）     |
| `proPack2LevelsCounter*` / `proPack2Image`       | ProPack2（DLC）    |
| `proPack3LevelsCounter*` / `proPack3Image`       | ProPack3（DLC）    |

字符串常量里出现的分母为 `/30`、`/40`、`/50`、`/25`、**`/225`**，共 14 个分母（7 档 × 按钮 + 兴趣页两处）。其中 `/225` 提示**主线总量约 225 关**。

> **诚实说明**：token 扫描能看到字符串常量与字段名，但看不到它们的**配对顺序**，所以"哪一档具体对应多少关"无法从调用图确证；能确证的是 7 个档位名、14 个分母常量、以及总量约 225 这个规模。若需精确关卡数，需查 `Resources/Levels/` 下的文本资产数量或反编译该方法体。

---

## 四、数独生成器（Universe 用哪套？）

两套并存，剥离 Killer/Jigsaw 后**更清晰**：

### 4.1 `Sudoku` —— 模板变换法（主要）

```
GenerateGame()
  ├─ InitialiseSet()   DateTime.Now.Millisecond 播种 Random
  │                   → 重排 _numberSet（终盘）+ 交换 _swapRows/_setRowPosition/_setColPosition
  ├─ UnMask() × 4      随机挖空 → _problemSet
  └─ _problemSetCopy = _problemSet
```

- 字段：`_numberSet`(终盘 81) / `_originalSet`(标准模板) / `_problemSet`(题面) / `_problemSetCopy` + 三个变换索引表。
- `SwapData`(37) / `SwapNumberSet`(72) / `SwapNumber`(24)：行列重排 + 数字重映射，保证变换后仍合法。
- 校验：`CheckForDuplicate(x,y)` / `CheckIfAnswerPosition` / `CheckForAnswerChange`（判"这格是否被改过"用于判错）。

### 4.2 `SudokuUtils` —— 回溯 + 唯一解（无限模式用）

- `Gen` 随机填数 → `Feasible(x,y)` 可行性 → `IsSudokuFeasible` 遍历 → `Generate` = `Gen` + `IsSudokuUnique` → `TestUniqueness` 递归回溯穷举解计数。
- `IRandomizer` / `DefaultRandomizer` 抽象随机源（可注入，利于复现测试）。
- `.cctor` 用 81 次 `Set` 预建 `m_subIndex`（格→宫 0-8）与 `m_subSquare`（宫→格）。

> **推断**：`Sudoku` 面向手写关卡（快、可控），`SudokuUtils` 面向无限模式（保证唯一解、可复现）。Killer 模式另需 `ConstantsNumbers.allNumbersCombination` 全组合表——该表已随 Killer 一并剥离。

---

## 五、校验系统（Universe 简化后只剩两条规则）

`CheckLevelComplete` 在剥离 Killer 后，核心只剩**行/列**与**宫**两类校验：

```csharp
IsComplete():
  遍历 gridCells → RemoveError / 清空 errosCells
  IsColAndRowValid()  行列无重复
  IsSquareValid()     宫无重复
  → 完成则 OnLevelCompleted()

IsColAndRowValid(): 检查每行 + 每列 → ArrayContainsDuplicates
IsSquareValid()   : 检查每宫(3×3)     → ArrayContainsDuplicates
ArrayContainsDuplicates(vals): 有重复 → 记入 errosCells
```

- `errosCells` 收集所有冲突格，供 `CheckLevelButton` 高亮红圈。
- `GetNotPossibleNums()`：候选禁用数字计算（35 调用）——剥离 Killer 后只剩行/列/宫三个来源，用于 `NumPadController.notPossibleNums` 置灰。
- `CheckLevelButton`：`CheckLevel` 遍历 `errosCells` → 无错则 `ChangeState` 亮绿，有错则亮红（`withErrorColor` / `withoutErrorColor` / `get_grey`）。

---

## 六、交互与撤销重做

### 6.1 输入（三通道）

| 通道   | 入口                                  | 行为                                                                                                   |
| ---- | ----------------------------------- | ---------------------------------------------------------------------------------------------------- |
| 鼠标左键 | `CellController.OnLeftButtonClick`  | 打开数字盘 + `ShowPossibleMoves` + 高亮同行列宫                                                                 |
| 鼠标右键 | `CellController.OnRightButtonClick` | 清空该格（`ResetCell` + `RemoveHighlight` + 收起数字盘）                                                        |
| 键盘数字 | `CellController.Update`             | `numKeyCodesAlpha`(主键盘 1-9) / `numKeyCodesPad`(小键盘) 直填，对应 `OnLeftButtonClick` + `OnNumButtonPressed` |
| 键盘控制 | `LevelController.Update`            | 4 处 `GetKeyDown`：依次对应 `RestartLevel`、`UndoButton`、`RedoButton`、`ResetCell`、`CheckLevel`              |

> **诚实说明**：两套 KeyCode 数组（`numKeyCodesAlpha`/`numKeyCodesPad`，构造时 `InitializeArray` 填充）能确认是"主键盘区 + 小键盘区"双组映射，但**具体键值与 4 个控制快捷键的实际按键**在调用图里以 int 常量形式存在、未被解析为名字，故此处不臆测键位。逻辑顺序可确证。

### 6.2 撤销/重做（Command 模式）

```
BaseMovesModel (abstract: Undo/Redo)
├─ MovesModel         改格值   → cell.UpdateCellValue
├─ NumpadMovesModel   改铅笔   → cell.UpdateNumpadHintValue
└─ CombinedMovesModel 组合     → movesModel + numPadModels[] 同放
```

- 落栈：`OnCellValueUpdate` / `OnNumpadValueUpdate` 里 `Push(new CombinedMovesModel{...})`，并 `redoMovesStack.Clear()`。
- 出栈：`UndoButton` / `RedoButton`（`Peek` 检查空 → `Pop` → `Undo`/`Redo`），每步后 `UpdateRedoUndoButtonStates`（改 CanvasGroup alpha）。
- 每次改动结尾都 `SaveLevelProgress`（自动存档）。

### 6.3 铅笔标记联动（Universe 简化）

`RemoveThisNumberFromPencilMarks`（58 调用）：填入数字后，自动从**同行/同列/同宫**的铅笔标记中剔除该数——剥离 Killer 后只需 `FindSquareAndRemoveHints` 一条路径，原需 3 条（另两条走 `sectorCells`）。

---

## 七、存档（Universe 键）

`SudokuLevelProgress` 剥离后只剩 4 组键（另 6 组随 Jigsaw/Killer 移除）：

| 用途   | 键模板                               |
| ---- | --------------------------------- |
| 进度   | `LEVEL_PROGRESS_` + levelId       |
| 计时   | `LEVEL_TIMER_` + levelId（int 秒）   |
| 状态快照 | `LEVEL_PROGRESS_STATE_` + levelId |
| 状态计时 | `LEVEL_TIMER_STATE_` + levelId    |

**序列化格式**（`SaveLevelProgressUniverse`，字符串拼接）：

```
每格 = 值(数字) + "." + 类型(P=predefined) + 预设值 + 铅笔hints(P/1标记)
全盘拼成一串 → PlayerPrefs.SetString
计时另存 SetInt
```

读回 `TryGetLevelProgressUniverse` 用 `Split` + `Parse` + `Replace('P','')` 逆解析。

- `IsLevelInProgress` = 进度键 + 计时键同时存在 → 决定关卡按钮显示"重开"还是"继续"。
- `ResetLevelProgress` 删 4 键（通关或重开后调用）。

### 7.2 Steam 成就（Universe 保留部分）

`SteamAchievementsController` 剥离后只剩：

- `SetLevelAchievement` —— 键前缀 `'l'` + 关卡号，逐关解锁。
- `SetInfiniteAchievement` —— 三个键 `'i1'` / `'i10'` / `'i25'`（无限模式完成 1/10/25 关）。
- `Set` → `SetAchievement` + `StoreStats`（需 `SteamManager.Initialized`）。
- 已剔除：`SetJigsawAchievment` / `SetKillerAchievment`（各含 `'Easy'`/`'Medium'`/`'Hard'`/`'All'` 四档）。


## 九、内置关卡编辑器

`SudokuEditorPlayer` + `EditorCellController`——游戏内自带编辑器，用于手工造关：

```
SudokuEditorPlayer
  InitGrid()                 销毁旧格子，实例化 sudokuGrid[9,9]
  SetCellsFromString(text)   逐字符 TryParse 填入
  IsColAndRowValid / IsSquareValid / ArrayContainsDuplicates   （复用校验算法）
  IsComplete() / CheckButton()  打印 'Is complete:'
  ToEditor()                 切到编辑器界面

EditorCellController
  get_value  : inputField.get_text → TryParse
  set_value  : ToString → OnInputFieldEndEdit
  OnInputFieldEndEdit: ResetMark → cellValueChanged 事件 → Clamp(1-9) → 空则清空
  MarkError(红) / ResetMark(黄=预设 / 白=普通)
```

它与运行时**共用同一套 `ArrayContainsDuplicates` 校验逻辑**，说明编辑器与游戏判错口径一致。

---

## 十、剥离后的复杂度对比

| 指标                              | 三模式完整版                     | 经典 Universe 版    |
| ------------------------------- | -------------------------- | ---------------- |
| 参与玩法分支                          | Universe + Jigsaw + Killer | 仅经典              |
| `SetCells` 调用数                  | 46                         | 46（不变，内部分支被跳过）   |
| `SetKillerBorder` 调用数           | **170**                    | 0（剔除）            |
| `ConstantsNumbers` 组合表 `Set` 次数 | **174**                    | 0（整类随 Killer 剥离） |
| `LevelCounter` 刷新调用数            | 105 + 46 + 46              | 仅 105            |
| 存档键组                            | 4 组 × 3 模式 = 12            | **4 组**          |
| 胜利判定规则                          | 行列 + 宫 + 杀手笼和              | 行列 + 宫           |
| `GetNotPossibleNums` 来源         | 行列宫 + 笼                    | 行列宫              |
| 网格描边                            | 宫线 + 拼图斜角 + 杀手笼            | 仅宫线              |

**结论**：杀手模式占了相当大的实现重量（`SetKillerBorder` 170 + 全组合表 174 次 `Set` + 笼和校验/渲染），而经典模式的内核其实非常紧凑。

---

## 十一、经典模式运行主链路（一图流）

```
启动
 └─ GameController.Awake(单例) → Start
     ├─ InitLevelButtons  (读 Levels/ + 关卡按钮状态/计时)
     ├─ InitColorTheme    (读主题)
     └─ PlayIntro         (首次 PP_INTRO)

点击关卡
 └─ LevelButton.LoadLevel → GameController.LoadLevel
     └─ LevelController.SetCells / SetCellsFromString
         └─ InitLevel → CreateCells(81格) → 填值/预设/铅笔 → 恢复计时

玩家操作
 ├─ 左键格   → OnLeftButtonClick → 开数字盘 + 高亮同行列宫 + ShowPossibleMoves
 ├─ 点数字   → NumPadController.OnNumButtonPressed → cell.set_Value
 │              └─ UpdateCellValue → (判错)PlayError → OnCellValueUpdate
 │                  └─ Push(CombinedMovesModel) → RemoveThisNumberFromPencilMarks
 │                  → UpdateRedoUndoButtonStates → SaveLevelProgress(自动存档)
 ├─ 右键格   → OnRightButtonClick → ResetCell(清值+清铅笔)
 └─ 键盘     → 数字直填(numKeyCodesAlpha/Pad) / LevelController.Update 内 5 个 GetKeyDown
                (RestartLevel / Undo / Redo / ResetCell / CheckLevel)

点"检查"
 └─ CheckLevelButton.CheckLevel → CheckLevelComplete.IsComplete
     ├─ 有错 → 冲突格红圈 (errosCells)
     └─ 全对 → OnLevelCompleted
                  ├─ PlayComplete + 完成动画
                  ├─ HasKey/GetInt/SetInt/Save (解锁下一关)
                  └─ ResetLevelProgress(清存档) → ShowLevelMenu(回菜单刷新进度)
```

---

## 十二、结论

剥离 Jigsaw 与 Killer 后，**Sudoku Universe 本质是一款结构非常干净的经典数独游戏**：

- **架构**：三层 MonoBehaviour 控制器（全局/单关/单格）+ 数字盘，泛型事件总线解耦，Command 模式实现完整撤销重做，事件订阅与解绑严格对称（`OnEnable`/`OnDisable`、`Awake`/`OnDestroy` 成对）。
- **关卡**：约 225 关（Easy/Medium/Hard/MasterNinja + 3 个 ProPack DLC），每关独立主题色，进度/计时双键自动存档，关卡按钮显示"继续/重开"由 `IsLevelInProgress` 决定。
- **玩法内核**：行/列/宫三重校验 + 铅笔标记自动联动 + 候选数字置灰 + 逐关独立配色。校验算法被运行时与内置编辑器**共用**，口径一致。
- **生成器**：手写两套（模板变换 + 回溯唯一解），`IRandomizer` 抽象支持复现。
- **输入**：鼠标双键 + 数字键盘/小键盘双区快捷，直填与数字盘并存。

对经典模式而言，这套设计的可维护性相当好；剥离掉的两个变体本质是"在同一套格子内核上叠加规则与渲染"，这也说明其内核抽象（`gridCells` 数组 + `CellModel`）设计是恰当的。若要基于此做 Mod 或移植，经典模式的切入点最清晰。

---

*本报告基于 IL token 扫描（非完整反编译），可见调用关系与字符串字面量，不含完整分支/局部变量/字段类型；因代码未混淆且命名规范，架构与算法意图层面结论可靠。*
