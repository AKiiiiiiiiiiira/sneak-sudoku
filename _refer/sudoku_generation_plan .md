# 数独题目与答案生成方案（含 Sudoku Explainer 评分与 7 位 ID）

## 1. 目标与约定

本方案用于批量生成标准 9×9 数独题目和答案，调用本地 Sudoku Explainer 进行难度评分，并为每道题输出一个 JSON 文件。

### 1.1 ID 规则

- **总长度 7 位**：`DSSSSSS`
  - `D`：难度，1–5
  - `SSSSSS`：该难度下的序号，从 `000001` 开始，最多 `999999`
- 示例：
  - 难度 1 第 1 题：`1000001`
  - 难度 3 第 42 题：`3000042`
  - 难度 5 第 123 题：`5000123`

### 1.2 五档难度映射

| 难度 | 名称 | SER 范围（Sudoku Explainer Rating） |
|---|---|---|
| 1 | 轻松 | `SER < 2.0` |
| 2 | 休闲 | `2.0 ≤ SER < 3.5` |
| 3 | 标准 | `3.5 ≤ SER < 5.0` |
| 4 | 挑战 | `5.0 ≤ SER < 7.0` |
| 5 | 大师 | `SER ≥ 7.0` |

### 1.3 输出约定

- 每道题一个 JSON 文件。
- 文件名：`{id}.json`，例如 `3000042.json`。
- JSON 中包含题目、答案、难度评分和元数据。

---

## 2. 环境准备

- **Java 8+**：Sudoku Explainer 基于 Java。
- **Sudoku Explainer**：获取 `SudokuExplainer.jar` 或 `SukakuExplainer.jar`，确保可通过命令行调用。
- **Python 3.8+**：用于生成、调用评分和写 JSON。

---

## 3. 数学建模

### 3.1 盘面表示

数独盘面为 9×9 矩阵 \( M \)，其中 \( M_{r,c} \in \{0,1,\dots,9\} \)，`0` 表示空格。约束：

- 每行包含 1–9 各一次。
- 每列包含 1–9 各一次。
- 每个 3×3 宫包含 1–9 各一次。

### 3.2 完整终盘与题目

- **终盘 \( S \)**：满足全部约束的完整矩阵。
- **题目 \( P \)**：从 \( S \) 中挖去若干格，要求 \( P \) 有唯一解，且解为 \( S \)。

### 3.3 唯一解判定

题目有唯一解，当且仅当求解器返回的解数量恰好为 1。生成过程中每挖一格都要验证唯一解。

### 3.4 难度评分

使用 Sudoku Explainer 的 SER 评分。SER 根据解题所需最高技巧打分，数值越高越难。五档难度按上表映射。

---

## 4. 生成算法

采用四阶段流水线：

1. **生成终盘**：回溯 + 随机候选。
2. **挖洞**：随机移除格子，每次移除后验证唯一解。
3. **批量评分**：调用 Sudoku Explainer 获取 SER。
4. **分档与写 JSON**：按 SER 确定难度，分配 7 位 ID，输出 JSON。

---

## 5. Sudoku Explainer 集成

### 5.1 命令行评分

将题目按行写入文件，调用 `serate`：

```bash
java -Xrs -Xmx1G -cp SukakuExplainer.jar \
  diuf.sudoku.test.serate \
  --input puzzles.txt \
  --output ratings.txt \
  --format "%r %p %d"
```

输出每行对应一道题：`SER Pearl Diamond`。

### 5.2 评分解析

Python 读取 `ratings.txt`，按行解析为浮点数。若某行解析失败，该题评分为 0，后续可丢弃或归入难度 1。

---

## 6. JSON 格式

### 6.1 Schema

```json
{
  "id": "3000042",
  "puzzle": "530070000600195000098000060800060003400803001700020006060000280000419005000080079",
  "solution": "534678912672195348198342567859761423426853791713924856961537284287419635345286179",
  "difficulty": {
    "level": 3,
    "level_name": "标准",
    "ser": 4.2,
    "pearl": 3.1,
    "diamond": 2.8,
    "techniques": []
  },
  "metadata": {
    "givens": 28,
    "empty_cells": 53,
    "created_at": "2026-10-03T12:00:00Z",
    "generator_version": "1.0"
  }
}
```

### 6.2 字段说明

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | string | 7 位 ID，第一位难度 1–5，后六位序号 |
| `puzzle` | string | 81 字符，`0` 表示空格 |
| `solution` | string | 81 字符完整解 |
| `difficulty.level` | int | 难度 1–5 |
| `difficulty.level_name` | string | 难度名称 |
| `difficulty.ser` | float | Sudoku Explainer 总评分 |
| `difficulty.pearl` | float | Pearl 评分 |
| `difficulty.diamond` | float | Diamond 评分 |
| `difficulty.techniques` | array | 所需技巧列表（可后续扩展） |
| `metadata.givens` | int | 已知数数量 |
| `metadata.empty_cells` | int | 空格数量 |
| `metadata.created_at` | string | 创建时间（UTC） |
| `metadata.generator_version` | string | 生成器版本 |

---

## 7. 完整 Python 实现

将以下代码保存为 `generate_sudoku.py`。

```python
import os
import random
import subprocess
import json
import tempfile
import argparse
from datetime import datetime

LEVEL_NAMES = {
    1: "轻松",
    2: "休闲",
    3: "标准",
    4: "挑战",
    5: "大师"
}


def board_to_string(board):
    return "".join(str(board[r][c]) for r in range(9) for c in range(9))


def count_zeros(board):
    return sum(1 for r in range(9) for c in range(9) if board[r][c] == 0)


def is_valid(board, row, col, num):
    for c in range(9):
        if board[row][c] == num:
            return False
    for r in range(9):
        if board[r][col] == num:
            return False
    br, bc = 3 * (row // 3), 3 * (col // 3)
    for r in range(br, br + 3):
        for c in range(bc, bc + 3):
            if board[r][c] == num:
                return False
    return True


def generate_full_board():
    board = [[0] * 9 for _ in range(9)]

    def fill(row, col):
        if row == 9:
            return True
        next_row, next_col = (row, col + 1) if col < 8 else (row + 1, 0)
        nums = list(range(1, 10))
        random.shuffle(nums)
        for num in nums:
            if is_valid(board, row, col, num):
                board[row][col] = num
                if fill(next_row, next_col):
                    return True
                board[row][col] = 0
        return False

    fill(0, 0)
    return board


def count_solutions(board, limit=2):
    count = 0

    def solve():
        nonlocal count
        for r in range(9):
            for c in range(9):
                if board[r][c] == 0:
                    for num in range(1, 10):
                        if is_valid(board, r, c, num):
                            board[r][c] = num
                            solve()
                            board[r][c] = 0
                            if count >= limit:
                                return
                    return
        count += 1

    solve()
    return count


def dig_holes(full_board, target_clues):
    puzzle = [row[:] for row in full_board]
    cells = [(r, c) for r in range(9) for c in range(9)]
    random.shuffle(cells)
    removed = 0

    for r, c in cells:
        if 81 - removed <= target_clues:
            break
        backup = puzzle[r][c]
        puzzle[r][c] = 0
        if count_solutions(puzzle, limit=2) == 1:
            removed += 1
        else:
            puzzle[r][c] = backup

    return puzzle


def rate_puzzles_with_explainer(puzzle_strs, jar_path):
    """批量调用 Sudoku Explainer，返回评分列表。"""
    with tempfile.NamedTemporaryFile(mode='w', suffix='.txt', delete=False) as f:
        input_file = f.name
        for p in puzzle_strs:
            f.write(p + '\n')

    output_file = input_file + '.out'

    cmd = [
        'java', '-Xrs', '-Xmx1G', '-cp', jar_path,
        'diuf.sudoku.test.serate',
        '--input', input_file,
        '--output', output_file,
        '--format', '%r %p %d'
    ]

    try:
        subprocess.run(cmd, check=True, timeout=600)
    except Exception as e:
        print(f"调用 Sudoku Explainer 失败: {e}")
        os.unlink(input_file)
        return []

    ratings = []
    with open(output_file, 'r', encoding='utf-8') as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            parts = line.split()
            try:
                ser = float(parts[0])
                pearl = float(parts[1]) if len(parts) > 1 else 0.0
                diamond = float(parts[2]) if len(parts) > 2 else 0.0
                ratings.append({'ser': ser, 'pearl': pearl, 'diamond': diamond})
            except (ValueError, IndexError):
                ratings.append({'ser': 0.0, 'pearl': 0.0, 'diamond': 0.0})

    os.unlink(input_file)
    os.unlink(output_file)
    return ratings


def ser_to_level(ser):
    if ser < 2.0:
        return 1
    elif ser < 3.5:
        return 2
    elif ser < 5.0:
        return 3
    elif ser < 7.0:
        return 4
    else:
        return 5


def generate_dataset(output_dir, total_count, jar_path):
    os.makedirs(output_dir, exist_ok=True)

    print(f"开始生成 {total_count} 道候选题目...")
    candidates = []
    for i in range(total_count):
        full = generate_full_board()
        solution_str = board_to_string(full)
        target_clues = random.randint(22, 40)
        puzzle = dig_holes(full, target_clues)
        puzzle_str = board_to_string(puzzle)
        givens = 81 - count_zeros(puzzle)
        candidates.append({
            'puzzle_str': puzzle_str,
            'solution_str': solution_str,
            'givens': givens
        })
        if (i + 1) % 100 == 0:
            print(f"  已生成 {i + 1}/{total_count}")

    print("调用 Sudoku Explainer 批量评分...")
    puzzle_strs = [c['puzzle_str'] for c in candidates]
    ratings = rate_puzzles_with_explainer(puzzle_strs, jar_path)

    if len(ratings) != len(candidates):
        print(f"警告：评分数量 {len(ratings)} 与题目数量 {len(candidates)} 不一致，将按顺序截断/补零。")
        while len(ratings) < len(candidates):
            ratings.append({'ser': 0.0, 'pearl': 0.0, 'diamond': 0.0})

    level_counters = {1: 0, 2: 0, 3: 0, 4: 0, 5: 0}
    written = 0

    for cand, rating in zip(candidates, ratings):
        ser = rating['ser']
        if ser <= 0:
            continue  # 跳过评分失败题目

        level = ser_to_level(ser)
        level_counters[level] += 1
        seq = level_counters[level]
        if seq > 999999:
            print(f"难度 {level} 题目超过 999999，停止分配。")
            continue

        id_str = f"{level}{seq:06d}"
        record = {
            "id": id_str,
            "puzzle": cand['puzzle_str'],
            "solution": cand['solution_str'],
            "difficulty": {
                "level": level,
                "level_name": LEVEL_NAMES[level],
                "ser": round(rating['ser'], 2),
                "pearl": round(rating['pearl'], 2),
                "diamond": round(rating['diamond'], 2),
                "techniques": []
            },
            "metadata": {
                "givens": cand['givens'],
                "empty_cells": 81 - cand['givens'],
                "created_at": datetime.utcnow().isoformat() + "Z",
                "generator_version": "1.0"
            }
        }

        filepath = os.path.join(output_dir, f"{id_str}.json")
        with open(filepath, 'w', encoding='utf-8') as f:
            json.dump(record, f, ensure_ascii=False, indent=2)
        written += 1

    print(f"完成。共写入 {written} 个 JSON 文件到 {output_dir}")
    for lv in range(1, 6):
        print(f"  难度 {lv} ({LEVEL_NAMES[lv]}): {level_counters[lv]} 题")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="数独题目生成与 Sudoku Explainer 评分")
    parser.add_argument("--output", default="sudoku_dataset", help="输出目录")
    parser.add_argument("--count", type=int, default=100, help="候选题目数量")
    parser.add_argument("--jar", required=True, help="Sudoku Explainer jar 路径")
    args = parser.parse_args()

    generate_dataset(args.output, args.count, args.jar)
```

---

## 8. 运行说明

### 8.1 命令示例

```bash
python generate_sudoku.py \
  --output sudoku_dataset \
  --count 1000 \
  --jar SukakuExplainer.jar
```

### 8.2 输出目录结构

```text
sudoku_dataset/
├── 1000001.json   # 难度 1 第 1 题
├── 1000002.json
├── 2000001.json   # 难度 2 第 1 题
├── 3000042.json   # 难度 3 第 42 题
├── 5000001.json   # 难度 5 第 1 题
└── ...
```

---

## 9. 性能与注意事项

1. **批量评分**：Sudoku Explainer 一次输入多个题目比逐题调用快很多。
2. **高难度生成慢**：SER 5.0 以上的题目验证和评分耗时明显增加，建议分批生成。
3. **唯一解验证**：挖洞时找到第 2 个解立即返回，避免全解搜索。
4. **评分失败处理**：若某题评分返回 0，代码会跳过，不写入 JSON。
5. **序号上限**：每个难度最多 999999 题，超过后需扩展 ID 规则。
6. **技巧标签**：`techniques` 字段预留，可后续解析 Sudoku Explainer 的详细输出填充。
7. **随机种子**：如需复现，可在生成前设置 `random.seed()`。

---

## 10. 附录：难度名称与 ID 前缀对照

| 难度 | 名称 | ID 前缀 | 示例 |
|---|---|---|---|
| 1 | 轻松 | `1` | `1000001` |
| 2 | 休闲 | `2` | `2000001` |
| 3 | 标准 | `3` | `3000001` |
| 4 | 挑战 | `4` | `4000001` |
| 5 | 大师 | `5` | `5000001` |

以上方案可直接用于你的“摸鱼数独”题库生成，输出 JSON 可按难度直接加载到游戏中。