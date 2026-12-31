# Blender (headless) half of tools/scenery-asset/crowd/build.mjs: makes the grandstand crowd's
# people with MPFB (MakeHuman for Blender) from MakeHuman's own CC0 system assets, poses them for a
# grandstand seat, and renders each from a few angles into the impostor atlas src/grandstands.js
# draws (one textured quad per spectator, turned to face the camera).
#
#   Blender --background --factory-startup --python build_crowd.py -- --out DIR [--preview]
#
# Needs MPFB installed in the Blender user resources the run sees (BLENDER_USER_RESOURCES) and
# the MakeHuman system assets and poses unpacked into MPFB's user data folder; build.mjs does both.
#
# Writes into DIR:
#   crowd-albedo.png  RGBA: colour (lit only by ambient occlusion) and coverage
#   crowd-mask.png    RGBA, at half the size: R shirt, G trousers (the game tints those per
#                     spectator), BA the normal's x and y in the view's frame (x right, y up,
#                     z towards the camera)
#   crowd.json        the layout: cell size in pixels and metres, views, people
# With --preview, a quick solid-shaded contact sheet (preview.png) and nothing else.
import bpy, sys, os, math, json, time
import numpy as np
from mathutils import Vector
import addon_utils

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
def arg(name, default=None):
    return argv[argv.index(name) + 1] if name in argv else default
OUT = os.path.abspath(arg('--out', '.'))
PREVIEW = '--preview' in argv
ONLY = arg('--only')  # a comma list of people (indices), for trying things out
SS = 2  # rendered at twice the cell's resolution, then averaged down

# The atlas: each person seen from VIEWS degrees off their front (the camera on their left; the
# game mirrors the cells for the right), in cells CELL_W x CELL_H pixels covering CELL_M metres:
# the cell's bottom edge is the floor under the person's feet, its centre line the pivot the game
# turns the quad about (PIVOT_FWD in front of the hips, so a seated person's knees fit).
VIEWS = [0, 30, 60, 90]
CELL_W, CELL_H = 128, 256
CELL_M = (1.1, 2.2)
COLS = 16
PIVOT_FWD = 0.3
SAMPLES = 48

addon_utils.enable('io_anim_bvh', default_set=True)
mod = addon_utils.enable('bl_ext.user_default.mpfb', default_set=True)
if mod is None:
    raise RuntimeError('MPFB is not installed in this Blender user resources folder (see build.mjs)')
from bl_ext.user_default.mpfb.services.humanservice import HumanService
from bl_ext.user_default.mpfb.services.animationservice import AnimationService
from bl_ext.user_default.mpfb.services.locationservice import LocationService
DATA = LocationService.get_user_data()

# ---------------------------------------------------------------- the people
# race: (african, asian, caucasian); skin: MakeHuman's skin for that age, race and sex.
# suit: the outfit (shirt and trousers, or a dress); the game recolours both, so only its shape
# counts. pose: see POSES.
RACE = {'af': (0.9, 0.05, 0.05), 'as': (0.05, 0.9, 0.05), 'ca': (0.05, 0.05, 0.9), 'mx': (0.3, 0.2, 0.5)}
P = lambda **k: k
PEOPLE = [
    P(g=1, age=0.5, w=0.6, mu=0.5, h=0.5, race='ca', skin='young_caucasian_male', suit='male_casualsuit04', shoes='shoes02', hair='short02', pose='lap'),
    P(g=0, age=0.48, w=0.5, mu=0.4, h=0.45, race='as', skin='young_asian_female', suit='female_casualsuit01', shoes='shoes03', hair='ponytail01', pose='knees'),
    P(g=1, age=0.7, w=0.8, mu=0.4, h=0.55, race='ca', skin='middleage_caucasian_male', suit='male_casualsuit01', shoes='shoes01', hair='short04', pose='back'),
    P(g=1, age=0.52, w=0.55, mu=0.7, h=0.6, race='af', skin='young_african_male', suit='male_casualsuit03', shoes='shoes05', hair='short01', pose='lean'),
    P(g=0, age=0.7, w=0.65, mu=0.4, h=0.4, race='ca', skin='middleage_caucasian_female', suit='female_casualsuit02', shoes='shoes04', hair='bob01', pose='lap'),
    P(g=1, age=0.5, w=0.5, mu=0.5, h=0.65, race='as', skin='young_asian_male', suit='male_casualsuit05', shoes='shoes02', hair='short03', pose='knees'),
    P(g=0, age=0.5, w=0.45, mu=0.5, h=0.55, race='af', skin='young_african_female', suit='female_sportsuit01', shoes='shoes06', hair='afro01', pose='cheer'),
    P(g=1, age=0.88, w=0.6, mu=0.3, h=0.45, race='ca', skin='old_caucasian_male', suit='male_casualsuit06', shoes='shoes01', hair='short04', hat='fedora01', pose='back'),
    P(g=1, age=0.55, w=0.7, mu=0.6, h=0.5, race='mx', skin='young_caucasian_male', suit='male_worksuit01', shoes='shoes05', hair='short01', pose='lean'),
    P(g=0, age=0.5, w=0.55, mu=0.45, h=0.5, race='ca', skin='young_caucasian_female', suit='female_casualsuit01', shoes='shoes03', hair='long01', pose='lap'),
    P(g=1, age=0.7, w=0.65, mu=0.5, h=0.5, race='af', skin='middleage_african_male', suit='male_casualsuit02', shoes='shoes02', hair='short02', pose='knees'),
    P(g=1, age=0.46, w=0.45, mu=0.55, h=0.55, race='ca', skin='young_caucasian_male', suit='male_casualsuit03', shoes='shoes06', hair='short03', pose='wave'),
    P(g=0, age=0.72, w=0.6, mu=0.4, h=0.45, race='as', skin='middleage_asian_female', suit='female_casualsuit02', shoes='shoes04', hair='bob02', pose='knees'),
    P(g=1, age=0.6, w=0.75, mu=0.5, h=0.6, race='ca', skin='middleage_caucasian_male', suit='male_casualsuit05', shoes='shoes01', hair='short01', pose='lean'),
    P(g=0, age=0.5, w=0.5, mu=0.5, h=0.5, race='mx', skin='young_caucasian_female', suit='female_sportsuit01', shoes='shoes06', hair='braid01', pose='clap'),
    P(g=1, age=0.5, w=0.6, mu=0.5, h=0.45, race='as', skin='young_asian_male', suit='male_casualsuit01', shoes='shoes05', hair='short04', pose='lap'),
    P(g=0, age=0.86, w=0.6, mu=0.3, h=0.4, race='ca', skin='old_caucasian_female', suit='female_casualsuit02', shoes='shoes04', hair='bob01', pose='back'),
    P(g=1, age=0.5, w=0.55, mu=0.6, h=0.55, race='af', skin='young_african_male', suit='male_casualsuit06', shoes='shoes02', hair='afro01', pose='cheer'),
    P(g=1, age=0.55, w=0.6, mu=0.5, h=0.5, race='ca', skin='young_caucasian_male', suit='male_casualsuit02', shoes='shoes01', hair='short02', pose='standing02'),
    P(g=0, age=0.5, w=0.5, mu=0.45, h=0.5, race='ca', skin='young_caucasian_female', suit='female_casualsuit01', shoes='shoes03', hair='ponytail01', pose='standing01'),
    P(g=1, age=0.7, w=0.7, mu=0.5, h=0.55, race='as', skin='middleage_asian_male', suit='male_worksuit01', shoes='shoes05', hair='short03', pose='standing04'),
    P(g=0, age=0.55, w=0.55, mu=0.5, h=0.55, race='af', skin='young_african_female', suit='female_casualsuit02', shoes='shoes06', hair='braid01', pose='standing03'),
    P(g=1, age=0.5, w=0.5, mu=0.6, h=0.6, race='mx', skin='young_caucasian_male', suit='male_casualsuit04', shoes='shoes02', hair='short01', hat='fedora_cocked', pose='standing02'),
    P(g=1, age=0.62, w=0.65, mu=0.5, h=0.5, race='af', skin='middleage_african_male', suit='male_casualsuit05', shoes='shoes01', hair='short04', pose='lap'),
]

# Seated poses: each bone aimed along a direction in the person's frame (facing -Y, Z up, +X
# their left); a '.R' bone mirrors its '.L' entry. Standing ones are MakeHuman's own poses (BVH).
LEGS = {'upperleg01.L': (0.12, -1, 0.04), 'lowerleg01.L': (0.03, -0.1, -1), 'foot.L': (0.05, -1, -0.5)}
ARMS = {
    'lap': {'upperarm01.L': (0.1, -0.22, -1), 'lowerarm01.L': (-0.2, -1, -0.55)},
    'knees': {'upperarm01.L': (0.14, -0.45, -1), 'lowerarm01.L': (0.0, -1, -0.75)},
    'lean': {'upperarm01.L': (0.1, -0.4, -1), 'lowerarm01.L': (-0.45, -1, -0.3)},
    'back': {'upperarm01.L': (0.16, 0.05, -1), 'lowerarm01.L': (-0.1, -1, -0.45)},
    'cheer': {'upperarm01.L': (0.6, -0.15, 1), 'lowerarm01.L': (0.2, -0.1, 1)},
    'clap': {'upperarm01.L': (0.25, -0.7, -0.6), 'lowerarm01.L': (-0.7, -0.6, 0.55)},
}
SPINE = {'lean': (0, -0.2, 1), 'back': (0, 0.12, 1), 'clap': (0, -0.05, 1)}
SEATED = {
    'lap': ARMS['lap'], 'knees': ARMS['knees'], 'lean': ARMS['lean'], 'back': ARMS['back'], 'cheer': ARMS['cheer'], 'clap': ARMS['clap'],
    # one arm up (the left), the other in the lap
    'wave': {'upperarm01.L': (0.45, -0.2, 1), 'lowerarm01.L': (0.25, -0.1, 1), 'upperarm01.R': (-0.1, -0.22, -1), 'lowerarm01.R': (0.2, -1, -0.55)},
}


def mirror(d):
    out = {}
    for k, v in d.items():
        out[k] = v
        if k.endswith('.L'):
            r = k[:-2] + '.R'
            out.setdefault(r, (-v[0], v[1], v[2]))
    return out


def clear():
    for coll in (bpy.data.objects, bpy.data.meshes, bpy.data.armatures, bpy.data.materials, bpy.data.images, bpy.data.node_groups, bpy.data.actions, bpy.data.cameras, bpy.data.lights):
        for x in list(coll):
            try:
                coll.remove(x)
            except Exception:
                pass


def build_person(spec):
    a, s, c = RACE[spec['race']]
    macro = {'gender': float(spec['g']), 'age': spec['age'], 'muscle': spec['mu'], 'weight': spec['w'], 'proportions': 0.5,
             'height': spec['h'], 'cupsize': 0.5, 'firmness': 0.5, 'race': {'african': a, 'asian': s, 'caucasian': c}}
    human = HumanService.create_human(macro_detail_dict=macro, scale=0.1)
    rig = HumanService.add_builtin_rig(human, 'default')
    HumanService.set_character_skin(os.path.join(DATA, 'skins', spec['skin'], spec['skin'] + '.mhmat'), human, skin_type='MAKESKIN')
    assets = [('clothes', spec['suit'], 'Clothes'), ('clothes', spec['shoes'], 'Clothes'), ('eyes', 'low-poly', 'Eyes'),
              ('eyebrows', 'eyebrow001' if spec['g'] else 'eyebrow009', 'Eyebrows')]
    if spec.get('hair'):
        assets.append(('hair', spec['hair'], 'Hair'))
    if spec.get('hat'):
        assets.append(('clothes', spec['hat'], 'Clothes'))
    objs = {}
    for folder, name, kind in assets:
        f = os.path.join(DATA, folder, name, name + '.mhclo')
        objs[name] = HumanService.add_mhclo_asset(f, human, asset_type=kind, subdiv_levels=0, material_type='MAKESKIN')
    return human, rig, objs


def pose(rig, kind):
    if kind.startswith('standing'):
        AnimationService.import_bvh_file_as_pose(rig, os.path.join(DATA, 'poses', kind, kind + '.bvh'))
        bpy.context.view_layer.update()
        return
    inv = rig.matrix_world.inverted().to_3x3()
    dirs = {}
    dirs['spine05'] = SPINE.get(kind, (0, -0.08, 1))
    dirs.update(mirror(LEGS))
    dirs.update(mirror(SEATED[kind]))
    dirs['neck01'] = (0, -0.18, 1)
    for name, d in dirs.items():
        pb = rig.pose.bones[name]
        bpy.context.view_layer.update()
        M = pb.matrix.copy()
        cur = (M.to_3x3() @ Vector((0, 1, 0))).normalized()
        q = cur.rotation_difference((inv @ Vector(d)).normalized())
        N = q.to_matrix().to_4x4() @ M
        N.translation = M.translation
        pb.matrix = N
    bpy.context.view_layer.update()


LEG_BONES = ('pelvis', 'upperleg', 'lowerleg', 'foot', 'toe')


def mask_clothes(obj):
    """Colour attribute 'vgp_mask' on an outfit: (1,0,0) shirt, (0,1,0) trousers, by each vertex's
    strongest bone (the legs' and the pelvis's: trousers)."""
    me = obj.data
    names = {g.index: g.name for g in obj.vertex_groups}
    attr = me.color_attributes.new('vgp_mask', 'FLOAT_COLOR', 'POINT')
    for v in me.vertices:
        best, bw = None, 0.0
        for ge in v.groups:
            n = names.get(ge.group, '')
            if n.startswith('Delete') or n.startswith('mhmask') or ge.weight <= bw:
                continue
            best, bw = n, ge.weight
        legs = best is not None and best.startswith(LEG_BONES)
        attr.data[v.index].color = (0.0, 1.0, 0.0, 1.0) if legs else (1.0, 0.0, 0.0, 1.0)


def clothes_material(obj, folder, name):
    """The outfit, to be tinted in the game: no print, just its folds (its ambient occlusion map, if
    it has one) and normal map, and the mask as an AOV."""
    m = bpy.data.materials.new('vgp_' + name)
    m.use_nodes = True
    nt = m.node_tree
    for n in list(nt.nodes):
        nt.nodes.remove(n)
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    bsdf = nt.nodes.new('ShaderNodeBsdfPrincipled')
    bsdf.inputs['Roughness'].default_value = 0.9
    nt.links.new(bsdf.outputs[0], out.inputs['Surface'])
    d = os.path.join(DATA, folder, name)
    ao = next((f for f in os.listdir(d) if f.endswith('_ao.png')), None)
    nrm = next((f for f in os.listdir(d) if f.endswith('_normal.png')), None)
    if ao:
        t = nt.nodes.new('ShaderNodeTexImage')
        t.image = bpy.data.images.load(os.path.join(d, ao))
        t.image.colorspace_settings.name = 'Non-Color'
        mixn = nt.nodes.new('ShaderNodeMix')
        mixn.data_type = 'RGBA'
        mixn.inputs['Factor'].default_value = 0.6
        mixn.inputs[6].default_value = (0.85, 0.85, 0.85, 1)
        mul = nt.nodes.new('ShaderNodeMath')
        mul.operation = 'MULTIPLY'
        mul.inputs[1].default_value = 0.85
        nt.links.new(t.outputs['Color'], mul.inputs[0])
        nt.links.new(mul.outputs[0], mixn.inputs[7])
        nt.links.new(mixn.outputs[2], bsdf.inputs['Base Color'])
    else:
        bsdf.inputs['Base Color'].default_value = (0.85, 0.85, 0.85, 1)
    if nrm:
        t = nt.nodes.new('ShaderNodeTexImage')
        t.image = bpy.data.images.load(os.path.join(d, nrm))
        t.image.colorspace_settings.name = 'Non-Color'
        nm = nt.nodes.new('ShaderNodeNormalMap')
        nm.inputs['Strength'].default_value = 0.6
        nt.links.new(t.outputs['Color'], nm.inputs['Color'])
        nt.links.new(nm.outputs[0], bsdf.inputs['Normal'])
    attr = nt.nodes.new('ShaderNodeAttribute')
    attr.attribute_name = 'vgp_mask'
    aov = nt.nodes.new('ShaderNodeOutputAOV')
    aov.aov_name = 'mask'
    nt.links.new(attr.outputs['Color'], aov.inputs['Color'])
    obj.data.materials.clear()
    obj.data.materials.append(m)


def scene_extent(objs):
    dg = bpy.context.evaluated_depsgraph_get()
    pts = []
    for o in objs:
        e = o.evaluated_get(dg)
        me = e.to_mesh()
        mw = e.matrix_world
        pts.extend(mw @ v.co for v in me.vertices)
        e.to_mesh_clear()
    return np.array([tuple(p) for p in pts])


def setup_render(sc):
    sc.render.engine = 'CYCLES'
    sc.cycles.device = 'CPU'
    sc.cycles.samples = SAMPLES
    sc.cycles.use_adaptive_sampling = False
    sc.cycles.use_denoising = False
    sc.cycles.max_bounces = 4
    sc.cycles.pixel_filter_type = 'BLACKMAN_HARRIS'
    sc.cycles.filter_width = 1.5
    sc.render.film_transparent = True
    sc.render.resolution_x, sc.render.resolution_y = CELL_W * SS, CELL_H * SS
    sc.render.resolution_percentage = 100
    if sc.world is None:
        sc.world = bpy.data.worlds.new('w')
    sc.world.light_settings.distance = 0.25  # ambient occlusion reach (m)
    vl = sc.view_layers[0]
    vl.use_pass_diffuse_color = True
    vl.use_pass_ambient_occlusion = True
    vl.use_pass_normal = True
    if 'mask' not in [a.name for a in vl.aovs]:
        a = vl.aovs.add()
        a.name = 'mask'
        a.type = 'COLOR'
    # each pass to an EXR of its own through the compositor (Blender 5's multilayer writer keeps
    # only the combined pass)
    nt = bpy.data.node_groups.new('vgp_passes', 'CompositorNodeTree')
    sc.compositing_node_group = nt
    rl = nt.nodes.new('CompositorNodeRLayers')
    outs = {}
    for key, sock in PASSES.items():
        fo = nt.nodes.new('CompositorNodeOutputFile')
        fo.file_name = key
        fo.format.media_type = 'IMAGE'
        fo.format.file_format = 'OPEN_EXR'
        fo.format.color_depth = '32'
        fo.file_output_items.new('RGBA', '')
        nt.links.new(rl.outputs[sock], fo.inputs[0])
        outs[key] = fo
    return outs


PASSES = {'combined': 'Image', 'albedo': 'Diffuse Color', 'ao': 'Ambient Occlusion', 'normal': 'Normal', 'mask': 'mask'}


def render_views(sc, outs, pivot, tmp):
    """Renders every view; returns {view: dict of HxWxC float arrays}."""
    import OpenImageIO as oiio
    cam = bpy.data.cameras.new('cam')
    cam.type = 'ORTHO'
    cam.ortho_scale = CELL_M[1]
    cam.sensor_fit = 'VERTICAL'
    co = bpy.data.objects.new('cam', cam)
    sc.collection.objects.link(co)
    sc.camera = co
    res = {}
    for ang in VIEWS:
        a = math.radians(ang)
        d = Vector((math.sin(a), -math.cos(a), 0.0))  # from the pivot towards the camera
        tgt = Vector((pivot[0], pivot[1], CELL_M[1] / 2))
        co.location = tgt + d * 20
        co.rotation_euler = (-d).to_track_quat('-Z', 'Y').to_euler()
        bpy.context.view_layer.update()
        vdir = os.path.join(tmp, f'view{ang}')
        os.makedirs(vdir, exist_ok=True)
        for f in os.listdir(vdir):
            os.remove(os.path.join(vdir, f))
        for fo in outs.values():
            fo.directory = vdir
        bpy.ops.render.render()
        px = {}
        for f in os.listdir(vdir):
            key = next(k for k in PASSES if f.startswith(k))
            inp = oiio.ImageInput.open(os.path.join(vdir, f))
            spec = inp.spec()
            px[key] = inp.read_image(0, 0, 0, spec.nchannels, 'float')
            inp.close()
        R = np.array(co.matrix_world.to_3x3())  # camera axes (columns) in the world
        nC = px['normal'][..., :3] @ R  # world -> camera frame
        res[ang] = {
            'alpha': px['combined'][..., 3],
            'albedo': px['albedo'][..., :3],
            'ao': px['ao'][..., :1],
            'normal': nC,
            'mask': px['mask'][..., :2],
        }
    return res


def downsample(a):
    h, w = a.shape[0] // SS, a.shape[1] // SS
    return a.reshape(h, SS, w, SS, *a.shape[2:]).mean(axis=(1, 3))


def bleed(rgb, alpha, iters=12):
    """Spreads the colour of covered pixels into the empty ones round them (so the texture's
    smaller mip levels don't pull in black at the edges)."""
    rgb = rgb.copy()
    have = alpha > 0.02
    H, W = alpha.shape
    for _ in range(iters):
        acc = np.zeros_like(rgb)
        n = np.zeros(alpha.shape)
        hp = np.pad(have, 1)
        cp = np.pad(rgb, ((1, 1), (1, 1), (0, 0)))
        for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1), (1, 1), (1, -1), (-1, 1), (-1, -1)):
            sh = hp[1 + dy:1 + dy + H, 1 + dx:1 + dx + W]
            acc += cp[1 + dy:1 + dy + H, 1 + dx:1 + dx + W] * sh[..., None]
            n += sh
        grow = (~have) & (n > 0)
        rgb[grow] = acc[grow] / n[grow][:, None]
        have = have | grow
    # whatever is left: the cell's mean colour
    if (~have).any() and have.any():
        rgb[~have] = rgb[have].mean(0)
    return rgb


def cell(views):
    """The view's cell pixels: albedo RGBA and mask RGBA (float 0..1), top row first."""
    out = {}
    for ang, v in views.items():
        a = downsample(v['alpha'])
        pre = lambda x: downsample(x * v['alpha'][..., None])  # the passes add up over coverage
        safe = np.maximum(a, 1e-4)[..., None]
        alb = pre(v['albedo']) / safe
        ao = pre(v['ao']) / safe
        nrm = pre(v['normal'])
        ln = np.linalg.norm(nrm, axis=-1, keepdims=True)
        nrm = np.where(ln > 1e-4, nrm / np.maximum(ln, 1e-4), np.array([0, 0, 1.0]))
        msk = np.clip(pre(v['mask']) / safe, 0, 1)
        lit = alb * (0.35 + 0.65 * np.clip(ao, 0, 1))  # baked ambient occlusion
        srgb = np.where(lit <= 0.0031308, lit * 12.92, 1.055 * np.power(np.clip(lit, 0.0031308, None), 1 / 2.4) - 0.055)
        a = np.clip(a, 0, 1)
        col = bleed(np.clip(srgb, 0, 1), a)
        mb = bleed(np.concatenate([msk, nrm[..., :2] * 0.5 + 0.5], -1), a)
        # rows: EXR's first row is the top of the image
        out[ang] = (np.concatenate([col, a[..., None]], -1), mb)
    return out


def write_png(path, arr):
    import OpenImageIO as oiio
    h, w, c = arr.shape
    o = oiio.ImageOutput.create(path)
    o.open(path, oiio.ImageSpec(w, h, c, 'uint8'))
    o.write_image(np.round(np.clip(arr, 0, 1) * 255).astype(np.uint8))
    o.close()


def preview(people):
    sc = bpy.context.scene
    sheet = []
    for i, spec in people:
        clear()
        human, rig, objs = build_person(spec)
        pose(rig, spec['pose'])
        sc.render.engine = 'BLENDER_WORKBENCH'
        sc.display.shading.light = 'STUDIO'
        sc.display.shading.color_type = 'TEXTURE'
        sc.render.film_transparent = True
        sc.render.resolution_x, sc.render.resolution_y = CELL_W * 2, CELL_H * 2
        sc.render.image_settings.file_format = 'PNG'
        meshes = [o for o in bpy.data.objects if o.type == 'MESH']
        pts = scene_extent(meshes)
        root = rig.matrix_world @ rig.pose.bones['root'].head
        pivot = (root.x, root.y - PIVOT_FWD)
        for o in [rig] + [o for o in meshes if o.parent is None]:
            o.location.z -= pts[:, 2].min()
        cam = bpy.data.cameras.new('cam'); cam.type = 'ORTHO'; cam.ortho_scale = CELL_M[1]; cam.sensor_fit = 'VERTICAL'
        co = bpy.data.objects.new('cam', cam); sc.collection.objects.link(co); sc.camera = co
        row = []
        for ang in VIEWS:
            a = math.radians(ang)
            d = Vector((math.sin(a), -math.cos(a), 0.0))
            tgt = Vector((pivot[0], pivot[1], CELL_M[1] / 2))
            co.location = tgt + d * 20
            co.rotation_euler = (-d).to_track_quat('-Z', 'Y').to_euler()
            p = os.path.join(OUT, f'pv_{i}_{ang}.png')
            sc.render.filepath = p
            bpy.ops.render.render(write_still=True)
            row.append(p)
        sheet.append(row)
        print('PREVIEW', i, spec['pose'], 'extent', np.round(pts.min(0), 2).tolist(), np.round(pts.max(0), 2).tolist(), 'pivot', np.round(pivot, 3).tolist())
    print('SHEET', json.dumps(sheet))


def main():
    os.makedirs(OUT, exist_ok=True)
    people = list(enumerate(PEOPLE))
    if ONLY:
        keep = {int(x) for x in ONLY.split(',')}
        people = [p for p in people if p[0] in keep]
    if PREVIEW:
        preview(people)
        return
    sc = bpy.context.scene
    rows = (len(PEOPLE) * len(VIEWS) + COLS - 1) // COLS
    albedo = np.zeros((rows * CELL_H, COLS * CELL_W, 4))
    mask = np.zeros((rows * CELL_H, COLS * CELL_W, 4))
    report = []
    tmp = os.path.join(OUT, 'tmp')
    os.makedirs(tmp, exist_ok=True)
    for i, spec in people:
        t0 = time.time()
        clear()
        human, rig, objs = build_person(spec)
        pose(rig, spec['pose'])
        mask_clothes(objs[spec['suit']])
        clothes_material(objs[spec['suit']], 'clothes', spec['suit'])
        meshes = [o for o in bpy.data.objects if o.type == 'MESH']
        pts = scene_extent(meshes)
        root = rig.matrix_world @ rig.pose.bones['root'].head
        pivot = (root.x, root.y - PIVOT_FWD)
        for o in [rig] + [o for o in meshes if o.parent is None]:
            o.location.z -= pts[:, 2].min()
        bpy.context.view_layer.update()
        outs = setup_render(sc)
        cells = cell(render_views(sc, outs, pivot, tmp))
        for k, ang in enumerate(VIEWS):
            idx = i * len(VIEWS) + k
            r, c = divmod(idx, COLS)
            albedo[r * CELL_H:(r + 1) * CELL_H, c * CELL_W:(c + 1) * CELL_W] = cells[ang][0]
            mask[r * CELL_H:(r + 1) * CELL_H, c * CELL_W:(c + 1) * CELL_W] = cells[ang][1]
        ext = pts - [pivot[0], pivot[1], pts[:, 2].min()]
        report.append({'i': i, 'pose': spec['pose'], 'height': round(float(ext[:, 2].max()), 3),
                       'x': [round(float(ext[:, 0].min()), 3), round(float(ext[:, 0].max()), 3)],
                       'y': [round(float(ext[:, 1].min()), 3), round(float(ext[:, 1].max()), 3)], 'secs': round(time.time() - t0, 1)})
        print('PERSON', json.dumps(report[-1]), flush=True)
    write_png(os.path.join(OUT, 'crowd-albedo.png'), albedo)
    write_png(os.path.join(OUT, 'crowd-mask.png'), mask.reshape(mask.shape[0] // 2, 2, mask.shape[1] // 2, 2, 4).mean(axis=(1, 3)))
    layout = {
        'cell': [CELL_W, CELL_H], 'cellMetres': list(CELL_M), 'pivotForward': PIVOT_FWD, 'cols': COLS, 'rows': rows, 'views': VIEWS,
        'people': [{'pose': p['pose'], 'seated': not p['pose'].startswith('standing'), 'cheer': p['pose'] in ('cheer', 'wave', 'clap')} for p in PEOPLE],
        'report': report,
    }
    with open(os.path.join(OUT, 'crowd.json'), 'w') as f:
        json.dump(layout, f, indent=1)


main()
