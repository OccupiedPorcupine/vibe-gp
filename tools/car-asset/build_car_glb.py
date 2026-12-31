# Builds the car body .glb from the source .blend (issue #364). Run through build.mjs, which
# also packs it with gltfpack and writes public/models/car-2026.glb:
#
#   node tools/car-asset/build.mjs /path/to/Sketchfab_2025_05_08_14_43_34.blend
#
# or on its own:
#   blender --background --factory-startup <source.blend> --python tools/car-asset/build_car_glb.py -- \
#       --out /path/car.glb [--budget 70000] [--tex 1024] [--report /path/report.json]
#
# Source: "F1 2025 McLaren MCL39" by shunqi (CC BY 4.0,
# https://sketchfab.com/3d-models/f1-2025-mclaren-mcl39-c6194270002b401bb25be7e35ab56e34).
# The source .blend and its textures are not in the repo; pass the .blend on the command line.
#
# What it does (each step is a change to the original model, as CC BY asks us to note):
#  - moves the model into the game's car frame (src/car.js CAR_DIMS): glTF +Z forward, +Y up,
#    +X the car's left, the ground at y = 0, the body shortened 4.7% so the wheelbase is 3.4 m
#    with the axles at z = 1.75 / -1.65; each wheel is scaled about its hub to our radius and
#    the narrower 2026 tyre width (src/carBody.js TYRE_WIDTH) and placed on our half-track;
#  - cuts it into nodes named after our car.parts ids (src/carParts.js): nose, survivalCell,
#    sidepodL/R, engineCover, halo, mirrorL/R, gearbox, suspensionFL/FR/RL/RR, wheelFL/FR/RL/RR
#    (pivot at the hub), plus cockpit/headrest detail; the painted shell along straight seams. The
#    wings and the floor are cut into their parts too (stage 3): frontWing (the centre section),
#    frontWingL/R, frontFlapL/R, frontEndplateL/R; rearWingMount, rearWing, rearFlap,
#    rearEndplateL/R; floor, floorEdgeL/R, diffuser, each cut capped so a piece that comes away
#    looks solid. Each node's glTF extras say which livery part paints it ({"livery": "sidepod"} etc.);
#  - drops the 2025 front-wheel winglets (no wheel arches or winglets in 2026);
#  - reshapes it towards 2026: a three-element rear wing with no beam wing (the main plane and two
#    copies of the flap, 50/25/25 of the chord, slotted), on a 1.02 m span between new flat
#    endplates (the model's endplates and flap tips cut off);
#    the front wing loses its endplate winglets and comes in to a 1.794 m span; and the floor and
#    the lower bodywork are narrowed, the floor edge by 7.5 cm a side, tapering to nothing by
#    0.45 m up (sidepods, nose, engine cover and floor tunnels stay the 2025 car's);
#  - keeps the tyres (--drop-tyres drops them; the game recolours their compound markings) and
#    drops the front wheels' covers (2026 has none on the front axle);
#  - strips the McLaren livery: painted parts get a neutral grey and lose their colour,
#    roughness and metalness maps (those carry the sponsor shapes). Mechanical parts (tyres,
#    rims, suspension, exhaust, cockpit) keep their colour, roughness and metalness maps, less
#    the few papaya texels on them (unpapaya);
#  - drops the normal maps (baked for the source's dense mesh; --keep-normal-maps keeps them);
#  - decimates to the triangle budget and scales the textures down;
#  - exports a .glb (run gltfpack on it afterwards for Meshopt / KTX2).
import bpy, bmesh, sys, json, math
from mathutils import Vector, Matrix, Quaternion, kdtree

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
def arg(name, default=None):
    return argv[argv.index(name) + 1] if name in argv else default
OUT = arg('--out', '/tmp/car.glb')
BUDGET = int(arg('--budget', '70000'))
TEX = int(arg('--tex', '1024'))
REPORT = arg('--report')
DEBUG = '--debug-colors' in argv
KEEP_NORMALS = '--keep-normal-maps' in argv  # see below: off by default
DROP_TYRES = '--drop-tyres' in argv  # the file's tyres are kept (carAsset.js recolours their compound markings)

# ---- the game's car frame (src/car.js CAR_DIMS, src/carBody.js TYRE_WIDTH / CUTS) ----
FRONT_AXLE, REAR_AXLE, HALF_TRACK = 1.75, -1.65, 0.7625
# the hubs the model's suspension reaches as it is (where the wheels sat until #366 brought the
# track in): its corners are pulled in by the difference, so the arms still end in the wheels
SUSP_HUB = 0.8
RADIUS = {'F': 0.34, 'R': 0.36}
TYRE_W = {'F': 0.28, 'R': 0.375}
MIRROR_SHIFT = (0.02, 0.06)  # m: the mirrors moved inboard, down (carAsset.js GLASS follows)
NOSE_CUT = 2.0  # CUTS.nose: the nose ahead of the front bulkhead

# ---- the source model (measured): Blender Z up, nose towards -Y ----
SRC = {'frontY': -1.466, 'rearY': 2.102, 'ground': -0.543, 'radius': 0.36,
       'tyreW': {'F': 0.328, 'R': 0.405}}
K = (FRONT_AXLE - REAR_AXLE) / (SRC['rearY'] - SRC['frontY'])  # body length scale

def to_car(v):
    """Source Blender coords -> Blender coords of the car frame (exported to glTF as +Z fwd)."""
    # glTF export: (x, y, z)_blender -> (x, z, -y)_gltf, so car z = -blender y
    z_car = FRONT_AXLE - (v.y - SRC['frontY']) * K
    return Vector((v.x, -z_car, v.z - SRC['ground']))

def car_of(v):
    """Blender coords (already in the car frame) -> car frame (x left, y up, z forward)."""
    return Vector((v.x, v.z, -v.y))

scene = bpy.context.scene
for o in list(bpy.data.objects):
    if o.type != 'MESH':
        bpy.data.objects.remove(o, do_unlink=True)

def activate(o):
    bpy.ops.object.mode_set(mode='OBJECT') if bpy.context.object and bpy.context.object.mode != 'OBJECT' else None
    bpy.ops.object.select_all(action='DESELECT')
    o.select_set(True)
    bpy.context.view_layer.objects.active = o

# apply every object's transform so the mesh data is in world (source) coordinates
for o in list(bpy.data.objects):
    o.data = o.data.copy()
    activate(o)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

def split(o, pred, name):
    """Move the faces of o for which pred(face_centre_world, material_name) holds into a new object."""
    me = o.data
    mats = [s.material.name if s.material else '' for s in o.material_slots]
    bm = bmesh.new(); bm.from_mesh(me)
    sel = [f for f in bm.faces if pred(f.calc_center_median(), mats[f.material_index] if mats else '')]
    if not sel:
        bm.free(); return None
    new = bpy.data.meshes.new(name)
    bm2 = bm.copy()
    keep = set(f.index for f in sel)
    bmesh.ops.delete(bm2, geom=[f for f in bm2.faces if f.index not in keep], context='FACES')
    bmesh.ops.delete(bm, geom=sel, context='FACES')
    bm.to_mesh(me); bm.free()
    bm2.to_mesh(new); bm2.free()
    ob = bpy.data.objects.new(name, new)
    scene.collection.objects.link(ob)
    for m in o.data.materials:
        new.materials.append(m)
    return ob

O = {o.name: o for o in bpy.data.objects}
parts = {}  # node name -> (object, livery key or None)

# the 2025 front-wheel winglets go (2026: no wheel arches or winglets)
bpy.data.objects.remove(O['front_wheel_windlet'], do_unlink=True)

# ---- the 2026 reshape (stage 2 of #364): by script, on the source mesh before it is cut ----
# Source x is the car frame's x (the car's left) and its z is height above the ground less
# SRC['ground'], so these work in source coordinates.
def height(v):
    return v.z - SRC['ground']

def smoothstep(a, b, t):
    t = min(1.0, max(0.0, (t - a) / (b - a)))
    return t * t * (3 - 2 * t)

def islands(bm):
    """The mesh's loose parts: lists of faces joined by edges."""
    bm.faces.index_update()
    bm.faces.ensure_lookup_table()
    seen, out = set(), []
    for f in bm.faces:
        if f.index in seen:
            continue
        seen.add(f.index)
        stack, comp = [f], []
        while stack:
            g = stack.pop()
            comp.append(g)
            for e in g.edges:
                for h in e.link_faces:
                    if h.index not in seen:
                        seen.add(h.index)
                        stack.append(h)
        out.append(comp)
    return out

def drop_islands(o, pred):
    """Delete the loose parts of o whose bounds (x0, x1, y0, y1: |x| and height) pred accepts."""
    bm = bmesh.new(); bm.from_mesh(o.data)
    gone = []
    for comp in islands(bm):
        vs = {v for f in comp for v in f.verts}
        ax = [abs(v.co.x) for v in vs]; hy = [height(v.co) for v in vs]
        if pred(min(ax), max(ax), min(hy), max(hy)):
            gone.extend(comp)
    bmesh.ops.delete(bm, geom=gone, context='FACES')
    bm.to_mesh(o.data); bm.free(); o.data.update()
    return len(gone)

def move_x(o, f):
    for v in o.data.vertices:
        v.co.x = f(v.co)
    o.data.update()

# Rear wing: the 2026 layout, a three-element wing (main plane and two flaps) with no beam wing,
# on the code car's span.
# - The beam wing goes: its two elements are the loose parts between the swan neck (|x| < 0.09)
#   and the endplates (|x| > 0.4), under the main plane.
RESHAPE = {}
RESHAPE['beamWingFaces'] = drop_islands(O['rear_wing'], lambda x0, x1, y0, y1: x0 > 0.02 and x1 < 0.45 and y1 < 0.52)

# - The model's endplates and the flap's tip pieces go: everything outboard of RW_CLIP (where the
#   main plane and the flap are still plain wing) is cut off and the cuts capped. New endplates
#   are built after the decimation (below), so they stay flat plates.
RW_CLIP = 0.38
def clip_span(o, at):
    bm = bmesh.new(); bm.from_mesh(o.data)
    cut = []
    for s in (1, -1):
        res = bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=(s * at, 0, 0),
                                     plane_no=(s, 0, 0), clear_outer=True)
        cut += [e for e in res['geom_cut'] if isinstance(e, bmesh.types.BMEdge) and e.is_valid]
    bmesh.ops.holes_fill(bm, edges=[e for e in cut if e.is_valid], sides=0)
    bm.to_mesh(o.data); bm.free(); o.data.update()
clip_span(O['rear_wing'], RW_CLIP)

# - Three elements in the 2026 proportions: the main plane (kept as it is, about half the total
#   chord) and two flaps of a quarter each, both copies of the 2025 flap moved by a similarity in
#   the section plane (chord line onto chord line). Each flap's leading edge sits RW_SLOT behind
#   and above the trailing edge of the element before it (the slot), at a gentler angle than the
#   2025 DRS flap: RW_ANGLES from horizontal, rising aft.
RW_SLOT = (0.015, 0.014)  # m: forward overlap, gap up
RW_ANGLES = (16.0, 30.0)  # degrees
def to_section(c):  # source coords -> car frame (z forward, y up) as a complex number z + iy
    return complex(FRONT_AXLE - (c.y - SRC['frontY']) * K, c.z - SRC['ground'])
def from_section(w, c):
    c.y = SRC['frontY'] + (FRONT_AXLE - w.real) / K
    c.z = w.imag + SRC['ground']
def place_flaps(o):
    me = o.data
    mats = [sl.material.name if sl.material else '' for sl in o.material_slots]
    bm = bmesh.new(); bm.from_mesh(me)
    flap, main = [], []
    for comp in islands(bm):
        vs = {v for f in comp for v in f.verts}
        hy = [height(v.co) for v in vs]; ax = [abs(v.co.x) for v in vs]
        if mats[comp[0].material_index] == 'drs_puller' or max(ax) < 0.2:
            continue  # the actuator, the swan neck
        (flap if min(hy) > 0.84 else main).extend(comp)
    chord = lambda faces: (lambda ws: (max(ws, key=lambda w: w.real), min(ws, key=lambda w: w.real)))(
        [to_section(v.co) for v in {v for f in faces for v in f.verts}])
    m_le, m_te = chord(main)
    f_le, f_te = chord(flap)
    c_main = abs(m_te - m_le)
    targets, le = [], m_te + complex(*RW_SLOT)
    for ang in RW_ANGLES:
        te = le + c_main / 2 * complex(-math.cos(math.radians(ang)), math.sin(math.radians(ang)))
        targets.append((le, te))
        le = te + complex(*RW_SLOT)
    for t_le, t_te in targets:
        a = (t_te - t_le) / (f_te - f_le)
        dup = bmesh.ops.duplicate(bm, geom=flap)
        for v in (g for g in dup['geom'] if isinstance(g, bmesh.types.BMVert)):
            from_section(a * (to_section(v.co) - f_le) + t_le, v.co)
    bmesh.ops.delete(bm, geom=flap, context='FACES')
    bm.to_mesh(me); bm.free(); me.update()
    return round(c_main, 3), [round(abs(t - l), 3) for l, t in targets]
RESHAPE['mainChord'], RESHAPE['flapChords'] = place_flaps(O['rear_wing'])

# - The span: the elements reach RW_INNER + 2 mm (into the endplates built below, which run out
#   to RW_HALF: src/carBody.js REAR_WING span 0.5 + the plate, src/damage.js PARTS ±0.51). The
#   swan neck (|x| < RW_KEEP) stays as it is; the elements are stretched out to the plates.
RW_HALF, RW_PLATE_T, RW_KEEP = 0.51, 0.015, 0.09
RW_INNER = RW_HALF - RW_PLATE_T
rw_scale = (RW_INNER + 0.002 - RW_KEEP) / (RW_CLIP - RW_KEEP)
def rear_wing_x(c):
    a = abs(c.x)
    return c.x if a <= RW_KEEP else math.copysign(RW_KEEP + (a - RW_KEEP) * rw_scale, c.x)
move_x(O['rear_wing'], rear_wing_x)

# Front wing: the 2026 span, FW_SPAN wide over the endplates' outer faces. The 2025 winglets
# on the endplates' outer faces go; then the wing is pulled in: the centre section under the
# nose (|x| < FW_KEEP) stays, the elements outboard of it are squeezed and the endplates
# (|x| > FW_PLATE) are moved in and narrowed to the code car's plate, FW_PLATE_IN to FW_SPAN / 2.
FW_SPAN = 1.794  # m: the endplates' outer faces at ±0.897, as src/damage.js PARTS and carShape.js BOXES (#366)
FW_PLATE_IN = 0.866  # src/carBody.js FRONT_WING.span (0.865), the endplate's inner face, + 1 mm
FW_KEEP, FW_PLATE = 0.25, 0.97
RESHAPE['frontWingletFaces'] = drop_islands(O['front_wing'], lambda x0, x1, y0, y1: x0 > 1.0 and x1 > 1.03)
fw_out = max(abs(v.co.x) for v in O['front_wing'].data.vertices)
fw_scale = (FW_PLATE_IN - FW_KEEP) / (FW_PLATE - FW_KEEP)
fw_plate = (FW_SPAN / 2 - FW_PLATE_IN) / (fw_out - FW_PLATE)  # the plate's narrowing
def front_wing_x(c):
    a = abs(c.x)
    if a <= FW_KEEP:
        return c.x
    a = FW_KEEP + (a - FW_KEEP) * fw_scale if a < FW_PLATE else FW_PLATE_IN + (a - FW_PLATE) * fw_plate
    return math.copysign(a, c.x)
move_x(O['front_wing'], front_wing_x)
RESHAPE['frontWingSpan'] = round(2 * max(abs(v.co.x) for v in O['front_wing'].data.vertices), 4)

# Floor and lower bodywork: narrower, most at the floor and none from LOW_TOP up, so the floor
# edge comes in FLOOR_IN and the sidepods' lower flanks tuck in over it (a deeper undercut).
# One smooth function of position over the whole body mesh, so the parts it is later cut
# into still meet. The tub and the gearbox (|x| < LOW_KEEP) stay as they are.
FLOOR_IN, LOW_KEEP, LOW_BASE, LOW_TOP = 0.075, 0.25, 0.12, 0.45
body_out = max(abs(v.co.x) for v in O['main_body'].data.vertices if height(v.co) < LOW_BASE + 0.05)
low_scale = (body_out - FLOOR_IN - LOW_KEEP) / (body_out - LOW_KEEP)
def lower_body_x(c):
    a = abs(c.x)
    if a <= LOW_KEEP:
        return c.x
    s = low_scale + (1 - low_scale) * smoothstep(LOW_BASE, LOW_TOP, height(c))
    return math.copysign(LOW_KEEP + (a - LOW_KEEP) * s, c.x)
move_x(O['main_body'], lower_body_x)
RESHAPE['floorWidth'] = round(2 * max(abs(v.co.x) for v in O['main_body'].data.vertices if height(v.co) < LOW_BASE + 0.05), 4)
print('reshape', RESHAPE)

# wheels: one object per corner (tyre, rim, cover, nut, screws)
for src, ax in (('front_tire', 'F'), ('rear_tire', 'R')):
    o = O[src]
    for side, sgn in (('L', 1), ('R', -1)):
        ob = split(o, lambda c, m, s=sgn: c.x * s > 0, f'wheel{ax}{side}')
        parts[f'wheel{ax}{side}'] = (ob, None)
    bpy.data.objects.remove(o, do_unlink=True)

# suspension corners: by side and axle (front corner ahead of mid-wheelbase)
mid = (SRC['frontY'] + SRC['rearY']) / 2
o = O['suspension_units']
for ax, fn in (('F', lambda y: y < mid), ('R', lambda y: y >= mid)):
    for side, sgn in (('L', 1), ('R', -1)):
        ob = split(o, lambda c, m, s=sgn, f=fn: c.x * s > 0 and f(c.y), f'suspension{ax}{side}')
        parts[f'suspension{ax}{side}'] = (ob, None)
bpy.data.objects.remove(o, do_unlink=True)

# the wings whole for now: they are cut into their parts after the decimation (split_wings
# below), so the pieces still meet along the cuts
parts['frontWing'] = (O['front_wing'], 'frontWing')
parts['rearWing'] = (O['rear_wing'], 'rearWing')
parts['gearbox'] = (O['exhaust'], None)
parts['headrest'] = (O['headrest'], 'headrest')

# the body: by material, then the painted shell by region (in the car frame)
o = O['main_body']
def region(c):
    p = car_of(to_car(c))
    if p.y < 0.115 or (p.z < -1.6 and p.y < 0.3):
        return 'floor'
    if abs(p.x) > 0.27 and -1.2 < p.z < 0.55 and p.y < 0.62:
        return 'sidepodL' if p.x > 0 else 'sidepodR'
    if p.z < -0.15:
        return 'engineCover'
    return 'nose' if p.z > NOSE_CUT else 'survivalCell'
parts['halo'] = (split(o, lambda c, m: m == 'halo', 'halo'), 'halo')
for side, sgn in (('L', 1), ('R', -1)):
    parts[f'mirror{side}'] = (split(o, lambda c, m, s=sgn: m == 'mirror' and c.x * s > 0, f'mirror{side}'), 'mirror')
parts['cockpit'] = (split(o, lambda c, m: m == 'cam_tbone_misc', 'cockpit'), None)
# The painted shell's parts meet along straight seams: it is first cut along the planes that
# bound the regions (car frame: axis, value, and which faces the cut needs to reach), so each
# face lies wholly in one region and no seam steps along the triangles. (The decimation keeps
# open edges where they are, so the two sides of a seam still meet afterwards.)
SEAMS = [
    ('y', 0.115, lambda p: True),  # the floor's top
    ('z', -1.6, lambda p: p.y < 0.35), ('y', 0.3, lambda p: p.z < -1.55),  # the floor's tail
    ('x', 0.27, lambda p: -1.25 < p.z < 0.6 and p.y < 0.67), ('x', -0.27, lambda p: -1.25 < p.z < 0.6 and p.y < 0.67),
    ('z', -1.2, lambda p: abs(p.x) > 0.22 and p.y < 0.67), ('z', 0.55, lambda p: abs(p.x) > 0.22 and p.y < 0.67),
    ('y', 0.62, lambda p: abs(p.x) > 0.22 and -1.25 < p.z < 0.6),  # the sidepods
    ('z', -0.15, lambda p: True), ('z', NOSE_CUT, lambda p: True),  # the engine cover, the nose
]
def cut_seams(o):
    bm = bmesh.new(); bm.from_mesh(o.data)
    for axis, at, reach in SEAMS:
        # the plane in source coords (car x = source x, car y = height, car z runs back along source y)
        co = {'x': (at, 0, 0), 'y': (0, 0, at + SRC['ground']), 'z': (0, SRC['frontY'] + (FRONT_AXLE - at) / K, 0)}[axis]
        no = {'x': (1, 0, 0), 'y': (0, 0, 1), 'z': (0, 1, 0)}[axis]
        faces = [f for f in bm.faces if reach(car_of(to_car(f.calc_center_median())))]
        geom = list({e for f in faces for e in f.edges}) + list({v for f in faces for v in f.verts}) + faces
        bmesh.ops.bisect_plane(bm, geom=geom, plane_co=co, plane_no=no, dist=1e-6)
    bm.to_mesh(o.data); bm.free(); o.data.update()
cut_seams(o)
LIVERY = {'floor': 'floor', 'sidepodL': 'sidepod', 'sidepodR': 'sidepod', 'engineCover': 'engine',
          'nose': 'monocoque', 'survivalCell': 'monocoque'}
for name in ['floor', 'sidepodL', 'sidepodR', 'engineCover', 'nose']:
    parts[name] = (split(o, lambda c, m, n=name: region(c) == n, name), LIVERY[name])
o.name = 'survivalCell'
parts['survivalCell'] = (o, 'monocoque')
parts = {k: v for k, v in parts.items() if v[0] is not None}

# ---- into the car frame ----
for name, (ob, _) in parts.items():
    me = ob.data
    if name.startswith('wheel'):
        ax, side = name[5], name[6]
        hub_src = Vector((0, SRC['frontY'] if ax == 'F' else SRC['rearY'], SRC['ground'] + SRC['radius']))
        hub_src.x = sum(v.co.x for v in me.vertices) / len(me.vertices)  # (refined below from the tyre)
        tyre = [v.co for v in me.vertices]
        hub_src.x = (min(c.x for c in tyre) + max(c.x for c in tyre)) / 2
        s = RADIUS[ax] / SRC['radius']
        sx = TYRE_W[ax] / SRC['tyreW'][ax]
        for v in me.vertices:
            d = v.co - hub_src
            v.co = Vector((d.x * sx * s, d.y * s, d.z * s))  # relative to the hub (the node's pivot)
        hx = HALF_TRACK * (1 if side == 'L' else -1)
        z_car = FRONT_AXLE if ax == 'F' else REAR_AXLE
        ob.location = Vector((hx, -z_car, RADIUS[ax]))
    else:
        for v in me.vertices:
            v.co = to_car(v.co)
        if name.startswith('suspension'):
            # in to the hubs at HALF_TRACK: from the body mounts (unmoved) out to the outer ends
            xs = [abs(v.co.x) for v in me.vertices]
            a0, a1 = min(xs), max(xs)
            k = (a1 - (SUSP_HUB - HALF_TRACK) - a0) / (a1 - a0)
            for v in me.vertices:
                v.co.x = math.copysign(a0 + (abs(v.co.x) - a0) * k, v.co.x)
        if name.startswith('mirror'):
            # housings and stalks down onto the sidepods and a little inboard (#444)
            for v in me.vertices:
                v.co.x -= math.copysign(MIRROR_SHIFT[0], v.co.x)
                v.co.z -= MIRROR_SHIFT[1]
    me.update()

# The front wheels lose their covers (2026: no wheel covers on the front axle; the rears keep
# theirs), and with --drop-tyres every wheel its tyre (the game then draws its own)
WHEEL_DROP = {'F': {'front_wheel_cover'}, 'R': set()}
for name, (ob, _) in parts.items():
    if name.startswith('wheel'):
        drop = WHEEL_DROP[name[5]] | ({'front_tire', 'rear_tire'} if DROP_TYRES else set())
        slots = [sl.material.name if sl.material else '' for sl in ob.material_slots]
        bm = bmesh.new()
        bm.from_mesh(ob.data)
        gone = [f for f in bm.faces if slots[f.material_index] in drop]
        bmesh.ops.delete(bm, geom=gone, context='FACES')
        bm.to_mesh(ob.data)
        bm.free()
        ob.data.update()

# ---- materials: strip the livery from painted parts ----
PAINTED = {'main_body', 'halo', 'mirror', 'front_wing', 'front_wing_c', 'rear_wing', 'front_wheel_cover',
           'rear_wheel_cover', 'headrest'}
UV_PAINTED = {'main_body'}  # painted from a livery texture in the source's uv layout (the rest: solid paint)

def image_flat(img):
    """True if a normal map holds no real detail (all close to the flat 0.5, 0.5, 1)."""
    try:
        c = img.copy(); c.scale(64, 64)
        px = list(c.pixels); bpy.data.images.remove(c)
    except Exception:
        return False
    dev = max(max(abs(px[i] - 0.5), abs(px[i + 1] - 0.5)) for i in range(0, len(px), 4))
    return dev < 0.04

neutral = {}
def neutralise(mat):
    if mat.name in neutral:
        return neutral[mat.name]
    m = mat.copy()
    m.name = f'paint_{mat.name}'
    nt = m.node_tree
    bsdf = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
    for inp in ('Base Color', 'Roughness', 'Metallic'):
        for l in list(bsdf.inputs[inp].links):
            nt.links.remove(l)
    bsdf.inputs['Base Color'].default_value = (0.6, 0.6, 0.6, 1)
    if mat.name in UV_PAINTED:
        # a 4 px grey stand-in map, so the shell keeps its uvs through gltfpack (which drops
        # unused attributes): the game paints each team's livery texture in this uv layout
        img = bpy.data.images.get('paint_uv') or bpy.data.images.new('paint_uv', 4, 4)
        img.pixels = [0.6, 0.6, 0.6, 1.0] * 16
        tn = nt.nodes.new('ShaderNodeTexImage'); tn.image = img
        nt.links.new(tn.outputs['Color'], bsdf.inputs['Base Color'])
    bsdf.inputs['Roughness'].default_value = 0.35
    bsdf.inputs['Metallic'].default_value = 0.1
    nl = bsdf.inputs['Normal'].links
    if nl:
        tex = None
        n = nl[0].from_node
        while n is not None and n.type != 'TEX_IMAGE':
            ins = [i for i in n.inputs if i.links]
            n = ins[0].links[0].from_node if ins else None
        if n is not None and n.image is not None and image_flat(n.image):
            nt.links.remove(nl[0])
    # unused image nodes would still be exported by some exporter versions: drop them
    used = set()
    def walk(node):
        if node in used: return
        used.add(node)
        for i in node.inputs:
            for l in i.links: walk(l.from_node)
    out = next(n for n in nt.nodes if n.type == 'OUTPUT_MATERIAL')
    walk(out)
    for n in list(nt.nodes):
        if n not in used: nt.nodes.remove(n)
    neutral[mat.name] = m
    return m

for name, (ob, liv) in parts.items():
    for slot in ob.material_slots:
        if slot.material and slot.material.name in PAINTED:
            slot.link = 'OBJECT' if False else slot.link
            slot.material = neutralise(slot.material)

# drop unused material slots per object (the splits copied every slot)
for name, (ob, _) in parts.items():
    activate(ob)
    bpy.ops.object.material_slot_remove_unused()

# The source's normal maps were baked against its own 1M-triangle surfaces: on the decimated
# mesh they shade wrong (blotches on the tyres, streaks on the rims). Drop them unless asked;
# the fix is to re-bake normals from the source onto the decimated mesh (Cycles, selected to
# active), a later step.
if not KEEP_NORMALS:
    for m in {s.material for ob, _ in parts.values() for s in ob.material_slots if s.material}:
        if not m.node_tree: continue
        b = next((n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED'), None)
        if b:
            for l in list(b.inputs['Normal'].links):
                m.node_tree.links.remove(l)

# --bake-mesh: the painted shell (the main body's paint) as it is before the decimation, with its
# uvs, to its own .glb: tools/car-asset/bake-liveries.mjs paints the teams' liveries into its uv
# layout from it (its dense surface gives smooth normals, so the paint's edges come out clean)
BAKE_MESH = arg('--bake-mesh')
if BAKE_MESH:
    shell = []
    for name, (ob, _) in parts.items():
        slots = [sl.material.name if sl.material else '' for sl in ob.material_slots]
        if 'paint_main_body' not in slots:
            continue
        d = ob.copy(); d.data = ob.data.copy(); scene.collection.objects.link(d)
        bm = bmesh.new(); bm.from_mesh(d.data)
        bmesh.ops.delete(bm, geom=[f for f in bm.faces if slots[f.material_index] != 'paint_main_body'], context='FACES')
        bm.to_mesh(d.data); bm.free(); d.data.update()
        shell.append(d)
    bpy.ops.object.select_all(action='DESELECT')
    for d in shell:
        d.select_set(True)
    bpy.context.view_layer.objects.active = shell[0]
    bpy.ops.object.join()
    j = bpy.context.view_layer.objects.active
    j.name = 'shell'
    bpy.ops.export_scene.gltf(filepath=BAKE_MESH, export_format='GLB', export_yup=True, export_apply=True, use_selection=True,
                              export_materials='NONE', export_texcoords=True, export_normals=True, export_tangents=False,
                              export_lights=False, export_cameras=False)
    bpy.data.objects.remove(j, do_unlink=True)

# ---- decimate to the budget ----
def tri_count(ob):
    return sum(len(p.vertices) - 2 for p in ob.data.polygons)

# per-material share of the budget: hidden or tiny hardware gets almost nothing
WEIGHT = {'wheel_nut': 0.02, 'wheel_screw': 0.05, 'wheel_screw.001': 0.05, 'mirror': 0.15, 'paint_mirror': 0.15,
          'suspensions': 0.35, 'front_tire': 0.6, 'rear_tire': 0.6, 'wheel_rim': 0.6,
          'paint_front_wheel_cover': 0.3, 'paint_rear_wheel_cover': 0.3, 'cam_tbone_misc': 0.6,
          'paint_headrest': 0.4}

def split_by_material(ob):
    activate(ob)
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.mesh.separate(type='MATERIAL')
    bpy.ops.object.mode_set(mode='OBJECT')
    return [o for o in bpy.context.selected_objects]

before = sum(tri_count(ob) for ob, _ in parts.values())
pieces = []  # (part name, object, material, tris, weight)
for name, (ob, _) in list(parts.items()):
    for p in split_by_material(ob):
        mname = p.material_slots[0].material.name if p.material_slots and p.material_slots[0].material else ''
        pieces.append((name, p, mname, tri_count(p), WEIGHT.get(mname, 1.0)))
wsum = sum(t * w for _, _, _, t, w in pieces)
# what the steps after the decimation add (the rear endplates, the cuts into parts and their
# caps) comes out of the budget first, so the file ends up within it
AFTER_DECIMATION = 3000
for name, p, mname, t, w in pieces:
    ratio = min(1.0, (BUDGET - AFTER_DECIMATION) * w / wsum)
    if ratio < 0.999:
        activate(p)
        mod = p.modifiers.new('dec', 'DECIMATE')
        mod.decimate_type = 'COLLAPSE'
        mod.ratio = max(ratio, 0.002)
        mod.use_collapse_triangulate = True
        bpy.ops.object.modifier_apply(modifier=mod.name)
# join the pieces back into one object per part
for name, (ob, liv) in list(parts.items()):
    group = [p for n, p, *_ in pieces if n == name]
    activate(group[0])
    for g in group[1:]:
        g.select_set(True)
    bpy.ops.object.join()
    j = bpy.context.view_layer.objects.active
    j.name = name
    j.data.name = name
    if liv:
        j['livery'] = liv
    parts[name] = (j, liv)
# the rear wing's endplates (after the decimation, which would wreck a flat plate): a plate
# RW_PLATE_T thick at each end of the span, its outline the elements' side profile (convex hull)
# grown by RW_PLATE_MARGIN all round, with round corners, so its foot is a little under the main
# plane and it runs from the main plane's leading edge to the top flap's trailing edge
RW_PLATE_MARGIN = 0.03
def hull(pts):
    pts = sorted(set(pts))
    def half(seq):
        out = []
        for p in seq:
            while len(out) >= 2 and (out[-1][0] - out[-2][0]) * (p[1] - out[-2][1]) - (out[-1][1] - out[-2][1]) * (p[0] - out[-2][0]) <= 0:
                out.pop()
            out.append(p)
        return out
    lo, hi = half(pts), half(reversed(pts))
    return lo[:-1] + hi[:-1]  # counter-clockwise
def grown(poly, r, step=math.radians(15)):
    """The convex polygon grown by r: each corner becomes an arc."""
    out = []
    n = len(poly)
    for i in range(n):
        p0, p1, p2 = poly[i - 1], poly[i], poly[(i + 1) % n]
        a0 = math.atan2(p1[1] - p0[1], p1[0] - p0[0]) - math.pi / 2  # outward normal of the edge in
        a1 = math.atan2(p2[1] - p1[1], p2[0] - p1[0]) - math.pi / 2  # ... and of the edge out
        while a1 < a0:
            a1 += 2 * math.pi
        k = max(1, int((a1 - a0) / step))
        out += [(p1[0] + r * math.cos(a0 + (a1 - a0) * j / k), p1[1] + r * math.sin(a0 + (a1 - a0) * j / k)) for j in range(k + 1)]
    return out
def add_endplates(ob):
    me = ob.data
    slot = next(i for i, sl in enumerate(ob.material_slots) if sl.material and sl.material.name.endswith('rear_wing'))
    # the elements' section points (car frame z, y): Blender car-frame coords are (x, -z, y)
    sec = [(round(-v.co.y, 4), round(v.co.z, 4)) for v in me.vertices if abs(v.co.x) > 0.15]
    outline = grown(hull(sec), RW_PLATE_MARGIN)
    bm = bmesh.new(); bm.from_mesh(me)
    new = []
    for s in (1, -1):
        rings = [[bm.verts.new((s * x, -z, y)) for z, y in outline] for x in (RW_INNER, RW_HALF)]
        faces = [bm.faces.new(rings[0][::-1]), bm.faces.new(rings[1])]
        n = len(outline)
        faces += [bm.faces.new((rings[0][i], rings[0][(i + 1) % n], rings[1][(i + 1) % n], rings[1][i])) for i in range(n)]
        for f in faces:
            f.material_index = slot
        new += faces
    bmesh.ops.recalc_face_normals(bm, faces=new)
    bm.to_mesh(me); bm.free(); me.update()
    ys = [p[1] for p in outline]; zs = [p[0] for p in outline]
    return {'foot': round(min(ys), 3), 'top': round(max(ys), 3), 'front': round(max(zs), 3), 'back': round(min(zs), 3),
            'mainUnderside': round(min(p[1] for p in sec), 3)}
RESHAPE['rearEndplates'] = add_endplates(parts['rearWing'][0])
RESHAPE['rearWingSpan'] = round(2 * max(abs(v.co.x) for v in parts['rearWing'][0].data.vertices), 4)

# ---- the wings and the floor cut into their parts (stage 3 of #364) ----
# Into the code car's part ids (src/carParts.js JOINTS), so each piece hangs on that part's
# pivot (the code supplies every pivot) and comes away on its own in a crash. After the
# decimation, so the two sides of each cut share their vertices along it; each cut is a plane,
# and each side's opening along it is capped, so a piece that comes away looks solid.
def bm_of(ob):
    bm = bmesh.new(); bm.from_mesh(ob.data); return bm

def subset(bm, faces):
    """A copy of bm with only the given faces (and their edges and vertices)."""
    bm.faces.index_update()
    keep = {f.index for f in faces}
    b = bm.copy(); b.faces.ensure_lookup_table()
    bmesh.ops.delete(b, geom=[f for f in b.faces if f.index not in keep], context='FACES')
    return b

def merge(a, b):
    """a with b's geometry added (both from the same object, so the material slots agree); frees b."""
    tmp = bpy.data.meshes.new('tmp'); b.to_mesh(tmp); b.free()
    a.from_mesh(tmp); bpy.data.meshes.remove(tmp)
    return a

def cut(bm, co, no):
    """Cut bm along the plane through co (Blender coords) facing no: (the side the normal points
    to, the rest), each a new bmesh with its opening along the plane capped. Frees bm."""
    co, no = Vector(co), Vector(no).normalized()
    bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=co, plane_no=no, dist=1e-6)
    out = []
    for front in (True, False):
        b = bm.copy()
        bmesh.ops.delete(b, geom=[f for f in b.faces if ((f.calc_center_median() - co).dot(no) > 0) != front], context='FACES')
        on = lambda v: abs((v.co - co).dot(no)) < 1e-5
        rim = [e for e in b.edges if e.is_boundary and on(e.verts[0]) and on(e.verts[1])]
        if rim:
            CAPS[0] += len(bmesh.ops.holes_fill(b, edges=rim, sides=0)['faces'])
        out.append(b)
    bm.free()
    return out
CAPS = [0]

def island_info(comp):
    ps = [car_of(v.co) for v in {v for f in comp for v in f.verts}]
    return {'faces': comp, 'x0': min(p.x for p in ps), 'x1': max(p.x for p in ps), 'y0': min(p.y for p in ps),
            'y1': max(p.y for p in ps), 'z1': max(p.z for p in ps)}

def to_object(name, bm, like, livery):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me); bm.free()
    for m in like.data.materials:
        me.materials.append(m)
    ob = bpy.data.objects.new(name, me)
    scene.collection.objects.link(ob)
    if livery:
        ob['livery'] = livery
    activate(ob)
    bpy.ops.object.material_slot_remove_unused()
    return ob

def replace_part(name, pieces):
    """Swap parts[name] for the pieces ({id: bmesh}), which take its livery."""
    ob, liv = parts.pop(name)
    ob.name = f'_{name}'  # free the name for the piece that keeps it
    for k, b in pieces.items():
        if len(b.faces):
            parts[k] = (to_object(k, b, ob, liv), liv)
        else:
            b.free()
    bpy.data.objects.remove(ob, do_unlink=True)

# Front wing: the centre section under the nose (frontWing, |x| < FW_HINGE, src/carBody.js
# FRONT_WING.hinge, where each half's pivot is); each half outboard of it (frontWingL/R: the main
# plane and the small brackets); its two flaps (frontFlapL/R, which the active aero opens: from
# the hinge to the endplate, cut off at the endplate's inner face); the endplates
# (frontEndplateL/R, outboard of FW_PLATE_IN: the plate with its foot and top fins).
FW_HINGE = 0.3
def tree(verts):
    verts = list(verts)
    t = kdtree.KDTree(len(verts))
    for i, v in enumerate(verts):
        t.insert(v.co, i)
    t.balance()
    return t

def with_brackets(half, flap):
    """The half's small loose parts (the flaps' brackets and adjusters) that sit nearer the flaps
    than the main plane go with the flaps, so they move together: (half, flap)."""
    isl = islands(half)
    main = max(isl, key=len)
    near_main, near_flap = tree({v for f in main for v in f.verts}), tree(flap.verts)
    gap = lambda t, comp: min(t.find(v.co)[2] for v in {v for f in comp for v in f.verts})
    move = [f for comp in isl if comp is not main and gap(near_flap, comp) < gap(near_main, comp) for f in comp]
    if not move:
        return half, flap
    ids = {f.index for f in move}
    moved, kept = subset(half, move), subset(half, [f for f in half.faces if f.index not in ids])
    half.free()
    RESHAPE['frontBracketFaces'] = RESHAPE.get('frontBracketFaces', 0) + len(ids)
    return kept, merge(flap, moved)

def mark_flap_ends(bm, ob):
    """The flaps' inboard ends (which the hinge cut leaves with the centre section) in materials of
    their own, so the game paints them as the flaps rather than as the main plane:
    paint_front_wing_topflap on the top element, paint_front_wing_flap on the lower one (each the
    higher or lower of the two largest loose parts; a bracket goes with the one nearer its height)."""
    mats = [m.name if m else '' for m in ob.data.materials]
    if 'paint_front_wing' not in mats:
        return
    slot = {}
    for nm in ('paint_front_wing_flap', 'paint_front_wing_topflap'):
        if nm not in mats:
            m = bpy.data.materials.get(nm)
            if m is None:
                m = ob.data.materials[mats.index('paint_front_wing')].copy()
                m.name = nm
            ob.data.materials.append(m)
            mats.append(nm)
        slot[nm] = mats.index(nm)
    isl = sorted((island_info(c) for c in islands(bm)), key=lambda i: -len(i['faces']))
    if len(isl) < 2:
        return
    mid = lambda i: (i['y0'] + i['y1']) / 2
    hi, lo = sorted(isl[:2], key=mid, reverse=True)
    for i in isl:
        top = i is hi or (i is not lo and abs(mid(i) - mid(hi)) < abs(mid(i) - mid(lo)))
        for f in i['faces']:
            f.material_index = slot['paint_front_wing_topflap' if top else 'paint_front_wing_flap']
    RESHAPE['frontFlapEndFaces'] = RESHAPE.get('frontFlapEndFaces', 0) + len(bm.faces)

def split_front_wing():
    bm = bm_of(parts['frontWing'][0])
    isl = [island_info(c) for c in islands(bm)]
    # the flaps: each a loose part on one side, most of the half's span
    flaps = {k: [f for i in isl if i['x0'] * s > 0 and i['x1'] * s > 0 and i['x1'] - i['x0'] > 0.5 for f in i['faces']]
             for k, s in (('L', 1), ('R', -1))}
    flap_bm = {k: subset(bm, f) for k, f in flaps.items()}
    taken = {f.index for v in flaps.values() for f in v}
    bm.faces.index_update()
    rest = subset(bm, [f for f in bm.faces if f.index not in taken])
    bm.free()
    out = {}
    for k, s in (('L', 1), ('R', -1)):
        out[f'frontEndplate{k}'], rest = cut(rest, (s * FW_PLATE_IN, 0, 0), (s, 0, 0))
    for k, s in (('L', 1), ('R', -1)):
        out[f'frontWing{k}'], rest = cut(rest, (s * FW_HINGE, 0, 0), (s, 0, 0))
    for k, s in (('L', 1), ('R', -1)):
        tip, f = cut(flap_bm[k], (s * FW_PLATE_IN, 0, 0), (s, 0, 0))
        tip.free()  # inside the endplate
        out[f'frontFlap{k}'], inner = cut(f, (s * FW_HINGE, 0, 0), (s, 0, 0))
        mark_flap_ends(inner, parts['frontWing'][0])
        rest = merge(rest, inner)  # the flaps' inboard ends: the centre section
        out[f'frontWing{k}'], out[f'frontFlap{k}'] = with_brackets(out[f'frontWing{k}'], out[f'frontFlap{k}'])
    out['frontWing'] = rest
    replace_part('frontWing', out)
split_front_wing()

# Rear wing: by its loose parts. The swan neck (rearWingMount); the main plane, with the DRS
# actuator on it (rearWing); both flaps (rearFlap, which the active aero opens together); the
# endplates (rearEndplateL/R).
def split_rear_wing():
    ob = parts['rearWing'][0]
    mats = [sl.material.name if sl.material else '' for sl in ob.material_slots]
    bm = bm_of(ob)
    isl = [island_info(c) for c in islands(bm)]
    plates = {k: [i for i in isl if i['x0'] * s > 0.4 and i['x1'] - i['x0'] < 0.03] for k, s in (('L', 1), ('R', -1))}
    plate_ids = {id(i) for v in plates.values() for i in v}
    elements = sorted([i for i in isl if i['x0'] < 0.2 < i['x1']], key=lambda i: i['y0'])
    flap_ids = {id(i) for i in elements[1:]}
    neck = [i for i in isl if i['x1'] < 0.2 and i['x0'] > -0.2 and mats[i['faces'][0].material_index] != 'drs_puller']
    neck_ids = {id(i) for i in neck}
    out = {f'rearEndplate{k}': subset(bm, [f for i in v for f in i['faces']]) for k, v in plates.items()}
    out['rearFlap'] = subset(bm, [f for i in elements[1:] for f in i['faces']])
    out['rearWingMount'] = subset(bm, [f for i in neck for f in i['faces']])
    out['rearWing'] = subset(bm, [f for i in isl if id(i) not in plate_ids | flap_ids | neck_ids for f in i['faces']])
    bm.free()
    RESHAPE['rearSplit'] = {'plates': [len(v) for v in plates.values()], 'flaps': len(elements) - 1, 'neck': len(neck)}
    replace_part('rearWing', out)
split_rear_wing()

# Floor: the diffuser behind the throat (src/carBody.js FLOOR.throat; with the rear crash
# structure, which the floor's region took), then the edges outboard of FLOOR_EDGE (floorEdgeL/R,
# what tears off in a hit, src/damage.js PARTS 'floor').
FLOOR_THROAT, FLOOR_EDGE = -1.32, 0.6
def split_floor():
    out = {}
    out['diffuser'], rest = cut(bm_of(parts['floor'][0]), (0, -FLOOR_THROAT, 0), (0, 1, 0))  # Blender y = -z
    for k, s in (('L', 1), ('R', -1)):
        out[f'floorEdge{k}'], rest = cut(rest, (s * FLOOR_EDGE, 0, 0), (s, 0, 0))
    out['floor'] = rest
    replace_part('floor', out)
split_floor()
RESHAPE['capFaces'] = CAPS[0]

# The front rims' spokes (after the decimation, which would wreck them). The file's front rims
# are only an outer ring behind their covers, which 2026 cars don't have on the front axle: a
# barrel, a hub and RIM_SPOKES spokes, dished from the hub out to the ring, in a dark satin metal.
RIM_SPOKES = 10
def add_spokes(ob, s):
    me = ob.data
    mat = bpy.data.materials.get('rim_spokes')
    if mat is None:
        mat = bpy.data.materials.new('rim_spokes')
        mat.use_nodes = True
        b = next(n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
        b.inputs['Base Color'].default_value = (0.02, 0.02, 0.022, 1)
        b.inputs['Metallic'].default_value = 0.7
        b.inputs['Roughness'].default_value = 0.32
    me.materials.append(mat)
    slot = len(me.materials) - 1
    bm = bmesh.new(); bm.from_mesh(me)
    faces = []
    def ring(r, x, n):  # wheel frame (Blender): x across, the wheel turning in y-z
        return [bm.verts.new((x, r * math.cos(2 * math.pi * k / n), r * math.sin(2 * math.pi * k / n))) for k in range(n)]
    def band(a, b, inward):
        n = len(a)
        for k in range(n):
            q = (a[k], a[(k + 1) % n], b[(k + 1) % n], b[k])
            faces.append(bm.faces.new(q if inward else q[::-1]))
    # the barrel (seen from inside the wheel), and the hub behind the nut
    out, inn = ring(0.186, s * 0.066, 32), ring(0.186, -s * 0.125, 32)
    band(out, inn, s > 0)
    h0, h1 = ring(0.062, s * 0.034, 16), ring(0.062, s * 0.052, 16)
    band(h1, h0, s < 0)
    faces.append(bm.faces.new(h1 if s > 0 else h1[::-1]))
    # the spokes: a box each, tapering out to the ring and dished outwards
    for k in range(RIM_SPOKES):
        a = 2 * math.pi * (k + 0.5) / RIM_SPOKES
        u, w = (math.cos(a), math.sin(a)), (-math.sin(a), math.cos(a))
        vs = []
        for r, half, x in ((0.055, 0.012, 0.046), (0.19, 0.008, 0.07)):
            for dx in (-0.006, 0.006):
                for side in (-1, 1):
                    vs.append(bm.verts.new((s * (x + dx), r * u[0] + side * half * w[0], r * u[1] + side * half * w[1])))
        box = bmesh.ops.convex_hull(bm, input=vs)
        faces += [f for f in box['geom'] if isinstance(f, bmesh.types.BMFace)]
    for f in faces:
        f.material_index = slot
    bmesh.ops.recalc_face_normals(bm, faces=faces[32:])  # (not the barrel's: it faces inwards)
    bm.to_mesh(me); bm.free(); me.update()
# Each wheel's parts turned and centred on the spin axis (x through the hub), after the decimation
# (which moves their extremes). In the source the front wheels are tilted 2.2 degrees off x (tyre,
# rim and nut alike) and their rims sit 6 mm off centre (nut and screws 2 to 5 mm); spun about x,
# a face then swings sideways and an edge up and down every turn, the wobble seen at any speed.
# A round part's axis is found by the line fit of a surface of revolution (every facet's normal line
# meets the axis: (a x n).(p - c) = 0, area weighted, least squares in a = (1, ay, az) and
# c = (0, cy, cz), three Gauss-Newton steps); the part is turned about the hub until that axis is x
# (three passes), then moved so its extent across the axle is centred on it. The hub's parts (the
# nut, its castellations defeat the fit; the screws, a ring of bolts and a pin) turn with the rim
# they are fixed to. scripts/asset-check.mjs measures the same.
# (A vertex two materials share moves with the first.)
ROUND_WHEEL_PARTS = ('_tire', 'wheel_rim', 'wheel_cover')
def revolution_axis(me, polys):
    F = [(p.center.copy(), p.normal.copy(), p.area) for p in polys if p.area > 0]
    q = [0.0, 0.0, 0.0, 0.0]
    def g(q, f):
        a = Vector((1, q[0], q[1])); c = Vector((0, q[2], q[3]))
        return a.cross(f[1]).dot(f[0] - c)
    for _ in range(3):
        M = [[0.0] * 5 for _ in range(4)]
        for f in F:
            r = g(q, f)
            J = []
            for k in range(4):
                t = q[:]; t[k] += 1e-6
                J.append((g(t, f) - r) / 1e-6)
            for i in range(4):
                for j in range(4):
                    M[i][j] += f[2] * J[i] * J[j]
                M[i][4] -= f[2] * J[i] * r
        for i in range(4):
            p_ = max(range(i, 4), key=lambda k: abs(M[k][i]))
            M[i], M[p_] = M[p_], M[i]
            for k in range(4):
                if k != i:
                    f_ = M[k][i] / M[i][i]
                    for j in range(i, 5):
                        M[k][j] -= f_ * M[i][j]
        q = [q[i] + M[i][4] / M[i][i] for i in range(4)]
    return Vector((1, q[0], q[1])).normalized()

RESHAPE['wheelSquaring'] = {}
for name, (ob, _) in parts.items():
    if not name.startswith('wheel'):
        continue
    me = ob.data
    slots = [sl.material.name if sl.material else '' for sl in ob.material_slots]
    owner = {}
    for poly in me.polygons:
        for i in poly.vertices:
            owner.setdefault(i, poly.material_index)
    groups = {slot: [me.vertices[i] for i, m in owner.items() if m == k] for k, slot in enumerate(slots)}
    groups = {slot: vs for slot, vs in groups.items() if vs}
    turned, done = {}, {}
    round_ = {slot: any(k in slot for k in ROUND_WHEEL_PARTS) for slot in groups}
    for slot, vs in sorted(groups.items(), key=lambda kv: not round_[kv[0]]):
        if round_[slot]:
            k = slots.index(slot)
            polys = [p for p in me.polygons if p.material_index == k]
            q = Quaternion()
            for _ in range(3):
                dq = revolution_axis(me, polys).rotation_difference(Vector((1, 0, 0)))
                for v in vs:
                    v.co = dq @ v.co
                me.update()
                q = dq @ q
            turned[slot] = q
        else:
            q = turned.get('wheel_rim', Quaternion())
            for v in vs:
                v.co = q @ v.co
        cy = (min(v.co.y for v in vs) + max(v.co.y for v in vs)) / 2
        cz = (min(v.co.z for v in vs) + max(v.co.z for v in vs)) / 2
        for v in vs:
            v.co.y -= cy
            v.co.z -= cz
        done[slot] = {'turned': round(math.degrees(q.angle), 2), 'moved': [round(cy * 1000, 1), round(cz * 1000, 1)], 'round': round_[slot]}
    me.update()
    RESHAPE['wheelSquaring'][name] = done

for name in ('wheelFL', 'wheelFR'):
    add_spokes(parts[name][0], 1 if name.endswith('L') else -1)

after = sum(tri_count(ob) for ob, _ in parts.values())

# smooth shading with a sharp-edge angle, so the decimated surfaces stay smooth
# (the wheels all smooth: decimated tyre sidewalls get sliver triangles that an angle split
# turns into speckles)
for name, (ob, _) in parts.items():
    activate(ob)
    if name.startswith('wheel'):
        bpy.ops.object.shade_smooth()
        continue
    try:
        bpy.ops.object.shade_auto_smooth(angle=math.radians(40))
    except Exception:
        bpy.ops.object.shade_smooth()

# ---- textures down to size ----
used_imgs = set()
for name, (ob, _) in parts.items():
    for s in ob.material_slots:
        if s.material and s.material.node_tree:
            for n in s.material.node_tree.nodes:
                if n.type == 'TEX_IMAGE' and n.image:
                    used_imgs.add(n.image)
tex_report = []
def size_for(name):
    """Texture size by what it is on: small hardware gets little, the tyre lettering the most."""
    small = ('wheel_nut', 'wheel_screw', 'drs_puller', 'exthaust')
    if name.startswith(small):
        return TEX // 4
    if name.startswith(('front_tire', 'rear_tire')) and 'BaseColor' in name:
        return TEX
    return TEX // 2
for img in used_imgs:
    w, h = img.size
    t = size_for(img.name)
    if w > t:
        img.scale(t, int(h * t / w))
    tex_report.append((img.name, img.size[0], img.size[1]))

# The mechanical parts' textures carry a few McLaren papaya texels (on the suspension's nose
# mounts): those go to the texture's own median colour, so no team shows papaya there. A texel
# is papaya by its hue (red high, green half-way, blue low; the tyres' compound red has no green
# and the exhaust's heat tint isn't saturated enough), and the texels next to one go too.
def unpapaya(img):
    import numpy as np
    w, h = img.size
    px = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(px)
    px = px.reshape(h, w, 4)
    r, g, b = px[..., 0], px[..., 1], px[..., 2]
    m = (r > 0.55) & (r - b > 0.4) & (g > 0.22) & (g < 0.75) & (r - g > 0.2)
    if not m.any():
        return 0
    grow = m.copy()
    for dy in (-1, 0, 1):
        for dx in (-1, 0, 1):
            grow |= np.roll(np.roll(m, dy, 0), dx, 1)
    px[grow, :3] = np.median(px[~grow, :3], axis=0)
    img.pixels.foreach_set(px.ravel())
    img.update()
    return int(m.sum())
RESHAPE['unpapaya'] = {img.name: n for img in used_imgs
                       if not img.name.startswith(('front_tire', 'rear_tire', 'exthaust')) and (n := unpapaya(img))}

# debug: a flat colour per part, to check the cuts
if DEBUG:
    import random
    for name, (ob, _) in parts.items():
        m = bpy.data.materials.new(f'dbg_{name}')
        random.seed(name)
        m.diffuse_color = (random.random(), random.random(), random.random(), 1)
        ob.data.materials.clear(); ob.data.materials.append(m)

for o in list(bpy.data.objects):
    if o.name not in parts:
        bpy.data.objects.remove(o, do_unlink=True)

bpy.ops.object.select_all(action='DESELECT')
COPYRIGHT = ('"F1 2025 McLaren MCL39" by shunqi '
             '(https://sketchfab.com/3d-models/f1-2025-mclaren-mcl39-c6194270002b401bb25be7e35ab56e34), '
             'licensed under CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/). '
             'Modified for Vibe GP: see tools/car-asset/build_car_glb.py')
fmt = 'WEBP'
try:
    bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', export_yup=True, export_apply=True,
                              export_extras=True, export_image_format=fmt, export_tangents=False,
                              export_copyright=COPYRIGHT,
                              export_lights=False, export_cameras=False)
except TypeError:
    fmt = 'JPEG'
    bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', export_yup=True, export_apply=True,
                              export_extras=True, export_image_format=fmt)

rep = {'before': before, 'after': after, 'parts': {k: tri_count(v[0]) for k, v in parts.items()},
       'reshape': RESHAPE, 'livery': {k: v[1] for k, v in parts.items()}, 'textures': sorted(tex_report), 'imageFormat': fmt,
       'materials': sorted({s.material.name for ob, _ in parts.values() for s in ob.material_slots if s.material})}
print('REPORT', json.dumps(rep))
if REPORT:
    json.dump(rep, open(REPORT, 'w'), indent=1)
