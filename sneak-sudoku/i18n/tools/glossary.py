#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
glossary.py —— 生成人工可读的词条总表（翻译/校对/给外部译员都用这份）

用法：
    python i18n/tools/glossary.py                    # 写 state/glossary.txt
    python i18n/tools/glossary.py --frag-only        # 只看拼接碎片（最难翻的那些）
    python i18n/tools/glossary.py --with-context     # 每条都附代码上下文行

格式：  <序号>\t<标记>\t<中文>\t<上下文>
标记：  F=拼接碎片  L=含必须保留的原文片段(游戏名)  I=内部错误串(不翻)
"""

import argparse
import io
import json
import os
import re

HERE = os.path.dirname(os.path.abspath(__file__))
I18N = os.path.dirname(HERE)
CFG = os.path.join(I18N, 'config.json')
SRC = os.path.join(I18N, 'source', 'zh-CN.json')
OUT = os.path.join(I18N, 'state', 'glossary.txt')

_cache = {}


def line_of(path, n):
    if path not in _cache:
        with io.open(path, encoding='utf-8', errors='replace') as fh:
            _cache[path] = fh.read().split('\n')
    lines = _cache[path]
    if 1 <= n <= len(lines):
        return re.sub(r'\s+', ' ', lines[n - 1]).strip()
    return ''


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--frag-only', action='store_true')
    ap.add_argument('--with-context', action='store_true')
    args = ap.parse_args()

    cfg = json.load(io.open(CFG, encoding='utf-8'))
    src = json.load(io.open(SRC, encoding='utf-8'))
    strings = src['strings']
    keep_list = cfg.get('lockedContains', [])

    rows = []
    i = 0
    for k, v in strings.items():
        i += 1
        marks = []
        if v.get('frag'):
            marks.append('F')
        if any(s in k for s in keep_list):
            marks.append('L')
        if v.get('internal'):
            marks.append('I')
        if args.frag_only and 'F' not in marks:
            continue
        ctx = ''
        if args.with_context or 'F' in marks:
            for loc in v.get('src', [])[:1]:
                rel, ln = loc.rsplit(':', 1)
                p = os.path.normpath(os.path.join(I18N, '..', rel))
                if os.path.exists(p):
                    ctx = line_of(p, int(ln))[:150]
        rows.append('%d\t%s\t%s\t%s' % (i, ''.join(marks) or '-', k, ctx))

    with io.open(OUT, 'w', encoding='utf-8') as fh:
        fh.write('# 序号\t标记\t中文\t上下文\n')
        fh.write('\n'.join(rows))
        fh.write('\n')
    print('[OK] %d 条 -> %s' % (len(rows), OUT))


if __name__ == '__main__':
    main()
