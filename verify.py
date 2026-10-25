#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
校验生成结果: 对每个 {id}.json 检查
  - 文件名与 id 一致, ID 符合 D + 6 位序号
  - difficulty 落在 1..5, 且与该条件下的 SER 区间一致
  - 题面解唯一, 且解等于记录的 solution
  - 提示数、solution 合法性、index.json 一致性

用法:
  python verify.py                       # 校验 puzzles/
  python verify.py --dir out_smoke
"""

import argparse
import json
import os
import re
import sys

import generate as g


def check_dir(out_dir: str) -> int:
    names = sorted(n for n in os.listdir(out_dir) if re.fullmatch(r"\d{7}\.json", n))
    if not names:
        print("目录里没有 {id}.json:", out_dir)
        return 2
    bad = 0
    stats = {}
    seen: dict[str, str] = {}
    dupes = []
    for name in names:
        path = os.path.join(out_dir, name)
        with open(path, "r", encoding="utf-8") as fh:
            rec = json.load(fh)
        pid = rec.get("id")
        errs = []
        if pid + ".json" != name:
            errs.append("文件名与 id 不一致")
        if not re.fullmatch(r"[1-5]\d{6}", pid or ""):
            errs.append("ID 格式非法")
        if rec.get("difficulty") != int(pid[0]):
            errs.append("difficulty 与 ID 首位不符")
        ser = rec.get("ser")
        if ser is None or g.classify(ser) != rec.get("difficulty"):
            errs.append(f"SER={ser} 与难度 {rec.get('difficulty')} 不符")
        grid = [int(ch) for ch in rec.get("puzzle", "")]
        if len(grid) != 81:
            errs.append("题面长度不足 81")
            continue
        key = rec["puzzle"]
        if key in seen:
            errs.append(f"与 {seen[key]}.json 题面重复")
            dupes.append((pid, seen[key]))
        else:
            seen[key] = pid
        sol = "".join(str(v) for v in rec.get("solution", [])) if isinstance(
            rec.get("solution"), list) else rec.get("solution", "")
        n = g.count_solutions(grid, limit=2)
        if n != 1:
            errs.append(f"解不唯一 (count={n})")
        if rec.get("clue_count") != 81 - grid.count(0):
            errs.append("clue_count 与实际不符")
        collect: list = []
        g.count_solutions(grid, limit=1, collect=collect)
        if collect and "".join(str(v) for v in collect[0]) != sol:
            errs.append("记录的 solution 与实解不符")
        # solution 自身合法性
        if len(sol) == 81:
            sb = [int(c) for c in sol]
            unit = list(range(1, 10))
            ok = all(sorted(sb[r * 9:r * 9 + 9]) == unit for r in range(9))
            ok &= all(sorted(sb[c::9]) == unit for c in range(9))
            for br in (0, 3, 6):
                for bc in (0, 3, 6):
                    block = [sb[(br + i) * 9 + bc + j]
                             for i in range(3) for j in range(3)]
                    ok &= sorted(block) == unit
            if not ok:
                errs.append("solution 不满足数独规则")
        # 题面必须来自同一答案: 所有提示都与 solution 一致
        if len(sol) == 81 and any(grid[i] not in (0, int(sol[i])) for i in range(81)):
            errs.append("题面提示与答案冲突")
        if errs:
            bad += 1
            print(f"  [FAIL] {name}: " + "; ".join(errs))
        d = rec.get("difficulty")
        s = stats.setdefault(d, {"n": 0, "ser": [], "clues": []})
        s["n"] += 1
        s["ser"].append(ser if isinstance(ser, (int, float)) else 0)
        s["clues"].append(rec.get("clue_count", 0))

    idx_path = os.path.join(out_dir, "index.json")
    if os.path.isfile(idx_path):
        with open(idx_path, "r", encoding="utf-8") as fh:
            idx = json.load(fh)
        ids = {r["id"] for r in idx.get("puzzles", [])}
        missing = {n[:-5] for n in names} - ids
        if missing:
            print(f"  [WARN] index.json 缺 {len(missing)} 条记录 (例: {sorted(missing)[:3]})")
    else:
        print("  [WARN] 无 index.json")

    print("-" * 56)
    for d in sorted(stats):
        s = stats[d]
        print(f"  {d} 档 {g.NAME_OF[d]:<3} {s['n']:>4} 题 | "
              f"SER {min(s['ser']):.1f}-{max(s['ser']):.1f} | "
              f"提示数 {min(s['clues'])}-{max(s['clues'])}")
    print(f"  合计 {len(names)} 题, 重复 {len(dupes)} 组, 异常 {bad} 题")
    return 1 if bad else 0


def main() -> int:
    ap = argparse.ArgumentParser(description="校验生成的数独 JSON")
    ap.add_argument("--dir", default=os.path.join(
        os.path.dirname(os.path.abspath(__file__)), "puzzles"), help="输出目录")
    args = ap.parse_args()
    print("校验目录:", os.path.abspath(args.dir))
    return check_dir(os.path.abspath(args.dir))


if __name__ == "__main__":
    sys.exit(main())
