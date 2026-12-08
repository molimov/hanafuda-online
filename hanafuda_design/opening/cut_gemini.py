"""Gemini で描いた絵（白い背景）を切り抜いて sprites_override/ に置く。空はそのまま PNG にする。
使い方: python3 cut_gemini.py   （numpy と Pillow が要る）
"""
import os
from collections import deque

import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(HERE, 'gemini')
OUT = os.path.join(HERE, 'sprites_override')


def cutout(path, out, white=0.90, pad=8):
    im = np.asarray(Image.open(path).convert('RGB'), dtype=np.float32) / 255
    h, w = im.shape[:2]
    lum = im.mean(2)
    sat = im.max(2) - im.min(2)
    bgish = (lum > white) & (sat < 0.10)
    # 外周からつながった白だけを背景にする（体の中の白い斑点は残す）
    bg = np.zeros((h, w), bool)
    q = deque([(y, x) for y in (0, h - 1) for x in range(w)] + [(y, x) for x in (0, w - 1) for y in range(h)])
    for y, x in q:
        bg[y, x] = bgish[y, x]
    q = deque([(y, x) for y, x in q if bgish[y, x]])
    while q:
        y, x = q.popleft()
        for ny, nx in ((y + 1, x), (y - 1, x), (y, x + 1), (y, x - 1)):
            if 0 <= ny < h and 0 <= nx < w and not bg[ny, nx] and bgish[ny, nx]:
                bg[ny, nx] = True
                q.append((ny, nx))
    # 縁をなめらかに: 背景との境目は白さに応じて半透明
    alpha = np.where(bg, 0.0, 1.0)
    edge = ~bg & (np.roll(bg, 1, 0) | np.roll(bg, -1, 0) | np.roll(bg, 1, 1) | np.roll(bg, -1, 1))
    alpha[edge] = np.clip((1 - lum[edge]) / (1 - white + 1e-3), 0.25, 1)
    # 白い縁の色を、内側の色で置き換える（にじみ防止）
    col = im.copy()
    col[edge] = col[edge] * 0.6
    ys, xs = np.nonzero(alpha > 0)
    y0, y1 = max(0, ys.min() - pad), min(h, ys.max() + pad)
    x0, x1 = max(0, xs.min() - pad), min(w, xs.max() + pad)
    rgba = np.dstack([col, alpha])[y0:y1, x0:x1]
    Image.fromarray((rgba * 255 + 0.5).astype(np.uint8)).save(out)
    print(os.path.basename(out), rgba.shape[1], 'x', rgba.shape[0])


if __name__ == '__main__':
    os.makedirs(OUT, exist_ok=True)
    for n in ('boar', 'deer', 'butterfly'):
        cutout(os.path.join(SRC, f'{n}.webp'), os.path.join(OUT, f'{n}.png'))
    Image.open(os.path.join(SRC, 'sky.webp')).convert('RGB').save(os.path.join(OUT, 'sky.png'))
    print('sky.png')
