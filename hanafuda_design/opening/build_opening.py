"""オープニング映像「畳の上の合戦」を組み立てる（絵コンテは SHOTS.md）。

使い方:
  blender -b -P build_opening.py                                   # opening.blend を作る
  blender -b -P build_opening.py -- --stills out/ --frames 30,90    # 確認用の静止画（半分の大きさ）
  blender -b -P build_opening.py -- --format portrait --stills out/ # 縦長で
  blender -b -P build_opening.py -- --frames-out out/land/          # 全フレームを PNG で（横）
  blender -b -P build_opening.py -- --format portrait --frames-out out/port/

できた PNG 連番は encode.sh で mp4 / webm にする。
"""
import math
import os
import random
import sys

import bpy
from mathutils import Euler, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
DESIGN = os.path.dirname(HERE)
for p in (HERE, DESIGN):
    if p not in sys.path:
        sys.path.insert(0, p)
import build_hanafuda_3d as hf  # noqa: E402

FPS = 30
FRAMES = 300
SHOTS = [(1, 'S1'), (76, 'S2'), (166, 'S3'), (231, 'S4')]
FONT = os.path.join(HERE, 'fonts', 'ShipporiMinchoB1-ExtraBold.ttf')
SPRITES = os.path.join(HERE, 'sprites')
OVERRIDE = os.path.join(HERE, 'sprites_override')

ARGV = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
PORTRAIT = '--format' in ARGV and ARGV[ARGV.index('--format') + 1] == 'portrait'

KIN = (1.0, 0.70, 0.30)
SHU = (0.75, 0.10, 0.04)


def arg(name, default=None):
    return ARGV[ARGV.index(name) + 1] if name in ARGV else default


def sprite_path(name):
    o = os.path.join(OVERRIDE, name + '.png')
    return o if os.path.exists(o) else os.path.join(SPRITES, name + '.png')


def col(name):
    return hf.collection(name)


def mat_nodes(name):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    B = hf.NodeBuilder(m.node_tree)
    B.N.clear()
    return m, B


def lin_keys(obj, path, pairs, index=-1):
    """直線で動くキー（前後も同じ速さで続く）"""
    for f, v in pairs:
        hf.key(obj, path, f, v, index=index, interp='LINEAR')
    for fc in hf.fcurves_of(obj):
        if fc.data_path == path:
            fc.extrapolation = 'LINEAR'


def driver(obj, path, index, expr):
    d = obj.driver_add(path, index).driver
    d.type = 'SCRIPTED'
    d.expression = expr
    return d


# ---------------------------------------------------------------------------
# 畳（手続き的に: い草の細い筋・経糸の段・縁・畳の継ぎ目）
# ---------------------------------------------------------------------------
MAT_W, MAT_L = 0.88, 1.76     # 畳一枚（m）
HERI_W = 0.032                # 縁の幅


def tatami_material():
    m, B = mat_nodes('OP_Tatami')
    out = B.node('ShaderNodeOutputMaterial')
    bsdf = B.node('ShaderNodeBsdfPrincipled')
    tc = B.node('ShaderNodeTexCoord')
    sep = B.node('ShaderNodeSeparateXYZ')
    B.link(tc.outputs['Object'], sep.inputs[0])
    X, Y = sep.outputs[0], sep.outputs[1]

    # 畳の中での位置（x: 幅方向 0..W、y: 長さ方向 0..L）
    lx = B.math('WRAP', B.math('ADD', X, MAT_W / 2), None)
    lx.node.inputs[1].default_value = MAT_W
    lx.node.inputs[2].default_value = 0.0
    ly = B.math('WRAP', Y, None)
    ly.node.inputs[1].default_value = MAT_L
    ly.node.inputs[2].default_value = 0.0
    # 縁: 長辺の両端 HERI_W
    dx = B.math('MINIMUM', lx, B.math('SUBTRACT', MAT_W, lx))
    heri = B.math('LESS_THAN', dx, HERI_W)
    dy = B.math('MINIMUM', ly, B.math('SUBTRACT', MAT_L, ly))
    seam = B.math('LESS_THAN', dy, 0.0016)

    # い草の筋（幅方向に並ぶ細い線。1.8mm ごと）
    stalk_w = B.node('ShaderNodeTexWave', wave_type='BANDS', bands_direction='Y')
    stalk_w.inputs['Scale'].default_value = 1.0 / 0.0018 / 6.28 * 6.28
    vec = B.node('ShaderNodeCombineXYZ')
    B.link(X, vec.inputs[0])
    B.link(Y, vec.inputs[1])
    mp = B.node('ShaderNodeMapping')
    mp.inputs['Scale'].default_value = (1.0, 1.0 / 0.0018 / 1.0, 1.0)
    B.link(vec.outputs[0], mp.inputs['Vector'])
    stalk_noise = B.node('ShaderNodeTexNoise')
    stalk_noise.inputs['Scale'].default_value = 1.0
    stalk_noise.inputs['Detail'].default_value = 2
    stalk_noise.inputs['Distortion'].default_value = 0.4
    # y 方向にだけ細かい（1 本ごとに色が違う）、x 方向にはゆっくり変わる
    mp2 = B.node('ShaderNodeMapping')
    mp2.inputs['Scale'].default_value = (6.0, 1.0 / 0.0018, 1.0)
    B.link(vec.outputs[0], mp2.inputs['Vector'])
    B.link(mp2.outputs['Vector'], stalk_noise.inputs['Vector'])
    # 筋の溝: fract(y / 1.8mm) の端
    fy = B.math('FRACT', B.math('DIVIDE', Y, 0.0018))
    groove = B.math('POWER', B.math('ABSOLUTE', B.math('SUBTRACT', B.math('MULTIPLY', fy, 2.0), 1.0)), 6.0)
    # 経糸の段（長さ方向に走る線。1.5cm ごと）
    fx = B.math('FRACT', B.math('DIVIDE', X, 0.015))
    warp = B.math('POWER', B.math('ABSOLUTE', B.math('SUBTRACT', B.math('MULTIPLY', fx, 2.0), 1.0)), 18.0)
    # 古さのむら
    age = B.node('ShaderNodeTexNoise')
    age.inputs['Scale'].default_value = 3.0
    age.inputs['Detail'].default_value = 6

    c = B.ramp(stalk_noise.outputs['Fac'], [(0.3, (0.27, 0.27, 0.11)), (0.7, (0.42, 0.40, 0.19))])
    tone = B.node('ShaderNodeMix', data_type='RGBA', blend_type='MULTIPLY')
    hf._sock(tone, 'Factor', 'VALUE').default_value = 0.35
    B.link(c.outputs['Color'], hf._sock(tone, 'A', 'RGBA'))
    B.link(B.ramp(age.outputs['Fac'], [(0.35, (0.75, 0.8, 0.62)), (0.65, (1.0, 0.95, 0.85))]).outputs['Color'], hf._sock(tone, 'B', 'RGBA'))
    shade = B.math('SUBTRACT', 1.0, B.math('ADD', B.math('MULTIPLY', groove, 0.32), B.math('MULTIPLY', warp, 0.10)))
    straw = B.node('ShaderNodeMix', data_type='RGBA', blend_type='MULTIPLY')
    B.link(shade, hf._sock(straw, 'Factor', 'VALUE'))
    B.link(hf._sock(tone, 'Result', 'RGBA', out=True), hf._sock(straw, 'A', 'RGBA'))
    hf._sock(straw, 'B', 'RGBA').default_value = (0.0, 0.0, 0.0, 1)
    # Factor が 1 で黒に掛け算 = 黒。shade が小さいほど暗くしたいので 1-shade を使う
    B.link(B.math('SUBTRACT', 1.0, shade), hf._sock(straw, 'Factor', 'VALUE'))

    # 縁: 藍に金の細い紋（小さな菱）
    heri_pat = B.node('ShaderNodeTexWave', wave_type='BANDS', bands_direction='DIAGONAL')
    heri_pat.inputs['Scale'].default_value = 180
    B.link(tc.outputs['Object'], heri_pat.inputs['Vector'])
    heri_gold = B.ramp(heri_pat.outputs['Fac'], [(0.86, 0.0), (0.9, 1.0)], 'CONSTANT').outputs['Color']
    heri_col = B.node('ShaderNodeMix', data_type='RGBA', blend_type='MIX')
    B.link(heri_gold, hf._sock(heri_col, 'Factor', 'VALUE'))
    hf._sock(heri_col, 'A', 'RGBA').default_value = (0.010, 0.012, 0.030, 1)
    hf._sock(heri_col, 'B', 'RGBA').default_value = (0.55, 0.38, 0.12, 1)

    base = B.node('ShaderNodeMix', data_type='RGBA', blend_type='MIX')
    B.link(heri, hf._sock(base, 'Factor', 'VALUE'))
    B.link(hf._sock(straw, 'Result', 'RGBA', out=True), hf._sock(base, 'A', 'RGBA'))
    B.link(hf._sock(heri_col, 'Result', 'RGBA', out=True), hf._sock(base, 'B', 'RGBA'))
    base2 = B.node('ShaderNodeMix', data_type='RGBA', blend_type='MIX')
    B.link(seam, hf._sock(base2, 'Factor', 'VALUE'))
    B.link(hf._sock(base, 'Result', 'RGBA', out=True), hf._sock(base2, 'A', 'RGBA'))
    hf._sock(base2, 'B', 'RGBA').default_value = (0.01, 0.008, 0.005, 1)
    B.link(hf._sock(base2, 'Result', 'RGBA', out=True), bsdf.inputs['Base Color'])

    # い草のつや（筋に沿った異方性の代わりに、やや低い粗さ）と凹凸
    bsdf.inputs['Roughness'].default_value = 0.62
    bsdf.inputs['Specular IOR Level'].default_value = 0.18
    height = B.math('ADD', B.math('MULTIPLY', groove, -1.0), B.math('MULTIPLY', warp, -0.6))
    height = B.math('ADD', height, B.math('MULTIPLY', heri, 0.8))
    bump = B.node('ShaderNodeBump')
    bump.inputs['Strength'].default_value = 0.6
    bump.inputs['Distance'].default_value = 0.0004
    B.link(height, bump.inputs['Height'])
    B.link(bump.outputs['Normal'], bsdf.inputs['Normal'])
    B.link(bsdf.outputs['BSDF'], out.inputs['Surface'])
    return m


def build_floor():
    c = col('OP_World')
    me = bpy.data.meshes.new('OP_Floor')
    s = 40.0
    me.from_pydata([(-s, -s, 0), (s, -s, 0), (s, s, 0), (-s, s, 0)], [], [(0, 1, 2, 3)])
    me.materials.append(tatami_material())
    ob = bpy.data.objects.new('OP_Floor', me)
    c.objects.link(ob)
    return ob


# ---------------------------------------------------------------------------
# 空（夕焼け・金箔のすやり霞・低い太陽）と遠くの山
# ---------------------------------------------------------------------------
SKY_Y, SKY_Z0, SKY_Z1, SKY_W = 16.0, -1.2, 13.0, 70.0


def sky_material():
    m, B = mat_nodes('OP_Sky')
    out = B.node('ShaderNodeOutputMaterial')
    emis = B.node('ShaderNodeEmission')
    tc = B.node('ShaderNodeTexCoord')
    override = os.path.join(OVERRIDE, 'sky.png')
    if os.path.exists(override):
        tex = B.node('ShaderNodeTexImage', image=bpy.data.images.load(override, check_existing=True), extension='EXTEND')
        B.link(tc.outputs['UV'], tex.inputs['Vector'])
        B.link(tex.outputs['Color'], emis.inputs['Color'])
        emis.inputs['Strength'].default_value = 1.0
        B.link(emis.outputs['Emission'], out.inputs['Surface'])
        return m
    sep = B.node('ShaderNodeSeparateXYZ')
    B.link(tc.outputs['Generated'], sep.inputs[0])
    u, v = sep.outputs[0], sep.outputs[2]  # 板は XZ 面に立っているので縦は Z
    # 地平線は v ≈ -SKY_Z0 / 高さ
    hz = -SKY_Z0 / (SKY_Z1 - SKY_Z0)
    grad = B.ramp(v, [(hz - 0.02, (1.4, 0.60, 0.16)), (hz + 0.03, (1.2, 0.40, 0.08)), (hz + 0.12, (0.85, 0.10, 0.03)),
                      (hz + 0.28, (0.30, 0.025, 0.02)), (hz + 0.5, (0.035, 0.018, 0.045)), (1.0, (0.004, 0.006, 0.022))])
    sky = grad.outputs['Color']
    aspect = SKY_W / (SKY_Z1 - SKY_Z0)

    # 低い太陽（大きく、地平線に半分沈みかける）
    du = B.math('MULTIPLY', B.math('SUBTRACT', u, 0.56), aspect)
    dv = B.math('SUBTRACT', v, hz + 0.11)
    dist = B.math('SQRT', B.math('ADD', B.math('MULTIPLY', du, du), B.math('MULTIPLY', dv, dv)))
    disc = B.ramp(dist, [(0.085, 1.0), (0.09, 0.0)]).outputs['Color']
    halo = B.ramp(dist, [(0.08, 0.9), (0.5, 0.0)], 'EASE').outputs['Color']

    # 金箔のすやり霞: 横に長く伸ばしたノイズを、くっきりした帯に
    vec = B.node('ShaderNodeCombineXYZ')
    B.link(B.math('MULTIPLY', u, aspect * 0.55), vec.inputs[0])
    B.link(B.math('MULTIPLY', v, 9.0), vec.inputs[1])
    n = B.node('ShaderNodeTexNoise')
    n.inputs['Scale'].default_value = 1.0
    n.inputs['Detail'].default_value = 1.5
    n.inputs['Roughness'].default_value = 0.3
    B.link(vec.outputs[0], n.inputs['Vector'])
    band = B.ramp(n.outputs['Fac'], [(0.58, 0.0), (0.592, 1.0)]).outputs['Color']
    zone = B.ramp(v, [(hz + 0.04, 0.0), (hz + 0.08, 1.0), (hz + 0.42, 1.0), (hz + 0.55, 0.0)]).outputs['Color']
    band = B.math('MULTIPLY', band, zone)
    # 金箔の四角い継ぎ目（ごく淡く）
    brick = B.node('ShaderNodeTexBrick')
    brick.inputs['Scale'].default_value = 1.0
    bvec = B.node('ShaderNodeCombineXYZ')
    B.link(B.math('MULTIPLY', u, aspect * 5.0), bvec.inputs[0])
    B.link(B.math('MULTIPLY', v, 5.0), bvec.inputs[1])
    B.link(bvec.outputs[0], brick.inputs['Vector'])
    brick.inputs['Mortar Size'].default_value = 0.006
    brick.inputs['Color1'].default_value = (0.62, 0.32, 0.055, 1)
    brick.inputs['Color2'].default_value = (0.52, 0.26, 0.04, 1)
    brick.inputs['Mortar'].default_value = (0.46, 0.22, 0.035, 1)
    gold = brick.outputs['Color']

    mix1 = B.node('ShaderNodeMix', data_type='RGBA', blend_type='ADD')
    B.link(B.math('MULTIPLY', halo, 0.6), hf._sock(mix1, 'Factor', 'VALUE'))
    B.link(sky, hf._sock(mix1, 'A', 'RGBA'))
    hf._sock(mix1, 'B', 'RGBA').default_value = (1.0, 0.55, 0.2, 1)
    mix2 = B.node('ShaderNodeMix', data_type='RGBA', blend_type='MIX')
    B.link(disc, hf._sock(mix2, 'Factor', 'VALUE'))
    B.link(hf._sock(mix1, 'Result', 'RGBA', out=True), hf._sock(mix2, 'A', 'RGBA'))
    hf._sock(mix2, 'B', 'RGBA').default_value = (4.0, 2.1, 0.55, 1)
    mix3 = B.node('ShaderNodeMix', data_type='RGBA', blend_type='MIX')
    B.link(B.math('MULTIPLY', band, 0.92), hf._sock(mix3, 'Factor', 'VALUE'))
    B.link(hf._sock(mix2, 'Result', 'RGBA', out=True), hf._sock(mix3, 'A', 'RGBA'))
    B.link(gold, hf._sock(mix3, 'B', 'RGBA'))
    B.link(hf._sock(mix3, 'Result', 'RGBA', out=True), emis.inputs['Color'])
    emis.inputs['Strength'].default_value = 1.0
    B.link(emis.outputs['Emission'], out.inputs['Surface'])
    return m


def build_sky():
    c = col('OP_World')
    me = bpy.data.meshes.new('OP_Sky')
    w, z0, z1 = SKY_W / 2, SKY_Z0, SKY_Z1
    override = os.path.join(OVERRIDE, 'sky.png')
    if os.path.exists(override):
        # 描いた空の絵は縦横比を保って貼る（下端が地平線）。縦長の画面でも上まで届く高さに
        img = bpy.data.images.load(override, check_existing=True)
        iw, ih = img.size
        z0, z1 = -1.6, 26.0
        img_h = 19.0  # 絵の高さ（m）。横は 28m ほどになり、広角の場面 1 でも左右が切れない
        w = img_h * iw / ih / 2
        top_v = (z1 - z0) / img_h  # 絵より上は、上端の藍をそのまま伸ばす（縦長の画面用）
    me.from_pydata([(-w, SKY_Y, z0), (w, SKY_Y, z0), (w, SKY_Y, z1), (-w, SKY_Y, z1)], [], [(0, 1, 2, 3)])
    uv = me.uv_layers.new()
    tv = top_v if os.path.exists(override) else 1.0
    for li, (u, v) in enumerate([(0, 0), (1, 0), (1, tv), (0, tv)]):
        uv.data[li].uv = (u, v)
    me.materials.append(sky_material())
    ob = bpy.data.objects.new('OP_Sky', me)
    ob.visible_shadow = False
    c.objects.link(ob)
    # 遠くの山（芒に月の山を思わせる、なだらかな重なり）
    for k, (y, h, colr, seed) in enumerate([(13.0, 0.75, (0.06, 0.025, 0.04), 3), (10.5, 0.45, (0.018, 0.012, 0.025), 7)]):
        rng = random.Random(seed)
        ph = [rng.uniform(0, 6.28) for _ in range(3)]
        verts, faces = [], []
        n = 160
        for i in range(n + 1):
            x = -SKY_W / 2 + SKY_W * i / n
            z = h * (0.55 + 0.25 * math.sin(x * 0.22 + ph[0]) + 0.15 * math.sin(x * 0.61 + ph[1]) + 0.07 * math.sin(x * 1.7 + ph[2]))
            verts += [(x, y, -0.5), (x, y, z)]
            if i:
                a = 2 * i
                faces.append((a - 2, a, a + 1, a - 1))
        me = bpy.data.meshes.new(f'OP_Hills{k}')
        me.from_pydata(verts, [], faces)
        me.materials.append(hf.simple_material(f'OP_HillMat{k}', colr, rough=1.0))
        ob = bpy.data.objects.new(f'OP_Hills{k}', me)
        c.objects.link(ob)


# ---------------------------------------------------------------------------
# 光
# ---------------------------------------------------------------------------
def build_lights():
    c = col('OP_World')

    def sun(name, rot, energy, color, angle):
        ld = bpy.data.lights.new(name, 'SUN')
        ld.energy = energy
        ld.color = color
        ld.angle = math.radians(angle)
        ob = bpy.data.objects.new(name, ld)
        ob.rotation_euler = Euler([math.radians(a) for a in rot])
        c.objects.link(ob)
        return ob
    # 逆光の夕日（奥 +Y から手前へ、低い角度）: 土煙と札の縁が金色に光る
    sun('OP_SunBack', (-80, 0, -48), 2.4, (1.0, 0.50, 0.20), 1.5)
    # 手前からの弱い光（札の絵が読めるように）
    sun('OP_SunFront', (55, 0, -20), 0.9, (0.70, 0.78, 1.0), 6)
    world = bpy.data.worlds.new('OP_World')
    world.use_nodes = True
    bg = world.node_tree.nodes['Background']
    bg.inputs['Color'].default_value = (0.03, 0.03, 0.06, 1)
    bg.inputs['Strength'].default_value = 1.0
    bpy.context.scene.world = world


# ---------------------------------------------------------------------------
# 土煙と大気（体積）
# ---------------------------------------------------------------------------
def build_dust():
    c = col('OP_World')
    m, B = mat_nodes('OP_Dust')
    out = B.node('ShaderNodeOutputMaterial')
    vol = B.node('ShaderNodeVolumePrincipled')
    tc = B.node('ShaderNodeTexCoord')
    # 風: 土煙は群れと一緒に左へ流れる（時間で座標をずらす）
    mp = B.node('ShaderNodeMapping')
    B.link(tc.outputs['Object'], mp.inputs['Vector'])
    loc_drv = mp.inputs['Location'].driver_add('default_value', 0).driver
    loc_drv.expression = 'frame * 0.006'
    n = B.node('ShaderNodeTexNoise')
    n.inputs['Scale'].default_value = 6.0
    n.inputs['Detail'].default_value = 6
    n.inputs['Roughness'].default_value = 0.62
    B.link(mp.outputs['Vector'], n.inputs['Vector'])
    sep = B.node('ShaderNodeSeparateXYZ')
    B.link(tc.outputs['Object'], sep.inputs[0])
    z, y = sep.outputs[2], sep.outputs[1]
    # 低いところほど濃い（高さ 0〜9cm）、群れの帯（y 0.1〜2.6）で濃い
    hfall = B.math('EXPONENT', B.math('MULTIPLY', z, -70.0))
    lane = B.ramp(y, [(0.3, 0.0), (0.55, 1.0), (3.0, 1.0), (3.8, 0.0)]).outputs['Color']
    puffs = B.ramp(n.outputs['Fac'], [(0.42, 0.0), (0.72, 1.0)]).outputs['Color']
    dust = B.math('MULTIPLY', B.math('MULTIPLY', hfall, lane), puffs)
    # 遠くの霞（遠いほど少し）
    haze = B.math('MULTIPLY', B.math('EXPONENT', B.math('MULTIPLY', z, -1.2)), 0.004)
    dens = B.math('ADD', B.math('MULTIPLY', dust, 16.0), haze)
    B.link(dens, vol.inputs['Density'])
    vol.inputs['Color'].default_value = (0.55, 0.36, 0.22, 1)
    vol.inputs['Anisotropy'].default_value = 0.35
    B.link(vol.outputs['Volume'], out.inputs['Volume'])
    me = bpy.data.meshes.new('OP_DustBox')
    import bmesh
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bm.to_mesh(me)
    bm.free()
    me.materials.append(m)
    ob = bpy.data.objects.new('OP_Dust', me)
    # 箱の中心と大きさ（オブジェクト座標 = ワールド座標になるよう、スケールではなく頂点で）
    for v in me.vertices:
        v.co.x *= 30.0
        v.co.y = (v.co.y + 0.5) * 12.0 - 0.6
        v.co.z = (v.co.z + 0.5) * 3.0
    ob.visible_shadow = False
    c.objects.link(ob)


# ---------------------------------------------------------------------------
# 切り絵（猪・鹿・蝶・雁・鳳凰）
# ---------------------------------------------------------------------------
_SPRITE_MESH = {}


def sprite_mesh(name, height, anchor='bottom', glow=0.0, fade=False):
    """絵の比率どおりの板（XZ 面、-Y 向き）。anchor='bottom' は足元が原点。"""
    key = (name, height, anchor, glow, fade)
    if key in _SPRITE_MESH:
        return _SPRITE_MESH[key]
    img = bpy.data.images.load(sprite_path(name), check_existing=True)
    w, h = img.size
    W = height * w / h
    z0 = 0.0 if anchor == 'bottom' else -height / 2
    me = bpy.data.meshes.new(f'OP_Spr_{name}')
    me.from_pydata([(-W / 2, 0, z0), (W / 2, 0, z0), (W / 2, 0, z0 + height), (-W / 2, 0, z0 + height)], [], [(0, 1, 2, 3)])
    uv = me.uv_layers.new()
    for li, (u, v) in zip(range(4), [(0, 0), (1, 0), (1, 1), (0, 1)]):
        uv.data[li].uv = (u, v)
    m, B = mat_nodes(f'OP_SprMat_{name}_{glow}_{fade}')
    out = B.node('ShaderNodeOutputMaterial')
    bsdf = B.node('ShaderNodeBsdfPrincipled')
    tex = B.node('ShaderNodeTexImage', image=img, interpolation='Cubic', extension='CLIP')
    B.link(tex.outputs['Color'], bsdf.inputs['Base Color'])
    if fade:  # 土煙: オブジェクトごとの濃さ op_a を掛ける
        at = B.node('ShaderNodeAttribute', attribute_type='OBJECT', attribute_name='op_a')
        B.link(B.math('MULTIPLY', tex.outputs['Alpha'], at.outputs['Fac']), bsdf.inputs['Alpha'])
    else:
        B.link(tex.outputs['Alpha'], bsdf.inputs['Alpha'])
    bsdf.inputs['Roughness'].default_value = 0.8
    # 絵として読めるよう、半分は自ら光らせる（逆光で真っ黒にならないように）
    B.link(tex.outputs['Color'], bsdf.inputs['Emission Color'])
    bsdf.inputs['Emission Strength'].default_value = 0.45 + glow
    B.link(bsdf.outputs['BSDF'], out.inputs['Surface'])
    m.surface_render_method = 'DITHERED'
    if hasattr(m, 'use_backface_culling_shadow'):
        m.use_backface_culling_shadow = False
    me.materials.append(m)
    _SPRITE_MESH[key] = me
    return me


def sprite(name, height, loc, c, anchor='bottom', glow=0.0, mirror=False, fade=False):
    ob = bpy.data.objects.new(f'OP_{name}', sprite_mesh(name, height, anchor, glow, fade))
    ob.location = loc
    if mirror:
        ob.scale.x = -1
    c.objects.link(ob)
    return ob


def build_herd():
    """猪と鹿の大群。左（-X）へ駆ける。上下に跳ね、体を前後に揺らす。"""
    c = col('OP_Herd')
    rng = random.Random(7)
    n = 0
    for kind, count, hgt, speed, hop, freq, pitch in [('boar', 80, 0.048, (0.34, 0.46), 0.006, 0.95, 0.10),
                                                       ('deer', 50, 0.075, (0.38, 0.52), 0.018, 0.62, 0.22)]:
        for i in range(count):
            # 奥行き: 手前の帯（カメラのすぐ前を横切る）と奥の大群
            y = rng.uniform(0.32, 0.7) if i % 3 == 0 else rng.uniform(0.7, 3.2)
            x0 = rng.uniform(-1.0, 4.6 + y * 0.6)
            v = rng.uniform(*speed)
            ob = sprite(kind, hgt * rng.uniform(0.85, 1.15), (x0, y, 0), c)
            ob.name = f'OP_{kind}_{i:02d}'
            ph = rng.uniform(0, 6.28)
            driver(ob, 'location', 0, f'{x0:.4f} - {v:.4f} * frame / {FPS}')
            driver(ob, 'location', 2, f'abs(sin(frame * {freq:.3f} + {ph:.3f})) * {hop:.4f}')
            driver(ob, 'rotation_euler', 1, f'sin(frame * {freq:.3f} + {ph + 0.9:.3f}) * {pitch:.3f}')
            # 土煙: 足元から蹴り上げたかたまりが、その場に残って広がりながら消える（4 つを時間をずらして繰り返す）
            life = 0.9  # 秒
            for k in range(4):
                d = sprite('dust', hgt * 1.9, (x0, y + 0.004, 0), c, fade=True)
                d.name = f'OP_dust_{kind}_{i:02d}_{k}'
                d['op_a'] = 0.0
                pk = (k / 4 + rng.random() * 0.1) % 1.0
                age = f'(frame / {FPS * life:.2f} + {pk:.3f} - floor(frame / {FPS * life:.2f} + {pk:.3f}))'
                # 出たときの位置に残る: 今の動物の位置 + 速さ × 経過時間、少し後ろ（右）へ
                driver(d, 'location', 0, f'{x0:.4f} - {v:.4f} * frame / {FPS} + {v * life:.4f} * {age} + {hgt * 0.5:.4f}')
                driver(d, 'location', 2, f'{age} * {hgt * 0.35:.4f}')
                driver(d, 'scale', 0, f'0.35 + 1.5 * {age}')
                driver(d, 'scale', 2, f'0.3 + 1.1 * {age}')
                driver(d, '["op_a"]', -1, f'min(1, {age} * 8) * (1 - {age}) * 1.0')
            n += 1
    print(f'[op] herd {n}', flush=True)


def build_flyers():
    c = col('OP_Sky_Flyers')
    rng = random.Random(11)
    # 蝶: 空に群れ、ひらひらと右上へ流れる。羽ばたきは横幅の伸び縮みで
    for i in range(90):
        y = rng.uniform(0.3, 4.0)
        x0 = rng.uniform(-2.2, 2.2) * (0.4 + y * 0.5)
        z0 = rng.uniform(0.04, 0.35) * (0.5 + y * 0.45)
        ob = sprite('butterfly', 0.022 * rng.uniform(0.8, 1.3), (x0, y, z0), c, anchor='center', mirror=rng.random() < 0.5)
        ob.name = f'OP_butterfly_{i:02d}'
        ph = rng.uniform(0, 6.28)
        vx, vz = rng.uniform(0.03, 0.09), rng.uniform(0.004, 0.02)
        driver(ob, 'location', 0, f'{x0:.3f} + {vx:.3f} * frame / {FPS} + sin(frame * 0.05 + {ph:.2f}) * 0.03')
        driver(ob, 'location', 2, f'{z0:.3f} + {vz:.3f} * frame / {FPS} + sin(frame * 0.11 + {ph:.2f}) * 0.012')
        sx = -1 if ob.scale.x < 0 else 1
        driver(ob, 'scale', 0, f'{sx} * (0.2 + 0.8 * abs(cos(frame * {rng.uniform(0.7, 1.0):.2f} + {ph:.2f})))')
        driver(ob, 'rotation_euler', 1, f'sin(frame * 0.07 + {ph:.2f}) * 0.35')
    # 雁: 空の高いところを、隊列を組んで左へ渡る
    for i in range(15):
        name = ('goose1', 'goose2', 'goose3')[i % 3]
        x0 = 2.6 + (i % 5) * 0.35 + (i // 5) * 0.2
        y = 4.5 + (i // 5) * 0.6
        z0 = 1.0 + (i % 5) * 0.07 + (i // 5) * 0.12
        ob = sprite(name, 0.12, (x0, y, z0), c, anchor='center')
        ob.name = f'OP_goose_{i:02d}'
        driver(ob, 'location', 0, f'{x0:.3f} - 0.33 * frame / {FPS}')
        driver(ob, 'scale', 2, f'0.75 + 0.25 * sin(frame * 0.3 + {i * 0.7:.2f})')


# ---------------------------------------------------------------------------
# 火花（速さの向きに伸びた光の筋。着地や衝突で飛び散る）
# ---------------------------------------------------------------------------
def spark_group():
    ng = bpy.data.node_groups.get('OP_Sparks')
    if ng:
        return ng
    ng = hf.burst_node_group().copy()
    ng.name = 'OP_Sparks'
    # 回転を「速さの向き」に向ける: 速度 = v * e^(-Dt) + (0, 0, g t)
    N, L = ng.nodes, ng.links
    iop = next(n for n in N if n.bl_idname == 'GeometryNodeInstanceOnPoints')
    setp = next(n for n in N if n.bl_idname == 'GeometryNodeSetPosition')
    # 位置の前後 1/60 秒の差から向きを出す（式を作り直さずに済む）
    pos_in = setp.inputs['Position'].links[0].from_socket
    st = next(n for n in N if n.bl_idname == 'GeometryNodeInputSceneTime')
    # 少し前の時刻の位置を同じ式で出すのは大変なので、近似として「中心から外向き＋重力」で向ける
    sub = N.new('ShaderNodeVectorMath')
    sub.operation = 'NORMALIZE'
    L.new(pos_in, sub.inputs[0])
    align = N.new('FunctionNodeAlignRotationToVector')
    align.axis = 'X'
    L.new(sub.outputs['Vector'], align.inputs['Vector'])
    for l in list(iop.inputs['Rotation'].links):
        L.remove(l)
    L.new(align.outputs['Rotation'], iop.inputs['Rotation'])
    return ng


def spark_source():
    ob = bpy.data.objects.get('OP_Src_Spark')
    if ob:
        return ob
    s = 0.001
    verts = [(-2.6 * s, 0, 0), (0, 0.22 * s, 0), (1.4 * s, 0, 0), (0, -0.22 * s, 0),
             (0, 0, 0.22 * s), (0, 0, -0.22 * s)]
    faces = [(0, 1, 2, 3), (0, 4, 2, 5)]
    me = bpy.data.meshes.new('OP_Src_Spark')
    me.from_pydata(verts, [], faces)
    me.materials.append(hf.simple_material('OP_Spark', (1.0, 0.6, 0.2), emit=12.0, emit_color=(1.0, 0.45, 0.12)))
    ob = bpy.data.objects.new('OP_Src_Spark', me)
    ob.location = (0, 0, -5)
    col('Hanafuda_FX_Source').objects.link(ob)
    return ob


def sparks(name, loc, frame, count=160, speed=0.6, up=0.45, lifetime=0.9, size=1.0, seed=0):
    ob = hf.make_burst(name, loc, spark_source(), frame, col('Hanafuda_FX'), count=count, speed=speed, up=up,
                       gravity=-1.6, drag=2.2, lifetime=lifetime * 0.65, size=size, spin=0.0, seed=seed, floor=-0.01)
    # 火花用の向きの付いたグループに差し替える（Object Info とキーの値は複製元から引き継ぐ）
    base = ob.modifiers[0].node_group
    g = spark_group().copy()
    g.name = f'OP_Sparks_{name}'
    oi = next(n for n in g.nodes if n.bl_idname == 'GeometryNodeObjectInfo')
    for l in list(oi.inputs['Object'].links):
        g.links.remove(l)
    oi.inputs['Object'].default_value = spark_source()
    for item in g.interface.items_tree:
        if item.item_type == 'SOCKET' and item.in_out == 'INPUT':
            src = next((i for i in base.interface.items_tree if i.item_type == 'SOCKET' and i.in_out == 'INPUT' and i.name == item.name), None)
            if src is not None and hasattr(src, 'default_value') and item.name not in ('Instance',):
                item.default_value = src.default_value
    ob.modifiers[0].node_group = g
    return ob


# ---------------------------------------------------------------------------
# 札
# ---------------------------------------------------------------------------
CARD_NAMES = {d[2]: i for i, d in enumerate(hf.DEFS)}


def slam(cards, cid, frame, target, tag, cam, big=False, spin=220.0, sparks_n=180):
    """札を叩きつける（既存の play_card_animation）＋火花。戻り値は着地フレーム。"""
    ob = hf.field_copy(cards[cid], f'OP_Card_{tag}')
    bpy.context.scene.camera = cam
    fl = hf.play_card_animation(ob, frame - hf.FALL_FRAMES, target=target, spin_deg=spin)
    rng = random.Random(tag)
    sparks(f'OP_Spk_{tag}', (target[0], target[1], 0.001), fl, count=sparks_n * (2 if big else 1), speed=0.55 if big else 0.4,
           up=0.42 if big else 0.3, lifetime=1.0, size=1.2 if big else 0.9, seed=rng.randint(0, 9999))
    if big:
        hf.camera_shake(cam, fl, amp=0.006, frames=14)
    return fl


def fly_card(cards, cid, tag, path, rot_path):
    """札を空中で動かす（衝突用）。path/rot_path: [(frame, (x,y,z))]"""
    ob = hf.field_copy(cards[cid], f'OP_Fly_{tag}')
    for f, p in path:
        hf.key(ob, 'location', f, Vector(p), interp='LINEAR')
    for f, r in rot_path:
        hf.key(ob, 'rotation_euler', f, Euler([math.radians(a) for a in r]), interp='LINEAR')
    return ob


CARD_IMG = os.path.join(DESIGN, '..', 'img', 'cards')


def card_face_material(cid):
    """サイトと同じ札の絵（img/cards/NN.webp、伝統色・赤枠）を表に貼る。光札の発光（hf_glow）とタネの縁の光（hf_rim）も残す。"""
    img = bpy.data.images.load(os.path.join(CARD_IMG, f'{cid:02d}.webp'), check_existing=True)
    m, B = mat_nodes(f'OP_Face_{cid:02d}')
    out = B.node('ShaderNodeOutputMaterial')
    bsdf = B.node('ShaderNodeBsdfPrincipled')
    uv = B.node('ShaderNodeTexCoord')
    tex = B.node('ShaderNodeTexImage', image=img, interpolation='Cubic', extension='EXTEND')
    B.link(uv.outputs['UV'], tex.inputs['Vector'])
    B.link(tex.outputs['Color'], bsdf.inputs['Base Color'])
    bsdf.inputs['Roughness'].default_value = 0.42
    bsdf.inputs['Specular IOR Level'].default_value = 0.12
    # 和紙の細かい凹凸
    n = B.node('ShaderNodeTexNoise')
    n.inputs['Scale'].default_value = 1400
    n.inputs['Detail'].default_value = 6
    bump = B.node('ShaderNodeBump')
    bump.inputs['Strength'].default_value = 0.25
    bump.inputs['Distance'].default_value = 0.00008
    B.link(n.outputs['Fac'], bump.inputs['Height'])
    B.link(bump.outputs['Normal'], bsdf.inputs['Normal'])
    glow = B.node('ShaderNodeAttribute', attribute_type='OBJECT', attribute_name='hf_glow').outputs['Fac']
    rim = B.node('ShaderNodeAttribute', attribute_type='OBJECT', attribute_name='hf_rim').outputs['Fac']
    gmix = B.node('ShaderNodeMix', data_type='RGBA', blend_type='MIX')
    hf._sock(gmix, 'Factor', 'VALUE').default_value = 0.35
    B.link(tex.outputs['Color'], hf._sock(gmix, 'A', 'RGBA'))
    hf._sock(gmix, 'B', 'RGBA').default_value = (1.0, 0.72, 0.3, 1)
    B.link(hf._sock(gmix, 'Result', 'RGBA', out=True), bsdf.inputs['Emission Color'])
    B.link(B.math('ADD', B.math('MULTIPLY', glow, 0.13), B.math('MULTIPLY', rim, 0.08)), bsdf.inputs['Emission Strength'])
    B.link(bsdf.outputs['BSDF'], out.inputs['Surface'])
    return m


def use_new_card_faces(cards):
    """build_hanafuda_3d の札（元絵のシートを貼ったもの）を、サイトと同じ絵に貼り替える。表の UV を 0〜1 に。"""
    for cid, ob in enumerate(cards):
        me = ob.data
        uvl = me.uv_layers.active
        for poly in me.polygons:
            if poly.normal.z > 0.9:
                for li in poly.loop_indices:
                    co = me.vertices[me.loops[li].vertex_index].co
                    uvl.data[li].uv = (co.x / hf.CARD_W + 0.5, co.y / hf.CARD_H + 0.5)
        me.materials[0] = card_face_material(cid)


# ---------------------------------------------------------------------------
# 文字（金の明朝の役札・朱の「勝」）
# ---------------------------------------------------------------------------
def text_obj(name, body, size, mat, extrude=0.004, bevel=0.0006):
    font = bpy.data.fonts.load(FONT, check_existing=True)
    cu = bpy.data.curves.new(name, 'FONT')
    cu.body = body
    cu.font = font
    cu.size = size
    cu.align_x = 'CENTER'
    cu.align_y = 'BOTTOM'
    cu.extrude = extrude
    cu.bevel_depth = bevel
    cu.bevel_resolution = 2
    cu.materials.append(mat)
    ob = bpy.data.objects.new(name, cu)
    col('OP_Text').objects.link(ob)
    return ob


def gold_material():
    m = bpy.data.materials.new('OP_Gold')
    m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (1.0, 0.68, 0.26, 1)
    b.inputs['Metallic'].default_value = 1.0
    b.inputs['Roughness'].default_value = 0.22
    b.inputs['Emission Color'].default_value = (1.0, 0.6, 0.2, 1)
    b.inputs['Emission Strength'].default_value = 0.25
    return m


def shu_material():
    m = bpy.data.materials.new('OP_Shu')
    m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = SHU + (1,)
    b.inputs['Roughness'].default_value = 0.35
    b.inputs['Coat Weight'].default_value = 1.0
    b.inputs['Emission Color'].default_value = (1.0, 0.15, 0.05, 1)
    b.inputs['Emission Strength'].default_value = 0.6
    return m


def ink_material(name, color, emit=1.0, gold=False, lit=False):
    """平らな文字の材質。筆で書いていくように現れる（オブジェクトの op_rev: 0→1）。
    op_a で全体の濃さ、op_shine で光の帯が斜めに走る。lit=True は畳の上の朱肉（光を受ける）。"""
    m, B = mat_nodes(name)
    out = B.node('ShaderNodeOutputMaterial')
    tc = B.node('ShaderNodeTexCoord')
    sep = B.node('ShaderNodeSeparateXYZ')
    B.link(tc.outputs['Generated'], sep.inputs[0])
    gx, gy = sep.outputs[0], sep.outputs[1]
    attr = lambda n: B.node('ShaderNodeAttribute', attribute_type='OBJECT', attribute_name=n).outputs['Fac']
    rev, fade, shine = attr('op_rev'), attr('op_a'), attr('op_shine')
    # 筆のかすれ: 細かいノイズで、現れる境目と文字の縁をざらつかせる
    n = B.node('ShaderNodeTexNoise')
    n.inputs['Scale'].default_value = 260.0
    n.inputs['Detail'].default_value = 8
    n.inputs['Roughness'].default_value = 0.7
    B.link(tc.outputs['Object'], n.inputs['Vector'])
    grain = B.math('SUBTRACT', n.outputs['Fac'], 0.5)
    # 上から下へ書き進む（縦書き）。rev 1.3 で全部見える
    p = B.math('SUBTRACT', 1.0, gy)
    edge = B.math('SUBTRACT', B.math('SUBTRACT', B.math('MULTIPLY', rev, 1.3), p), B.math('MULTIPLY', grain, 0.3))
    a = B.math('MULTIPLY', B.math('MULTIPLY', edge, 30.0), 1.0, clamp=True)
    # 文字の中のかすれ（ところどころ紙が透ける）
    dry = B.ramp(n.outputs['Fac'], [(0.2, 0.55), (0.32, 1.0)]).outputs['Color']
    a = B.math('MULTIPLY', B.math('MULTIPLY', a, dry), fade)
    col = color
    if gold:
        # 金箔: 箔の継ぎ目と色むら、斜めに走る光の帯
        leaf = B.node('ShaderNodeTexVoronoi')
        leaf.inputs['Scale'].default_value = 90.0
        B.link(tc.outputs['Object'], leaf.inputs['Vector'])
        tint = B.ramp(leaf.outputs['Distance'], [(0.0, (1.0, 0.62, 0.16)), (0.6, (0.82, 0.48, 0.10))])
        diag = B.math('MULTIPLY', B.math('ADD', gx, gy), 0.5)
        band = B.math('EXPONENT', B.math('MULTIPLY', B.math('POWER', B.math('SUBTRACT', diag, shine), 2.0), -400.0))
        mix = B.node('ShaderNodeMix', data_type='RGBA', blend_type='ADD')
        B.link(B.math('MULTIPLY', band, 1.6), hf._sock(mix, 'Factor', 'VALUE'))
        B.link(tint.outputs['Color'], hf._sock(mix, 'A', 'RGBA'))
        hf._sock(mix, 'B', 'RGBA').default_value = (1.0, 0.95, 0.8, 1)
        col_sock = hf._sock(mix, 'Result', 'RGBA', out=True)
    else:
        col_sock = None
    if lit:
        sh = B.node('ShaderNodeBsdfPrincipled')
        sh.inputs['Base Color'].default_value = tuple(col) + (1,)
        sh.inputs['Roughness'].default_value = 0.55
        sh.inputs['Emission Color'].default_value = tuple(col) + (1,)
        sh.inputs['Emission Strength'].default_value = emit
        B.link(a, sh.inputs['Alpha'])
        B.link(sh.outputs['BSDF'], out.inputs['Surface'])
    else:
        em = B.node('ShaderNodeEmission')
        if col_sock is not None:
            B.link(col_sock, em.inputs['Color'])
        else:
            em.inputs['Color'].default_value = tuple(col) + (1,)
        em.inputs['Strength'].default_value = emit
        tr = B.node('ShaderNodeBsdfTransparent')
        mx = B.node('ShaderNodeMixShader')
        B.link(a, mx.inputs[0])
        B.link(tr.outputs['BSDF'], mx.inputs[1])
        B.link(em.outputs['Emission'], mx.inputs[2])
        B.link(mx.outputs['Shader'], out.inputs['Surface'])
    m.surface_render_method = 'BLENDED'
    return m


def screen_half(cam, D):
    """カメラから距離 D の面での、画面の半分の幅と高さ（m）"""
    cd = cam.data
    sc = bpy.context.scene
    rx, ry = sc.render.resolution_x, sc.render.resolution_y
    if cd.sensor_fit == 'VERTICAL':
        hh = D * (cd.sensor_height / 2) / cd.lens
        return hh * rx / ry, hh
    hw = D * (cd.sensor_width / 2) / cd.lens
    return hw, hw * ry / rx


def flat_text(name, body, size, mat, parent=None, loc=(0, 0, 0)):
    ob = text_obj(name, body, size, mat, extrude=0.0, bevel=0.0)
    ob.data.align_y = 'CENTER'
    ob.data.space_line = 0.92
    if parent is not None:
        ob.parent = parent
    ob.location = loc
    for k in ('op_rev', 'op_a', 'op_shine'):
        ob[k] = 0.0
    return ob


def banner(cam, D, name, word, value, nx, ny, size, f_in, mats, dim_at=None):
    """画面に貼る縦書きの役名（金箔）と、その右下の小さな点数（朱）。墨の影つき。"""
    hw, hh = screen_half(cam, D)
    x, y = nx * hw, ny * hh
    body = '\n'.join(word)
    gold_m, ink_m, shu_m = mats
    parts = [
        (flat_text(f'{name}_sh', body, size, ink_m, cam, (x + size * 0.035, y - size * 0.035, -D - 0.0006)), 0),
        (flat_text(name, body, size, gold_m, cam, (x, y, -D)), 0),
        (flat_text(f'{name}_v', '\n'.join(value), size * 0.42, shu_m, cam,
                   (x + size * 0.78, y - size * (len(word) * 0.46 - 0.42 * len(value) * 0.46), -D + 0.0002)), 6),
    ]
    for ob, lag in parts:
        f = f_in + lag
        hf.key_prop(ob, 'op_rev', [(f - 1, 0.0)], interp='LINEAR')
        hf.key_prop(ob, 'op_rev', [(f, 0.0)], interp='SINE', easing='EASE_OUT')
        hf.key_prop(ob, 'op_rev', [(f + 7, 1.35)], interp='LINEAR')
        a_keys = [(f - 1, 1.0), (227, 1.0), (230, 0.0)]
        if dim_at:
            a_keys = [(f - 1, 1.0), (dim_at, 1.0), (dim_at + 4, 0.45), (227, 0.45), (230, 0.0)]
        hf.key_prop(ob, 'op_a', a_keys, interp='LINEAR')
        hf.key_prop(ob, 'op_shine', [(f + 5, -0.3), (f + 18, 1.4)], interp='LINEAR')
        # 打ち込む勢い: 大きく出て、すっと収まる
        base = ob.location.copy()
        hf.key(ob, 'scale', f - 1, Vector((1.3, 1.3, 1)), interp='CONSTANT')
        hf.key(ob, 'scale', f, Vector((1.3, 1.3, 1)), interp='EXPO', easing='EASE_OUT')
        hf.key(ob, 'scale', f + 6, Vector((1, 1, 1)))
        hf.key(ob, 'location', f, base + Vector((0, size * 0.25, 0)), interp='EXPO', easing='EASE_OUT')
        hf.key(ob, 'location', f + 6, base)


def enso(name, center, radius, frame, mat, frames=9):
    """筆で一息に描く円（円相）。太く入って細く抜け、少し開いて終わる。"""
    cu = bpy.data.curves.new(name, 'CURVE')
    cu.dimensions = '3D'
    cu.bevel_depth = radius * 0.05
    cu.bevel_resolution = 2
    cu.use_fill_caps = True
    sp = cu.splines.new('POLY')
    n = 90
    sp.points.add(n - 1)
    rng = random.Random(name)
    a0 = math.radians(110)
    for i, pt in enumerate(sp.points):
        k = i / (n - 1)
        a = a0 - k * math.radians(335)
        r = radius * (1 + 0.025 * math.sin(k * 9) + rng.uniform(-0.004, 0.004))
        pt.co = (center[0] + r * math.cos(a), center[1] + r * math.sin(a), center[2], 1)
        pt.radius = 1.35 * (1 - k) ** 0.6 + 0.12  # 入りが太く、抜けが細い
    cu.materials.append(mat)
    ob = bpy.data.objects.new(name, cu)
    ob.scale.z = 0.06  # 丸い断面を押しつぶして、畳に置いた平たい筆の跡にする
    col('OP_Text').objects.link(ob)
    cu.bevel_factor_mapping_end = 'SPLINE'
    cu.bevel_factor_end = 0.0
    cu.keyframe_insert('bevel_factor_end', frame=frame)
    cu.bevel_factor_end = 1.0
    cu.keyframe_insert('bevel_factor_end', frame=frame + frames)
    for fc in hf.fcurves_of(cu):
        for kp in fc.keyframe_points:
            kp.interpolation = 'SINE'
            kp.easing = 'EASE_OUT'
    return ob


# ---------------------------------------------------------------------------
# カメラ
# ---------------------------------------------------------------------------
def camera(name, lens, fstop=8.0):
    cd = bpy.data.cameras.new(name)
    cd.lens = lens * (0.62 if PORTRAIT else 1.0)
    cd.sensor_fit = 'HORIZONTAL' if not PORTRAIT else 'VERTICAL'
    cd.clip_start = 0.002
    cd.clip_end = 60
    cd.dof.use_dof = True
    cd.dof.aperture_fstop = fstop
    ob = bpy.data.objects.new(name, cd)
    col('OP_Cameras').objects.link(ob)
    tgt = bpy.data.objects.new(name + '_T', None)
    col('OP_Cameras').objects.link(tgt)
    tr = ob.constraints.new('TRACK_TO')
    tr.target = tgt
    tr.track_axis = 'TRACK_NEGATIVE_Z'
    tr.up_axis = 'UP_Y'
    cd.dof.focus_object = tgt
    return ob, tgt


def move(ob, keys, interp='BEZIER'):
    for f, p in keys:
        hf.key(ob, 'location', f, Vector(p), interp=interp)


# ---------------------------------------------------------------------------
# 組み立て
# ---------------------------------------------------------------------------
def setup_render():
    sc = bpy.context.scene
    sc.render.engine = 'BLENDER_EEVEE'
    sc.render.fps = FPS
    sc.frame_start, sc.frame_end = 1, FRAMES
    if PORTRAIT:
        sc.render.resolution_x, sc.render.resolution_y = 1080, 1920
    else:
        sc.render.resolution_x, sc.render.resolution_y = 1920, 1080
    sc.render.resolution_percentage = 100
    sc.eevee.taa_render_samples = int(arg('--samples', 48))
    if hasattr(sc.eevee, 'use_raytracing'):
        sc.eevee.use_raytracing = True
    sc.eevee.volumetric_start = 0.01
    sc.eevee.volumetric_end = 30.0
    sc.eevee.volumetric_tile_size = '4'
    sc.eevee.volumetric_samples = 64
    if hasattr(sc.eevee, 'use_volumetric_shadows'):
        sc.eevee.use_volumetric_shadows = True
    sc.render.use_motion_blur = True
    sc.render.motion_blur_shutter = 0.45
    # 浮世絵の平らな色を保つため Standard（AgX だと朱や金が白っぽく褪せる）
    sc.view_settings.view_transform = 'Standard'
    sc.view_settings.look = 'None'
    sc.view_settings.exposure = 0.0
    # 合成: 光るところをにじませ、周辺を少し落とす
    ng = bpy.data.node_groups.new('OP_Compositor', 'CompositorNodeTree')
    ng.interface.new_socket('Image', in_out='OUTPUT', socket_type='NodeSocketColor')
    rl = ng.nodes.new('CompositorNodeRLayers')
    glare = ng.nodes.new('CompositorNodeGlare')
    glare.inputs['Type'].default_value = 'Fog Glow'
    glare.inputs['Quality'].default_value = 'High'
    glare.inputs['Threshold'].default_value = 1.4
    glare.inputs['Size'].default_value = 0.55
    glare.inputs['Strength'].default_value = 0.55
    glare2 = ng.nodes.new('CompositorNodeGlare')
    glare2.inputs['Type'].default_value = 'Streaks'
    glare2.inputs['Quality'].default_value = 'Medium'
    glare2.inputs['Threshold'].default_value = 3.0
    glare2.inputs['Strength'].default_value = 0.35
    out = ng.nodes.new('NodeGroupOutput')
    ng.links.new(rl.outputs['Image'], glare.inputs['Image'])
    ng.links.new(glare.outputs['Image'], out.inputs[0])
    sc.compositing_node_group = ng
    sc.render.use_compositing = True


def build():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    hf._FX_SRC.clear()
    setup_render()
    sc = bpy.context.scene
    print('[op] world', flush=True)
    build_floor()
    build_sky()
    build_lights()
    build_dust()
    print('[op] sprites', flush=True)
    build_herd()
    build_flyers()
    print('[op] cards', flush=True)
    hf.collection('Hanafuda_Field')
    hf.collection('Hanafuda_FX')
    hf.fx_sources_cached()
    cards = hf.build_deck()
    use_new_card_faces(cards)
    C = CARD_NAMES
    gold = gold_material()
    shu = shu_material()

    # ---- 1 床の視点（1–75）----
    c1, t1 = camera('OP_Cam1', 20, fstop=11)
    move(c1, [(1, (0.0, -0.30, 0.012)), (75, (0.0, -0.24, 0.03))])
    move(t1, [(1, (0.0, 0.4, 0.04)), (30, (0.01, 0.0, 0.0)), (75, (0.0, -0.10, 0.0))])
    slam(cards, C['芒に月'], 18, (0.04, -0.13), 's1a', c1, spin=260)
    slam(cards, C['萩に猪'], 38, (-0.045, -0.12), 's1b', c1, spin=-200)
    slam(cards, C['松に鶴'], 60, (0.0, -0.165), 's1c', c1, big=True, spin=300)

    # ---- 2 混戦（76–165）----
    c2, t2 = camera('OP_Cam2', 24, fstop=11)
    move(c2, [(76, (0.30, -0.16, 0.06)), (165, (-0.22, -0.14, 0.075))], interp='LINEAR')
    move(t2, [(76, (0.26, 0.16, 0.0)), (165, (-0.28, 0.16, 0.01))], interp='LINEAR')
    rng = random.Random(5)
    rain = [C[n] for n in ('桜に幕', '紅葉に鹿', '牡丹に蝶', '菊に盃', '柳に小野道風', '藤に不如帰', '菖蒲に八橋',
                           '梅に鶯', '芒に雁', '桐に鳳凰', '松に赤短', '紅葉に青短')]
    for i, cid in enumerate(rain):
        f = 80 + i * 6 + rng.randint(-2, 2)
        x = 0.30 - (f - 76) / 89 * 0.55 + rng.uniform(-0.12, 0.12)
        y = rng.uniform(0.0, 0.22)
        slam(cards, cid, f, (x, y), f's2_{i}', c2, big=(i % 4 == 3), spin=rng.choice((-1, 1)) * rng.uniform(160, 320),
             sparks_n=120)
    # 場面の締め: 手前に二枚（最後は光札で大きく）
    slam(cards, C['萩に短冊'], 152, (-0.17, 0.05), 's2_end1', c2, spin=-240, sparks_n=140)
    slam(cards, C['芒に月'], 161, (-0.24, -0.02), 's2_end2', c2, big=True, spin=280)
    # 空中での衝突（タックル）: 左右から飛んできた二枚が 128 フレーム目にぶつかって弾け飛ぶ
    hit = (0.02, 0.16, 0.05)
    fly_card(cards, C['桜に赤短'], 'tackleA',
             [(100, (-0.5, 0.05, 0.02)), (128, hit), (150, (-0.18, 0.42, 0.25))],
             [(100, (80, 10, 0)), (128, (60, 30, 200)), (150, (300, 120, 700))])
    fly_card(cards, C['藤に短冊'], 'tackleB',
             [(100, (0.5, 0.25, 0.03)), (128, (hit[0] + 0.012, hit[1] + 0.004, hit[2])), (150, (0.3, -0.05, 0.3))],
             [(100, (70, -10, 180)), (128, (95, -20, -40)), (150, (-200, -160, -600))])
    sparks('OP_Spk_tackle', hit, 128, count=420, speed=0.8, up=0.5, lifetime=1.2, size=1.4, seed=99)
    hf.make_burst('OP_Gold_tackle', hit, hf.fx_sources_cached()['gold'], 128, col('Hanafuda_FX'), count=260, speed=0.5,
                  up=0.3, gravity=-0.5, drag=2.4, lifetime=1.8, size=1.3, spin=16.0, seed=3)
    hf.camera_shake(c2, 128, amp=0.008, frames=14)

    # ---- 3 得点（166–230）----
    c3, t3 = camera('OP_Cam3', 28, fstop=11)
    move(c3, [(166, (0.03, -0.22, 0.03)), (230, (-0.02, -0.25, 0.11))])
    move(t3, [(166, (0.0, 0.08, 0.06)), (230, (0.0, 0.08, 0.09))])
    D = 0.3  # 文字を置く距離（ピントの合う距離）
    gold_m = ink_material('OP_InkGold', KIN, emit=1.6, gold=True)
    ink_m = ink_material('OP_InkSumi', (0.01, 0.008, 0.006), emit=1.0)
    shu_m = ink_material('OP_InkShu', (0.95, 0.16, 0.06), emit=1.4)
    mats = (gold_m, ink_m, shu_m)
    hw, hh = screen_half(c3, D)
    u = min(hw, hh)
    if PORTRAIT:
        layout = [('猪鹿蝶', '五文', -0.48, 0.46, 0.36, 172), ('赤短', '五文', 0.48, 0.5, 0.36, 188), ('五光', '十文', 0.0, -0.22, 0.56, 204)]
    else:
        layout = [('猪鹿蝶', '五文', -0.6, 0.08, 0.38, 172), ('赤短', '五文', 0.6, 0.12, 0.38, 188), ('五光', '十文', 0.0, 0.02, 0.56, 204)]
    for i, (word, val, nx, ny, sz, f) in enumerate(layout):
        banner(c3, D, f'OP_Yaku{i}', word, val, nx, ny, sz * u, f, mats, dim_at=204 if i < 2 else None)
        sparks(f'OP_Spk_yaku{i}', (nx * 0.12, 0.1, 0.001), f, count=220, speed=0.5, up=0.35, lifetime=1.0, size=1.1, seed=40 + i)
        hf.camera_shake(c3, f, amp=0.003, frames=8)

    # ---- 4 勝ち（231–300）: 畳に座った自分の目線 ----
    c4, t4 = camera('OP_Cam4', 28, fstop=11)
    if PORTRAIT:
        move(c4, [(231, (0.0, -0.40, 0.42)), (300, (0.0, -0.37, 0.44))])
        move(t4, [(231, (0.0, -0.10, 0.0)), (300, (0.0, -0.08, 0.0))])
    else:
        move(c4, [(231, (0.0, -0.47, 0.25)), (300, (0.0, -0.43, 0.285))])
        move(t4, [(231, (0.0, -0.04, 0.0)), (300, (0.0, -0.01, 0.01))])
    # 自分の五光が手前に飛んできて、畳の上で扇に並ぶ
    pivot = Vector((0.0, -0.245, 0.0))
    r = 0.062
    for i, name in enumerate(('松に鶴', '桜に幕', '芒に月', '柳に小野道風', '桐に鳳凰')):
        ob = hf.field_copy(cards[C[name]], f'OP_Five_{i}')
        th = math.radians((2 - i) * 17.0)
        rest = pivot + Vector((-r * math.sin(th), r * math.cos(th), hf.CARD_T / 2 + i * 0.0005))
        fl = 236 + i * 4
        start = Vector((rest.x * 2.2, -0.40, 0.17))
        hf.key(ob, 'location', fl - 9, start, interp='QUAD', easing='EASE_IN')
        hf.key(ob, 'location', fl, rest, interp='BEZIER')
        hf.key(ob, 'rotation_euler', fl - 9, Euler((math.radians(-70), math.radians(30 * (1 if i % 2 else -1)), th + math.radians(160))),
               interp='SINE', easing='EASE_OUT')
        hf.key(ob, 'rotation_euler', fl, Euler((0, 0, th)))
        kb = hf.bend_key(ob)
        for f, v in [(fl - 1, -0.2), (fl, 0.0), (fl + 1, 0.9), (fl + 3, -0.4), (fl + 5, 0.15), (fl + 7, 0.0)]:
            kb.value = v
            kb.keyframe_insert('value', frame=f)
        hf.key_prop(ob, 'hf_glow', [(231, 0.0), (fl, 0.0), (fl + 1, 1.2), (fl + 8, 0.3), (256, 0.3), (258, 2.6), (270, 1.0), (300, 0.7)])
        hf.key_prop(ob, 'hf_rim', [(231, 0.0), (256, 0.0), (258, 1.2), (300, 0.5)])
        sparks(f'OP_Spk_five{i}', (rest.x, rest.y, 0.001), fl, count=90, speed=0.3, up=0.25, lifetime=0.8, size=0.8, seed=60 + i)
    # 五枚そろった瞬間（五光）: 金粉
    hf.make_burst('OP_Gold_five', (0.0, -0.22, 0.002), hf.fx_sources_cached()['gold'], 258, col('Hanafuda_FX'), count=380,
                  speed=0.35, up=0.3, gravity=-0.5, drag=2.4, lifetime=2.0, size=1.0, spin=16.0, seed=12)
    # 朱の「勝」を畳に打ち付ける
    win_loc = Vector((0.0, 0.05, 0.0012))
    seal_m = ink_material('OP_Seal', (0.78, 0.07, 0.03), emit=0.25, lit=True)
    win = flat_text('OP_Win', '勝', 0.15, seal_m, None, win_loc)
    win.rotation_euler = Euler((0, 0, math.radians(-3)))
    hf.key_prop(win, 'op_a', [(265, 0.0), (266, 1.0)], interp='CONSTANT')
    hf.key_prop(win, 'op_rev', [(265, 0.0), (266, 0.6), (268, 1.35)], interp='LINEAR')
    hf.key(win, 'scale', 265, Vector((1.4, 1.4, 1)), interp='CONSTANT')
    hf.key(win, 'scale', 266, Vector((1.25, 1.25, 1)), interp='EXPO', easing='EASE_OUT')
    hf.key(win, 'scale', 271, Vector((1, 1, 1)))
    sumi_lit = hf.simple_material('OP_EnsoSumi', (0.012, 0.01, 0.009), rough=0.5)
    enso('OP_Enso', (win_loc.x, win_loc.y, 0.0008), 0.13, 259, sumi_lit, frames=8)
    sparks('OP_Spk_win', win_loc, 266, count=200, speed=0.7, up=0.45, lifetime=1.2, size=1.1, seed=7)
    hf.make_burst('OP_Gold_win', win_loc, hf.fx_sources_cached()['gold'], 266, col('Hanafuda_FX'), count=300, speed=0.7,
                  up=0.5, gravity=-0.4, drag=2.0, lifetime=2.4, size=1.6, spin=14.0, seed=8)
    hf.make_burst('OP_Sakura_win', win_loc, hf.fx_sources_cached()['petal'], 267, col('Hanafuda_FX'), count=200, speed=0.5,
                  up=0.45, gravity=-0.12, drag=1.6, lifetime=3.0, size=1.6, spin=7.0, seed=9)
    hf.camera_shake(c4, 266, amp=0.008, frames=16)

    for m in bpy.data.materials:
        if m.name.startswith('HF_Face'):
            b = next(n for n in m.node_tree.nodes if n.bl_idname == 'ShaderNodeBsdfPrincipled')
            b.inputs['Specular IOR Level'].default_value = 0.1
    ld = bpy.data.lights.new('OP_TextKey', 'AREA')
    ld.energy = 3.0
    ld.size = 0.3
    ld.color = (1.0, 0.85, 0.6)
    key_l = bpy.data.objects.new('OP_TextKey', ld)
    key_l.location = (0.25, -0.2, 0.3)
    tr = key_l.constraints.new('TRACK_TO')
    tr.target = t3
    col('OP_World').objects.link(key_l)

    # 場面 4 は畳をすっきりさせる（それまでに場に出た札を消し、五光と「勝」だけにする）
    for ob in bpy.data.objects:
        if ob.name.startswith(('OP_Card_', 'OP_Fly_')):
            end = 165 if ob.name.startswith('OP_Fly_') else 230  # 空中でぶつかった札は場面 2 で退場
            ob.hide_render = False
            ob.keyframe_insert('hide_render', frame=end)
            ob.hide_render = True
            ob.keyframe_insert('hide_render', frame=end + 1)
            ob.hide_render = False
    # 札の着地の「輪」（build_hanafuda_3d の衝撃波）は、この映像では安っぽく見えるので消す
    for ob in list(bpy.data.objects):
        if '_Ring' in ob.name or ob.name.startswith('HF_FX_Ring') or ob.name.startswith('HF_FX_GoldRing'):
            bpy.data.objects.remove(ob, do_unlink=True)

    # カメラの切り替え
    for (f, name), cam in zip(SHOTS, (c1, c2, c3, c4)):
        m = sc.timeline_markers.new(name, frame=f)
        m.camera = cam
    sc.camera = c1
    sc.frame_set(1)
    print('[op] built', flush=True)


if __name__ == '__main__':
    build()
    sc = bpy.context.scene
    blend = os.path.join(HERE, 'opening_portrait.blend' if PORTRAIT else 'opening.blend')
    bpy.ops.wm.save_as_mainfile(filepath=blend)
    print('saved', blend, flush=True)
    if '--stills' in ARGV:
        outdir = arg('--stills')
        os.makedirs(outdir, exist_ok=True)
        sc.render.resolution_percentage = int(arg('--pct', 50))
        frames = [int(f) for f in arg('--frames', '20,45,62,90,128,150,190,215,250,270,295').split(',')]
        for f in frames:
            sc.frame_set(f)
            sc.render.filepath = os.path.join(outdir, f'{"p" if PORTRAIT else "l"}{f:03d}.png')
            bpy.ops.render.render(write_still=True)
            print('still', f, flush=True)
    if '--frames-out' in ARGV:
        outdir = arg('--frames-out')
        os.makedirs(outdir, exist_ok=True)
        sc.render.image_settings.file_format = 'PNG'
        sc.render.resolution_percentage = int(arg('--pct', 100))
        if '--range' in ARGV:
            a, b = arg('--range').split('-')
            sc.frame_start, sc.frame_end = int(a), int(b)
        sc.render.filepath = os.path.join(outdir, 'f')
        bpy.ops.render.render(animation=True)
        print('frames done', flush=True)
