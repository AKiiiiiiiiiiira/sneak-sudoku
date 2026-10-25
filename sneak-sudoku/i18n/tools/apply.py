#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
apply.py —— 把 outbox 里填好的译文写回 locale/<lang>.json

用法：
    python i18n/tools/apply.py --lang en-US      # 只回写一种
    python i18n/tools/apply.py                   # 全部语言
    python i18n/tools/apply.py --prune           # 顺带清掉源里已删除的废弃词条

写回前做三件硬校验，任何一条不过就不写文件：
  1) 游戏名：整条锁定的（Sneak Sudoku）必须是原文；
     原文里含 Sneak Sudoku 的，译文里也必须在，否则判失败。
  2) 占位符：原文里的 {n} / %s / # 之类占位与数字，译文里不能丢。
  3) 空值：outbox 里留空的条目跳过（不写进语言包），并在报告里列出。
"""

import argparse
import io
import json
import os
import re
from datetime import datetime

HERE = os.path.dirname(os.path.abspath(__file__))
I18N = os.path.dirname(HERE)
CFG = os.path.join(I18N, 'config.json')
SRC = os.path.join(I18N, 'source', 'zh-CN.json')
LOCALE_DIR = os.path.join(I18N, 'locale')
OUTBOX_DIR = os.path.join(I18N, 'outbox')

PLACEHOLDER = re.compile(r'(\{[a-zA-Z_][a-zA-Z0-9_]*\}|%[sd]|\{\{[^}]*\}\}|\$\{[^}]*\})')


def read_json(p, default=None):
    if not os.path.exists(p):
        return default
    with io.open(p, encoding='utf-8') as fh:
        return json.load(fh)


def check(src_text, dst_text, cfg):
    """返回问题列表；空列表 = 通过。"""
    problems = []
    if src_text in cfg.get('lockedExact', []) and dst_text != src_text:
        problems.append('锁定项必须原样输出：%r != %r' % (dst_text, src_text))
    for keep in cfg.get('lockedContains', []):
        if keep in src_text and keep not in dst_text:
            problems.append('译文里丢了必须保留的 %r' % keep)
    a = PLACEHOLDER.findall(src_text)
    b = PLACEHOLDER.findall(dst_text)
    if sorted(a) != sorted(b):
        problems.append('占位符不匹配：%s vs %s' % (a, b))
    if not dst_text.strip():
        problems.append('译文为空')
    return problems


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--lang', default=None)
    ap.add_argument('--prune', action='store_true')
    ap.add_argument('--from', dest='src_file', default=None,
                    help='译文来源文件；默认 i18n/outbox/<lang>.json，'
                         '也常用 i18n/translate/<lang>.json（人工批量翻译稿）')
    args = ap.parse_args()

    cfg = read_json(CFG, {})
    src = read_json(SRC, {'strings': {}})
    strings = src.get('strings', {})
    translatable = {k: v for k, v in strings.items() if not v.get('internal')}

    langs = [args.lang] if args.lang else cfg.get('targetLangs', [])
    os.makedirs(LOCALE_DIR, exist_ok=True)

    for lang in langs:
        loc_path = os.path.join(LOCALE_DIR, '%s.json' % lang)
        loc = read_json(loc_path, {'_meta': {}, 'strings': {}})
        have = loc.get('strings', {})

        if args.src_file:
            box_path = args.src_file
        else:
            box_path = os.path.join(OUTBOX_DIR, '%s.json' % lang)
        box = read_json(box_path, {'items': {}})
        items = box.get('items', {})

        added, skipped, bad = 0, 0, []
        for k, rec in items.items():
            # 注意：不能 strip。拼接碎片（'用了 '、' 次'）的前后空格是有意义的，
            # strip 掉会让界面出现 "Used5times"。
            t = rec.get('t') or ''
            if not t.strip():
                skipped += 1
                continue
            if k not in translatable:
                bad.append((k, '源里已经没有这条了（中文改过？重跑 extract.py）'))
                continue
            probs = check(k, t, cfg)
            if probs:
                bad.append((k, '; '.join(probs)))
                continue
            have[k] = t
            added += 1

        # 锁定项永远写原文
        for k in cfg.get('lockedExact', []):
            have[k] = k

        if args.prune:
            for k in list(have.keys()):
                if k not in strings and k not in cfg.get('lockedExact', []):
                    del have[k]

        if bad:
            print('[%s] !! 有 %d 条校验不过，未写文件：' % (lang, len(bad)))
            for k, why in bad[:20]:
                print('    - %s : %s' % (k, why))
            continue

        loc['_meta'] = {
            'lang': lang,
            'sourceLang': cfg.get('sourceLang', 'zh-CN'),
            'updated': datetime.now().strftime('%Y-%m-%d %H:%M:%S'),
            'count': len(have),
            'coverage': '%.1f%%' % (100.0 * len([k for k in translatable if have.get(k)]) / max(1, len(translatable)))
        }
        loc['strings'] = have
        with io.open(loc_path, 'w', encoding='utf-8') as fh:
            json.dump(loc, fh, ensure_ascii=False, indent=2)
            fh.write('\n')
        print('[%s] +%d 条写入  %s（覆盖 %s，跳过 %d，共 %d 条）'
              % (lang, added, loc_path, loc['_meta']['coverage'], skipped, len(have)))


if __name__ == '__main__':
    main()
