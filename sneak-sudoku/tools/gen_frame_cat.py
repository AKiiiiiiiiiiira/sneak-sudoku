# -*- coding: utf-8 -*-
"""程序化生成「边框起司猫」像素网格（32×32），并渲染 PNG 预览便于迭代。

场景（用户定）：鼠标悬停在**正常主窗口**上时，猫出现在窗口边框上
（窗口靠屏幕右 → 猫在窗口左边框；靠左 → 在右边框，整体 scaleX(-1) 镜像）。
所以网格以「边框在网格左侧」为基准：两只爪子上下排列在**左下**，
趾尖朝左贴住 x=0（= 窗口边框线），猫头正脸朝前、两只耳朵完整。

绘制顺序有讲究：头 → 斑 → **耳朵最后画**（白耳 + 粉内耳压在斑上面，
否则起司斑会把左耳整个吞掉，看起来"少一只耳朵"）→ 眼鼻嘴 → 爪子 → 轮廓。

为什么程序化：手写 32 行字符极易错位，几何生成 + 逐行长度校验最稳。
调参数重跑即可，别手改字符网格。
输出：1) 打印 JS 用的字符网格   2) tools/.tmp_frame_preview.png（8× 放大）
需要 Pillow（本机用 C:/Users/AKira/AppData/Local/Programs/Python/Python311/python.exe 跑）。
"""
import math

N = 32                     # 网格边长（= 显示 px，1:1 整数缩放才锐利）
PAL_HEX = {
    'O': '#5a4a3a', 'W': '#f6f2e9', 'C': '#e3a548', 'E': '#2b2b30',
    'I': '#f2bb43', 'H': '#ffffff', 'P': '#d98d86', 'L': '#eda9a2', 'Q': '#e8a49e',
}


def point_in_tri(px, py, pts):
    """方向无关的三角形内判定：标准 edge-function 测试，
    只要求三个叉积同号（全正或全负均可），否则顶点绕向一反整个三角形就消失。"""
    (x1, y1), (x2, y2), (x3, y3) = pts

    def sign(ax, ay, bx, by, cx, cy):
        return (ax - cx) * (by - cy) - (bx - cx) * (ay - cy)
    d1 = sign(px, py, x1, y1, x2, y2)
    d2 = sign(px, py, x2, y2, x3, y3)
    d3 = sign(px, py, x3, y3, x1, y1)
    has_neg = (d1 < 0) or (d2 < 0) or (d3 < 0)
    has_pos = (d1 > 0) or (d2 > 0) or (d3 > 0)
    return not (has_neg and has_pos)


def in_rounded_rect(px, py, x0, y0, x1, y1, r):
    """圆角矩形判定（爪掌用：四角是圆的，才不像方块）。"""
    cx = min(max(px, x0 + r), x1 - r)
    cy = min(max(py, y0 + r), y1 - r)
    return math.hypot(px - cx, py - cy) <= r


def build(head_rx=11.6, head_ry=9.8, head_cy=12.8, head_cx=16.0,
          eye_dx=5.3, eye_y=13.6, eye_r=3.5, pupil_r=2.1):
    g = [['.'] * N for _ in range(N)]

    def tri(pts, col='W'):
        for y in range(int(min(p[1] for p in pts)), int(max(p[1] for p in pts)) + 1):
            for x in range(int(min(p[0] for p in pts)), int(max(p[0] for p in pts)) + 1):
                if point_in_tri(x + .5, y + .5, pts):
                    g[y][x] = col

    def disc(cx0, cy0, r, col, only=None):
        for y in range(N):
            for x in range(N):
                if only and g[y][x] not in only:
                    continue
                if (x + .5 - cx0) ** 2 + (y + .5 - cy0) ** 2 <= r * r:
                    g[y][x] = col

    # 1) 头（胖：近乎正圆，下巴不收窄）
    disc(head_cx, head_cy, 1.0, 'W')  # 占位（下面用椭圆统一画）
    for y in range(N):
        for x in range(N):
            if ((x + .5 - head_cx) / head_rx) ** 2 + ((y + .5 - head_cy) / head_ry) ** 2 <= 1.0:
                g[y][x] = 'W'

    # 2) 起司斑：头顶偏左一大块（名字由来，右侧留白 → 左右不对称）+ 左颊一块
    #    只画在 W 上；耳朵随后覆盖，不会被斑吞掉。
    for y in range(N):
        for x in range(N):
            if g[y][x] != 'W':
                continue
            if ((x + .5 - 13.0) / 7.2) ** 2 + ((y + .5 - 7.0) / 3.6) ** 2 <= 1.0:
                g[y][x] = 'C'
    for y in range(N):
        for x in range(N):
            if g[y][x] != 'W':
                continue
            if ((x + .5 - 7.6) / 3.2) ** 2 + ((y + .5 - 17.6) / 2.5) ** 2 <= 1.0:
                g[y][x] = 'C'

    # 3) 两只耳朵（在斑**之后**画，白耳 + 粉内耳清晰可见）
    #    底边压到 y=10.5（头顶弧线 y≈4~10），确保与头相交不留缝；
    #    底角内收（x=5.5/26.5），恰好落在头顶弧线内侧，不悬空。
    tri([(6.0, 2.5), (14.5, 10.5), (4.5, 10.5)])      # 左耳（短宽，不尖长）
    tri([(26.0, 2.5), (17.5, 10.5), (27.5, 10.5)])    # 右耳
    tri([(8.2, 4.8), (11.8, 9.0), (6.8, 9.0)], 'Q')   # 左耳内粉
    tri([(23.8, 4.8), (20.2, 9.0), (25.2, 9.0)], 'Q')  # 右耳内粉
    # 4) 眼睛：黄虹膜 + 黑瞳 + 左上高光
    for ex in (head_cx - eye_dx, head_cx + eye_dx):
        for y in range(N):
            for x in range(N):
                if g[y][x] not in ('W', 'C'):
                    continue
                d = math.hypot(x + .5 - ex, y + .5 - eye_y)
                if d <= eye_r:
                    g[y][x] = 'I'
                if d <= pupil_r:
                    g[y][x] = 'E'
        for y in range(N):
            for x in range(N):
                if g[y][x] in ('I', 'E') and \
                   math.hypot(x + .5 - (ex - 1.3), y + .5 - (eye_y - 1.4)) <= 1.05:
                    g[y][x] = 'H'

    # 5) 鼻子 / 嘴 / 腮红
    for x in (15, 16):
        g[18][x] = 'P'
    g[19][15] = 'O'
    g[19][16] = 'O'
    for (bx, by) in ((8.2, 19.2), (23.8, 19.2)):
        disc(bx, by, 1.35, 'L', only=('W',))

    # 6) 两只前爪：上下排列在左下、贴住 x=0（= 窗口边框线）。
    #    每只 = 圆角白掌 + 左缘 3 个粉趾尖（凸出于掌缘 → 明确的"趾"形，
    #    不再是两个方块）。画在头之后 → 爪子搭在下巴前，像扒着边框。
    for y0 in (23, 28):
        # 爪 = 掌（圆角矩形）+ 上缘 3 个圆凸趾（剪影自带波浪，扒边框的经典画法）
        for y in range(N):
            for x in range(N):
                if in_rounded_rect(x + .5, y + .5, 1.0, y0 + 1.4, 7.6, y0 + 3.8, 1.0):
                    g[y][x] = 'W'
        for (tx, ty) in ((2.0, y0 + 1.1), (4.0, y0 + 0.95), (6.0, y0 + 1.1)):
            disc(tx, ty, 0.9, 'W')
        # 掌心粉色肉垫
        disc(4.3, y0 + 2.6, 0.78, 'P')

    # 7) 轮廓：实心像素若四邻有空/越界 → 描边
    OUT = [row[:] for row in g]
    for y in range(N):
        for x in range(N):
            if OUT[y][x] == '.':
                continue
            for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                ny, nx = y + dy, x + dx
                if not (0 <= ny < N and 0 <= nx < N) or OUT[ny][nx] == '.':
                    OUT[y][x] = 'O'
                    break
    return OUT


if __name__ == '__main__':
    from PIL import Image
    g = build()
    rows = [''.join(r) for r in g]
    bad = [(i, len(r)) for i, r in enumerate(rows) if len(r) != N]
    print('rows:', len(rows), 'bad:', bad if bad else 'none')
    print('--- JS 网格 ---')
    for r in rows:
        print("  '" + r + "',")
    K = 8
    img = Image.new('RGB', (N * K, N * K), '#cfd3d8')
    for y in range(N):
        for x in range(N):
            c = PAL_HEX.get(g[y][x])
            if not c:
                continue
            rgb = tuple(int(c[i:i + 2], 16) for i in (1, 3, 5))
            for dy in range(K):
                for dx in range(K):
                    img.putpixel((x * K + dx, y * K + dy), rgb)
    img.save('tools/.tmp_frame_preview.png')
    print('preview -> tools/.tmp_frame_preview.png', img.size)
