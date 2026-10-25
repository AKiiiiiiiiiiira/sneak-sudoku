#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""从 export/sudoku.db 抽取一个离线题库包，供 Tauri 前端 (ui/data/puzzles.json) 加载。

用法:
    python build_puzzle_pack.py --db export/sudoku.db --per 60 --out sneak-sudoku/ui/data/puzzles.json

抽取策略: 每档按 SER 升序排列后均匀抽样, 保证难度分布平滑递增,
题目编号即数组下标 (客户端用 " difficulty * 100000 + index " 定位, 也直接存原 id)。
"""
import argparse
import json
import os
import sqlite3
import sys

DIFF_NAMES = {1: "轻松", 2: "休闲", 3: "标准", 4: "挑战", 5: "大师"}


def pick(rows, n):
    """rows 已按 ser 排序 -> 均匀抽 n 条 (含首尾), 保持难度梯度。"""
    if len(rows) <= n:
        return rows
    step = (len(rows) - 1) / (n - 1)
    idx = sorted({int(round(i * step)) for i in range(n)})
    return [rows[i] for i in idx]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--db", default="export/sudoku.db")
    ap.add_argument("--per", type=int, default=60, help="每档抽多少题")
    ap.add_argument("--out", default="sneak-sudoku/ui/data/puzzles.json")
    args = ap.parse_args()

    if not os.path.exists(args.db):
        sys.exit("题库不存在: %s (先跑 export.py)" % args.db)

    con = sqlite3.connect(args.db)
    con.row_factory = sqlite3.Row

    pack = {"version": 1, "source": os.path.basename(args.db), "groups": []}
    total = 0
    for d in (1, 2, 3, 4, 5):
        rows = con.execute(
            "SELECT id, difficulty, difficulty_name, ser, clue_count, puzzle, solution "
            "FROM puzzles WHERE difficulty=? ORDER BY ser ASC, id ASC",
            (d,),
        ).fetchall()
        rows = pick(rows, args.per)
        group = {
            "difficulty": d,
            "name": rows[0]["difficulty_name"] if rows else DIFF_NAMES[d],
            "puzzles": [
                {
                    "id": r["id"],
                    "ser": r["ser"],
                    "clues": r["clue_count"],
                    "p": r["puzzle"],          # 81 位, 0 = 空
                    "s": r["solution"],        # 81 位
                }
                for r in rows
            ],
        }
        pack["groups"].append(group)
        total += len(group["puzzles"])
        print("档位 %d %s: %d 题 (SER %.1f - %.1f)" % (
            d, group["name"], len(rows),
            rows[0]["ser"], rows[-1]["ser"]))

    os.makedirs(os.path.dirname(args.out) or ".", exist_ok=True)
    with open(args.out, "w", encoding="utf-8") as f:
        json.dump(pack, f, ensure_ascii=False, separators=(",", ":"))
    print("-> %s  共 %d 题  %.1f KB" % (
        args.out, total, os.path.getsize(args.out) / 1024.0))


if __name__ == "__main__":
    main()
