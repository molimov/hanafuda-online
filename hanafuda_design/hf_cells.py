"""スプライトシートから札ごとの絵の範囲を求める（Blender 同梱の numpy を使う）。

シートは黒い溝で区切られているが、2枚目は列幅がまちまちで 4 行目だけ 7 マスある。
そこで「6列×4行」と決め打ちせず、黒い溝を実際に探してマスを切り出す。
各マスは横長（約 1.2:1）なので、札の比率（幅 0.032 : 高さ 0.054）に合わせて
高さいっぱいで横を切り詰める（歪ませない）。どこを残すかは FOCUS で札ごとに調整する。
"""
import numpy as np

CARD_ASPECT = 0.032 / 0.054  # 幅 / 高さ

# 2枚目（7〜12月）のマス（読み順の番号）→ 札ID 24〜47 の対応。
# 4 行目は 7 マスあり 1 枚余るので、最後の白い花のマス（24 番）は使わない。
SHEET2_ORDER = [0, 1, 2, 3, 4, 5,
                6, 7, 8, 9, 10, 11,
                12, 13, 14, 15, 16, 17,
                18, 19, 21, 20, 22, 23]

# 札ID → 切り出し位置（-1 = 左端寄せ、0 = 中央、+1 = 右端寄せ）。絵の主役が入るよう調整。
FOCUS = {
    0: -0.4,   # 松に鶴: 鶴が左寄り
    1: 0.6,    # 松に赤短: 短冊が右
    5: 0.8,    # 梅に赤短
    9: 0.45,   # 桜に赤短（みよしの）
    12: 0.6,   # 藤に不如帰: 鳥と月が右
    13: 0.5,   # 藤に短冊
    16: 0.4,   # 菖蒲に八橋
    17: 0.7,   # 菖蒲に短冊
    20: -0.3,  # 牡丹に蝶: 蝶が左上
    21: 0.35,  # 牡丹に青短
    24: -0.1,  # 萩に猪
    28: 0.35,  # 芒に月
    29: 0.3,   # 芒に雁
    37: 0.4,   # 紅葉に青短
    40: -0.2,  # 柳に小野道風: 蛙が左
    41: 0.5,   # 柳に燕
    42: -0.6,  # 柳に短冊
    43: 0.2,   # 柳に雷
}


def _runs(mask, min_len):
    """True が続く区間 [(start, end), ...]（end は含まない）"""
    out = []
    start = None
    for i, v in enumerate(mask):
        if v and start is None:
            start = i
        elif not v and start is not None:
            if i - start >= min_len:
                out.append((start, i))
            start = None
    if start is not None and len(mask) - start >= min_len:
        out.append((start, len(mask)))
    return out


def detect_cells(rgb, dark=0.12, frac=0.97, min_cell=60, inset=6):
    """rgb: (高さ, 幅, 3) の 0〜1 配列（上が 0 行目）。読み順のマス [(x0, y0, x1, y1)] を返す。"""
    gray = rgb.mean(axis=2)
    is_dark = gray < dark
    # 横の溝: 行のほぼ全部が黒い行
    row_gutter = is_dark.mean(axis=1) > frac
    bands = _runs(~row_gutter, min_cell)
    cells = []
    for y0, y1 in bands:
        band = is_dark[y0:y1]
        col_gutter = band.mean(axis=0) > frac
        for x0, x1 in _runs(~col_gutter, min_cell // 2):
            cells.append((x0 + inset, y0 + inset, x1 - inset, y1 - inset))
    return cells


def crop_for(cell, focus=0.0):
    """マスを札の比率に切り詰めた範囲 (x0, y0, x1, y1)。focus で残す位置を左右に動かす。"""
    x0, y0, x1, y1 = cell
    w, h = x1 - x0, y1 - y0
    if w / h > CARD_ASPECT:
        cw = h * CARD_ASPECT
        slack = w - cw
        cx0 = x0 + slack * (0.5 + 0.5 * max(-1.0, min(1.0, focus)))
        return (cx0, y0, cx0 + cw, y1)
    ch = w / CARD_ASPECT
    slack = h - ch
    cy0 = y0 + slack * (0.5 - 0.5 * max(-1.0, min(1.0, focus)))
    return (x0, cy0, x1, cy0 + ch)


def card_regions(rgb1, rgb2):
    """札ID 0〜47 → (シート番号 1/2, 切り出し範囲)。座標は画像の左上原点のピクセル。"""
    c1 = detect_cells(rgb1)
    c2 = detect_cells(rgb2)
    if len(c1) != 24:
        raise ValueError(f'1枚目のマスが24個ではありません: {len(c1)}')
    if len(c2) < 24:
        raise ValueError(f'2枚目のマスが足りません: {len(c2)}')
    regions = {}
    for i in range(24):
        regions[i] = (1, crop_for(c1[i], FOCUS.get(i, 0.0)))
    for k, ci in enumerate(SHEET2_ORDER):
        cid = 24 + k
        regions[cid] = (2, crop_for(c2[ci], FOCUS.get(cid, 0.0)))
    return regions, c1, c2
