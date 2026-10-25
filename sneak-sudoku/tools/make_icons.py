#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""零依赖生成应用图标: 手写 PNG (zlib) + ICO 容器。

图案: 16x16 像素起司猫头像 —— 与 ui/index.template.html 的 CAT_BASE **同源**:
直接从模板解析网格与 :root 的 --cat-* 调色板, 以后改猫只需重跑本脚本。
产出 src-tauri/icons/{icon.ico, icon.png, 32x32.png, 128x128.png}。

设计说明: 透明底 + 整数倍 NEAREST 放大, 保持像素锐利;
网格先裁掉全透明边框再缩放, 让猫头占满画布。
"""
import os
import re
import struct
import sys
import zlib

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TPL = os.path.join(ROOT, "ui", "index.template.html")


def load_cat():
    """从 index.template.html 解析 CAT_BASE 网格与 :root 的 --cat-* 颜色。

    :root 块在文件最前面, 所以对每个变量取**第一次**出现即是默认主题值
    (后面的深色主题覆盖不用管 —— 图标永远用经典配色)。
    """
    # 猫的代码已拆到 ui/parts/cat.js，先把 include 展开再解析
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    from build_index import resolve_includes
    with open(TPL, encoding="utf-8") as f:
        html = resolve_includes(f.read(), os.path.dirname(TPL))
    rows = re.findall(r"'([^']*)'",
                      re.search(r"var CAT_BASE = \[(.*?)\];", html, re.S).group(1))
    pal_vars = re.findall(r"(\w): '(--cat-\w+)'",
                          re.search(r"var CAT_PAL = \{(.*?)\};", html, re.S).group(1))
    pal = {}
    for ch, var in pal_vars:
        m = re.search(re.escape(var) + r"\s*:\s*(#[0-9a-fA-F]{6})", html)
        if m:
            hexv = m.group(1)
            pal[ch] = tuple(int(hexv[i:i + 2], 16) for i in (1, 3, 5)) + (255,)
    return rows, pal


def bbox(rows):
    """裁掉全透明行/列, 返回 (rows, w, h)。"""
    cols = [x for x in range(len(rows[0]))
            if any(r[x] != "." for r in rows)]
    rws = [y for y in range(len(rows))
           if any(c != "." for c in rows[y])]
    x0, x1 = cols[0], cols[-1] + 1
    y0, y1 = rws[0], rws[-1] + 1
    return [r[x0:x1] for r in rows[y0:y1]], x1 - x0, y1 - y0


def render(size, rows, pal):
    """整数倍放大 + 居中。size 必须能容纳 w*scale (scale = size // w)。"""
    w, h = len(rows[0]), len(rows)
    scale = max(1, size // max(w, h))
    dw, dh = w * scale, h * scale
    ox, oy = (size - dw) // 2, (size - dh) // 2
    px = [(0, 0, 0, 0)] * (size * size)
    for gy in range(h):
        for gx in range(w):
            col = pal.get(rows[gy][gx])
            if not col:
                continue
            for yy in range(gy * scale + oy, (gy + 1) * scale + oy):
                for xx in range(gx * scale + ox, (gx + 1) * scale + ox):
                    px[yy * size + xx] = col
    return px


def png_from_px(size, px):
    raw = bytearray()
    for y in range(size):
        raw.append(0)                      # filter type 0
        for x in range(size):
            raw.extend(px[y * size + x])
    ihdr = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)

    def chunk(tag, data):
        return (struct.pack(">I", len(data)) + tag + data
                + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF))

    return (b"\x89PNG\r\n\x1a\n"
            + chunk(b"IHDR", ihdr)
            + chunk(b"IDAT", zlib.compress(bytes(raw), 9))
            + chunk(b"IEND", b""))


def make_png(size, rows, pal):
    return png_from_px(size, render(size, rows, pal))


def make_ico(sizes, rows, pal):
    images = [(s, make_png(s, rows, pal)) for s in sizes]
    head = struct.pack("<HHH", 0, 1, len(images))
    offset = 6 + 16 * len(images)
    dirs, blobs = b"", b""
    for s, data in images:
        dirs += struct.pack("<BBBBHHII", s if s < 256 else 0, s if s < 256 else 0,
                            0, 0, 1, 32, len(data), offset)
        blobs += data
        offset += len(data)
    return head + dirs + blobs


def main():
    rows, pal = load_cat()
    rows, w, h = bbox(rows)
    print("cat grid %dx%d, palette %d colors" % (w, h, len(pal)))

    out = os.path.join(ROOT, "src-tauri", "icons")
    os.makedirs(out, exist_ok=True)

    # ICO 里只放 16 的整数倍尺寸 (14px 网格只能整数放大, 非整数会糊)
    sizes = [s for s in (16, 32, 48, 64, 128, 256) if s >= w]
    ico = make_ico(sizes, rows, pal)
    with open(os.path.join(out, "icon.ico"), "wb") as f:
        f.write(ico)
    for name, s in (("icon.png", 256), ("32x32.png", 32), ("128x128.png", 128),
                    ("Square30x30Logo.png", 128), ("Square44x44Logo.png", 128),
                    ("Square150x150Logo.png", 128), ("Square310x310Logo.png", 128)):
        with open(os.path.join(out, name), "wb") as f:
            f.write(make_png(s, rows, pal))
    print("icons ->", out, "ico %.1f KB (sizes %s)" % (len(ico) / 1024.0, sizes))


if __name__ == "__main__":
    main()
