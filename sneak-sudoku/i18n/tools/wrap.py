#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
wrap.py —— 把源码里的中文字符串字面量自动包上 `tr()`

配套 extract.py 使用：extract 负责「找出有哪些中文文案」，
wrap 负责「把它们接到运行时翻译函数上」。两者合起来，
新增中文文案时不用手工到处加 t()。

用法：
    python i18n/tools/wrap.py                 # 改写 ../ui/index.template.html
    python i18n/tools/wrap.py --dry-run       # 只报告，不写文件
    python i18n/tools/wrap.py --lang-only     # 只报告「没被包住」的漏网之鱼

## 设计要点

1. **只动 JS 区**（<script> … </script> 之间）。HTML 区的静态文案由运行时
   DOM walker 翻译，不需要包裹，也不该包裹（模板里保留中文更好读）。

2. **逐字符扫描而非正则替换**。必须能分辨：
     - `//` 与 `/* */` 注释里的中文     → 跳过
     - 模板字面量 `` `…${x}…` ``        → 跳过（整体是一个字符串，无法按 key 查表）
     - 对象键 `{ '中文': v }` / `case '中文':` → 跳过（包了会变成计算属性名）
     - 三元 `cond ? '中文' : '英文'`    → **要**包（形似对象键但不是）
     - 已经包过的 `tr('中文')`           → 跳过（幂等）

3. **幂等**：重复执行不会变成 `tr(tr('中文'))`。

4. 模板字面量里的中文会被**报告**出来（--dry-run 可见），
   这些需要人手工改写成 `tr('…') + x + tr('…')` 的拼接形式。
"""

import argparse
import glob
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))          # sneak-sudoku/
DEFAULT_SOURCE = os.path.join(ROOT, 'i18n', 'source', 'zh-CN.json')
DEFAULT_TARGET = os.path.join(ROOT, 'ui', 'index.template.html')
# 模板里的猫代码已拆到 ui/parts/cat.js（见 ui/parts/README.md）；CSS 部件没有文案，不用管。
DEFAULT_TARGETS = [DEFAULT_TARGET] + sorted(glob.glob(os.path.join(ROOT, 'ui', 'parts', '*.js')))

# 语言名等「不需要翻译」的白名单：包上 tr() 会让语言选择器跟着界面语言变，
# 而语言选择器按惯例应始终显示该语言的**本名**。
FN = 'tr'          # 前端翻译函数名

DEFAULT_SKIP = [
    '简体中文', '繁體中文', '日本語', '한국어',
    'English', 'Español', 'Français', 'Deutsch', 'Русский',
]


def load_keys(path):
    with open(path, encoding='utf-8') as fh:
        data = json.load(fh)
    strings = data.get('strings', data)
    out = set()
    for k, v in strings.items():
        if v.get('internal'):
            continue
        out.add(k)
    return out


def find_script_region(src):
    """返回 (start, end) 字符下标：第一个 <script> 之后到配对 </script> 之前。"""
    a = src.find('<script>')
    if a < 0:
        return None
    a = src.find('>', a) + 1
    b = src.find('</script>', a)
    if b < 0:
        return None
    return (a, b)


def last_nonspace(buf):
    """buf 里最后一个非空白字符（buf 是已输出内容的列表）。"""
    for i in range(len(buf) - 1, -1, -1):
        s = buf[i]
        for j in range(len(s) - 1, -1, -1):
            if not s[j].isspace():
                return s[j]
    return ''


def prev_word(buf):
    """已输出内容末尾紧邻的标识符（用于识别 `case`）。"""
    tail = ''.join(buf)[-32:]
    i = len(tail)
    while i > 0 and (tail[i - 1].isalnum() or tail[i - 1] in '_$'):
        i -= 1
    return tail[i:]


def next_nonspace(src, i):
    n = len(src)
    while i < n and src[i].isspace():
        i += 1
    return src[i] if i < n else ''


def is_object_key(buf, src, close_idx):
    """`'中文' :` 前面紧跟 `{` 或 `,` —— 判为对象键/case 值，不包。"""
    prev = last_nonspace(buf)
    if prev not in '{,':
        return False
    return next_nonspace(src, close_idx + 1) == ':'


def match_key(content, keys):
    """命中哪个 key。

    extract.py 收录词条时会 trim 掉首尾空白（`'用了 '` → `用了`），
    所以源码里的字面量常比 key 多一圈空格。这里两级匹配：
    先整串，再 trim 后。运行时 tr() 同样做两级查找并补回空白
    （见 index.template.html 里的 t() 实现），两边必须一致。
    """
    if content in keys:
        return content
    stripped = content.strip()
    if stripped and stripped in keys:
        return stripped
    return None


def wrap_region(code, keys, skip):
    """在 JS 代码里把命中 key 的字符串字面量包成 t('…')。"""
    out = []
    stats = {'wrapped': 0, 'skipped_tmpl': 0, 'skipped_key': 0}
    tmpl_hits = []
    i, n = 0, len(code)
    state = None                       # None | 'line' | 'block' | 'tmpl'

    while i < n:
        c = code[i]

        # ---- 注释状态：原样透传 ----
        if state == 'line':
            out.append(c)
            if c == '\n':
                state = None
            i += 1
            continue
        if state == 'block':
            out.append(c)
            if c == '/' and code[i - 1:i] == '*':
                state = None
            i += 1
            continue

        # ---- 进入注释 ----
        if c == '/' and code[i + 1:i + 2] == '/':
            state = 'line'
            out.append(c)
            i += 1
            continue
        if c == '/' and code[i + 1:i + 2] == '*':
            state = 'block'
            out.append(c)
            i += 1
            continue

        # ---- 模板字面量：整体跳过 ----
        if c == '`':
            j, depth = i + 1, 0
            while j < n:
                if code[j] == '\\':
                    j += 2
                    continue
                if code[j] == '$' and code[j + 1:j + 2] == '{':
                    depth += 1
                    j += 2
                    continue
                if code[j] == '}' and depth:
                    depth -= 1
                    j += 1
                    continue
                if code[j] == '`' and not depth:
                    break
                j += 1
            chunk = code[i:min(j + 1, n)]
            out.append(chunk)
            stats['skipped_tmpl'] += 1
            for k in keys:
                if k in chunk:
                    tmpl_hits.append(k)
            i = min(j + 1, n)
            continue

        # ---- 普通字符串 ----
        if c in '"\'':
            q = c
            j = i + 1
            buf = []
            while j < n:
                if code[j] == '\\':
                    buf.append(code[j:j + 2])
                    j += 2
                    continue
                if code[j] == q or code[j] == '\n':
                    break
                buf.append(code[j])
                j += 1
            content = ''.join(buf)
            if j < n and code[j] == q:
                literal = code[i:j + 1]
                already = ''.join(out).endswith(FN + '(')
                hit = match_key(content, keys)
                if (hit is not None and content not in skip
                        and not already
                        and prev_word(out) != 'case'
                        and not is_object_key(out, code, j)):
                    out.append(FN + '(' + literal + ')')
                    stats['wrapped'] += 1
                else:
                    out.append(literal)
                    if hit is not None and content not in skip:
                        stats['skipped_key'] += 1
                i = j + 1
                continue

        out.append(c)
        i += 1

    return ''.join(out), stats, tmpl_hits


def main():
    ap = argparse.ArgumentParser(description='给源码里的中文字符串包上 tr()')
    ap.add_argument('--source', default=DEFAULT_SOURCE, help='中文真源 zh-CN.json')
    ap.add_argument('--target', dest='targets', nargs='+', default=DEFAULT_TARGETS,
                    help='要改写的源文件，可多个（默认：模板 + ui/parts/*.js）')
    ap.add_argument('--dry-run', action='store_true', help='只报告不写文件')
    ap.add_argument('--skip', default=None,
                    help='额外跳过的关键字，逗号分隔（语言本名等）')
    args = ap.parse_args()

    keys = load_keys(args.source)
    skip = set(DEFAULT_SKIP)
    if args.skip:
        skip |= {s for s in args.skip.split(',') if s}

    rc = 0
    for t in args.targets:
        rc |= wrap_target(t, keys, skip, args)
    return rc


def wrap_target(target, keys, skip, args):
    """处理一个文件。.html 只动 <script> 区；ui/parts/*.js 整个文件都是 JS 区。"""
    with open(target, encoding='utf-8') as fh:
        src = fh.read()

    region = (0, len(src)) if target.endswith('.js') else find_script_region(src)
    if not region:
        sys.exit('在 %s 里找不到 <script> 区块' % target)
    a, b = region

    new_code, stats, tmpl_hits = wrap_region(src[a:b], keys, skip)
    new_src = src[:a] + new_code + src[b:]

    print('源文件：%s' % target)
    print('词条数：%d（来自 %s）' % (len(keys), os.path.basename(args.source)))
    print('  包裹 %s()     ：%d 处' % (FN, stats['wrapped']))
    print('  跳过（对象键）：%d 处' % stats['skipped_key'])
    print('  模板字面量    ：%d 个' % stats['skipped_tmpl'])
    if tmpl_hits:
        print('\n⚠ 模板字面量里出现的中文（需手工改写，wrap.py 不会动）：')
        for k in sorted(set(tmpl_hits)):
            print('   · %s' % k)

    if args.dry_run:
        print('\n[dry-run] 未写入文件。')
        return 0

    if new_src == src:
        print('\n无变化。')
        return 0

    with open(target, 'w', encoding='utf-8', newline='\n') as fh:
        fh.write(new_src)
    print('\n已写入 %s' % target)
    return 0


if __name__ == '__main__':
    sys.exit(main())
