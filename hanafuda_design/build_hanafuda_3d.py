"""花札 48枚の 3D アセットを一括生成し、場に出すアニメーションとランク別演出を付ける。

使い方:
  画面なしで生成して保存:   blender -b -P build_hanafuda_3d.py
  テスト画像も描く:          blender -b -P build_hanafuda_3d.py -- --render-test <出力フォルダ>
  動画プレビューも描く:      blender -b -P build_hanafuda_3d.py -- --render-video <出力.mp4>
  Blender の中で実行した後は、play_card_animation(card_obj, start_frame) を自由に呼べる。

元絵: hanafuda_sheet_1.jpg（1〜6月）/ hanafuda_sheet_2.jpg（7〜12月）。マスの検出は hf_cells.py。
"""
import math
import os
import random
import sys

import bmesh
import bpy
import numpy as np
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)
import hf_cells  # noqa: E402

# ---------------------------------------------------------------------------
# 札の定義（js/cards.js と同じ並び: 札ID 0〜47）
# ---------------------------------------------------------------------------
CARD_W, CARD_H, CARD_T = 0.032, 0.054, 0.0012
BEVEL_W, BEVEL_SEG = 0.0003, 3
EDGE_W = 0.0007  # 表の四辺にのぞく黒い芯の幅（m）

MONTH_NAMES = [None, '松', '梅', '桜', '藤', '菖蒲', '牡丹', '萩', '芒', '菊', '紅葉', '柳', '桐']
RANK_JP = {'hikari': '光札', 'tane': 'タネ', 'tan': 'タン', 'kasu': 'カス'}

DEFS = [
    (1, 'hikari', '松に鶴'), (1, 'tan', '松に赤短'), (1, 'kasu', '松のカス1'), (1, 'kasu', '松のカス2'),
    (2, 'tane', '梅に鶯'), (2, 'tan', '梅に赤短'), (2, 'kasu', '梅のカス1'), (2, 'kasu', '梅のカス2'),
    (3, 'hikari', '桜に幕'), (3, 'tan', '桜に赤短'), (3, 'kasu', '桜のカス1'), (3, 'kasu', '桜のカス2'),
    (4, 'tane', '藤に不如帰'), (4, 'tan', '藤に短冊'), (4, 'kasu', '藤のカス1'), (4, 'kasu', '藤のカス2'),
    (5, 'tane', '菖蒲に八橋'), (5, 'tan', '菖蒲に短冊'), (5, 'kasu', '菖蒲のカス1'), (5, 'kasu', '菖蒲のカス2'),
    (6, 'tane', '牡丹に蝶'), (6, 'tan', '牡丹に青短'), (6, 'kasu', '牡丹のカス1'), (6, 'kasu', '牡丹のカス2'),
    (7, 'tane', '萩に猪'), (7, 'tan', '萩に短冊'), (7, 'kasu', '萩のカス1'), (7, 'kasu', '萩のカス2'),
    (8, 'hikari', '芒に月'), (8, 'tane', '芒に雁'), (8, 'kasu', '芒のカス1'), (8, 'kasu', '芒のカス2'),
    (9, 'tane', '菊に盃'), (9, 'tan', '菊に青短'), (9, 'kasu', '菊のカス1'), (9, 'kasu', '菊のカス2'),
    (10, 'tane', '紅葉に鹿'), (10, 'tan', '紅葉に青短'), (10, 'kasu', '紅葉のカス1'), (10, 'kasu', '紅葉のカス2'),
    (11, 'hikari', '柳に小野道風'), (11, 'tane', '柳に燕'), (11, 'tan', '柳に短冊'), (11, 'kasu', '柳に雷'),
    (12, 'hikari', '桐に鳳凰'), (12, 'kasu', '桐のカス1'), (12, 'kasu', '桐のカス2'), (12, 'kasu', '桐のカス3'),
]

FPS = 30
GOLD = (1.0, 0.72, 0.28)


# ---------------------------------------------------------------------------
# 片付け
# ---------------------------------------------------------------------------
OUR_COLLECTIONS = ['Hanafuda_Deck', 'Hanafuda_Field', 'Hanafuda_FX', 'Hanafuda_FX_Source', 'Hanafuda_Stage']


def clean_scene():
    for name in ['Cube', 'Light', 'Camera']:
        ob = bpy.data.objects.get(name)
        if ob:
            bpy.data.objects.remove(ob, do_unlink=True)
    for cname in OUR_COLLECTIONS:
        col = bpy.data.collections.get(cname)
        if col:
            for ob in list(col.objects):
                bpy.data.objects.remove(ob, do_unlink=True)
            bpy.data.collections.remove(col)
    for block in (bpy.data.meshes, bpy.data.materials, bpy.data.node_groups, bpy.data.actions, bpy.data.cameras, bpy.data.lights):
        for item in list(block):
            if item.name.startswith('HF_') and item.users == 0:
                block.remove(item)


def collection(name, parent=None):
    col = bpy.data.collections.get(name) or bpy.data.collections.new(name)
    if col.name not in (parent or bpy.context.scene.collection).children:
        (parent or bpy.context.scene.collection).children.link(col)
    return col


def link_only(ob, col):
    for c in list(ob.users_collection):
        c.objects.unlink(ob)
    col.objects.link(ob)


# ---------------------------------------------------------------------------
# スプライトシート
# ---------------------------------------------------------------------------
def load_sheet(fname):
    path = os.path.join(HERE, fname)
    img = bpy.data.images.get(fname) or bpy.data.images.load(path, check_existing=True)
    img.filepath = '//' + fname if bpy.data.filepath else path
    w, h = img.size
    rgb = np.array(img.pixels[:], dtype=np.float32).reshape(h, w, 4)[::-1, :, :3]
    return img, rgb


# ---------------------------------------------------------------------------
# シェーダー
# ---------------------------------------------------------------------------
class NodeBuilder:
    """ノードを少ない行数で組むための小さな道具"""

    def __init__(self, tree):
        self.t = tree
        self.N = tree.nodes
        self.L = tree.links
        self.x = 0

    def node(self, kind, **props):
        n = self.N.new(kind)
        for k, v in props.items():
            setattr(n, k, v)
        n.location = (self.x, 0)
        self.x += 40
        return n

    def link(self, out, inp):
        self.L.new(out, inp)

    def math(self, op, a, b=None, clamp=False):
        n = self.node('ShaderNodeMath', operation=op, use_clamp=clamp)
        for i, v in enumerate((a, b)):
            if v is None:
                continue
            if isinstance(v, (int, float)):
                n.inputs[i].default_value = v
            else:
                self.link(v, n.inputs[i])
        return n.outputs[0]

    def ramp(self, fac, stops, interp='LINEAR'):
        """stops: [(位置, 値 or (r,g,b))]"""
        n = self.node('ShaderNodeValToRGB')
        n.color_ramp.interpolation = interp
        els = n.color_ramp.elements
        while len(els) < len(stops):
            els.new(0.5)
        for e, (pos, val) in zip(els, stops):
            e.position = pos
            e.color = (val, val, val, 1) if isinstance(val, (int, float)) else tuple(val) + (1,)
        self.link(fac, n.inputs['Fac'])
        return n


def face_material(name, image):
    """表面: 1枚絵の色から『絵の具の盛り上がり』『和紙の凹凸』『金の部分』を自動で作る。
    発光はオブジェクトのカスタムプロパティ hf_glow（光札）/ hf_rim（タネ）で動かす。"""
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    B = NodeBuilder(m.node_tree)
    B.N.clear()
    out = B.node('ShaderNodeOutputMaterial')
    bsdf = B.node('ShaderNodeBsdfPrincipled')
    uv = B.node('ShaderNodeTexCoord')
    tex = B.node('ShaderNodeTexImage', image=image, interpolation='Cubic', extension='EXTEND')
    B.link(uv.outputs['UV'], tex.inputs['Vector'])
    col = tex.outputs['Color']

    # 色情報を分岐: 明るさ・彩度・色相
    bw = B.node('ShaderNodeRGBToBW')
    B.link(col, bw.inputs['Color'])
    hsv = B.node('ShaderNodeSeparateColor', mode='HSV')
    B.link(col, hsv.inputs['Color'])
    H, S, V = hsv.outputs[0], hsv.outputs[1], hsv.outputs[2]
    lum = bw.outputs['Val']

    ink = B.ramp(lum, [(0.08, 1.0), (0.32, 0.0)]).outputs['Color']          # 墨の線
    paint = B.ramp(S, [(0.16, 0.0), (0.5, 1.0)]).outputs['Color']            # 色の付いた絵の具
    hue_gold = B.ramp(H, [(0.0, 0.0), (0.075, 1.0), (0.17, 0.0)], 'CONSTANT').outputs['Color']
    vivid = B.ramp(B.math('MULTIPLY', S, V), [(0.42, 0.0), (0.72, 1.0)]).outputs['Color']
    bright = B.ramp(V, [(0.55, 0.0), (0.85, 1.0)]).outputs['Color']
    gold = B.math('MULTIPLY', B.math('MULTIPLY', hue_gold, bright), paint)    # 金・黄の明るい部分

    # 和紙の繊維（一方向に伸ばしたノイズ）と、絵の具の刷毛むら
    obj = B.node('ShaderNodeTexCoord')
    mapping = B.node('ShaderNodeMapping')
    mapping.inputs['Scale'].default_value = (1.0, 0.22, 1.0)
    B.link(obj.outputs['Object'], mapping.inputs['Vector'])
    fiber = B.node('ShaderNodeTexNoise')
    fiber.inputs['Scale'].default_value = 900
    fiber.inputs['Detail'].default_value = 10
    fiber.inputs['Roughness'].default_value = 0.65
    B.link(mapping.outputs['Vector'], fiber.inputs['Vector'])
    fiber_r = B.ramp(fiber.outputs['Fac'], [(0.35, 0.0), (0.75, 1.0)]).outputs['Color']
    brush = B.node('ShaderNodeTexNoise')
    brush.inputs['Scale'].default_value = 2600
    brush.inputs['Detail'].default_value = 4
    B.link(obj.outputs['Object'], brush.inputs['Vector'])

    paper_mask = B.math('SUBTRACT', 1.0, B.math('MAXIMUM', ink, paint), clamp=True)
    h_paint = B.math('MULTIPLY', paint, B.math('ADD', 0.75, B.math('MULTIPLY', brush.outputs['Fac'], 0.5)))
    h_ink = B.math('MULTIPLY', ink, 0.9)
    h_paper = B.math('MULTIPLY', paper_mask, B.math('MULTIPLY', fiber_r, 0.35))
    height = B.math('ADD', B.math('ADD', h_paint, h_ink), h_paper)
    bump = B.node('ShaderNodeBump')
    bump.inputs['Strength'].default_value = 0.55
    bump.inputs['Distance'].default_value = 0.00012
    B.link(height, bump.inputs['Height'])
    B.link(bump.outputs['Normal'], bsdf.inputs['Normal'])

    # 黒い芯の縁: 本物の花札は、黒い芯紙を絵の紙で包むので表の四辺に黒がのぞく
    sep = B.node('ShaderNodeSeparateXYZ')
    B.link(obj.outputs['Object'], sep.inputs[0])
    ex = B.math('SUBTRACT', B.math('ABSOLUTE', sep.outputs[0]), CARD_W / 2 - EDGE_W)
    ey = B.math('SUBTRACT', B.math('ABSOLUTE', sep.outputs[1]), CARD_H / 2 - EDGE_W)
    edge = B.math('GREATER_THAN', B.math('MAXIMUM', ex, ey), 0.0)
    keep = B.math('SUBTRACT', 1.0, edge)
    base = B.node('ShaderNodeMix', data_type='RGBA', blend_type='MIX')
    B.link(edge, _sock(base, 'Factor', 'VALUE'))
    B.link(col, _sock(base, 'A', 'RGBA'))
    _sock(base, 'B', 'RGBA').default_value = (0.008, 0.006, 0.005, 1)

    # 質感: 紙はマット、絵の具は少し艶、金は金属、縁は漆の艶
    B.link(_sock(base, 'Result', 'RGBA', out=True), bsdf.inputs['Base Color'])
    rough = B.math('SUBTRACT', 0.62, B.math('MULTIPLY', paint, 0.22))
    B.link(B.math('SUBTRACT', rough, B.math('MULTIPLY', edge, 0.4)), bsdf.inputs['Roughness'])
    B.link(B.math('MULTIPLY', B.math('MULTIPLY', gold, 0.55), keep), bsdf.inputs['Metallic'])
    bsdf.inputs['Specular IOR Level'].default_value = 0.35

    # 発光: 光札は明るい部分と金色が黄金に、タネは輪郭（墨線）が淡く光る
    a_glow = B.node('ShaderNodeAttribute', attribute_type='OBJECT', attribute_name='hf_glow')
    a_rim = B.node('ShaderNodeAttribute', attribute_type='OBJECT', attribute_name='hf_rim')
    glow_mask = B.math('MAXIMUM', gold, B.math('MULTIPLY', vivid, 0.85))
    glow_col = B.node('ShaderNodeMix', data_type='RGBA', blend_type='MIX')
    _sock(glow_col, 'Factor', 'VALUE').default_value = 0.3  # 元の色を活かしつつ金色に寄せる
    B.link(col, _sock(glow_col, 'A', 'RGBA'))
    _sock(glow_col, 'B', 'RGBA').default_value = GOLD + (1,)
    g_amount = B.math('MULTIPLY', B.math('MULTIPLY', glow_mask, a_glow.outputs['Fac']), keep)
    e1 = B.node('ShaderNodeVectorMath', operation='SCALE')
    B.link(_sock(glow_col, 'Result', 'RGBA', out=True), e1.inputs[0])
    B.link(g_amount, e1.inputs['Scale'])
    r_amount = B.math('MULTIPLY', B.math('MULTIPLY', ink, a_rim.outputs['Fac']), keep)
    e2 = B.node('ShaderNodeVectorMath', operation='SCALE')
    e2.inputs[0].default_value = (1.0, 0.86, 0.55)
    B.link(r_amount, e2.inputs['Scale'])
    esum = B.node('ShaderNodeVectorMath', operation='ADD')
    B.link(e1.outputs['Vector'], esum.inputs[0])
    B.link(e2.outputs['Vector'], esum.inputs[1])
    B.link(esum.outputs['Vector'], bsdf.inputs['Emission Color'])
    bsdf.inputs['Emission Strength'].default_value = 1.0

    B.link(bsdf.outputs['BSDF'], out.inputs['Surface'])
    return m


def urushi_material():
    """側面・裏面: 和紙を芯にした漆塗り。深い黒に、透けて見える紙の繊維と強い艶。"""
    m = bpy.data.materials.new('HF_Urushi')
    m.use_nodes = True
    B = NodeBuilder(m.node_tree)
    B.N.clear()
    out = B.node('ShaderNodeOutputMaterial')
    bsdf = B.node('ShaderNodeBsdfPrincipled')
    obj = B.node('ShaderNodeTexCoord')
    mapping = B.node('ShaderNodeMapping')
    mapping.inputs['Scale'].default_value = (1.0, 0.2, 1.0)
    B.link(obj.outputs['Object'], mapping.inputs['Vector'])
    fiber = B.node('ShaderNodeTexNoise')
    fiber.inputs['Scale'].default_value = 700
    fiber.inputs['Detail'].default_value = 8
    B.link(mapping.outputs['Vector'], fiber.inputs['Vector'])
    tint = B.ramp(fiber.outputs['Fac'], [(0.4, (0.006, 0.0045, 0.0035)), (0.75, (0.022, 0.012, 0.008))])
    B.link(tint.outputs['Color'], bsdf.inputs['Base Color'])
    bsdf.inputs['Roughness'].default_value = 0.32
    bsdf.inputs['Coat Weight'].default_value = 1.0
    bsdf.inputs['Coat Roughness'].default_value = 0.035
    bsdf.inputs['Coat IOR'].default_value = 1.52
    bump = B.node('ShaderNodeBump')
    bump.inputs['Strength'].default_value = 0.12
    bump.inputs['Distance'].default_value = 0.00005
    B.link(fiber.outputs['Fac'], bump.inputs['Height'])
    B.link(bump.outputs['Normal'], bsdf.inputs['Normal'])
    # タネの演出では縁もほんのり光る
    a_rim = B.node('ShaderNodeAttribute', attribute_type='OBJECT', attribute_name='hf_rim')
    e = B.node('ShaderNodeVectorMath', operation='SCALE')
    e.inputs[0].default_value = (1.0, 0.8, 0.45)
    B.link(B.math('MULTIPLY', a_rim.outputs['Fac'], 0.25), e.inputs['Scale'])
    B.link(e.outputs['Vector'], bsdf.inputs['Emission Color'])
    bsdf.inputs['Emission Strength'].default_value = 1.0
    B.link(bsdf.outputs['BSDF'], out.inputs['Surface'])
    return m


def simple_material(name, color, rough=0.5, metal=0.0, emit=0.0, emit_color=None, alpha_prop=None):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    N, L = m.node_tree.nodes, m.node_tree.links
    b = N['Principled BSDF']
    b.inputs['Base Color'].default_value = tuple(color) + (1,)
    b.inputs['Roughness'].default_value = rough
    b.inputs['Metallic'].default_value = metal
    if emit:
        b.inputs['Emission Color'].default_value = tuple(emit_color or color) + (1,)
        b.inputs['Emission Strength'].default_value = emit
    if alpha_prop:
        a = N.new('ShaderNodeAttribute')
        a.attribute_type = 'OBJECT'
        a.attribute_name = alpha_prop
        L.new(a.outputs['Fac'], b.inputs['Alpha'])
        m.surface_render_method = 'BLENDED'
    return m


def felt_material():
    """場: 花札マットやカジノの卓のような、深い緑の羅紗"""
    m = bpy.data.materials.new('HF_Felt')
    m.use_nodes = True
    B = NodeBuilder(m.node_tree)
    b = B.N['Principled BSDF']
    noise = B.node('ShaderNodeTexNoise')
    noise.inputs['Scale'].default_value = 1800
    noise.inputs['Detail'].default_value = 6
    tint = B.ramp(noise.outputs['Fac'], [(0.3, (0.010, 0.052, 0.026)), (0.7, (0.016, 0.075, 0.038))])
    B.link(tint.outputs['Color'], b.inputs['Base Color'])
    b.inputs['Roughness'].default_value = 0.92
    b.inputs['Sheen Weight'].default_value = 0.12
    b.inputs['Sheen Tint'].default_value = (0.55, 0.8, 0.6, 1)
    bump = B.node('ShaderNodeBump')
    bump.inputs['Strength'].default_value = 0.35
    bump.inputs['Distance'].default_value = 0.0002
    B.link(noise.outputs['Fac'], bump.inputs['Height'])
    B.link(bump.outputs['Normal'], b.inputs['Normal'])
    return m


# ---------------------------------------------------------------------------
# 札の形（実寸・面取り・なめらか）と UV
# ---------------------------------------------------------------------------
def card_mesh(name, uv_rect, sheet_size, nx=8, ny=14):
    """uv_rect: シート上の切り出し範囲（左上原点のピクセル）。表面(+Z)にだけ絵を貼る。"""
    bm = bmesh.new()
    bmesh.ops.create_grid(bm, x_segments=nx, y_segments=ny, size=0.5)
    half = max(abs(v.co.x) for v in bm.verts)  # 版によって size の意味が違うので -0.5〜0.5 にそろえる
    for v in bm.verts:
        v.co.x *= CARD_W * 0.5 / half
        v.co.y *= CARD_H * 0.5 / half
        v.co.z = -CARD_T / 2
    bottom = list(bm.faces)
    ext = bmesh.ops.extrude_face_region(bm, geom=bottom)
    new_verts = [g for g in ext['geom'] if isinstance(g, bmesh.types.BMVert)]
    bmesh.ops.translate(bm, verts=new_verts, vec=(0, 0, CARD_T))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)  # 外向きにそろえる（元の面が裏になる）
    bm.normal_update()

    uv_layer = bm.loops.layers.uv.new('UVMap')
    sw, sh = sheet_size
    x0, y0, x1, y1 = uv_rect
    u0, u1 = x0 / sw, x1 / sw
    v0, v1 = 1 - y1 / sh, 1 - y0 / sh  # 画像の下が v=0
    for f in bm.faces:
        is_front = f.normal.z > 0.9
        f.material_index = 0 if is_front else 1
        for loop in f.loops:
            p = loop.vert.co
            s = p.x / CARD_W + 0.5
            t = p.y / CARD_H + 0.5
            if is_front:
                loop[uv_layer].uv = (u0 + (u1 - u0) * s, v0 + (v1 - v0) * t)
            else:
                loop[uv_layer].uv = (s, t)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    me.shade_smooth()
    return me



BEND_LIFT = 0.0045  # シェイプキー値 1.0 のとき、両端が持ち上がる高さ（m）


def add_bend_shape(ob):
    """しなり用のシェイプキー『Bend』。中央を支点に、長辺方向へ U 字に反る。
    （SimpleDeform の Bend は札の前後が逆向きに曲がる S 字になり、半分が場に潜るため使わない）
    値 +1 で両端が上へ、-1 で下へ反る。"""
    ob.shape_key_add(name='Basis', from_mix=False)
    kb = ob.shape_key_add(name='Bend', from_mix=False)
    kb.slider_min = -1.0
    kb.slider_max = 1.0
    half = CARD_H / 2
    for v_src, v in zip(ob.data.vertices, kb.data):
        y = v_src.co.y / half
        v.co.z = v_src.co.z + BEND_LIFT * y * y
    kb.value = 0.0


def bend_key(ob):
    return ob.data.shape_keys.key_blocks['Bend']


def make_card(cid, region, sheet_imgs, mats, col):
    month, rank, name = DEFS[cid]
    sheet_no, rect = region
    img = sheet_imgs[sheet_no]
    me = card_mesh(f'HF_Mesh_{cid:02d}', rect, img.size)
    me.materials.append(mats['face1'] if sheet_no == 1 else mats['face2'])
    me.materials.append(mats['urushi'])
    ob = bpy.data.objects.new(f'HF_{cid:02d}_{name}', me)
    col.objects.link(ob)
    bev = ob.modifiers.new('HF_Bevel', 'BEVEL')
    bev.width = BEVEL_W
    bev.segments = BEVEL_SEG
    bev.limit_method = 'ANGLE'
    bev.angle_limit = math.radians(40)
    bev.harden_normals = True
    add_bend_shape(ob)
    # カスタムプロパティ（月・種類・ランク）
    ob['hf_id'] = cid
    ob['hf_month'] = month
    ob['hf_month_name'] = MONTH_NAMES[month]
    ob['hf_type'] = rank
    ob['hf_rank'] = RANK_JP[rank]
    ob['hf_name'] = name
    ob['hf_glow'] = 0.0
    ob['hf_rim'] = 0.0
    for key in ('hf_glow', 'hf_rim'):
        ob.id_properties_ui(key).update(min=0.0, soft_max=30.0)
    return ob


# ---------------------------------------------------------------------------
# パーティクル（Geometry Nodes: 時刻から位置を計算するので、どのフレームでも同じ結果）
# ---------------------------------------------------------------------------
def _sock(node, name, kind=None, out=False):
    for s in (node.outputs if out else node.inputs):
        if s.name == name and s.enabled and (kind is None or s.type == kind):
            return s
    raise KeyError(f'{node.bl_idname}.{name}')


def burst_node_group():
    ng = bpy.data.node_groups.get('HF_Burst')
    if ng:
        return ng
    ng = bpy.data.node_groups.new('HF_Burst', 'GeometryNodeTree')
    io = ng.interface
    io.new_socket('Geometry', in_out='INPUT', socket_type='NodeSocketGeometry')
    specs = [('Instance', 'NodeSocketObject', None), ('Count', 'NodeSocketInt', 60), ('Start Frame', 'NodeSocketFloat', 1.0),
             ('Speed', 'NodeSocketFloat', 0.2), ('Up', 'NodeSocketFloat', 0.1), ('Gravity', 'NodeSocketFloat', -0.8),
             ('Drag', 'NodeSocketFloat', 2.0), ('Lifetime', 'NodeSocketFloat', 1.2), ('Size', 'NodeSocketFloat', 1.0),
             ('Spin', 'NodeSocketFloat', 6.0), ('Seed', 'NodeSocketInt', 0), ('Floor', 'NodeSocketFloat', 0.0003)]
    for name, kind, val in specs:
        s = io.new_socket(name, in_out='INPUT', socket_type=kind)
        if val is not None:
            s.default_value = val
    io.new_socket('Geometry', in_out='OUTPUT', socket_type='NodeSocketGeometry')
    B = NodeBuilder(ng)
    gi = B.node('NodeGroupInput')
    go = B.node('NodeGroupOutput')
    G = lambda n: _sock(gi, n, out=True)

    pts = B.node('GeometryNodePoints')
    B.link(G('Count'), pts.inputs['Count'])
    idn = B.node('GeometryNodeInputID')
    st = B.node('GeometryNodeInputSceneTime')

    def rand(kind, lo, hi, seed_off):
        n = B.node('FunctionNodeRandomValue', data_type=kind)
        typ = 'VECTOR' if kind == 'FLOAT_VECTOR' else 'VALUE'
        _sock(n, 'Min', typ).default_value = lo
        _sock(n, 'Max', typ).default_value = hi
        B.link(idn.outputs['ID'], _sock(n, 'ID'))
        B.link(B.math('ADD', G('Seed'), seed_off), _sock(n, 'Seed'))
        return _sock(n, 'Value', typ, out=True)

    def vmath(op, a, b=None, scale=None):
        n = B.node('ShaderNodeVectorMath', operation=op)
        B.link(a, n.inputs[0])
        if b is not None:
            if isinstance(b, tuple):
                n.inputs[1].default_value = b
            else:
                B.link(b, n.inputs[1])
        if scale is not None:
            B.link(scale, n.inputs['Scale'])
        return n.outputs['Vector']

    def combine(x, y, z):
        n = B.node('ShaderNodeCombineXYZ')
        for i, v in enumerate((x, y, z)):
            if isinstance(v, (int, float)):
                n.inputs[i].default_value = v
            else:
                B.link(v, n.inputs[i])
        return n.outputs[0]

    # 経過時間 t（秒）と寿命
    dframe = B.math('SUBTRACT', st.outputs['Frame'], G('Start Frame'))
    t = B.math('MAXIMUM', B.math('DIVIDE', dframe, float(FPS)), 0.0)
    alive = B.math('MULTIPLY', B.math('GREATER_THAN', dframe, -0.5), B.math('LESS_THAN', t, G('Lifetime')))
    age = B.math('DIVIDE', t, G('Lifetime'))
    fade = B.math('MULTIPLY', B.math('SUBTRACT', 1.0, B.math('POWER', age, 3.0)), alive)

    # 初速: 水平は放射状、上向きは乱数
    d = rand('FLOAT_VECTOR', (-1, -1, 0), (1, 1, 0), 0)
    unit = vmath('NORMALIZE', d)
    mag = B.math('MULTIPLY', rand('FLOAT', 0.35, 1.0, 1), G('Speed'))
    hv = vmath('SCALE', unit, scale=mag)
    vz = B.math('MULTIPLY', rand('FLOAT', 0.45, 1.0, 2), G('Up'))
    v = vmath('ADD', hv, combine(0, 0, vz))
    # 空気抵抗つきの移動距離 (1 - e^(-Dt)) / D と重力
    drag_f = B.math('DIVIDE', B.math('SUBTRACT', 1.0, B.math('EXPONENT', B.math('MULTIPLY', B.math('MULTIPLY', G('Drag'), -1.0), t))), G('Drag'))
    pos = vmath('SCALE', v, scale=drag_f)
    fall = B.math('MULTIPLY', B.math('MULTIPLY', G('Gravity'), 0.5), B.math('MULTIPLY', t, t))
    pos = vmath('ADD', pos, combine(0, 0, fall))
    sep = B.node('ShaderNodeSeparateXYZ')
    B.link(pos, sep.inputs[0])
    pos = combine(sep.outputs[0], sep.outputs[1], B.math('MAXIMUM', sep.outputs[2], G('Floor')))
    setp = B.node('GeometryNodeSetPosition')
    B.link(pts.outputs['Points'], setp.inputs['Geometry'])
    B.link(pos, setp.inputs['Position'])

    # 回転（ひらひら回る）と大きさ（寿命の終わりに小さく消える）
    rot0 = rand('FLOAT_VECTOR', (0, 0, 0), (6.283, 6.283, 6.283), 3)
    axis = rand('FLOAT_VECTOR', (-1, -1, -1), (1, 1, 1), 4)
    rot = vmath('ADD', rot0, vmath('SCALE', axis, scale=B.math('MULTIPLY', G('Spin'), t)))
    e2r = B.node('FunctionNodeEulerToRotation')
    B.link(rot, e2r.inputs['Euler'])
    scl = B.math('MULTIPLY', B.math('MULTIPLY', rand('FLOAT', 0.6, 1.3, 5), G('Size')), fade)

    oi = B.node('GeometryNodeObjectInfo')
    B.link(G('Instance'), oi.inputs['Object'])
    iop = B.node('GeometryNodeInstanceOnPoints')
    B.link(setp.outputs['Geometry'], iop.inputs['Points'])
    B.link(_sock(oi, 'Geometry', out=True), iop.inputs['Instance'])
    B.link(e2r.outputs[0], iop.inputs['Rotation'])
    B.link(scl, iop.inputs['Scale'])
    B.link(iop.outputs['Instances'], _sock(go, 'Geometry'))
    return ng


def make_burst(name, location, instance, start_frame, col, **params):
    me = bpy.data.meshes.new(name)
    me.from_pydata([(0, 0, 0)], [], [])
    ob = bpy.data.objects.new(name, me)
    ob.location = location
    col.objects.link(ob)
    # Blender 5.3 では、モディファイアの入力にオブジェクトを渡すと評価が止まり（デッドロック）、
    # 数値もモディファイア経由では反映されないことがあった。そこで演出ごとにノードグループを複製し、
    # 値はグループの初期値として、オブジェクトは Object Info ノードに直接設定してから付ける。
    ng = burst_node_group().copy()
    ng.name = f'HF_Burst_{name}'
    oi = next(n for n in ng.nodes if n.bl_idname == 'GeometryNodeObjectInfo')
    for l in list(oi.inputs['Object'].links):
        ng.links.remove(l)
    oi.inputs['Object'].default_value = instance
    values = {'Start Frame': float(start_frame)}
    values.update({k.replace('_', ' ').title(): v for k, v in params.items()})
    for item in ng.interface.items_tree:
        if item.item_type == 'SOCKET' and item.in_out == 'INPUT' and item.name in values:
            item.default_value = values[item.name]
    mod = ob.modifiers.new('HF_Burst', 'NODES')
    mod.node_group = ng
    return ob


# ---------------------------------------------------------------------------
# 演出の素材（パーティクルの形）
# ---------------------------------------------------------------------------
def fx_sources():
    col = collection('Hanafuda_FX_Source')
    col.hide_render = False
    src = {}

    def mesh_obj(name, verts, faces, mat):
        me = bpy.data.meshes.new(name)
        me.from_pydata(verts, [], faces)
        me.materials.append(mat)
        ob = bpy.data.objects.new(name, me)
        ob.location = (0, 0, -5)  # 画面の外
        col.objects.link(ob)
        ob.hide_viewport = False
        return ob

    s = 0.001
    src['paper'] = mesh_obj('HF_Src_Paper', [(-1.2 * s, -0.8 * s, 0), (1.1 * s, -0.9 * s, 0), (1.3 * s, 0.7 * s, 0), (-0.9 * s, 1.0 * s, 0)], [(0, 1, 2, 3)],
                            simple_material('HF_PaperFleck', (0.86, 0.82, 0.72), rough=0.8))
    src['gold'] = mesh_obj('HF_Src_Gold', [(-0.6 * s, -0.5 * s, 0), (0.7 * s, -0.3 * s, 0), (0.1 * s, 0.8 * s, 0)], [(0, 1, 2)],
                           simple_material('HF_GoldDust', (1.0, 0.62, 0.18), rough=0.18, metal=1.0, emit=2.6, emit_color=(1.0, 0.58, 0.12)))
    # 桜の花びら（先に切れ込みのある楕円）
    pv = []
    for k in range(16):
        a = 2 * math.pi * k / 16
        r = 1.0 - (0.35 if abs(a - math.pi / 2) < 0.25 else 0.0)
        pv.append((math.cos(a) * 1.4 * s * 0.7, math.sin(a) * 2.0 * s * r, 0))
    src['petal'] = mesh_obj('HF_Src_Petal', [(0, 0, 0)] + pv, [(0, i + 1, (i + 1) % 16 + 1) for i in range(16)],
                            simple_material('HF_Petal', (0.95, 0.42, 0.56), rough=0.5, emit=0.25, emit_color=(1.0, 0.5, 0.62)))
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=1, radius=0.45 * s)
    me = bpy.data.meshes.new('HF_Src_Spark')
    bm.to_mesh(me)
    bm.free()
    me.materials.append(simple_material('HF_Spark', (1.0, 0.85, 0.5), emit=5.0, emit_color=(1.0, 0.8, 0.42)))
    ob = bpy.data.objects.new('HF_Src_Spark', me)
    ob.location = (0, 0, -5)
    col.objects.link(ob)
    src['spark'] = ob
    return src


def ring_mesh():
    me = bpy.data.meshes.get('HF_RingMesh')
    if me:
        return me
    bm = bmesh.new()
    n = 64
    outer = [bm.verts.new((math.cos(2 * math.pi * i / n), math.sin(2 * math.pi * i / n), 0)) for i in range(n)]
    inner = [bm.verts.new((0.93 * math.cos(2 * math.pi * i / n), 0.93 * math.sin(2 * math.pi * i / n), 0)) for i in range(n)]
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new((inner[i], inner[j], outer[j], outer[i]))
    me = bpy.data.meshes.new('HF_RingMesh')
    bm.to_mesh(me)
    bm.free()
    return me


# ---------------------------------------------------------------------------
# アニメーションの補助
# ---------------------------------------------------------------------------
def fcurves_of(id_data):
    ad = id_data.animation_data
    if not ad or not ad.action:
        return []
    act = ad.action
    if hasattr(act, 'fcurves') and len(getattr(act, 'fcurves', [])):
        return list(act.fcurves)
    try:
        from bpy_extras.anim_utils import action_get_channelbag_for_slot
        cb = action_get_channelbag_for_slot(act, ad.action_slot)
        return list(cb.fcurves) if cb else []
    except Exception:
        out = []
        for layer in getattr(act, 'layers', []):
            for strip in layer.strips:
                for cb in strip.channelbags:
                    out += list(cb.fcurves)
        return out


def key(obj, path, frame, value=None, index=-1, interp=None, easing=None):
    """value を入れてキーを打つ。interp/easing はそのキーから次のキーまでの補間。"""
    if value is not None:
        if path.startswith('["'):
            obj[path[2:-2]] = value
        elif index >= 0:
            getattr(obj, path)[index] = value
        else:
            setattr(obj, path, value)
    obj.keyframe_insert(path, frame=frame, index=index)
    if interp:
        for fc in fcurves_of(obj.id_data):
            if fc.data_path.endswith(path) and (index < 0 or fc.array_index == index):
                for kp in fc.keyframe_points:
                    if abs(kp.co.x - frame) < 0.01:
                        kp.interpolation = interp
                        if easing:
                            kp.easing = easing


def key_prop(obj, prop, frames_values, interp='BEZIER', easing=None):
    for f, v in frames_values:
        key(obj, f'["{prop}"]', f, v, interp=interp, easing=easing)


# ---------------------------------------------------------------------------
# 場に出すアニメーション（本題）
# ---------------------------------------------------------------------------
FALL_FRAMES = 14


def play_card_animation(card_obj, start_frame, target=None, spin_deg=200.0, fx_collection=None):
    """札を空中から回しながら場（Z=0）に叩きつけ、着地でしなってパチンと戻す。
    ランク（hf_type）に応じて、紙の着地・輪郭の発光と光の粒・黄金の発光と金粉と桜吹雪とカメラの揺れを付ける。
    戻り値: 着地フレーム。"""
    sc = bpy.context.scene
    F0 = int(start_frame)
    FL = F0 + FALL_FRAMES
    tx, ty = (target if target is not None else card_obj.location.xy)
    rest_z = CARD_T / 2
    rest_rot = card_obj.rotation_euler.z if target is None else 0.0
    rank = card_obj.get('hf_type', 'kasu')
    fx_col = fx_collection or collection('Hanafuda_FX')
    rng = random.Random(card_obj.name)

    # --- 落下と回転 ---
    card_obj.rotation_mode = 'XYZ'
    side = rng.choice((-1, 1))
    start = Vector((tx + 0.045 * side, ty - 0.07, 0.11))
    key(card_obj, 'location', F0 - 1, Vector((start.x, start.y, 3.0)), interp='CONSTANT')  # 開始前は遠い上空（画面にも影にも入らない）
    key(card_obj, 'location', F0, start, interp='QUAD', easing='EASE_IN')
    key(card_obj, 'location', FL, Vector((tx, ty, rest_z)), interp='BEZIER')
    key(card_obj, 'rotation_euler', F0, Vector((math.radians(-55), math.radians(28 * side), rest_rot - math.radians(spin_deg * side))),
        interp='SINE', easing='EASE_OUT')
    key(card_obj, 'rotation_euler', FL - 2, Vector((math.radians(-4), math.radians(2 * side), rest_rot - math.radians(8 * side))),
        interp='LINEAR')
    key(card_obj, 'rotation_euler', FL, Vector((0, 0, rest_rot)), interp='BEZIER')
    # 着地の反動でほんの少し浮いて落ち着く
    key(card_obj, 'location', FL + 2, Vector((tx, ty, rest_z + 0.0012)))
    key(card_obj, 'location', FL + 4, Vector((tx, ty, rest_z)))

    # --- しなり（Bend）: 着地で反って、パチンと戻る ---
    if card_obj.data.shape_keys and 'Bend' in card_obj.data.shape_keys.key_blocks:
        kb = bend_key(card_obj)
        # 落ちる間は空気を受けて両端がわずかに下がり、着地でぐっと反ってからパチンと戻る
        for f, v in [(F0, 0.0), (FL - 1, -0.25), (FL, 0.0), (FL + 1, 1.0), (FL + 3, -0.45), (FL + 5, 0.22), (FL + 7, -0.08), (FL + 9, 0.0)]:
            kb.value = v
            kb.keyframe_insert('value', frame=f)

    # --- 発光の初期値 ---
    key_prop(card_obj, 'hf_glow', [(F0, 0.0), (FL - 1, 0.0)])
    key_prop(card_obj, 'hf_rim', [(F0, 0.0), (FL - 1, 0.0)])

    src = fx_sources_cached()
    land = (tx, ty, 0.0)
    tag = card_obj.name

    # 共通: 控えめな紙の着地（細かな紙片と、床に広がる薄い輪）
    make_burst(f'HF_FX_Paper_{tag}', land, src['paper'], FL, fx_col, count=14, speed=0.07, up=0.05, gravity=-0.9,
               drag=4.0, lifetime=0.55, size=1.0, spin=10.0, seed=rng.randint(0, 9999))
    ring(f'HF_FX_Ring_{tag}', land, FL, fx_col, color=(0.95, 0.92, 0.85), r0=0.024, r1=0.05, frames=9, alpha=0.18, emit=0.0)

    if rank == 'tane':
        # タネ: 絵の輪郭が淡く光り、小さな光の粒が少し舞う
        key_prop(card_obj, 'hf_rim', [(FL, 0.0), (FL + 3, 3.5), (FL + 18, 1.2), (FL + 45, 0.0)])
        make_burst(f'HF_FX_Spark_{tag}', land, src['spark'], FL + 1, fx_col, count=36, speed=0.06, up=0.09, gravity=0.02,
                   drag=1.2, lifetime=1.6, size=1.0, spin=0.0, seed=rng.randint(0, 9999), floor=0.002)

    elif rank == 'hikari':
        # 光札: 黄金の発光・金粉と桜吹雪の放射・カメラの揺れ
        key_prop(card_obj, 'hf_glow', [(FL, 0.0), (FL + 1, 4.5), (FL + 6, 2.8), (FL + 24, 1.0), (FL + 60, 0.25), (FL + 90, 0.0)])
        key_prop(card_obj, 'hf_rim', [(FL, 0.0), (FL + 2, 0.7), (FL + 30, 0.15), (FL + 60, 0.0)])
        make_burst(f'HF_FX_Gold_{tag}', (tx, ty, 0.002), src['gold'], FL, fx_col, count=320, speed=0.38, up=0.3,
                   gravity=-0.55, drag=2.6, lifetime=1.9, size=1.0, spin=16.0, seed=rng.randint(0, 9999))
        make_burst(f'HF_FX_Sakura_{tag}', (tx, ty, 0.003), src['petal'], FL + 1, fx_col, count=90, speed=0.28, up=0.24,
                   gravity=-0.16, drag=1.8, lifetime=2.8, size=0.75, spin=7.0, seed=rng.randint(0, 9999))
        make_burst(f'HF_FX_Spark_{tag}', (tx, ty, 0.002), src['spark'], FL, fx_col, count=50, speed=0.22, up=0.18,
                   gravity=-0.05, drag=1.5, lifetime=1.4, size=0.9, spin=0.0, seed=rng.randint(0, 9999), floor=0.002)
        ring(f'HF_FX_GoldRing_{tag}', land, FL, fx_col, color=GOLD, r0=0.025, r1=0.11, frames=12, alpha=0.45, emit=2.0)
        camera_shake(sc.camera, FL)
    return FL


_FX_SRC = {}


def fx_sources_cached():
    if not _FX_SRC or any(o.name not in bpy.data.objects for o in _FX_SRC.values()):
        _FX_SRC.clear()
        _FX_SRC.update(fx_sources())
    return _FX_SRC


def ring(name, loc, frame, col, color, r0, r1, frames, alpha, emit):
    """床に広がって消える輪（衝撃波）"""
    mat = simple_material(f'HF_RingMat_{name}', color, rough=0.6, emit=emit, emit_color=color, alpha_prop='hf_fade')
    me = ring_mesh().copy()
    me.materials.append(mat)
    ob = bpy.data.objects.new(name, me)
    ob.location = (loc[0], loc[1], 0.0002)
    col.objects.link(ob)
    ob['hf_fade'] = 0.0
    key(ob, 'scale', frame - 1, Vector((r0, r0, 1)), interp='CONSTANT')
    key(ob, 'scale', frame, Vector((r0, r0, 1)), interp='QUAD', easing='EASE_OUT')
    key(ob, 'scale', frame + frames, Vector((r1, r1, 1)))
    key_prop(ob, 'hf_fade', [(frame - 1, 0.0), (frame, alpha), (frame + frames, 0.0)], interp='LINEAR')
    return ob


def camera_shake(cam, frame, amp=0.0035, frames=10):
    """衝撃の揺れ。カメラ本来の位置は動かさず delta_location で重ねる。"""
    if cam is None:
        return
    rng = random.Random(frame)
    key(cam, 'delta_location', frame - 1, Vector((0, 0, 0)))
    for i in range(frames):
        k = (1 - i / frames) ** 2
        off = Vector((rng.uniform(-1, 1), rng.uniform(-1, 1), rng.uniform(-0.6, 0.6))) * amp * k
        key(cam, 'delta_location', frame + i, off, interp='LINEAR')
    key(cam, 'delta_location', frame + frames, Vector((0, 0, 0)))


# ---------------------------------------------------------------------------
# 舞台（場・光・カメラ・コンポジター）
# ---------------------------------------------------------------------------
def build_stage():
    col = collection('Hanafuda_Stage')
    bpy.ops.mesh.primitive_plane_add(size=1, location=(0, 0, 0))
    ba = bpy.context.active_object
    ba.name = 'HF_Ba'
    ba.scale = (0.9, 0.6, 1)
    link_only(ba, col)
    ba.data.materials.append(felt_material())

    cam_data = bpy.data.cameras.new('HF_Camera')
    cam_data.lens = 50
    cam_data.dof.use_dof = True
    cam_data.dof.aperture_fstop = 16
    cam = bpy.data.objects.new('HF_Camera', cam_data)
    col.objects.link(cam)
    target = bpy.data.objects.new('HF_CamTarget', None)
    target.location = (0, 0.004, 0.0)
    col.objects.link(target)
    cam.location = (0.0, -0.155, 0.13)
    tr = cam.constraints.new('TRACK_TO')
    tr.target = target
    tr.track_axis = 'TRACK_NEGATIVE_Z'
    tr.up_axis = 'UP_Y'
    cam_data.dof.focus_object = target
    bpy.context.scene.camera = cam

    def area(name, loc, rot, size, energy, color):
        ld = bpy.data.lights.new(name, 'AREA')
        ld.size = size
        ld.energy = energy
        ld.color = color
        ob = bpy.data.objects.new(name, ld)
        ob.location = loc
        ob.rotation_euler = rot
        col.objects.link(ob)
        return ob

    area('HF_Key', (-0.18, -0.12, 0.32), (math.radians(35), math.radians(-25), 0), 0.25, 3.2, (1.0, 0.95, 0.88))
    area('HF_Rim', (0.16, 0.22, 0.12), (math.radians(-60), math.radians(30), 0), 0.15, 1.6, (0.75, 0.82, 1.0))
    area('HF_Fill', (0.2, -0.2, 0.25), (math.radians(40), math.radians(35), 0), 0.4, 0.4, (0.9, 0.92, 1.0))

    world = bpy.data.worlds.get('HF_World') or bpy.data.worlds.new('HF_World')
    world.use_nodes = True
    bg = world.node_tree.nodes.get('Background')
    bg.inputs['Color'].default_value = (0.012, 0.016, 0.014, 1)
    bg.inputs['Strength'].default_value = 1.0
    bpy.context.scene.world = world
    return cam


def setup_render_and_compositor():
    sc = bpy.context.scene
    sc.render.engine = 'BLENDER_EEVEE'
    sc.render.fps = FPS
    sc.frame_start, sc.frame_end = 1, 150
    sc.render.resolution_x, sc.render.resolution_y = 1280, 720
    sc.eevee.taa_render_samples = 64
    if hasattr(sc.eevee, 'use_raytracing'):
        sc.eevee.use_raytracing = True
    sc.view_settings.view_transform = 'Standard'
    sc.view_settings.look = 'None'
    # 光る部分だけを強くにじませる（Fog Glow）
    ng = bpy.data.node_groups.get('HF_Compositor') or bpy.data.node_groups.new('HF_Compositor', 'CompositorNodeTree')
    ng.nodes.clear()
    if not any(i.name == 'Image' and i.in_out == 'OUTPUT' for i in ng.interface.items_tree):
        ng.interface.new_socket('Image', in_out='OUTPUT', socket_type='NodeSocketColor')
    rl = ng.nodes.new('CompositorNodeRLayers')
    rl.location = (-400, 0)
    glare = ng.nodes.new('CompositorNodeGlare')
    glare.location = (-100, 0)
    glare.inputs['Type'].default_value = 'Fog Glow'
    glare.inputs['Quality'].default_value = 'High'
    glare.inputs['Threshold'].default_value = 1.2
    glare.inputs['Size'].default_value = 0.45
    glare.inputs['Strength'].default_value = 0.65
    out = ng.nodes.new('NodeGroupOutput')
    out.location = (200, 0)
    ng.links.new(rl.outputs['Image'], glare.inputs['Image'])
    ng.links.new(glare.outputs['Image'], out.inputs[0])
    sc.compositing_node_group = ng
    sc.render.use_compositing = True


# ---------------------------------------------------------------------------
# 組み立て
# ---------------------------------------------------------------------------
def build_deck():
    img1, rgb1 = load_sheet('hanafuda_sheet_1.jpg')
    img2, rgb2 = load_sheet('hanafuda_sheet_2.jpg')
    regions, _, _ = hf_cells.card_regions(rgb1, rgb2)
    mats = {'face1': face_material('HF_Face_Sheet1', img1), 'face2': face_material('HF_Face_Sheet2', img2),
            'urushi': urushi_material()}
    deck = collection('Hanafuda_Deck')
    cards = []
    for cid in range(48):
        ob = make_card(cid, regions[cid], {1: img1, 2: img2}, mats, deck)
        # 画面の外（カメラの後ろ）に、月ごとの列で整列して置いておく
        month = DEFS[cid][0]
        k = cid % 4
        ob.location = (-0.33 + (month - 1) * 0.06, -0.75 - k * 0.07, CARD_T / 2)
        cards.append(ob)
    return cards


def field_copy(card, name):
    ob = card.copy()
    ob.data = card.data.copy()  # しなり（シェイプキー）を札ごとに動かすため、メッシュも複製
    ob.name = name
    ob.animation_data_clear()
    collection('Hanafuda_Field').objects.link(ob)
    return ob


def build_all():
    print('[hf] clean', flush=True)
    clean_scene()
    _FX_SRC.clear()
    setup_render_and_compositor()
    print('[hf] stage', flush=True)
    build_stage()
    print('[hf] deck', flush=True)
    cards = build_deck()
    print('[hf] fx', flush=True)
    collection('Hanafuda_Field')
    collection('Hanafuda_FX')
    fx_sources_cached()
    # テスト: 松のカス1（12 フレーム目）と 松に鶴（48 フレーム目）を場の中央へ
    kasu = field_copy(cards[2], 'Field_松のカス1')
    crane = field_copy(cards[0], 'Field_松に鶴')
    play_card_animation(kasu, 12, target=(-0.022, 0.0))
    play_card_animation(crane, 48, target=(0.022, 0.0))
    print('[hf] anim done', flush=True)
    bpy.context.scene.frame_set(1)
    print('[hf] frame_set done', flush=True)
    return cards


def save(path):
    bpy.ops.wm.save_as_mainfile(filepath=path, relative_remap=True)
    for img in bpy.data.images:
        if img.name.startswith('hanafuda_sheet'):
            img.filepath = '//' + img.name
    bpy.ops.wm.save_mainfile()


if __name__ == '__main__' or globals().get('HF_RUN', False):
    argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    build_all()
    blend = os.path.join(HERE, 'hanafuda_3d.blend')
    save(blend)
    print('saved', blend)
    if '--render-test' in argv:
        outdir = argv[argv.index('--render-test') + 1]
        os.makedirs(outdir, exist_ok=True)
        sc = bpy.context.scene
        sc.render.resolution_percentage = 50
        frames = [int(f) for f in argv[argv.index('--frames') + 1].split(',')] if '--frames' in argv else [8, 26, 27, 30, 55, 62, 63, 66, 72, 90]
        for f in frames:
            sc.frame_set(f)
            sc.render.filepath = os.path.join(outdir, f'f{f:03d}.png')
            bpy.ops.render.render(write_still=True)
            print('rendered frame', f)
    if '--render-video' in argv:
        out = argv[argv.index('--render-video') + 1]
        sc = bpy.context.scene
        sc.render.resolution_percentage = 50
        if hasattr(sc.render.image_settings, 'media_type'):
            sc.render.image_settings.media_type = 'VIDEO'
        sc.render.image_settings.file_format = 'FFMPEG'
        sc.render.ffmpeg.format = 'MPEG4'
        sc.render.ffmpeg.codec = 'H264'
        sc.render.filepath = out
        bpy.ops.render.render(animation=True)
        print('rendered video', out)
