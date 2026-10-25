#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
sync.py —— 中文源 与 各语言包 对账，产出待翻译清单（outbox）

用法：
    python i18n/tools/sync.py                  # 全部语言：打印对账表 + 写 outbox
    python i18n/tools/sync.py --lang en-US     # 只看一种
    python i18n/tools/sync.py --no-outbox      # 只出报告，不动 outbox

判定口径（key 就是中文原文，所以 diff 天然准确）：
    missing   源里有、语言包里没有            -> 进 outbox，等翻译
    obsolete  语言包里有、源里已经删掉        -> 报告里列出，apply 时会清掉
    locked    命中锁定规则（游戏名等）        -> 自动写原文，不进 outbox
    internal  源里标了 internal 的错误串      -> 不参与翻译

产物：
    i18n/state/report.json        对账明细
    i18n/outbox/<lang>.json       待翻译清单（填 t 字段，再跑 apply.py）
"""

import argparse
import io
import json
import os
from datetime import datetime

HERE = os.path.dirname(os.path.abspath(__file__))
I18N = os.path.dirname(HERE)
CFG = os.path.join(I18N, 'config.json')
SRC = os.path.join(I18N, 'source', 'zh-CN.json')
LOCALE_DIR = os.path.join(I18N, 'locale')
OUTBOX_DIR = os.path.join(I18N, 'outbox')
STATE_DIR = os.path.join(I18N, 'state')


def read_json(p, default=None):
    if not os.path.exists(p):
        return default
    with io.open(p, encoding='utf-8') as fh:
        return json.load(fh)


def is_locked(text, cfg):
    """锁定项：整条原样输出，不翻译。"""
    if text in cfg.get('lockedExact', []):
        return True
    return False


def locked_substrings(text, cfg):
    """原文里必须原样保留的片段（如游戏名），翻译时不能动。"""
    return [s for s in cfg.get('lockedContains', []) if s in text]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--lang', default=None)
    ap.add_argument('--no-outbox', action='store_true')
    args = ap.parse_args()

    cfg = read_json(CFG, {})
    src = read_json(SRC, {'strings': {}})
    strings = src.get('strings', {})
    src_gen = src.get('_meta', {}).get('generated', '?')

    langs = [args.lang] if args.lang else cfg.get('targetLangs', [])

    translatable = {k: v for k, v in strings.items() if not v.get('internal')}
    locked_keys = cfg.get('lockedExact', [])

    report = {
        'generated': datetime.now().strftime('%Y-%m-%d %H:%M:%S'),
        'sourceGenerated': src_gen,
        'sourceTotal': len(strings),
        'translatable': len(translatable),
        'internal': len(strings) - len(translatable),
        'langs': {}
    }

    for lang in langs:
        loc_path = os.path.join(LOCALE_DIR, '%s.json' % lang)
        loc = read_json(loc_path, {})
        have = loc.get('strings', {})

        missing, obsolete, ok, locked_auto = [], [], 0, []
        for k in locked_keys:
            if have.get(k) != k:
                locked_auto.append(k)
        for k, v in translatable.items():
            if is_locked(k, cfg):
                continue
            if k in have and have[k]:
                ok += 1
            else:
                missing.append(k)
        for k in have:
            if k not in strings and k not in locked_keys:
                obsolete.append(k)

        report['langs'][lang] = {
            'translated': ok,
            'missing': len(missing),
            'obsolete': len(obsolete),
            'locked': len(locked_keys),
            'coverage': '%.1f%%' % (100.0 * ok / max(1, len(translatable))),
            'missingKeys': missing,
            'obsoleteKeys': obsolete
        }

        print('[%s] 已翻 %d / %d（%.1f%%）  缺 %d  废弃 %d'
              % (lang, ok, len(translatable), 100.0 * ok / max(1, len(translatable)),
                 len(missing), len(obsolete)))

        if not args.no_outbox:
            out = {
                '_meta': {
                    'lang': lang,
                    'generated': datetime.now().strftime('%Y-%m-%d %H:%M:%S'),
                    'howto': '把每条的 t 填成译文（留空表示跳过），然后跑 tools/apply.py --lang %s' % lang,
                    'keepVerbatim': cfg.get('lockedContains', [])
                },
                'items': {}
            }
            for k in missing:
                v = translatable[k]
                out['items'][k] = {
                    't': '',
                    'frag': bool(v.get('frag')),
                    'keep': locked_substrings(k, cfg),
                    'src': v.get('src', [])
                }
            p = os.path.join(OUTBOX_DIR, '%s.json' % lang)
            with io.open(p, 'w', encoding='utf-8') as fh:
                json.dump(out, fh, ensure_ascii=False, indent=2)
                fh.write('\n')
            print('   outbox -> %s（%d 条待翻）' % (p, len(missing)))

    os.makedirs(STATE_DIR, exist_ok=True)
    with io.open(os.path.join(STATE_DIR, 'report.json'), 'w', encoding='utf-8') as fh:
        json.dump(report, fh, ensure_ascii=False, indent=2)
        fh.write('\n')
    print('[OK] 报告 -> %s' % os.path.join(STATE_DIR, 'report.json'))


if __name__ == '__main__':
    main()
