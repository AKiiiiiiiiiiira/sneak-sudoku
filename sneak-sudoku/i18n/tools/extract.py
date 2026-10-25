#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
extract.py —— 从源码抽取中文 UI 文案，重建 i18n/source/zh-CN.json

用法：
    python i18n/tools/extract.py             # 抽取并覆写 source/zh-CN.json
    python i18n/tools/extract.py --dry-run   # 只打印统计，不写文件
    python i18n/tools/extract.py --dump      # 把所有词条打印出来（人工检查用）

设计要点：
  1) 中文原文即 msgid（词条 key）。这样代码不必改成 t('xxx') 也能做同步，
     中文一改就自然变成"该词条已变更"，新增/删除也能被 diff 出来。
  2) 注释不算文案：用逐字符扫描区分"字符串内"和"代码/注释"，
     而不是粗暴地按行 grep —— 否则 4000 多个中文字符里大半是注释。
  3) HTML 与 JS 分开处理：<script>/<style> 内的内容走 JS 扫描器，
     其余走 HTML 扫描器（标签间文本节点 + 属性值）。
  4) 抽取是幂等的：同一文案在多处出现只占一个词条，src 里记录全部位置。
"""

import argparse
import io
import json
import os
import re
import sys
from datetime import datetime

HERE = os.path.dirname(os.path.abspath(__file__))
I18N = os.path.dirname(HERE)
CFG_PATH = os.path.join(I18N, 'config.json')
OUT_PATH = os.path.join(I18N, 'source', 'zh-CN.json')

CJK = re.compile(r'[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u3000-\u303f\uff00-\uffef]')
# 真正的汉字（用来判断"这串是不是中文文案"，光有全角标点不算）
HAN = re.compile(r'[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]')
# 纯全角标点的短串（'」'、'」）'、'（'）——拼接出来的句子靠这些收尾，
# 不收进来英文版就会显示 "Unlocked Rookie」）"。
PUNCT_ONLY = re.compile(r'^[\u3000-\u303f\uff01-\uff0f\uff1a-\uff20\uff3b-\uff40\uff5b-\uff64]{1,4}$')


def load_cfg():
    with io.open(CFG_PATH, encoding='utf-8') as fh:
        return json.load(fh)


def _manual_exclude():
    try:
        return set(load_cfg().get('manualExclude', []))
    except Exception:
        return set()


MANUAL_EXCLUDE = _manual_exclude()


FRAG_EDGE = '，。、·：:；;）)》」〉→…～~-—/'


def is_fragment(text):
    """判断是不是字符串拼接留下的碎片（'次）'、'局'、'px 宽）'）。

    这些碎片单独翻会翻不出语序，标出来提醒翻译时按"接在某个词后面"处理。"""
    if not text:
        return False
    if text[0] in FRAG_EDGE or text[-1] in FRAG_EDGE:
        return True
    return len(text) <= 2 and not HAN.search(text)


def excluded(text, patterns):
    for p in patterns:
        try:
            if re.search(p, text):
                return True
        except re.error:
            continue
    return False


# --------------------------------------------------------------------------
# JS 扫描器：返回字符串字面量（含反引号模板串），跳过注释
# --------------------------------------------------------------------------
def js_strings(src, line_of_pos):
    out = []
    i, n = 0, len(src)
    while i < n:
        c = src[i]
        # 注释
        if c == '/' and i + 1 < n:
            nxt = src[i + 1]
            if nxt == '/':
                j = src.find('\n', i)
                i = n if j < 0 else j + 1
                continue
            if nxt == '*':
                j = src.find('*/', i + 2)
                i = n if j < 0 else j + 2
                continue
        # 正则字面量：/.../ 容易和除法混淆，简单起见只在行首上下文里识别
        if c in '"\'`':
            q = c
            start = i
            i += 1
            buf = []
            while i < n:
                if src[i] == '\\':
                    buf.append(src[i:i + 2])
                    i += 2
                    continue
                if src[i] == q:
                    break
                if src[i] == '\n' and q != '`':   # 普通串不跨行，跨行说明是正则之类
                    break
                buf.append(src[i])
                i += 1
            s = ''.join(buf)
            line = line_of_pos(start)
            out.append((s, line, 'js'))
            i += 1
            continue
        i += 1
    return out


# --------------------------------------------------------------------------
# Rust 扫描器：字符串字面量（含 r"" / r#""#），跳过注释
# --------------------------------------------------------------------------
def rust_strings(src, line_of_pos):
    out = []
    i, n = 0, len(src)
    while i < n:
        c = src[i]
        if c == '/' and i + 1 < n:
            if src[i + 1] == '/':
                j = src.find('\n', i)
                i = n if j < 0 else j + 1
                continue
            if src[i + 1] == '*':
                j = src.find('*/', i + 2)
                i = n if j < 0 else j + 2
                continue
        if c == 'r' and i + 1 < n and src[i + 1] in '"#':
            # 原始字符串 r"..." / r#"..."#
            j = i + 1
            hashes = 0
            while j < n and src[j] == '#':
                hashes += 1
                j += 1
            if j < n and src[j] == '"':
                j += 1
                start = i
                buf = []
                close = '"' + '#' * hashes
                while j < n:
                    if src.startswith(close, j):
                        break
                    buf.append(src[j])
                    j += 1
                s = ''.join(buf)
                out.append((s, line_of_pos(start), 'rust'))
                i = j + len(close)
                continue
        if c == '"':
            start = i
            i += 1
            buf = []
            while i < n:
                if src[i] == '\\':
                    buf.append(src[i:i + 2])
                    i += 2
                    continue
                if src[i] == '"':
                    break
                buf.append(src[i])
                i += 1
            s = ''.join(buf)
            out.append((s, line_of_pos(start), 'rust'))
            i += 1
            continue
        i += 1
    return out


SCRIPT_RE = re.compile(r'<script\b[^>]*>(.*?)</script>', re.S | re.I)
STYLE_RE = re.compile(r'<style\b[^>]*>(.*?)</style>', re.S | re.I)
COMMENT_RE = re.compile(r'<!--.*?-->', re.S)
TAG_RE = re.compile(r'<[^>]*>')
ATTR_RE = re.compile(r'=\s*("([^"]*)"|\'([^\']*)\')')


def html_strings(src, line_of_pos):
    """标签间文本 + 属性值（含 placeholder/title/aria-label 之类）。"""
    out = []
    # 去掉 HTML 注释，保留长度以免行号错位
    def blank(m):
        return re.sub(r'[^\n]', ' ', m.group(0))
    src2 = COMMENT_RE.sub(blank, src)

    body = src2
    for m in STYLE_RE.finditer(src2):
        body = body  # style 不单独处理
    # 1) 属性
    for m in ATTR_RE.finditer(body):
        val = m.group(2) if m.group(2) is not None else m.group(3)
        if val:
            out.append((val, line_of_pos(m.start()), 'attr'))
    # 2) 文本节点：把 script/style 挖空后再去掉标签
    def blank_block(m):
        return re.sub(r'[^\n]', ' ', m.group(0))
    stripped = SCRIPT_RE.sub(blank_block, body)
    stripped = STYLE_RE.sub(blank_block, stripped)
    pos = 0
    for m in TAG_RE.finditer(stripped):
        chunk = stripped[pos:m.start()]
        pos = m.end()
        for piece in re.split(r'[\n\r]+', chunk):
            t = piece.strip()
            if t:
                out.append((t, line_of_pos(pos), 'text'))
    tail = stripped[pos:]
    for piece in re.split(r'[\n\r]+', tail):
        t = piece.strip()
        if t:
            out.append((t, line_of_pos(len(stripped)), 'text'))
    return out


def collect_file(path, kind, patterns, max_len):
    with io.open(path, encoding='utf-8') as fh:
        src = fh.read()
    starts = [0]
    for m in re.finditer(r'\n', src):
        starts.append(m.end())

    def line_of_pos(p):
        lo, hi = 0, len(starts) - 1
        while lo < hi:
            mid = (lo + hi + 1) // 2
            if starts[mid] <= p:
                lo = mid
            else:
                hi = mid - 1
        return lo + 1

    found = []
    if kind == 'html':
        for m in SCRIPT_RE.finditer(src):
            off = m.start(1)

            def line_of_pos_in_script(p, base=off, base_line=line_of_pos(off)):
                return base_line + src.count('\n', base, base + p)
            for s, ln, k in js_strings(m.group(1), line_of_pos_in_script):
                found.append((s, ln, 'js'))
        for s, ln, k in html_strings(src, line_of_pos):
            found.append((s, ln, k))
    elif kind == 'rust':
        for s, ln, k in rust_strings(src, line_of_pos):
            found.append((s, ln, k))
    else:
        for s, ln, k in js_strings(src, line_of_pos):
            found.append((s, ln, k))

    manual = MANUAL_EXCLUDE
    kept = []
    for s, ln, k in found:
        t = s.strip()
        if not t:
            continue
        if t in manual:
            continue
        if not HAN.search(t) and not PUNCT_ONLY.match(t):
            continue
        if len(t) > max_len:
            continue
        if excluded(t, patterns):
            continue
        kept.append((t, ln, k))
    return kept


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--dry-run', action='store_true')
    ap.add_argument('--dump', action='store_true')
    args = ap.parse_args()

    cfg = load_cfg()
    patterns = cfg.get('excludePatterns', [])
    max_len = cfg.get('maxLen', 120)

    entries = {}
    order = 0
    for src_def in cfg['sources']:
        path = os.path.normpath(os.path.join(I18N, src_def['path']))
        if not os.path.exists(path):
            print('[WARN] 源文件不存在：%s' % path)
            continue
        ns = src_def['ns']
        is_internal = bool(src_def.get('internal'))
        rel = os.path.relpath(path, os.path.dirname(I18N))
        for text, line, kind in collect_file(path, src_def['kind'], patterns, max_len):
            e = entries.get(text)
            if e is None:
                entries[text] = {'order': order, 'ns': [], 'src': [], 'internal': {}}
                order += 1
                e = entries[text]
            loc = '%s:%d' % (rel, line)
            if loc not in e['src']:
                e['src'].append(loc)
            if ns not in e['ns']:
                e['ns'].append(ns)
            e['internal'][ns] = is_internal

    items = sorted(entries.items(), key=lambda kv: kv[1]['order'])
    strings = {}
    for text, e in items:
        rec = {'ns': e['ns'], 'src': e['src']}
        if all(e['internal'].get(ns) for ns in e['ns']):
            rec['internal'] = True
        if is_fragment(text):
            rec['frag'] = True
        strings[text] = rec

    data = {
        '_meta': {
            'sourceLang': cfg['sourceLang'],
            'generated': datetime.now().strftime('%Y-%m-%d %H:%M:%S'),
            'count': len(strings),
            'note': 'key = 中文原文；ns = 出现模块；src = 代码位置。由 tools/extract.py 生成，勿手改。'
        },
        'strings': strings
    }

    print('[EXTRACT] 词条数：%d' % len(strings))
    per_ns = {}
    for text, e in items:
        for ns in e['ns']:
            per_ns[ns] = per_ns.get(ns, 0) + 1
    for ns in sorted(per_ns):
        print('   %-8s %d' % (ns, per_ns[ns]))

    if args.dump:
        for text, e in items:
            print('  %-40s %s' % (text, ','.join(e['src'][:2])))

    if not args.dry_run:
        with io.open(OUT_PATH, 'w', encoding='utf-8') as fh:
            json.dump(data, fh, ensure_ascii=False, indent=2)
            fh.write('\n')
        print('[OK] 写入 %s' % OUT_PATH)


if __name__ == '__main__':
    main()
