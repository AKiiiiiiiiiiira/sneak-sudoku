#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
build_index.py —— 把 puzzles/ 里的全部题库注入单文件 index.html

用法：
    python tools/build_index.py                 # 默认 puzzles/ -> ui/index.html
    python tools/build_index.py --limit 20      # 每档只取前 N 题（快速调试用）
    python tools/build_index.py --check         # 只做体检，不写文件
    python tools/build_index.py --watch         # 监听 puzzles/，题库一变就重建

产物：ui/index.html（内联 CSS + JS + 题库，无外部依赖，Tauri 直接加载）
模板：ui/index.template.html，其中的 /*__PUZZLES__*/ 会被替换

题库格式：**一行一题的对象字面量**，可读、可 diff、可手改：
    {"id":"1000001","d":1,"dn":"菜鸟⭐","ser":1.2,"clues":44,"p":"6403…","s":"6473…"},
以后在 puzzles/ 里增删改题库，重跑本脚本即可同步进 index.html。

（早期版本曾压成 [id,d,ser,p,s] 数组以省 ~35% 体积，但可读性太差且
  容易在改动读取方时静默出错（p.d 读不到 → 随机池恒为空），故改回对象。）
"""

import argparse
import json
import os
import re
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)                       # sneak-sudoku/
DEFAULT_PUZZLES = os.path.normpath(os.path.join(ROOT, '..', 'puzzles'))
DEFAULT_TEMPLATE = os.path.join(ROOT, 'ui', 'index.template.html')
DEFAULT_OUT = os.path.join(ROOT, 'ui', 'index.html')

PLACEHOLDER = '/*__PUZZLES__*/ []'      # 对应模板里的 var PUZZLES = /*__PUZZLES__*/ [];

# 多语言词条：把 i18n/locale/<lang>.json 里的 strings 内联进来，
# 前端启动时同步可用，不必改成异步 boot，也不必拷一份到 ui/ 下让 fetch 去找。
# 对应模板里的 var I18N_PACKS = /*__I18N__*/ {};
I18N_PLACEHOLDER = '/*__I18N__*/ {}'
DEFAULT_LOCALE_DIR = os.path.join(ROOT, 'i18n', 'locale')

# 难度显示名（写入题库每题的 dn 字段）。
# ⚠ 必须与 ui/index.template.html 里的 DNAME 保持一致 —— 前端下拉框用 DNAME，
# 而「新局开始 · 名字」「此局为重玩 · 名字」这类文案读的是题库里的 dn，
# 两边不同步就会出现"下拉框叫 A、提示栏叫 B"。改一处必须改两处。
DIFF_NAMES = {1: "菜鸟⭐", 2: "休闲⭐⭐", 3: "标准⭐⭐⭐",
              4: "专家⭐⭐⭐⭐", 5: "大师⭐⭐⭐⭐⭐"}


def load_puzzles(puzzles_dir, limit=None):
    """读取 puzzles/*.json，按题号升序返回题库记录列表。"""
    if not os.path.isdir(puzzles_dir):
        sys.exit('找不到题库目录：%s' % puzzles_dir)

    files = [f for f in os.listdir(puzzles_dir)
             if f.endswith('.json') and f[0].isdigit()]
    files.sort()

    by_diff = {}
    records = []
    for name in files:
        with open(os.path.join(puzzles_dir, name), encoding='utf-8') as fh:
            raw = json.load(fh)
        d = int(raw['difficulty'])
        bucket = by_diff.setdefault(d, 0)
        if limit is not None and bucket >= limit:
            continue
        by_diff[d] = bucket + 1
        puz = raw['puzzle']
        records.append({
            'id':    str(raw['id']),                  # 题号（种子号）
            'd':     d,                               # 难度 1..5
            # 难度显示名：统一取 DIFF_NAMES，忽略题库源文件里可能残留的旧名，
            # 这样改名不必重跑题库生成（那是 Sudoku Explainer 的重活）。
            'dn':    DIFF_NAMES.get(d, raw.get('difficulty_name', '')),
            'ser':   round(float(raw.get('ser', 0)), 1),
            'clues': int(raw.get('clue_count', sum(1 for c in puz if c != '0'))),
            'p':     puz,                             # 盘面 81 字符，0 = 空
            's':     raw['solution'],                 # 答案 81 字符
        })
    return records


def validate(records):
    """体检：每题必须 81 位、盘面与答案一致、盘面与答案的已知格不冲突。"""
    problems = []
    for r in records:
        pid, p, s = r['id'], r['p'], r['s']
        if len(p) != 81 or len(s) != 81:
            problems.append('%s: 长度不是 81（p=%d s=%d）' % (pid, len(p), len(s)))
            continue
        if not set(p) <= set('0123456789'):
            problems.append('%s: 盘面含非法字符' % pid)
        if not set(s) <= set('123456789'):
            problems.append('%s: 答案含 0 或非法字符' % pid)
            continue
        # 已知格必须与答案一致
        for i in range(81):
            if p[i] != '0' and p[i] != s[i]:
                problems.append('%s: 第 %d 格预设 %s 与答案 %s 不符' % (pid, i + 1, p[i], s[i]))
                break
        # 答案本身必须是合法终盘
        rows = [s[r * 9:r * 9 + 9] for r in range(9)]
        cols = [''.join(s[r * 9 + c] for r in range(9)) for c in range(9)]
        boxes = [''.join(s[(br * 3 + r) * 9 + bc * 3 + c]
                         for r in range(3) for c in range(3))
                 for br in range(3) for bc in range(3)]
        for u in rows + cols + boxes:
            if len(set(u)) != 9:
                problems.append('%s: 答案不是合法终盘（有行/列/宫重复）' % pid)
                break
        # clues 字段若存在，必须等于盘面实际预设数
        actual = sum(1 for c in p if c != '0')
        if r['clues'] != actual:
            problems.append('%s: clues=%d 与盘面实际预设数 %d 不符' % (pid, r['clues'], actual))
    return problems


def dumps(records):
    """一行一题的对象字面量，可读、可 diff。

    刻意不用压缩数组（[id,d,ser,p,s]）：省的那点体积不值得，
    而且一旦读取方忘了跟着改（如仍读 p.d）会静默返回空题库，极难排查。
    """
    lines = ['[']
    last = len(records) - 1
    for i, r in enumerate(records):
        obj = ('{"id":%s,"d":%d,"dn":%s,"ser":%s,"clues":%d,"p":%s,"s":%s}'
               % (json.dumps(r['id'], ensure_ascii=False),
                  r['d'],
                  json.dumps(r['dn'], ensure_ascii=False),
                  json.dumps(r['ser']),
                  r['clues'],
                  json.dumps(r['p']),
                  json.dumps(r['s'])))
        lines.append(obj + (',' if i < last else ''))
    lines.append(']')
    return '\n'.join(lines)


def load_i18n(locale_dir):
    """读 i18n/locale/*.json，返回 {lang: {中文原文: 译文}}。

    只取每份文件里的 `strings` 段（_meta 是给脚本看的元信息，不进产物）。
    源语言 zh-CN 不落包 —— 前端在 zh-CN 下直接回原文，不需要查表。
    """
    packs = {}
    if not os.path.isdir(locale_dir):
        print('（未找到 %s，跳过词条内联）' % locale_dir)
        return packs
    for name in sorted(os.listdir(locale_dir)):
        if not name.endswith('.json'):
            continue
        lang = name[:-5]
        if lang == 'zh-CN':
            continue
        with open(os.path.join(locale_dir, name), encoding='utf-8') as fh:
            data = json.load(fh)
        strings = data.get('strings') or {}
        if strings:
            packs[lang] = strings
    return packs


# 模板拆分：独占一行的 /*__INCLUDE:parts/xxx.css__*/ 会被替换成该文件的全文
# （路径相对 ui/，可嵌套）。拆出去的是皮肤 CSS 与猫的代码，见 ui/parts/README.md。
# ⚠ 语法必须与 tools/rebuild_index.ps1 的 Resolve-Includes 保持一致。
INCLUDE_RE = re.compile(r'^[ \t]*/\*__INCLUDE:([A-Za-z0-9_./-]+)__\*/[ \t]*\n', re.M)


def resolve_includes(text, base_dir, depth=0):
    """把模板里的 include 标记展开成 parts 文件内容；文件缺失直接报错，不静默跳过。"""
    if depth > 8:
        sys.exit('include 嵌套过深（循环引用？）')

    def sub(m):
        path = os.path.join(base_dir, m.group(1))
        if not os.path.isfile(path):
            sys.exit('找不到 include 文件：%s' % m.group(1))
        with open(path, encoding='utf-8') as fh:     # 文本模式读：CRLF 自动归一成 LF
            body = fh.read()
        if not body.endswith('\n'):
            body += '\n'
        return resolve_includes(body, base_dir, depth + 1)

    return INCLUDE_RE.sub(sub, text)


def build(template_path, out_path, records, check_only=False, locale_dir=DEFAULT_LOCALE_DIR):
    with open(template_path, encoding='utf-8') as fh:
        html = fh.read()
    html = resolve_includes(html, os.path.dirname(template_path))

    if PLACEHOLDER not in html:
        sys.exit('模板里找不到占位符 %s' % PLACEHOLDER)

    payload = dumps(records)
    html = html.replace(PLACEHOLDER, payload, 1)

    packs = load_i18n(locale_dir)
    i18n_payload = json.dumps(packs, ensure_ascii=False, separators=(',', ':'))
    if I18N_PLACEHOLDER in html:
        html = html.replace(I18N_PLACEHOLDER, '/*__I18N__*/ ' + i18n_payload, 1)

    # 模板标题里注明这是构建产物，避免误改
    html = html.replace(
        '<title>Sneak Sudoku</title>',
        '<title>Sneak Sudoku</title>\n<!-- 本文件由 tools/build_index.py 从 index.template.html + puzzles/ 生成，请勿直接编辑 -->',
        1)

    size_kb = len(html.encode('utf-8')) / 1024.0
    print('题库 %d 题，内联 JSON %.1f KB' % (len(records), len(payload.encode('utf-8')) / 1024.0))
    print('词条 %d 种语言，内联 %.1f KB'
          % (len(packs), len(i18n_payload.encode('utf-8')) / 1024.0))
    print('产物 %s（%.1f KB）' % (out_path if not check_only else '(未写入)', size_kb))

    if check_only:
        return 0

    with open(out_path, 'w', encoding='utf-8', newline='\n') as fh:
        fh.write(html)
    print('已写入 %s' % out_path)
    return 0


def run_once(args):
    records = load_puzzles(args.puzzles, args.limit)

    from collections import Counter
    dist = Counter(r['d'] for r in records)
    print('难度分布：' + '  '.join('%d档=%d题' % (d, dist[d]) for d in sorted(dist)))

    problems = validate(records)
    if problems:
        print('\n题库体检未通过（%d 项）：' % len(problems))
        for p in problems[:20]:
            print('  · ' + p)
        if len(problems) > 20:
            print('  …… 还有 %d 项' % (len(problems) - 20))
        return 1
    print('题库体检通过：%d 题全部 81 位、预设与答案一致、答案均为合法终盘' % len(records))

    return build(args.template, args.out, records, args.check)


def fingerprint(puzzles_dir):
    """题库指纹：文件名 + 大小 + mtime，任一变化即触发重建。"""
    h = []
    for f in sorted(os.listdir(puzzles_dir)):
        if f.endswith('.json') and f[0].isdigit():
            st = os.stat(os.path.join(puzzles_dir, f))
            h.append('%s:%d:%d' % (f, st.st_size, int(st.st_mtime)))
    return '|'.join(h)


def watch(args):
    print('监听 %s（题库一变自动重建，Ctrl+C 退出）…' % args.puzzles)
    last = None
    while True:
        try:
            fp = fingerprint(args.puzzles)
        except OSError:
            fp = None
        if fp != last:
            stamp = time.strftime('%H:%M:%S')
            print('\n[%s] 检测到题库变化，重新构建…' % stamp)
            run_once(args)
            last = fp
        time.sleep(1.0)


def main():
    ap = argparse.ArgumentParser(description='生成单文件 index.html')
    ap.add_argument('--puzzles', default=DEFAULT_PUZZLES, help='题库目录（默认 ../puzzles）')
    ap.add_argument('--template', default=DEFAULT_TEMPLATE, help='模板路径')
    ap.add_argument('--out', default=DEFAULT_OUT, help='产物路径')
    ap.add_argument('--limit', type=int, default=None, help='每档最多取几题（调试用）')
    ap.add_argument('--check', action='store_true', help='只体检不写文件')
    ap.add_argument('--watch', action='store_true', help='监听题库目录，变化即重建')
    args = ap.parse_args()

    if args.watch:
        try:
            return watch(args)
        except KeyboardInterrupt:
            print('\n已退出监听')
            return 0

    return run_once(args)


if __name__ == '__main__':
    sys.exit(main())
