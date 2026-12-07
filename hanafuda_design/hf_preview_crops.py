"""確認用: 48枚の切り出し結果を1枚の画像に並べて保存する。
blender -b -P hf_preview_crops.py -- <出力.png>
"""
import os
import sys

import bpy
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import hf_cells  # noqa: E402


def load_rgb(path):
    img = bpy.data.images.load(path)
    w, h = img.size
    px = np.array(img.pixels[:], dtype=np.float32).reshape(h, w, 4)[::-1, :, :3]  # 上を 0 行目に
    return img, px


out = sys.argv[sys.argv.index('--') + 1]
img1, rgb1 = load_rgb(os.path.join(HERE, 'hanafuda_sheet_1.jpg'))
img2, rgb2 = load_rgb(os.path.join(HERE, 'hanafuda_sheet_2.jpg'))
regions, c1, c2 = hf_cells.card_regions(rgb1, rgb2)
print('cells sheet1', len(c1), 'sheet2', len(c2))
for i, c in enumerate(c2):
    print('  s2 cell', i, c)

TW, TH = 150, int(150 / hf_cells.CARD_ASPECT)
cols, rows = 12, 4
sheet = np.zeros((rows * (TH + 10) + 10, cols * (TW + 10) + 10, 3), dtype=np.float32) + 0.07
for cid in range(48):
    s, (x0, y0, x1, y1) = regions[cid]
    src = rgb1 if s == 1 else rgb2
    ys = np.linspace(y0, y1 - 1, TH).astype(int)
    xs = np.linspace(x0, x1 - 1, TW).astype(int)
    tile = src[ys][:, xs]
    r, c = cid // 12, cid % 12
    oy, ox = 10 + r * (TH + 10), 10 + c * (TW + 10)
    sheet[oy:oy + TH, ox:ox + TW] = tile

h, w = sheet.shape[:2]
outimg = bpy.data.images.new('crops', w, h)
rgba = np.concatenate([sheet[::-1], np.ones((h, w, 1), dtype=np.float32)], axis=2)
outimg.pixels = rgba.ravel()
outimg.filepath_raw = out
outimg.file_format = 'PNG'
outimg.save()
print('saved', out)
