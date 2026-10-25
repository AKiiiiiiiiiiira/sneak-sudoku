#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
把 puzzles/ 下的 {id}.json 汇总导出为本地数据库与 CSV 字典。

输出 (写到 --dir 同级或指定 --out):
  sudoku.db      SQLite 库, puzzles 表 (每题一行, 可按难度/SER 查询)
  sudoku.csv     CSV 字典 (UTF-8 BOM, Excel 直接双击不乱码)
  sudoku.md      可读速览表 (可选, --md)

用法:
  python export.py                       # 读 puzzles/, 导出到同级
  python export.py --dir out_smoke --out exports/smoke
"""

import argparse
import csv
import json
import os
import re
import sqlite3
import sys

BASE = os.path.dirname(os.path.abspath(__file__))

FIELDS = [
    "id", "difficulty", "difficulty_name", "ser", "ep", "ed",
    "clue_count", "puzzle", "puzzle_dot", "solution",
    "symmetric", "generated_at", "file",
]


def load_records(src_dir: str) -> list[dict]:
    recs = []
    for name in sorted(os.listdir(src_dir)):
        if not re.fullmatch(r"\d{7}\.json", name):
            continue
        with open(os.path.join(src_dir, name), "r", encoding="utf-8") as fh:
            r = json.load(fh)
        recs.append({
            "id": r.get("id"),
            "difficulty": r.get("difficulty"),
            "difficulty_name": r.get("difficulty_name"),
            "ser": r.get("ser"),
            "ep": r.get("ep"),
            "ed": r.get("ed"),
            "clue_count": r.get("clue_count"),
            "puzzle": r.get("puzzle"),
            "puzzle_dot": r.get("puzzle_dot"),
            "solution": r.get("solution"),
            "symmetric": int(bool(r.get("symmetric"))),
            "generated_at": r.get("generated_at"),
            "file": name,
        })
    recs.sort(key=lambda r: (r["difficulty"] or 0, r["id"] or ""))
    return recs


def write_sqlite(path: str, recs: list[dict]) -> None:
    if os.path.exists(path):
        os.remove(path)
    con = sqlite3.connect(path)
    cur = con.cursor()
    cur.execute("""
        CREATE TABLE puzzles (
            id             TEXT PRIMARY KEY,
            difficulty     INTEGER NOT NULL,
            difficulty_name TEXT,
            ser            REAL,
            ep             REAL,
            ed             REAL,
            clue_count     INTEGER,
            puzzle         TEXT NOT NULL,
            puzzle_dot     TEXT,
            solution       TEXT NOT NULL,
            symmetric      INTEGER DEFAULT 0,
            generated_at   TEXT,
            file           TEXT
        )
    """)
    cur.execute("CREATE INDEX idx_difficulty ON puzzles(difficulty, ser)")
    cur.executemany(
        "INSERT INTO puzzles (%s) VALUES (%s)"
        % (",".join(FIELDS), ",".join("?" * len(FIELDS))),
        [[r[f] for f in FIELDS] for r in recs],
    )
    cur.execute("""
        CREATE VIEW v_summary AS
        SELECT difficulty, difficulty_name, COUNT(*) AS n,
               ROUND(MIN(ser),2) AS ser_min, ROUND(MAX(ser),2) AS ser_max,
               ROUND(AVG(ser),2) AS ser_avg,
               MIN(clue_count) AS clues_min, MAX(clue_count) AS clues_max
        FROM puzzles GROUP BY difficulty, difficulty_name
    """)
    con.commit()
    con.close()


def write_csv(path: str, recs: list[dict]) -> None:
    with open(path, "w", encoding="utf-8-sig", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=FIELDS)
        w.writeheader()
        for r in recs:
            w.writerow(r)


def write_md(path: str, recs: list[dict]) -> None:
    lines = ["# 数独题库速览", "",
             "| ID | 难度 | SER | 提示数 | 题面(81位) | 答案(81位) |",
             "|---|---|---|---|---|---|"]
    for r in recs:
        lines.append(f"| {r['id']} | {r['difficulty']} {r['difficulty_name']} | "
                     f"{r['ser']} | {r['clue_count']} | `{r['puzzle_dot']}` | "
                     f"`{r['solution']}` |")
    with open(path, "w", encoding="utf-8") as fh:
        fh.write("\n".join(lines) + "\n")


def main() -> int:
    ap = argparse.ArgumentParser(description="导出数独题库为 SQLite / CSV")
    ap.add_argument("--dir", default=os.path.join(BASE, "puzzles"), help="题目 JSON 目录")
    ap.add_argument("--out", default=None, help="导出目录, 默认与 --dir 同级 export/")
    ap.add_argument("--md", action="store_true", help="同时产出 Markdown 速览表")
    args = ap.parse_args()

    src = os.path.abspath(args.dir)
    dst = os.path.abspath(args.out) if args.out else os.path.join(src, "export")
    os.makedirs(dst, exist_ok=True)

    recs = load_records(src)
    if not recs:
        print("没有题目可导出:", src)
        return 2

    db = os.path.join(dst, "sudoku.db")
    cs = os.path.join(dst, "sudoku.csv")
    write_sqlite(db, recs)
    write_csv(cs, recs)
    print("题目数   :", len(recs))
    print("SQLite   :", db)
    print("CSV      :", cs)
    if args.md:
        md = os.path.join(dst, "sudoku.md")
        write_md(md, recs)
        print("Markdown :", md)

    con = sqlite3.connect(db)
    print("-" * 62)
    print(f"{'难度':<12}{'题数':>6}{'SER 范围':>14}{'均值':>8}{'提示数范围':>14}")
    rows = con.execute(
        "SELECT difficulty, difficulty_name, n, ser_min, ser_max, ser_avg,"
        " clues_min, clues_max FROM v_summary ORDER BY difficulty").fetchall()
    for d, name, n, lo, hi, avg, cmin, cmax in rows:
        print(f"{d} {name:<9}{n:>6}{f'{lo:g}-{hi:g}':>14}"
              f"{avg:>8.2f}{f'{cmin}-{cmax}':>14}")
    print(f"{'合计':<12}{sum(r[2] for r in rows):>6}")
    con.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
