#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
Sudoku Explainer 统一调用封装 (SukakuExplainer / serate)

给我(助手)或用户用的命令行入口。自动定位 JRE、规范化盘面、
调用 serate 引擎，并输出可读的评级/技巧分解。

用法:
  python se.py "<81字符盘面>"
  python se.py --file puzzle.txt
  python se.py --stdin                 # 从标准输入读多行盘面批量评级
  python se.py --json "<盘面>"         # 输出 JSON
  python se.py --doctor                # 自检环境

盘面格式: 81 个字符, 0 或 . 或空格表示空格。可接受多行/带分隔符的输入。
"""

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import zipfile

BASE = os.path.dirname(os.path.abspath(__file__))
VENDOR = os.path.join(BASE, "vendor")
JAR = os.path.join(VENDOR, "SukakuExplainer.jar")
JRE_DIR = os.path.join(VENDOR, "jre")
MAIN_CLASS = "diuf.sudoku.test.serate"

# serate 的格式串: %d=ED(钻石) %r=ER(评级) %p=EP(珍珠) %e=耗时 %g=原盘面
FMT_FULL = "%d|%r|%p|%e|%g"
FMT_DEFAULT = "ED=%r/%p/%d"


class EngineError(RuntimeError):
    pass


def find_java() -> str:
    """定位 java 可执行文件: 便携 JRE / 环境变量 / 本机 JetBrains JBR / 系统 PATH。"""
    candidates = [
        os.path.join(JRE_DIR, "bin", "java.exe"),
        os.path.join(JRE_DIR, "bin", "java"),
        os.environ.get("SE_JAVA") or "",
    ]
    # 本机常见位置: JetBrains 全家桶自带 JBR、系统安装 JDK/JRE
    roots = [
        r"C:\Program Files\JetBrains",
        r"C:\Program Files\Eclipse Adoptium",
        r"C:\Program Files\Java",
        r"C:\Program Files\Zulu",
        r"C:\Program Files\BellSoft",
        os.path.expandvars(r"%LOCALAPPDATA%\JetBrains"),
        os.path.expandvars(r"%LOCALAPPDATA%\Programs\Java"),
    ]
    for root in roots:
        if not root or not os.path.isdir(root):
            continue
        for dirpath, dirnames, filenames in os.walk(root):
            depth = dirpath[len(root):].count(os.sep)
            if depth > 3:  # 别把整棵树走完
                dirnames[:] = []
                continue
            if "java.exe" in filenames:
                candidates.append(os.path.join(dirpath, "java.exe"))
    for c in candidates:
        if c and os.path.isfile(c):
            return c
    found = shutil.which("java")
    if found:
        return found
    raise EngineError(
        "未找到 Java 运行时。请把便携 JRE 解压到 %s，"
        "或用 winget install EclipseAdoptium.Temurin.17.JRE 安装系统 JRE。" % JRE_DIR
    )


def normalize(raw: str) -> str:
    """把任意常见输入整理成 81 字符 [0-9] 盘面。

    支持: 纯数字串 / 点号表示空格 / 逗号竖线分隔 / 多行分块 /
          数字间夹杂空格(逐格输入)。
    """
    text = raw.replace("\u3000", " ").replace("\t", " ")

    # 情形 1: 只由 [0-9.] 组成且恰好 81 个字符 (点号 = 空格)
    compact = re.sub(r"[\s,;|]", "", text)
    if len(compact) == 81 and re.fullmatch(r"[0-9.]{81}", compact):
        return compact.replace(".", "0")

    # 情形 2: 恰好 81 个数字, 空格/点号都视为空格
    digits = re.sub(r"[^0-9]", "", text)
    if len(digits) == 81:
        return digits

    # 情形 3: 按分隔符切成 81 个单元
    cells = [c for c in re.split(r"[\s,;|]+", text.replace(".", " ")) if c]
    if len(cells) == 81:
        return "".join(c if c in "123456789" else "0" for c in cells)

    # 情形 4: 逐字符拆 (允许 "5 3 0 . ." 这类写法)
    chars = re.split(r"[\s,;|]+", text.replace(".", " "))
    chars = [c for c in chars if c]
    if len(chars) == 81:
        return "".join(c if c in "123456789" else "0" for c in chars)

    raise EngineError(
        "盘面长度非法: 解析到 %d 格(需要 81 格)。请检查输入。" % max(len(compact), len(chars))
    )


def run_serate(puzzles, fmt=FMT_DEFAULT, timeout=600):
    """批量调用 serate, 返回原始 stdout 文本。"""
    java = find_java()
    if not os.path.isfile(JAR):
        raise EngineError("缺少 jar: %s" % JAR)
    cmd = [java, "-Xrs", "-Xmx1024m", "-cp", JAR, MAIN_CLASS, "--format=" + fmt]
    cmd += puzzles
    try:
        proc = subprocess.run(
            cmd,
            input="\n".join(puzzles) + "\n",
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=timeout,
        )
    except subprocess.TimeoutExpired:
        raise EngineError("求解超时(>%ss)。可提高 --timeout 或换更简单的盘面。" % timeout)

    out = (proc.stdout or "").strip()
    err = (proc.stderr or "").strip()
    if not out:
        raise EngineError("引擎无输出。stderr: %s" % (err[:500] or "(空)"))
    return out, err


def parse_line(line: str) -> dict:
    """解析 serate 一行输出为结构化结果。"""
    parts = line.split("|")
    rec = {"raw": line}
    if len(parts) == 5:
        ed, er, ep, el, grid = parts
        rec.update(
            {
                "ED": _f(ed), "ER": _f(er), "EP": _f(ep),
                "seconds": _f(el), "puzzle": grid,
            }
        )
    else:
        m = re.search(r"ED=([\d.]+)/([\d.]+)/([\d.]+)", line)
        if m:
            rec.update({"ER": _f(m.group(1)), "EP": _f(m.group(2)), "ED": _f(m.group(3))})
    return rec


def _f(s: str):
    try:
        return float(s)
    except (TypeError, ValueError):
        return s


def doctor() -> int:
    print("Sukaku Explainer 环境自检")
    print("=" * 46)
    print("jar      :", JAR, "OK" if os.path.isfile(JAR) else "缺失")
    if os.path.isfile(JAR):
        print("          size =", os.path.getsize(JAR), "bytes")
    try:
        java = find_java()
        print("java     :", java)
        v = subprocess.run([java, "-version"], capture_output=True, text=True)
        line = (v.stderr or v.stdout or "").splitlines()
        print("version  :", line[0] if line else "?")
    except EngineError as e:
        print("java     : 缺失 ->", e)
        return 1
    # 实跑一个已知难度盘面验证端到端
    test = "005000097800700000347005010060020000190000042000040050030100475000007001780000900"
    try:
        out, _ = run_serate([test], FMT_FULL, timeout=180)
        rec = parse_line(out.splitlines()[0])
        print("自检求解 : 成功")
        print("          ER=%s  EP=%s  ED=%s  (%ss)" % (rec.get("ER"), rec.get("EP"), rec.get("ED"), rec.get("seconds")))
    except EngineError as e:
        print("自检求解 : 失败 ->", e)
        return 1
    print("=" * 46)
    print("全部就绪, 可以直接调用。")
    return 0


def main() -> int:
    ap = argparse.ArgumentParser(
        description="Sudoku Explainer 调用封装",
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    ap.add_argument("puzzle", nargs="*", help="81字符盘面; 可给多个")
    ap.add_argument("--file", "-f", help="从文件读取(每行一个盘面)")
    ap.add_argument("--stdin", action="store_true", help="从标准输入批量读取")
    ap.add_argument("--json", action="store_true", help="以 JSON 输出")
    ap.add_argument("--full", action="store_true", help="含 ED/EP/耗时 的完整输出")
    ap.add_argument("--timeout", type=int, default=600, help="单次求解超时秒数(默认600)")
    ap.add_argument("--doctor", action="store_true", help="环境自检")
    args = ap.parse_args()

    if args.doctor:
        return doctor()

    # 收集盘面
    raws = []
    if args.stdin:
        raws += [l for l in sys.stdin.read().splitlines() if l.strip()]
    if args.file:
        if not os.path.isfile(args.file):
            print("文件不存在: %s" % args.file, file=sys.stderr)
            return 2
        with open(args.file, "r", encoding="utf-8") as fh:
            raws += [l for l in fh.read().splitlines() if l.strip()]
    raws += args.puzzle

    if not raws:
        ap.print_help()
        return 2

    try:
        puzzles = [normalize(r) for r in raws]
    except EngineError as e:
        print("错误: %s" % e, file=sys.stderr)
        return 1

    fmt = FMT_FULL if args.full else FMT_DEFAULT
    try:
        out, _ = run_serate(puzzles, fmt, timeout=args.timeout)
    except EngineError as e:
        print("错误: %s" % e, file=sys.stderr)
        return 1

    lines = [l for l in out.splitlines() if l.strip()]
    if args.json:
        recs = [parse_line(l) for l in lines]
        print(json.dumps(recs[0] if len(recs) == 1 else recs, ensure_ascii=False, indent=2))
    else:
        for l in lines:
            print(l)
    return 0


if __name__ == "__main__":
    sys.exit(main())
