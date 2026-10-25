#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""把 puzzles/ 里每个难度的前 N 题注入单文件 HTML 模板，产出可直接双击打开的原型。

用法（在仓库任意位置运行均可，路径按脚本位置自动推导）:
    python sneak-sudoku/tools/embed_puzzles.py --per 10

产出: <仓库根>/SneakSudoku_原型.html
"""
import argparse
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, os.pardir, os.pardir))
PUZZLE_DIR = os.path.join(ROOT, "puzzles")
TEMPLATE = os.path.join(HERE, os.pardir, "ui", "sudoku.template.html")
OUT = os.path.join(ROOT, "SneakSudoku_原型.html")
ANCHOR = "/*__PUZZLES__*/ []"

# 与 ui/index.template.html 的 DNAME、tools/build_index.py 的 DIFF_NAMES 三处同步
DIFF_NAMES = {1: "菜鸟⭐", 2: "休闲⭐⭐", 3: "标准⭐⭐⭐",
              4: "专家⭐⭐⭐⭐", 5: "大师⭐⭐⭐⭐⭐"}


def load_puzzles(d, per):
    """按难度取 id 最小的前 per 题。"""
    rows = []
    for name in os.listdir(PUZZLE_DIR):
        stem, ext = os.path.splitext(name)
        if ext.lower() != ".json" or not stem.isdigit():
            continue                      # 跳过 index.json 等非题文件
        with open(os.path.join(PUZZLE_DIR, name), encoding="utf-8") as f:
            rows.append(json.load(f))
    rows.sort(key=lambda r: r["id"])
    picked = [r for r in rows if r.get("difficulty") == d][:per]
    return [
        {
            "id": r["id"],
            "d": r["difficulty"],
            "dn": r.get("difficulty_name") or DIFF_NAMES[d],
            "ser": round(float(r["ser"]), 2),
            # 提示数（题面非空位数）；缺字段时稍后兜底重算
            "clues": r.get("clue_count") or sum(1 for ch in r["puzzle"] if ch != "0"),
            "p": r["puzzle"],
            "s": r["solution"],
        }
        for r in picked
    ]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--per", type=int, default=10, help="每个难度取多少题")
    ap.add_argument("--out", default=OUT)
    args = ap.parse_args()

    if not os.path.isdir(PUZZLE_DIR):
        sys.exit("找不到题库目录: %s" % PUZZLE_DIR)
    if not os.path.exists(TEMPLATE):
        sys.exit("找不到模板: %s" % TEMPLATE)

    pack = []
    for d in (1, 2, 3, 4, 5):
        group = load_puzzles(d, args.per)
        if not group:
            print("警告: 难度 %d 无题目" % d)
            continue
        # clue_count 兜底：题面中非 0 的位数
        for g in group:
            if not g["clues"]:
                g["clues"] = sum(1 for ch in g["p"] if ch != "0")
        pack.extend(group)
        print("难度 %d %s -> %d 题 (SER %.1f - %.1f)"
              % (d, group[0]["dn"], len(group), group[0]["ser"], group[-1]["ser"]))

    # 完整性校验
    for g in pack:
        assert len(g["p"]) == 81, "%s 题面长度 %d" % (g["id"], len(g["p"]))
        assert len(g["s"]) == 81, "%s 解答长度 %d" % (g["id"], len(g["s"]))
        for i, ch in enumerate(g["p"]):
            if ch != "0":
                assert ch == g["s"][i], "%s 第 %d 位与解答不一致" % (g["id"], i)

    blob = json.dumps(pack, ensure_ascii=False, separators=(",", ":"))
    with open(TEMPLATE, encoding="utf-8") as f:
        html = f.read()
    if ANCHOR not in html:
        sys.exit("模板里找不到注入锚点 %r" % ANCHOR)
    html = html.replace(ANCHOR, blob)

    os.makedirs(os.path.dirname(args.out) or ".", exist_ok=True)
    with open(args.out, "w", encoding="utf-8") as f:
        f.write(html)
    print("-> %s  (%d 题, %.1f KB)"
          % (args.out, len(pack), os.path.getsize(args.out) / 1024.0))


if __name__ == "__main__":
    main()
