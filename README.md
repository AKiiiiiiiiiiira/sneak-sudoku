# Sudoku Explainer 部署说明

已在本机部署 **SukakuExplainer**（Nicolas Juillerat 的 Sudoku Explainer，serate 分支），
带完整逻辑技巧库与 ER / EP / ED 三套评级，无需联网、无需安装 Java 到系统。

## 组成

| 文件 | 说明 |
|---|---|
| `se.py` | **主调用入口**（命令行封装） |
| `se.bat` | Windows 双击/命令行启动器（GBK 编码，中文正常） |
| `SukakuExplainer-GUI.bat` | 启动 Java Swing 图形界面（分步提示、技巧解释、谜题生成） |
| `vendor/SukakuExplainer.jar` | 引擎本体 2025.10.8（836 KB，serate 版） |
| `vendor/jre/` | 便携 JRE 17.0.13（Zulu），仅本目录使用，不污染系统 |

引擎通过 `diuf.sudoku.test.serate` 调用，支持批量。

## 命令行用法

```bash
# 评级单个盘面 -> ED=ER/EP/ED
se.bat "530070000600195000098000060800060003400803001700020006060000280000419005000080079"
# 输出: ED=1.2/1.2/1.2

# 完整字段（含耗时）
se.py --full "盘面"

# JSON 输出（便于程序处理）
se.py --json --full "盘面"

# 批量：每行一个盘面
se.py --stdin < puzzle.txt
se.py --file puzzle.txt

# 环境自检
se.py --doctor
```

### 盘面格式（都能识别）
- 81 位纯数字，`0` = 空格：`530070000...`
- 点号表示空格：`53..7....6..195....`
- 逗号/竖线分隔：`5,3,0,0,7,...`
- 逐格空格：`5 3 0 0 7 ...`
- 多行分块（每行 9 格）

## 输出含义

- **ER**（puzzle rating）— 主难度评级，1.0 ~ 10.0+，越高越难
- **EP**（pearl rating）— 珍珠评级，只计"跳过所有技巧链"可解的难度
- **ED**（diamond rating）— 钻石评级，允许最刁钻的解锁路径，难度上限更高
- `0.0` = 处理错误；`20.0` = 有效但不可解

> 默认格式 `ED=ER/EP/ED`（第一个数是 ER，别被字段名误导；`--full` 时 `ED` 才是钻石值）。

### 实测基准

| 盘面 | 评级 |
|---|---|
| 入门盘 | ER 1.2 |
| `005000097...`（论坛标准题） | ER 7.8 / EP 1.2 / ED 1.2 |
| AI Escargot（公认最难） | ER 10.5 |

## 给助手（AI）的调用方式

我可以直接这样调用，无需你手动操作：

```bash
cd "C:/Users/AKira/WorkBuddy/Sneak Sudoku"
C:/Users/AKira/.workbuddy/binaries/python/versions/3.13.12/python.exe se.py --full "盘面"
```

或直接说「用 Sudoku Explainer 评一下这个盘面」＋贴盘面。

## 图形界面

双击 `SukakuExplainer-GUI.bat` 打开官方 Swing 界面，可交互分步提示、查看每一步用了什么技巧、
生成指定难度谜题。注意：GUI 是 Java 窗口，在本机远程/无桌面环境下可能无法显示，此时请用命令行模式。

## 故障排查

| 现象 | 处理 |
|---|---|
| `未找到 Java 运行时` | 确认 `vendor/jre/bin/java.exe` 存在；或 `winget install EclipseAdoptium.Temurin.17.JRE` |
| `求解超时` | 提高 `--timeout`（默认 600s），或换简单盘面 |
| `盘面长度非法` | 确认是 81 格；`se.py --doctor` 验证环境 |
| 评级 20.0 | 盘面本身无解或有多解 |

---

# 数独题库生成流水线

按桌面上的 `sudoku_generation_plan.md` 实现题目批量生成流水线，脚本均在本仓库根目录。

| 文件 | 说明 |
|---|---|
| `generate.py` | 生成流水线：终盘 → 挖洞（保证唯一解）→ serate 评分 → 五档分档 → 7 位 ID → JSON |
| `verify.py` | 逐题校验：唯一解、答案一致、ID 与 difficulty/SER 区间匹配 |
| `export.py` | 汇总导出 SQLite 库 + CSV 字典（UTF-8 BOM）+ Markdown 速览 |
| `puzzles/` | **本地题库**：每题一个 `{id}.json` + `index.json` 清单 |
| `export/` | `sudoku.db`（SQLite）、`sudoku.csv`（字典表）、`sudoku.md` |

## ID 与难度

`{id}` = `D` + 6 位序号（`D` = 难度 1..5），例如 `3000042` = 标准档第 42 题。
SER 分区：1 轻松 `1.2–1.8`｜2 休闲 `2.0–3.5`｜3 标准 `3.5–5.0`｜4 挑战 `5.0–7.0`｜5 大师 `≥7.0`。
（1.2–1.8 之外的 SER——如 <1.2 或 1.8–2.0——不会被归入任何档，生成时直接丢弃；
轻松档实测 SER 全部落在 1.5，因为 SukakuExplainer 的 ER 在该区间分辨率只有这一档，给不出 1.2/1.8 的离散值。）

## 常用命令

```bash
PY="C:/Users/AKira/.workbuddy/binaries/python/versions/3.13.12/python.exe"

# 每档 100 题（共 500）写入 puzzles/
$PY generate.py --per-difficulty 100 --out puzzles
# 其他写法：--total 250（五档均分）｜--counts 1:50,2:50,3:50,4:30,5:20
#     --symmetric 中心对称挖洞｜--workers 8 并行度｜--fresh 重新编号（默认追加）

$PY verify.py --dir puzzles          # 校验全部题目
$PY export.py --dir puzzles --out export --md   # 导出 db/csv/md
```

生成速度参考：500 题全流程约 39s（含 JVM 批量评分）。
同目录重复运行会按难度在最大序号后继续编号，天然可增量扩容；
**启动时会自动读取已有题面做去重**，多次运行也不会产生重复题。

## 当前库存（1000 题，全部通过校验）

| 档位 | 题数 | SER 区间 | 均值 | 提示数 |
|---|---|---|---|---|
| 1 轻松 | 200 | 1.2–1.8（实测 1.5） | 1.50 | 38–52 |
| 2 休闲 | 200 | 2.0–3.4 | 2.20 | 23–37 |
| 3 标准 | 200 | 3.6–4.6 | 4.28 | 23–35 |
| 4 挑战 | 200 | 5.0–6.9 | 6.37 | 23–35 |
| 5 大师 | 200 | 7.0–9.0 | 7.25 | 22–36 |

## JSON 字段

`id` `difficulty` `difficulty_name` `ser` `ep` `ed` `clue_count`
`puzzle`（81 位，0=空）`puzzle_dot`（`.`=空）`solution`（81 位）
`grid`（9×9，0=空）`solution_grid` `symmetric` `generated_at` `engine`

## SQL 查询示例

```bash
$PY -c "import sqlite3;con=sqlite3.connect('export/sudoku.db');\
print(con.execute('select id,ser from puzzles where difficulty=5 order by ser desc limit 5').fetchall())"
```

也有内置视图：`SELECT * FROM v_summary` 直接看各档题数/SER 区间/提示数区间。

---

## 环境备注

- 本机原**无 Java**，故采用项目内便携 JRE，不影响系统；如需系统级 JRE 用 winget 安装即可，
  `se.py` 会按 便携 JRE → `SE_JAVA` 环境变量 → JetBrains JBR → PATH 的顺序查找 `java`。
- 下载源：jar 来自 GitHub Releases（企业代理需 `--ssl-no-revoke`），JRE 来自 Azul CDN。
- 许可：GNU LGPL v2.1。
