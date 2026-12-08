"""オープニング映像に使う「動物の切り絵」を元絵から切り抜く（背景を透明にした PNG）。

使い方（どちらでも動く）:
    python3 make_sprites.py                 # numpy と Pillow がある Python
    blender -b -P make_sprites.py           # Blender 同梱の Python（画像の読み書きは bpy）

出力: opening/sprites/*.png
Gemini などで描いた高解像度の絵に差し替えるときは、同じ名前の PNG（背景透明）を
opening/sprites_override/ に置くと、build_opening.py はそちらを優先して使う。
"""
import os
import sys
from collections import deque

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
DESIGN = os.path.dirname(HERE)
sys.path.insert(0, DESIGN)
import hf_cells  # noqa: E402

OUT = os.path.join(HERE, 'sprites')

# ---------------------------------------------------------------------------
# 画像の読み書き（Pillow があれば Pillow、なければ Blender）
# ---------------------------------------------------------------------------
try:
    from PIL import Image

    def load_rgb(path):
        return np.asarray(Image.open(path).convert('RGB'), dtype=np.float32) / 255.0

    def save_rgba(path, arr):
        Image.fromarray((np.clip(arr, 0, 1) * 255 + 0.5).astype(np.uint8)).save(path)
except ImportError:  # Blender の中
    import bpy

    def load_rgb(path):
        img = bpy.data.images.load(path, check_existing=True)
        w, h = img.size
        a = np.array(img.pixels[:], dtype=np.float32).reshape(h, w, 4)[::-1, :, :3]
        return a

    def save_rgba(path, arr):
        h, w = arr.shape[:2]
        img = bpy.data.images.new(os.path.basename(path), w, h, alpha=True)
        img.pixels[:] = np.clip(arr[::-1], 0, 1).astype(np.float32).ravel()
        img.filepath_raw = path
        img.file_format = 'PNG'
        img.save()


def rgb_to_hsv(rgb):
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    mx = rgb.max(-1)
    mn = rgb.min(-1)
    d = mx - mn
    h = np.zeros_like(mx)
    m = d > 1e-6
    rc = np.where(m, (mx - r) / np.where(m, d, 1), 0)
    gc = np.where(m, (mx - g) / np.where(m, d, 1), 0)
    bc = np.where(m, (mx - b) / np.where(m, d, 1), 0)
    h = np.where(r == mx, bc - gc, np.where(g == mx, 2.0 + rc - bc, 4.0 + gc - rc))
    h = np.where(m, (h / 6.0) % 1.0, 0) * 360.0
    s = np.where(mx > 1e-6, d / np.where(mx > 1e-6, mx, 1), 0)
    return h, s, mx


# ---------------------------------------------------------------------------
# 二値画像の小さな道具（scipy なしで動くように）
# ---------------------------------------------------------------------------
def shift_or(m, r=1):
    """近傍のどれかが True なら True（端は折り返さない）"""
    h, w = m.shape
    pad = np.pad(m, r, constant_values=False)
    out = m.copy()
    for dy in range(-r, r + 1):
        for dx in range(-r, r + 1):
            if dx or dy:
                out |= pad[r + dy:r + dy + h, r + dx:r + dx + w]
    return out


def dilate(m, r=1):
    return shift_or(m, r)


def erode(m, r=1):
    return ~shift_or(~m, r)


def component(m, seed):
    """seed（y, x）を含む 4 近傍の連結成分"""
    h, w = m.shape
    out = np.zeros_like(m)
    sy, sx = seed
    if not m[sy, sx]:
        # 近くの前景を探す
        ys, xs = np.nonzero(m)
        k = np.argmin((ys - sy) ** 2 + (xs - sx) ** 2)
        sy, sx = ys[k], xs[k]
    q = deque([(sy, sx)])
    out[sy, sx] = True
    while q:
        y, x = q.popleft()
        for ny, nx in ((y + 1, x), (y - 1, x), (y, x + 1), (y, x - 1)):
            if 0 <= ny < h and 0 <= nx < w and m[ny, nx] and not out[ny, nx]:
                out[ny, nx] = True
                q.append((ny, nx))
    return out


def fill_holes(m):
    """外周につながっていない背景（穴）を埋める"""
    bg = ~m
    pad = np.pad(bg, 1, constant_values=True)
    outside = component(pad, (0, 0))[1:-1, 1:-1]
    return m | (bg & ~outside)


def bleed(rgb, mask, n=6):
    """透明部分の色を、近くの絵の色で埋める（縁に白いにじみが出ないように）"""
    rgb = rgb.copy()
    known = mask.copy()
    for _ in range(n):
        acc = np.zeros_like(rgb)
        cnt = np.zeros(mask.shape, np.float32)
        for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            k = np.roll(np.roll(known, dy, 0), dx, 1)
            c = np.roll(np.roll(rgb, dy, 0), dx, 1)
            acc += c * k[..., None]
            cnt += k
        new = (~known) & (cnt > 0)
        rgb[new] = acc[new] / cnt[new][:, None]
        known |= new
    return rgb


def soften(m):
    a = m.astype(np.float32)
    k = np.zeros_like(a)
    for dy in (-1, 0, 1):
        for dx in (-1, 0, 1):
            k += np.roll(np.roll(a, dy, 0), dx, 1)
    return np.minimum(a, k / 9.0) * 0.5 + a * 0.5


# ---------------------------------------------------------------------------
# 切り抜き
# ---------------------------------------------------------------------------
def cut(rgb, box, seeds, exclude=(), open_r=1, extra=None):
    """box: (x0, y0, x1, y1) 札のマス内の範囲。seeds: 残す部分の点 [(x, y)]（マス内の座標）。
    exclude: [(色相の下限, 上限, 彩度の下限, 明るさの下限)] に当てはまる色は背景とみなす。"""
    x0, y0, x1, y1 = box
    img = rgb[y0:y1, x0:x1]
    h, s, v = rgb_to_hsv(img)
    paper = (s < 0.16) & (v > 0.72)
    bgmask = paper.copy()
    rows = np.arange(img.shape[0])[:, None] / img.shape[0]
    for ex in exclude:
        lo, hi, smin, vmin = ex[:4]
        below = ex[4] if len(ex) > 4 else 0.0  # 5 つ目: 範囲の下から何割だけに効かせるか（足元の地面など）
        bgmask |= (h >= lo) & (h <= hi) & (s >= smin) & (v >= vmin) & (rows >= below)
    fg = ~bgmask
    if extra is not None:
        fg &= extra(h, s, v)
    fg = dilate(erode(fg, open_r), open_r) if open_r else fg
    keep = np.zeros_like(fg)
    for sx, sy in seeds:
        keep |= component(fg, (sy - y0, sx - x0))
    keep = fill_holes(keep)
    keep = dilate(keep, 1) & ~(paper & ~fill_holes(erode(keep, 2)))
    ys, xs = np.nonzero(keep)
    pad = 3
    cy0, cy1 = max(0, ys.min() - pad), min(keep.shape[0], ys.max() + pad + 1)
    cx0, cx1 = max(0, xs.min() - pad), min(keep.shape[1], xs.max() + pad + 1)
    keep = keep[cy0:cy1, cx0:cx1]
    col = bleed(img[cy0:cy1, cx0:cx1], keep)
    alpha = soften(keep)
    return np.dstack([col, alpha])


# 札ID: 牡丹に蝶 20 / 萩に猪 24 / 芒に雁 29 / 紅葉に鹿 36 / 桐に鳳凰 44（松に鶴は白い鶴が紙と同じ色で切り抜けない）
SPRITES = {
    # 名前: (札ID, 範囲, 残す点, 背景とみなす色)
    'boar': (24, (110, 150, 440, 336), [(250, 230)],
             [(55, 200, 0.05, 0.3), (250, 345, 0.12, 0.3)]),
    'deer': (36, (120, 70, 345, 335), [(220, 230), (185, 140)],
             [(38, 75, 0.25, 0.62), (0, 22, 0.55, 0.45), (75, 200, 0.12, 0.2), (32, 75, 0.38, 0.78, 0.72)]),
    'butterfly': (20, (60, 0, 215, 125), [(140, 60)], [(80, 200, 0.2, 0.2)]),
    'goose1': (29, (90, 10, 250, 140), [(170, 90)], [(40, 70, 0.25, 0.6)]),
    'goose2': (29, (240, 0, 420, 110), [(300, 50)], [(40, 70, 0.25, 0.6)]),
    'goose3': (29, (240, 90, 440, 240), [(320, 170)], [(40, 70, 0.25, 0.6)]),
    'phoenix': (44, (0, 0, 306, 300), [(150, 120)], [(80, 170, 0.3, 0.2)]),
}


def cells():
    r1 = load_rgb(os.path.join(DESIGN, 'hanafuda_sheet_1.jpg'))
    r2 = load_rgb(os.path.join(DESIGN, 'hanafuda_sheet_2.jpg'))
    c1 = hf_cells.detect_cells(r1)
    c2 = hf_cells.detect_cells(r2)
    out = {}
    for i, c in enumerate(c1[:24]):
        out[i] = (r1, c)
    for k, idx in enumerate(hf_cells.SHEET2_ORDER):
        out[24 + k] = (r2, c2[idx])
    return out


def value_noise(h, w, cells, rng):
    g = rng.random((cells + 1, cells + 1))
    ys = np.linspace(0, cells, h, endpoint=False)
    xs = np.linspace(0, cells, w, endpoint=False)
    y0, x0 = ys.astype(int), xs.astype(int)
    fy, fx = ys - y0, xs - x0
    fy, fx = fy * fy * (3 - 2 * fy), fx * fx * (3 - 2 * fx)
    a = g[y0][:, x0]; b = g[y0][:, x0 + 1]; c = g[y0 + 1][:, x0]; d = g[y0 + 1][:, x0 + 1]
    top = a + (b - a) * fx[None, :]
    bot = c + (d - c) * fx[None, :]
    return top + (bot - top) * fy[:, None]


def make_dust(path, size=256, seed=3):
    """土煙のひとかたまり: もこもこした輪郭の、土色の雲（中心ほど濃い）"""
    rng = np.random.default_rng(seed)
    n = sum(value_noise(size, size, 2 ** k, rng) * 0.55 ** k for k in range(1, 6))
    n = (n - n.min()) / (n.max() - n.min())
    yy, xx = np.mgrid[0:size, 0:size] / (size - 1) * 2 - 1
    r = np.sqrt(xx ** 2 + (yy * 1.15) ** 2)
    a = np.clip((1.0 - r) * 1.6 + (n - 0.5) * 1.4, 0, 1) ** 1.6
    shade = 0.55 + 0.45 * n
    col = np.dstack([0.62 * shade, 0.47 * shade, 0.34 * shade])
    save_rgba(path, np.dstack([col, a]))


def main(only=None):
    os.makedirs(OUT, exist_ok=True)
    if not only or 'dust' in only:
        make_dust(os.path.join(OUT, 'dust.png'))
        print('dust', flush=True)
    cs = cells()
    for name, (cid, box, seeds, exclude) in SPRITES.items():
        if only and name not in only:
            continue
        sheet, (cx0, cy0, cx1, cy1) = cs[cid]
        cell = sheet[cy0:cy1, cx0:cx1]
        bx0, by0, bx1, by1 = box
        box = (bx0, by0, min(bx1, cell.shape[1]), min(by1, cell.shape[0]))
        rgba = cut(cell, box, seeds, exclude)
        path = os.path.join(OUT, f'{name}.png')
        save_rgba(path, rgba)
        print(f'{name}: {rgba.shape[1]}x{rgba.shape[0]} -> {path}', flush=True)


if __name__ == '__main__':
    argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else sys.argv[1:]
    main(set(argv) or None)
