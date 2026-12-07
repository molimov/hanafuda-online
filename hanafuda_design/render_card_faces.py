"""サイトで使う札の表の画像（48 枚）を Blender で描き出す。
blender -b -P render_card_faces.py -- <出力フォルダ>

build_hanafuda_3d.py と同じ札・質感（和紙の凹凸・絵の具の盛り上がり・黒い芯の縁）を、
真上から平行投影で撮る。光は左上から少し寝かせて当て、凹凸の陰影が分かるようにする。
"""
import math
import os
import sys

import bpy

HERE = os.path.dirname(os.path.abspath(__file__))
g = {'__name__': 'hf_faces', '__file__': os.path.join(HERE, 'build_hanafuda_3d.py')}
exec(open(g['__file__'], encoding='utf-8').read(), g)

out_dir = sys.argv[sys.argv.index('--') + 1]
os.makedirs(out_dir, exist_ok=True)
W, H, T = g['CARD_W'], g['CARD_H'], g['CARD_T']

g['clean_scene']()
cards = g['build_deck']()
sc = bpy.context.scene
for ob in list(sc.objects):
    if ob.type == 'CAMERA' or ob.type == 'LIGHT':
        bpy.data.objects.remove(ob, do_unlink=True)

# 撮影台
cam_data = bpy.data.cameras.new('HF_FaceCam')
cam_data.type = 'ORTHO'
cam_data.ortho_scale = H
cam_data.sensor_fit = 'VERTICAL'
cam = bpy.data.objects.new('HF_FaceCam', cam_data)
cam.location = (0, 0, 0.3)
sc.collection.objects.link(cam)
sc.camera = cam
key = bpy.data.lights.new('HF_FaceKey', 'AREA')
key.size = 0.25
key.energy = 2.2
key.color = (1.0, 0.97, 0.92)
k = bpy.data.objects.new('HF_FaceKey', key)
k.location = (-0.12, 0.14, 0.22)
k.rotation_euler = (math.radians(-30), math.radians(-25), 0)
sc.collection.objects.link(k)
world = bpy.data.worlds.get('HF_FaceWorld') or bpy.data.worlds.new('HF_FaceWorld')
world.use_nodes = True
world.node_tree.nodes['Background'].inputs['Color'].default_value = (0.75, 0.75, 0.78, 1)
world.node_tree.nodes['Background'].inputs['Strength'].default_value = 0.28
sc.world = world

sc.render.engine = 'BLENDER_EEVEE'
sc.eevee.taa_render_samples = 32
sc.render.resolution_x, sc.render.resolution_y = 384, round(384 * H / W)
sc.render.resolution_percentage = 100
sc.render.film_transparent = True
sc.render.use_compositing = False
sc.view_settings.view_transform = 'Standard'
sc.view_settings.look = 'None'
sc.render.image_settings.file_format = 'WEBP'
sc.render.image_settings.quality = 88
sc.render.image_settings.color_mode = 'RGBA'


def shoot(ob, path, back=False):
    for o in cards:
        o.hide_render = o is not ob
    ob.location = (0, 0, 0)
    ob.rotation_euler = (0, math.pi if back else 0, 0)
    sc.render.filepath = path
    bpy.ops.render.render(write_still=True)


for ob in cards:
    shoot(ob, os.path.join(out_dir, f"{ob['hf_id']:02d}.webp"))
    print('face', ob['hf_id'], flush=True)
# 裏面はサイトの CSS（漆黒に金の細線）で描くので画像は作らない
