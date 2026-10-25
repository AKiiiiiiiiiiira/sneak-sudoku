#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
数独题目/答案自动生成流水线 (对接桌面方案 sudoku_generation_plan.md)

流水线:
  1. 随机生成完整终盘 (回溯 + 随机候选)
  2. 挖洞, 每挖一格校验唯一解
  3. 调用 SukakuExplainer (serate) 批量评分, 取 ER 作为 SER
  4. 按 SER 映射五档难度 -> 分配 7 位 ID (D + 6 位序号)
  5. 每题输出一个 {id}.json, 并维护 index.json 清单

用法:
  python generate.py --per-difficulty 20            # 每档 20 题 (共 100)
  python generate.py --total 250                    # 总数均分五档
  python generate.py --counts 1:50,2:50,3:50,4:30,5:20
  python generate.py --per-difficulty 5 --out out/smoke --quiet
  python generate.py --per-difficulty 100 --workers 8 --resume

说明: ID 序号在同一个输出目录内按难度递增; 加 --resume 会读取已有 index.json 继续编号。
"""

from __future__ import annotations

import argparse
import concurrent.futures as futures
import json
import os
import random
import re
import sys
import time
from datetime import datetime, timezone, timedelta

import se  # 复用 Sudoku Explainer 调用封装

BASE = os.path.dirname(os.path.abspath(__file__))
CST = timezone(timedelta(hours=8))

FULL = 0x1FF  # 9 个候选位全开

# --- 难度定义 (来自方案 1.2) ---
# 轻松档 SER 区间按需求设置窄区间; 任何区间外 (如 1.8~2.0) 视作丢弃。
DIFFICULTY = [
    (1, "轻松", 1.2, 1.8),
    (2, "休闲", 2.0, 3.5),
    (3, "标准", 3.5, 5.0),
    (4, "挑战", 5.0, 7.0),
    (5, "大师", 7.0, float("inf")),
]
NAME_OF = {d: n for d, n, _, _ in DIFFICULTY}

# 各档的挖洞目标提示数区间 (只是生成倾向, 最终难度以 SER 实测为准)
CLUE_RANGE = {
    1: (38, 52),   # 轻松 SER 1.2-1.8: 提示数放宽以覆盖该区间(低SER需更多提示)
    2: (34, 44),
    3: (28, 36),
    4: (25, 32),
    5: (22, 30),
}


# ---------------------------------------------------------------- 数独内核

def make_full_grid(rng: random.Random) -> list[int]:
    """随机生成一个完整合法终盘 (list[int], 长度 81, 值 1..9)。"""
    board = [0] * 81
    rows = [0] * 9
    cols = [0] * 9
    boxes = [0] * 9

    def fill(pos: int) -> bool:
        if pos == 81:
            return True
        r, c = divmod(pos, 9)
        k = (r // 3) * 3 + c // 3
        mask = FULL & ~(rows[r] | cols[c] | boxes[k])
        if mask == 0:
            return False
        cand = [i + 1 for i in range(9) if mask >> i & 1]
        rng.shuffle(cand)
        for v in cand:
            b = 1 << (v - 1)
            board[pos] = v
            rows[r] |= b
            cols[c] |= b
            boxes[k] |= b
            if fill(pos + 1):
                return True
            board[pos] = 0
            rows[r] &= ~b
            cols[c] &= ~b
            boxes[k] &= ~b
        return False

    fill(0)
    return board


def count_solutions(board: list[int], limit: int = 2, collect=None) -> int:
    """数解的个数, 最多数到 limit 就停。collect 给列表时会记录第一个解。"""
    rows = [0] * 9
    cols = [0] * 9
    boxes = [0] * 9
    for i, v in enumerate(board):
        if v:
            b = 1 << (v - 1)
            rows[i // 9] |= b
            cols[i % 9] |= b
            boxes[(i // 9 // 3) * 3 + i % 9 // 3] |= b

    def rec(room: int) -> int:
        """返回本子树中解的个数 (最多 room 个)。"""
        if room <= 0:
            return 0
        best = -1
        bestmask = 0
        bestn = 10
        for i in range(81):
            if board[i] == 0:
                r, c = divmod(i, 9)
                k = (r // 3) * 3 + c // 3
                mask = FULL & ~(rows[r] | cols[c] | boxes[k])
                n = mask.bit_count()
                if n == 0:
                    return 0
                if n < bestn:
                    bestn, best, bestmask = n, i, mask
                    if n == 1:
                        break
        if bestn == 10:  # 已填满 => 找到一个解
            if collect is not None and not collect:
                collect.append(board[:])
            return 1

        r, c = divmod(best, 9)
        k = (r // 3) * 3 + c // 3
        cnt = 0
        m = bestmask
        while m:
            b = m & -m
            m ^= b
            board[best] = b.bit_length()
            rows[r] |= b
            cols[c] |= b
            boxes[k] |= b
            cnt += rec(room - cnt)
            board[best] = 0
            rows[r] &= ~b
            cols[c] &= ~b
            boxes[k] &= ~b
            if cnt >= room:
                break
        return cnt

    return rec(limit)


def has_unique_solution(board: list[int]) -> bool:
    return count_solutions(board, limit=2) == 1


def dig(solution: list[int], target_clues: int, rng: random.Random,
        symmetric: bool = False) -> list[int]:
    """从终盘挖洞, 全程保证唯一解。返回题面 (0 表示空格)。"""
    board = solution[:]
    cells = list(range(81))
    rng.shuffle(cells)
    clues = 81

    def try_remove(idx: int) -> bool:
        nonlocal clues
        if board[idx] == 0:
            return False
        keep = board[idx]
        board[idx] = 0
        if has_unique_solution(board):
            clues -= 1
            return True
        board[idx] = keep
        return False

    for idx in cells:
        if clues <= target_clues:
            break
        if symmetric:
            pair = 80 - idx
            if pair != idx and board[pair]:
                ka, kb = board[idx], board[pair]
                board[idx] = board[pair] = 0
                if has_unique_solution(board) and clues - 2 >= target_clues:
                    clues -= 2
                else:
                    board[idx], board[pair] = ka, kb
                continue
            # 中心格(idx==40)或对偶已空时按比例处理
        try_remove(idx)
    return board


# ---------------------------------------------------------------- 评分

def classify(ser: float):
    """SER -> 难度档位 1..5; 落在任何已定义区间外(如 1.8~2.0 或 <1.2)返回 None 表示丢弃。"""
    for d, _n, lo, hi in DIFFICULTY:
        if lo <= ser < hi:
            return d
    return None


def rate_batch(puzzles: list[str], timeout: int = 900) -> dict[str, dict]:
    """批量评分, 返回 {puzzle81: {"ER":..,"EP":..,"ED":..}}。失败返回空字典。"""
    if not puzzles:
        return {}
    out, _err = se.run_serate(puzzles, se.FMT_FULL, timeout=timeout)
    result: dict[str, dict] = {}
    for line in out.splitlines():
        if "|" not in line:
            continue
        parts = line.split("|")
        if len(parts) < 5:
            continue
        ed, er, ep, _el, grid = parts[:5]
        key = re.sub(r"[^0-9]", "", grid)
        if len(key) == 81:
            result[key] = {"ER": _num(er), "EP": _num(ep), "ED": _num(ed)}
    return result


def _num(s: str):
    try:
        return float(s)
    except (TypeError, ValueError):
        return None


# ---------------------------------------------------------------- 生成任务

def _make_one(spec: tuple[int, bool], seed: int) -> tuple[str, str]:
    """子进程任务: 产出一道题。spec = (目标难度档, 是否对称挖洞)"""
    level, symmetric = spec
    rng = random.Random(seed)
    solution = make_full_grid(rng)
    lo, hi = CLUE_RANGE[level]
    target = rng.randint(lo, hi)
    puzzle = dig(solution, target, rng, symmetric=symmetric)
    return "".join(str(v) for v in puzzle), "".join(str(v) for v in solution)


def generate_candidates(level: int, n: int, pool, symmetric: bool,
                        seed_base: int) -> list[tuple[str, str]]:
    """并行生成 n 道候选题。"""
    specs = [(level, symmetric)] * n
    seeds = [seed_base + i for i in range(n)]
    return list(pool.map(_make_one, specs, seeds, chunksize=1))


# ---------------------------------------------------------------- 主流程

def load_existing_puzzles(out_dir: str) -> set[str]:
    """读取已有 {id}.json 里的题面, 用于跨运行去重。"""
    seen = set()
    if not os.path.isdir(out_dir):
        return seen
    for name in os.listdir(out_dir):
        if not re.fullmatch(r"\d{7}\.json", name):
            continue
        try:
            with open(os.path.join(out_dir, name), "r", encoding="utf-8") as fh:
                rec = json.load(fh)
        except (json.JSONDecodeError, OSError):
            continue
        p = rec.get("puzzle")
        if isinstance(p, str) and len(p) == 81:
            seen.add(p)
    return seen


def load_index(out_dir: str) -> tuple[dict[int, int], list[dict]]:
    """读取已有清单, 返回 {难度: 已用到最大序号} 与历史记录。"""
    path = os.path.join(out_dir, "index.json")
    max_seq: dict[int, int] = {d: 0 for d, _, _, _ in DIFFICULTY}
    records: list[dict] = []
    if not os.path.isfile(path):
        return max_seq, records
    try:
        with open(path, "r", encoding="utf-8") as fh:
            data = json.load(fh)
    except (json.JSONDecodeError, OSError):
        return max_seq, records
    records = data.get("puzzles", []) if isinstance(data, dict) else []
    # 同时扫目录, 防止 index 与实际文件不一致
    seen = set()
    for name in os.listdir(out_dir):
        m = re.fullmatch(r"(\d)(\d{6})\.json", name)
        if m:
            seen.add((int(m.group(1)), int(m.group(2))))
    for d, s in seen:
        max_seq[d] = max(max_seq.get(d, 0), s)
    return max_seq, records


def write_puzzle(out_dir: str, pid: str, puzzle: str, solution: str,
                 rating: dict, meta: dict) -> dict:
    grid = [[int(puzzle[r * 9 + c]) for c in range(9)] for r in range(9)]
    sgrid = [[int(solution[r * 9 + c]) for c in range(9)] for r in range(9)]
    level = meta["difficulty"]
    rec = {
        "id": pid,
        "difficulty": level,
        "difficulty_name": NAME_OF[level],
        "ser": rating.get("ER"),
        "er": rating.get("ER"),
        "ep": rating.get("EP"),
        "ed": rating.get("ED"),
        "clue_count": 81 - puzzle.count("0"),
        "puzzle": puzzle,
        "puzzle_dot": puzzle.replace("0", "."),
        "solution": solution,
        "grid": grid,
        "solution_grid": sgrid,
        "symmetric": meta.get("symmetric", False),
        "generated_at": datetime.now(CST).isoformat(timespec="seconds"),
        "engine": "SukakuExplainer serate",
    }
    with open(os.path.join(out_dir, pid + ".json"), "w", encoding="utf-8") as fh:
        json.dump(rec, fh, ensure_ascii=False, indent=2)
    return {
        "id": pid,
        "difficulty": level,
        "difficulty_name": NAME_OF[level],
        "ser": rec["ser"],
        "clue_count": rec["clue_count"],
        "file": pid + ".json",
    }


def run(args) -> int:
    out_dir = os.path.abspath(args.out)
    os.makedirs(out_dir, exist_ok=True)

    max_seq, records = load_index(out_dir) if not args.fresh else (
        {d: 0 for d, _, _, _ in DIFFICULTY}, [])

    # 目标数量
    targets = {d: 0 for d, _, _, _ in DIFFICULTY}
    if args.counts:
        for chunk in args.counts.split(","):
            k, _, v = chunk.partition(":")
            targets[int(k)] = int(v)
    elif args.total:
        base, extra = divmod(args.total, 5)
        for d in targets:
            targets[d] = base + (1 if d <= extra else 0)
    else:
        for d in targets:
            targets[d] = args.per_difficulty

    done = {d: max_seq[d] for d in targets}
    need = {d: max(0, targets[d] - max_seq[d]) for d in targets}

    total_need = sum(need.values())
    if total_need == 0:
        print("目标数量已满足, 无事可做。(想重来请去掉 --append 或换 --out)")
        return 0

    print("输出目录 :", out_dir)
    print("目标数量 :", ", ".join(
        f"{d}档({NAME_OF[d]}) {need[d]}题" for d in sorted(targets) if need[d]))
    print(f"共需生成 : {total_need} 题   并行度={args.workers}  批次={args.batch}")
    if sum(done.values()):
        print("已存在   :", ", ".join(f"{d}档 {done[d]}题" for d in sorted(done) if done[d]))
    print("-" * 60)

    seed_base = args.seed
    t0 = time.time()
    produced = 0
    attempts = 0
    written = 0
    dropped_dup = 0
    seen_puzzles = load_existing_puzzles(out_dir)  # 跨运行去重
    pool_size = max(1, args.workers)
    pool = futures.ProcessPoolExecutor(max_workers=pool_size)

    try:
        while sum(need.values()) > 0:
            open_levels = [d for d in need if need[d] > 0]
            round_size = max(args.batch, pool_size)
            # 每轮以缺口最大的档位为主(focus), 少量穿插其它档, 兼顾命中率与多样性
            focus = max(open_levels, key=lambda d: need[d])
            rr = random.Random(seed_base + attempts)
            specs = [focus if i % 4 else rr.choice(open_levels)
                     for i in range(round_size)]

            gens = list(pool.map(_make_one,
                                 [(lv, args.symmetric) for lv in specs],
                                 [seed_base + attempts * round_size + i
                                  for i in range(round_size)],
                                 chunksize=1))
            attempts += round_size

            # 去重 (同一终盘可能重复生成同题)
            dup = 0
            batch = []
            for p, s in gens:
                if p in seen_puzzles:
                    dup += 1
                    continue
                seen_puzzles.add(p)
                batch.append((p, s))
            dropped_dup += dup
            if not batch:
                continue

            ratings = rate_batch([p for p, _ in batch], timeout=args.timeout)

            for p, s in batch:
                r = ratings.get(p)
                if not r or r.get("ER") is None:
                    continue
                ser = r["ER"]
                level = classify(ser)
                if need.get(level, 0) <= 0:
                    continue  # 这档已满, 丢弃
                need[level] -= 1
                max_seq[level] += 1
                pid = f"{level}{max_seq[level]:06d}"
                rec = write_puzzle(out_dir, pid, p, s, r,
                                   {"difficulty": level, "symmetric": args.symmetric})
                records.append(rec)
                written += 1
                if not args.quiet:
                    print(f"  {pid}  SER={ser:<5} 提示数={rec['clue_count']:>2}  {NAME_OF[level]}")
            produced += len(batch)
            # 中途落盘 index, 便于断点续跑
            save_index(out_dir, records, args)
            if not args.quiet:
                left = sum(need.values())
                print(f"  ...已出 {written} 题, 还剩 {left} 题 "
                      f"({time.time() - t0:.0f}s)")
    finally:
        pool.shutdown(wait=True)
        save_index(out_dir, records, args)

    save_index(out_dir, records, args)
    print("-" * 60)
    print(f"完成: 新写出 {written} 题, 评分候选 {produced} 道, "
          f"重复丢弃 {dropped_dup} 道, 耗时 {time.time() - t0:.0f}s -> {out_dir}")
    for d in sorted(targets):
        cnt = sum(1 for r in records if r["difficulty"] == d)
        print(f"  {d} 档 {NAME_OF[d]:<3}: 累计 {cnt} 题")
    return 0


def save_index(out_dir: str, records: list[dict], args) -> None:
    payload = {
        "schema": "sneak-sudoku/1.0",
        "difficulty_scale": [
            {"level": d, "name": n, "ser_min": lo,
             "ser_max": None if hi == float("inf") else hi}
            for d, n, lo, hi in DIFFICULTY
        ],
        "updated_at": datetime.now(CST).isoformat(timespec="seconds"),
        "count": len(records),
        "puzzles": records,
    }
    with open(os.path.join(out_dir, "index.json"), "w", encoding="utf-8") as fh:
        json.dump(payload, fh, ensure_ascii=False, indent=2)


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(
        description="数独题目/答案自动生成 (含 Sudoku Explainer 评分与 7 位 ID)")
    ap.add_argument("--per-difficulty", type=int, default=0, help="每档生成题数")
    ap.add_argument("--total", type=int, default=0, help="总题数, 五档均分")
    ap.add_argument("--counts", help="按档指定, 如 1:50,2:50,3:50,4:30,5:20")
    ap.add_argument("--out", default=os.path.join(BASE, "puzzles"), help="输出目录")
    ap.add_argument("--workers", type=int, default=max(1, (os.cpu_count() or 2) - 1),
                    help="并行进程数")
    ap.add_argument("--batch", type=int, default=100, help="每轮生成/评分的题数")
    ap.add_argument("--timeout", type=int, default=900, help="单次批量评分超时秒数")
    ap.add_argument("--seed", type=int, default=20261003, help="随机种子基准")
    ap.add_argument("--symmetric", action="store_true", help="中心对称挖洞(盘面更美观)")
    ap.add_argument("--fresh", action="store_true", help="忽略已有 index.json, 从 1 重新编号")
    ap.add_argument("--quiet", action="store_true", help="精简输出")
    args = ap.parse_args(argv)

    if not (args.per_difficulty or args.total or args.counts):
        ap.print_help()
        return 2
    return run(args)


if __name__ == "__main__":
    sys.exit(main())
