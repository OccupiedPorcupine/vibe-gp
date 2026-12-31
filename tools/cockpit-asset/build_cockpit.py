# Blender (headless) half of tools/cockpit-asset/build.mjs: models the player's steering wheel to
# src/wheelLayout.js and makes the driver's gloved hands and arms with MPFB (MakeHuman for Blender)
# from MakeHuman's CC0 system assets, posed on the wheel's grips, and exports them to one .glb in
# the wheel frame (x to the car's left, y up, z forward; the face towards the driver at -z).
#
#   Blender --background --factory-startup --python build_cockpit.py -- --layout L.json --out DIR [--preview]
#
# Needs MPFB installed in the Blender user resources the run sees (BLENDER_USER_RESOURCES); build.mjs
# sets that up. Writes into DIR:
#   cockpit.glb       the wheel's meshes (by material: carbon, rubber, face, screen, caps, trim) and
#                     the arms (material glove): one skinned mesh, bones upper/fore/hand _L and _R
#                     (no dots: three's loader takes them out of node names),
#                     its COLOR_0 the tint masks (R the race suit's sleeve, G the glove's strap)
#   hands-albedo.png  the arms' colour (the tinted parts light grey), 1024 x 1024
#   hands-normal.png  their tangent-space normal map (OpenGL: +y up), 1024 x 1024
#   report.json       triangle counts, the grips' and the arms' measures
# With --preview, solid-shaded renders (preview_*.png) and nothing else.
import bpy, bmesh, sys, os, math, json
from mathutils import Vector, Matrix, Quaternion
import addon_utils

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
def arg(name, default=None):
    return argv[argv.index(name) + 1] if name in argv else default
OUT = os.path.abspath(arg('--out', '.'))
PREVIEW = '--preview' in argv
L = json.load(open(arg('--layout')))
os.makedirs(OUT, exist_ok=True)
TEX = 1024
SLEEVE_UV = 0.4  # the sleeve's texture density, as a share of the hand's


def W(x, y, z):
    """A wheel-frame point (the glTF frame) in Blender's (z up): the exporter turns it back."""
    return Vector((x, -z, y))


def X(sx):
    return -sx  # the driver's right is the wheel frame's -x


def clear():
    for coll in (bpy.data.objects, bpy.data.meshes, bpy.data.armatures, bpy.data.materials, bpy.data.images, bpy.data.cameras):
        for x in list(coll):
            coll.remove(x)


MATS = {}
def material(name, rgb=(0.5, 0.5, 0.5), rough=0.6, metal=0.0):
    if name not in MATS:
        m = bpy.data.materials.new(name)
        b = m.node_tree.nodes.get('Principled BSDF')
        b.inputs['Base Color'].default_value = (*rgb, 1)
        b.inputs['Roughness'].default_value = rough
        b.inputs['Metallic'].default_value = metal
        m.diffuse_color = (*rgb, 1)
        MATS[name] = m
    return MATS[name]


def obj_from_bm(name, bm, mat, smooth=True):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    if smooth:
        for p in me.polygons:
            p.use_smooth = True
    me.materials.append(mat)
    o = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(o)
    return o


def paint(o, rgb):
    """A vertex colour (linear) over the whole of o."""
    me = o.data
    a = me.color_attributes.get('Col') or me.color_attributes.new('Col', 'FLOAT_COLOR', 'POINT')
    for d in a.data:
        d.color = (*rgb, 1.0)
    return o


def srgb_hex(h):
    def lin(c):
        c /= 255
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
    return (lin((h >> 16) & 255), lin((h >> 8) & 255), lin(h & 255))


def join(objs, name):
    objs = [o for o in objs if o]
    for o in bpy.context.selected_objects:
        o.select_set(False)
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    if len(objs) > 1:
        bpy.ops.object.join()
    o = bpy.context.view_layer.objects.active
    o.name = name
    o.data.name = name
    return o


def catmull(pts, n, closed=False):
    """Points along a Catmull-Rom spline through pts (2D tuples), n per span."""
    P = [Vector(p) for p in pts]
    out = []
    m = len(P)
    spans = m if closed else m - 1
    for i in range(spans):
        p0 = P[(i - 1) % m] if closed or i > 0 else P[0] * 2 - P[1]
        p1, p2 = P[i], P[(i + 1) % m]
        p3 = P[(i + 2) % m] if closed or i + 2 < m else P[-1] * 2 - P[-2]
        for k in range(n):
            t = k / n
            t2, t3 = t * t, t * t * t
            out.append(0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3))
    if not closed:
        out.append(P[-1])
    return out


# ---------------------------------------------------------------- the wheel

def full_outline():
    """The body's outline in the wheel frame (x, y), anticlockwise seen from the driver... as a closed loop."""
    o = L['OUTLINE']
    right = [(X(sx), y) for sx, y in o]          # top centre down the driver's right
    left = [(sx, y) for sx, y in reversed(o)]    # bottom centre up the driver's left (wheel +x)
    loop = right[:-1] + left[:-1]
    return [tuple(p) for p in catmull(loop, 4, closed=True)]


def extrude_outline(name, pts, z0, z1, mat, bevel=0.0, segs=2):
    bm = bmesh.new()
    back = [bm.verts.new(W(x, y, z1)) for x, y in pts]
    front = [bm.verts.new(W(x, y, z0)) for x, y in pts]
    n = len(pts)
    fb = bm.faces.new(back)
    ff = bm.faces.new(list(reversed(front)))
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new((front[i], front[j], back[j], back[i]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    if bevel:
        edges = [e for e in bm.edges if (fb in e.link_faces) or (ff in e.link_faces)]
        bmesh.ops.bevel(bm, geom=edges, offset=bevel, segments=segs, profile=0.5, affect='EDGES', clamp_overlap=True)
    bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 4])
    return obj_from_bm(name, bm, mat, smooth=False)


def inset_outline(pts, d):
    """pts (closed loop) moved d inwards (along the averaged edge normals)."""
    n = len(pts)
    P = [Vector(p) for p in pts]
    area = sum(P[i].x * P[(i + 1) % n].y - P[(i + 1) % n].x * P[i].y for i in range(n))
    s = 1 if area > 0 else -1  # anticlockwise: the inside is on the left of each edge
    out = []
    for i in range(n):
        a, b, c = P[i - 1], P[i], P[(i + 1) % n]
        e1, e2 = (b - a).normalized(), (c - b).normalized()
        n1, n2 = Vector((-e1.y, e1.x)) * s, Vector((-e2.y, e2.x)) * s
        m = (n1 + n2).normalized()
        out.append(b + m * (d / max(0.3, m.dot(n1))))
    return out


def face_uv(x, y):
    """The face canvas's uv (Blender's: v up) of a wheel-frame point: src/wheel.js facePx."""
    B = L['FACE_BOX']
    px, py = (-x - B['x0']) * L['FACE_PX'], (B['y1'] - y) * L['FACE_PX']
    return (px / L['CW'], 1 - py / L['FH'])


def make_face(outline):
    pts = inset_outline(outline, 0.0036)
    z = L['FACE'] - 0.0004
    bm = bmesh.new()
    vs = [bm.verts.new(W(p.x, p.y, z)) for p in pts]
    f = bm.faces.new(vs)
    bmesh.ops.triangulate(bm, faces=[f], quad_method='BEAUTY', ngon_method='EAR_CLIP')
    uv = bm.loops.layers.uv.new('UVMap')
    for face in bm.faces:
        for lp in face.loops:
            co = lp.vert.co
            lp[uv].uv = face_uv(co.x, co.z)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    # facing the driver: Blender +y (wheel -z)
    for face in bm.faces:
        face.normal_update()
        if face.normal.y < 0:
            face.normal_flip()
    return obj_from_bm('face', bm, material('face', (0.1, 0.1, 0.1), 0.55), smooth=False)


def make_screen():
    P = L['PANEL']
    z = L['FACE'] - 0.0014
    w, h, y0 = P['w'] / 2, P['h'] / 2, P['y']
    bm = bmesh.new()
    # corners: the driver's left top (wheel +x) is the canvas's top left
    c = [(w, y0 + h, 0, 1), (-w, y0 + h, 1, 1), (-w, y0 - h, 1, 0), (w, y0 - h, 0, 0)]
    vs = [bm.verts.new(W(x, y, z)) for x, y, _, _ in c]
    f = bm.faces.new(vs)
    f.normal_update()
    if f.normal.y < 0:
        f.normal_flip()
    uv = bm.loops.layers.uv.new('UVMap')
    for lp in f.loops:
        i = vs.index(lp.vert)
        lp[uv].uv = (c[i][2], c[i][3])
    return obj_from_bm('screen', bm, material('screen', (0.02, 0.02, 0.02), 0.3), smooth=False)


def rounded_rect(w, h, r, n=4):
    pts = []
    for cx, cy, a0 in ((w / 2 - r, h / 2 - r, 0), (-w / 2 + r, h / 2 - r, 90), (-w / 2 + r, -h / 2 + r, 180), (w / 2 - r, -h / 2 + r, 270)):
        for k in range(n + 1):
            a = math.radians(a0 + 90 * k / n)
            pts.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    return pts


def make_bezel():
    """A raised frame round the display."""
    P = L['PANEL']
    outer = rounded_rect(P['w'] + 0.014, P['h'] + 0.014, 0.008)
    inner = rounded_rect(P['w'] + 0.003, P['h'] + 0.003, 0.003)
    z0, z1 = L['FACE'] - 0.0042, L['FACE'] + 0.001
    bm = bmesh.new()
    rings = []
    for pts, z in ((outer, z1), (outer, z0 + 0.0012), (inner, z0), (inner, z1)):
        rings.append([bm.verts.new(W(x, y + P['y'], z)) for x, y in pts])
    # the outer wall, a chamfered top, the inner wall
    rr = [rings[0], rings[1], rings[2], rings[3]]
    mid = [bm.verts.new(W(x * 0.5 + xi * 0.5, (y + yi) * 0.5 + P['y'], z0)) for (x, y), (xi, yi) in zip(outer, inner)]
    rr = [rings[0], rings[1], mid, rings[2], rings[3]]
    n = len(outer)
    for a, b in zip(rr, rr[1:]):
        for i in range(n):
            j = (i + 1) % n
            bm.faces.new((a[i], a[j], b[j], b[i]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return obj_from_bm('bezel', bm, material('trim', (0.03, 0.03, 0.035), 0.4, 0.3), smooth=False)


def cylinder(r, h, segs, at, knurl=0.0, chamfer=0.0):
    """A cylinder facing the driver (axis along the wheel's z), its base on the plane z = at[2], h towards the driver."""
    bm = bmesh.new()
    x0, y0, zb = at
    def ring(rad, z, k=0.0):
        vs = []
        for i in range(segs):
            a = 2 * math.pi * i / segs
            rr = rad * (1 - (k if i % 2 else 0))
            vs.append(bm.verts.new(W(x0 + rr * math.cos(a), y0 + rr * math.sin(a), z)))
        return vs
    rings = [ring(r, zb, knurl), ring(r, zb - h + chamfer, knurl)]
    if chamfer:
        rings.append(ring(r - chamfer, zb - h))
    for a, b in zip(rings, rings[1:]):
        for i in range(segs):
            j = (i + 1) % segs
            bm.faces.new((a[i], a[j], b[j], b[i]))
    bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 4])
    o = obj_from_bm('cyl', bm, MATS['trim'], smooth=False)
    return o


def box(size, at, rot_z=0.0):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    for v in bm.verts:
        v.co = Vector((v.co.x * size[0], v.co.y * size[1], v.co.z * size[2]))
    for v in bm.verts:
        x, y, z = v.co
        c, s = math.cos(rot_z), math.sin(rot_z)
        v.co = W(at[0] + x * c - y * s, at[1] + x * s + y * c, at[2] + z)
    return obj_from_bm('box', bm, MATS['trim'], smooth=False)


def make_controls():
    """Buttons (coloured caps), the rotaries' knurled knobs, their pointers."""
    caps, knobs = [], []
    F = L['FACE']
    B = L['BUTTON']
    for sx, y, hexc, _ in L['BUTTONS']:
        c = cylinder(B['r'], B['h'], 18, (X(sx), y, F), chamfer=0.0012)
        caps.append(paint(c, srgb_hex(hexc)))
    D = L['DIAL']
    for sx, _, pos, _ in L['DIALS']:
        knobs.append(cylinder(D['knob'], D['h'], 28, (X(sx), D['y'], F), knurl=0.06, chamfer=0.0015))
        a = dial_angle(pos, 12)
        caps.append(paint(pointer(X(sx), D['y'], F - D['h'] - 0.0003, D['knob'] * 0.92, a), (1, 1, 1)))
    T = L['THUMB']
    thumb_cols = {}
    for sx, _, pos, hexc in L['THUMBS']:
        knobs.append(cylinder(T['r'], T['h'], 24, (X(sx), T['y'], F), knurl=0.07, chamfer=0.0012))
        a = dial_angle(pos, 8)
        caps.append(paint(pointer(X(sx), T['y'], F - T['h'] - 0.0003, T['r'] * 0.9, a), srgb_hex(hexc)))
    c = join(caps, 'caps')
    c.data.materials.clear()
    c.data.materials.append(material('caps', (1, 1, 1), 0.4))
    k = join(knobs, 'knobs')
    return c, k


def dial_angle(pos, n):
    return math.pi * (1.25 - (1.5 * (pos - 1)) / (n - 1))


def pointer(x, y, z, length, a):
    """A thin bar from the knob's centre towards angle a (anticlockwise from the driver's right, seen by the driver)."""
    # the driver's right is -x: an angle a seen by the driver points along (-cos a, sin a) in the wheel frame
    d = Vector((-math.cos(a), math.sin(a)))
    nrm = Vector((-d.y, d.x))
    w = 0.0013
    p0, p1 = Vector((x, y)) + d * length * 0.15, Vector((x, y)) + d * length
    bm = bmesh.new()
    vs = [bm.verts.new(W(p.x, p.y, z)) for p in (p0 - nrm * w, p1 - nrm * w, p1 + nrm * w, p0 + nrm * w)]
    f = bm.faces.new(vs)
    f.normal_update()
    if f.normal.y < 0:
        f.normal_flip()
    return obj_from_bm('ptr', bm, MATS['trim'], smooth=False)


def grip_frames():
    """Points along each grip (the driver's right one; mirrored for the left): (centre, tangent, outward) in the wheel frame."""
    pts = catmull(L['GRIP']['path'], 6)
    out = []
    for i, p in enumerate(pts):
        a, b = pts[max(0, i - 1)], pts[min(len(pts) - 1, i + 1)]
        t2 = (b - a).normalized()
        o2 = Vector((t2.y, -t2.x))  # to the right of going down: outward for the driver's right grip
        if o2.x < 0:
            o2 = -o2
        out.append((Vector((p.x, p.y)), t2, o2))
    return out


def make_grip(side):
    """side 1: the driver's right grip (wheel -x), -1 the left."""
    G = L['GRIP']
    frames = grip_frames()
    M = len(frames)
    N = 18
    zc = G['z']
    a_out, b_z = G['half']
    bm = bmesh.new()
    rings = []
    for k, (p, t2, o2) in enumerate(frames):
        s = k / (M - 1)
        # rounded ends
        end = min(s, 1 - s)
        taper = math.sqrt(min(1, end / 0.09)) if end < 0.09 else 1.0
        taper = 0.35 + 0.65 * taper
        ring = []
        for i in range(N):
            th = 2 * math.pi * i / N
            co, si = math.cos(th), math.sin(th)  # co: outward, si: back (+z)
            ridge = 0.0
            if si > 0:
                ridge = 0.0032 * max(0, math.sin(s * math.pi * G['ridges'] - 0.3)) ** 2 * si ** 2
            ra = (a_out + ridge * 0.4) * taper
            rb = (b_z + ridge) * taper
            # sx = p.x is + to the driver's right; wheel x = X(sx) for side 1, mirrored for -1
            sxp = p.x + o2.x * co * ra
            yp = p.y + o2.y * co * ra
            x = X(sxp) if side == 1 else sxp
            ring.append(bm.verts.new(W(x, yp, zc + si * rb)))
        rings.append(ring)
    for a, b in zip(rings, rings[1:]):
        for i in range(N):
            j = (i + 1) % N
            bm.faces.new((a[i], a[j], b[j], b[i]))
    for r in (rings[0], rings[-1]):
        c = bm.verts.new(sum((v.co for v in r), Vector()) / N)
        for i in range(N):
            bm.faces.new((r[i], r[(i + 1) % N], c))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return obj_from_bm('grip', bm, material('rubber', (0.02, 0.02, 0.022), 0.9))


def make_paddles():
    parts = []
    T = L['THICK']
    for s in (1, -1):
        up = [(0.07, 0.05), (0.15, 0.064), (0.178, 0.06), (0.186, 0.04), (0.176, 0.02), (0.07, 0.014)]
        clutch = [(0.05, -0.03), (0.13, -0.036), (0.142, -0.05), (0.127, -0.063), (0.05, -0.058)]
        for shape, dz in ((up, 0.016), (clutch, 0.03)):
            pts = [(X(s * sx), y) for sx, y in catmull(shape, 3, closed=True)]
            if s == -1:
                pts = list(reversed(pts))
            parts.append(extrude_outline('paddle', pts, T / 2 + dz, T / 2 + dz + 0.0045, MATS['carbon'], bevel=0.0012, segs=1))
    # the hub (quick release) and a column into the dash
    bm = bmesh.new()
    segs = 16
    def ring(r, c):
        return [bm.verts.new(W(c[0] + r * math.cos(2 * math.pi * i / segs), c[1] + r * math.sin(2 * math.pi * i / segs), c[2])) for i in range(segs)]
    path = [((0, -0.005, T / 2 - 0.002), 0.03), ((0, -0.005, T / 2 + 0.02), 0.028), ((0, -0.01, T / 2 + 0.03), 0.02), ((0, -0.03, 0.13), 0.018)]
    rings = [ring(r, c) for c, r in path]
    for a, b in zip(rings, rings[1:]):
        for i in range(segs):
            j = (i + 1) % segs
            bm.faces.new((a[i], a[j], b[j], b[i]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    parts.append(obj_from_bm('hub', bm, MATS['carbon']))
    return parts


def build_wheel():
    material('carbon', (0.03, 0.03, 0.032), 0.35)
    material('trim', (0.03, 0.03, 0.035), 0.4, 0.3)
    outline = full_outline()
    body = extrude_outline('body', outline, L['FACE'], -L['FACE'], MATS['carbon'], bevel=0.003, segs=2)
    carbon = join([body] + make_paddles(), 'wheel_carbon')
    face = make_face(outline)
    face.name = 'wheel_face'
    screen = make_screen()
    screen.name = 'wheel_screen'
    bezel = make_bezel()
    caps, knobs = make_controls()
    caps.name = 'wheel_caps'
    trim = join([knobs, bezel], 'wheel_trim')
    rubber = join([make_grip(1), make_grip(-1)], 'wheel_rubber')
    return [carbon, face, screen, caps, trim, rubber]


# ---------------------------------------------------------------- the arms

# The driver: MakeHuman's default male body, a little muscular. Only the left arm is made (from
# the shoulder joint to the fingertips); the right one is its mirror image.
MACRO = {'gender': 1.0, 'age': 0.5, 'muscle': 0.65, 'weight': 0.5, 'proportions': 0.5, 'height': 0.5, 'cupsize': 0.5,
         'firmness': 0.5, 'race': {'african': 0.33, 'asian': 0.33, 'caucasian': 0.34}}
# the grip: each finger's three joints curled (degrees about the bone's x), the thumb's bones
# (x, y, z degrees), the wrist bent (x, z)
CURL = {2: (40, 50, 30), 3: (44, 54, 32), 4: (47, 56, 34), 5: (50, 56, 34)}
THUMB_POSE = {'finger1-1.L': (0, 0, 0), 'finger1-2.L': (10, 0, 0), 'finger1-3.L': (10, 0, 0)}
WRIST_POSE = (0, 0, 0)
# where the hand sits on the left grip: how far along it (0 top .. 1 bottom), and the turn of the
# hand about it (degrees: 0 puts the wrist straight out towards the driver and to the side, by
# HAND_OUT)
HAND_AT = L['GRIP']['hand']
HAND_TURN = 0.0
HAND_OUT = 0.45
# the driver reclined in the wheel frame (rad: the seat's recline and the wheel's own lean)
RECLINE = 0.75
# the glove and the race suit over the skin (m): the glove's back, its gauntlet (over the sleeve,
# to CUFF_END from the wrist joint), the sleeve; the strap round the wrist (STRAP, along the arm)
GLOVE_T, CUFF_T, SLEEVE_T = 0.0016, 0.0068, 0.0045
CUFF_END = 0.075
STRAP = (0.018, 0.046)
# the race suit's knit cuff, from the gauntlet's end up the arm (m); the glove's padding over the
# knuckles (the back of the hand's panel gets less)
RIB = 0.026
GLOVE_PAD = 0.0014
# the forearm's sleeve subdivided from the knit cuff to this short of the elbow (m)
SMOOTH_SHORT = 0.02


def arm_bone_kind(n):
    if n == 'wrist.L' or (n.startswith(('finger', 'metacarpal')) and n.endswith('.L')):
        return 'hand_L'
    if n in ('lowerarm01.L', 'lowerarm02.L'):
        return 'fore_L'
    if n in ('upperarm01.L', 'upperarm02.L'):
        return 'upper_L'
    return None


def hand_anatomy(groups):
    """(finger, segment) of a vertex from its MakeHuman weights: the finger it follows (1 thumb ..
    5 little; metacarpal N leads to finger N + 1) and how far out along it (0 the hand's back and
    palm, 1..3 the finger's bones), weight-averaged so they run smoothly across the mesh."""
    fw = fs = sw = ss = 0.0
    for n, x in groups.items():
        if not n.endswith('.L') or x <= 0:
            continue
        if n.startswith('finger'):
            f, k = (int(p) for p in n[6:-2].split('-'))
            fw += x
            fs += x * f
            sw += x
            ss += x * k
        elif n.startswith('metacarpal'):
            fw += x
            fs += x * (int(n[10:-2]) + 1)
            sw += x
        elif n in ('wrist.L', 'lowerarm02.L'):
            sw += x
    return (fs / fw if fw > 0.3 else 0.0, ss / sw if sw else 0.0)


def kasa_circle(pts):
    """Least-squares circle through 2D points: (centre, radius)."""
    import numpy as np
    P = np.array(pts)
    A = np.c_[2 * P, np.ones(len(P))]
    b = (P ** 2).sum(1)
    cx, cy, k = np.linalg.lstsq(A, b, rcond=None)[0]
    return Vector((cx, cy)), math.sqrt(k + cx * cx + cy * cy)


def grip_at(t):
    """The left grip (wheel +x) at t (0 top .. 1 bottom): centre, axis (up the grip), outward, in the wheel frame."""
    fr = grip_frames()
    f = t * (len(fr) - 1)
    i = min(len(fr) - 2, int(f))
    u = f - i
    (p0, t0, o0), (p1, t1, o1) = fr[i], fr[i + 1]
    p = p0.lerp(p1, u)
    t2 = t0.lerp(t1, u).normalized()
    o2 = o0.lerp(o1, u).normalized()
    # the driver's right grip's (sx, y) frame mirrored to the left grip: wheel x = +sx
    centre = Vector((p.x, p.y, L['GRIP']['z']))
    axis = -Vector((t2.x, t2.y, 0)).normalized()  # the path runs down; up the grip
    out = Vector((o2.x, o2.y, 0)).normalized()
    return centre, axis, out


def two_bone_elbow(S, Wp, l1, l2, pole):
    """The elbow of a two-bone arm from the shoulder S to the wrist Wp, bent towards pole (src/wheel.js steer)."""
    d = Wp - S
    dist = min(max(d.length, abs(l1 - l2) + 0.01), l1 + l2 - 0.001)
    d = d.normalized()
    along = (l1 * l1 - l2 * l2 + dist * dist) / (2 * dist)
    p = (pole - d * pole.dot(d)).normalized()
    return S + d * along + p * math.sqrt(max(0.0, l1 * l1 - along * along))


def arm_reach(rig, hand_at):
    """Puts the body in the car (wheel frame), the left shoulder at SHOULDER, and poses its left arm
    with MakeHuman's own rig (so its own weights bend the elbow and the wrist): the wrist bone at
    hand_at, the elbow bent towards ELBOW_POLE."""
    pb = rig.pose.bones
    rig.matrix_world = Matrix.Rotation(-RECLINE, 4, 'X')
    bpy.context.view_layer.update()
    sh = rig.matrix_world @ pb['upperarm01.L'].head
    rig.matrix_world = Matrix.Translation(W(*L['SHOULDER']) - sh) @ rig.matrix_world
    bpy.context.view_layer.update()
    S = rig.matrix_world @ pb['upperarm01.L'].head
    E0 = rig.matrix_world @ pb['lowerarm01.L'].head
    W0 = rig.matrix_world @ pb['wrist.L'].head
    l1, l2 = (E0 - S).length, (W0 - E0).length
    want = two_bone_elbow(S, hand_at.translation, l1, l2, W(*L['ELBOW_POLE']).normalized())
    def empty(name, m):
        e = bpy.data.objects.new(name, None)
        bpy.context.scene.collection.objects.link(e)
        e.matrix_world = m
        return e
    tgt = empty('ik_target', Matrix.Translation(hand_at.translation))
    pole = empty('ik_pole', Matrix.Translation(want + (want - S) * 0.5))
    hand = empty('hand_target', hand_at)
    ik = pb['lowerarm02.L'].constraints.new('IK')
    ik.target = tgt
    ik.pole_target = pole
    ik.chain_count = 4
    ct = pb['wrist.L'].constraints.new('COPY_TRANSFORMS')
    ct.target = hand
    best = None
    for a in range(-180, 180, 10):  # the pole angle that puts the elbow where it's wanted
        ik.pole_angle = math.radians(a)
        bpy.context.view_layer.update()
        e = rig.matrix_world @ pb['lowerarm01.L'].head
        if best is None or (e - want).length < best[0]:
            best = ((e - want).length, a)
    ik.pole_angle = math.radians(best[1])
    bpy.context.view_layer.update()
    w = rig.matrix_world @ pb['lowerarm02.L'].tail
    print('REACH elbow off by %.4f m (pole angle %d), wrist off by %.4f m' % (best[0], best[1], (w - hand_at.translation).length))


def build_arm():
    addon_utils.enable('bl_ext.user_default.mpfb', default_set=True)
    from bl_ext.user_default.mpfb.services.humanservice import HumanService
    human = HumanService.create_human(macro_detail_dict=MACRO, scale=0.1)
    rig = HumanService.add_builtin_rig(human, 'default')
    rots = {}
    for f, angles in CURL.items():
        for j, a in enumerate(angles):
            rots[f'finger{f}-{j + 1}.L'] = (a, 0, 0)
    rots.update(THUMB_POSE)
    rots['wrist.L'] = (WRIST_POSE[0], 0, WRIST_POSE[1])
    for n, r in rots.items():
        pb = rig.pose.bones[n]
        pb.rotation_mode = 'XYZ'
        pb.rotation_euler = tuple(math.radians(a) for a in r)
    bpy.context.view_layer.update()
    head = lambda n: rig.matrix_world @ rig.pose.bones[n].head
    tail = lambda n: rig.matrix_world @ rig.pose.bones[n].tail

    # the hand's frame: the grip's axis across the knuckles (little finger to index), and the
    # circle the curled fingers make round it
    A = (head('finger2-1.L') - head('finger5-1.L')).normalized()
    e1 = (head('wrist.L') - head('finger3-1.L'))
    e1 = (e1 - A * e1.dot(A)).normalized()
    e2 = A.cross(e1)
    ring = []
    for f in (2, 3, 4, 5):
        for j in (1, 2, 3):
            p = head(f'finger{f}-{j}.L')
            ring.append((p.dot(e1), p.dot(e2)))
        p = tail(f'finger{f}-3.L')
        ring.append((p.dot(e1), p.dot(e2)))
    c2, r_fit = kasa_circle(ring)
    mid_a = sum((head(f'finger{f}-1.L').dot(A) for f in (2, 3, 4, 5))) / 4
    c = A * mid_a + e1 * c2.x + e2 * c2.y
    U = head('wrist.L') - c
    U = (U - A * U.dot(A)).normalized()

    # onto the left grip: A up the grip, the wrist out towards the driver
    C, G, out = grip_at(HAND_AT)
    D = Vector((HAND_OUT, 0, -math.sqrt(1 - HAND_OUT ** 2)))  # wheel frame: outwards (+x) and towards the driver (-z)
    D = Quaternion(G, math.radians(HAND_TURN)) @ D
    T = (D - G * D.dot(G)).normalized()
    Gb, Tb = W(*G), W(*T)
    Rh = Matrix((A, U, A.cross(U))).transposed()  # columns: the hand's frame
    Rw = Matrix((Gb, Tb, Gb.cross(Tb))).transposed()
    R = (Rw @ Rh.transposed()).to_4x4()
    M = Matrix.Translation(W(*C)) @ R @ Matrix.Translation(-c)
    # M takes the hand (as it is now) onto the grip: where the wrist bone has to go
    hand_at = M @ rig.matrix_world @ rig.pose.bones['wrist.L'].matrix
    arm_reach(rig, hand_at)
    bpy.context.view_layer.update()

    # the posed body, with every vertex (the helpers' mask off), and the left arm's out of it
    for m in human.modifiers:
        if m.type == 'MASK':
            m.show_viewport = False
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(human.evaluated_get(dg), depsgraph=dg)
    names = {g.index: g.name for g in human.vertex_groups}
    helper = {i for i, n in names.items() if n in ('HelperGeometry', 'JointCubes')}
    weights, anat = {}, {}
    for v in human.data.vertices:
        w = {'upper_L': 0.0, 'fore_L': 0.0, 'hand_L': 0.0}
        other = 0.0
        hel = False
        for ge in v.groups:
            if ge.group in helper and ge.weight > 0:
                hel = True
            k = arm_bone_kind(names[ge.group])
            if k:
                w[k] += ge.weight
            elif not names[ge.group].startswith(('joint-', 'helper', 'Helper', 'Joint')) and names[ge.group] not in ('body', 'Left', 'Right', 'Mid', 'fingernails'):
                other += ge.weight
        tot = sum(w.values())
        # the arm from just past the shoulder joint (no torso)
        if not hel and tot > 0.5 and (w['fore_L'] + w['hand_L'] > 0.02 or w['upper_L'] > 0.85):
            weights[v.index] = {k: x / tot for k, x in w.items()}
            anat[v.index] = hand_anatomy({names[ge.group]: ge.weight for ge in v.groups})
    bm = bmesh.new()
    bm.from_mesh(me)
    bm.transform(human.matrix_world)
    bm.verts.ensure_lookup_table()
    dl = bm.verts.layers.deform.verify()
    groups = ['upper_L', 'fore_L', 'hand_L']
    fing_l = bm.verts.layers.float.new('fing')  # which finger (1 thumb .. 5), 0 off the fingers
    seg_l = bm.verts.layers.float.new('seg')    # how far out along it: 0 hand, 1..3 its bones
    for v in bm.verts:
        # (the mesh comes with MakeHuman's own weights, by its groups' indices: off with them)
        v[dl].clear()
        v[fing_l], v[seg_l] = anat.get(v.index, (0.0, 0.0))
        w = weights.get(v.index)
        if w:
            for gi, g in enumerate(groups):
                if w[g] > 0.001:
                    v[dl][gi] = w[g]
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if v.index not in weights], context='VERTS')
    # loose bits (a stray vertex or two of the torso)
    bm.verts.ensure_lookup_table()

    joints = {'shoulder': head('upperarm01.L'), 'elbow': head('lowerarm01.L'), 'wrist': head('wrist.L'), 'knuckle': head('finger3-1.L')}
    Gb = W(*G)

    # the glove and the sleeve over the skin, by how far along the arm from the wrist each vertex
    # is; edge loops where the gauntlet ends, for its lip
    wr, el = joints['wrist'], joints['elbow']
    uf = (el - wr).normalized()
    # (and round the strap's edges and the end of the suit's knit cuff, for their colours' edges)
    cuts = [CUFF_END - 0.003, CUFF_END + 0.003, CUFF_END + RIB - 0.002, CUFF_END + RIB + 0.002]
    cuts += [STRAP[0] - 0.0015, STRAP[0] + 0.0015, STRAP[1] - 0.0015, STRAP[1] + 0.0015]
    for s in cuts:
        bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], dist=1e-5, plane_co=wr + uf * s, plane_no=uf)
    bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 4])
    bm.normal_update()
    axis_c, axis_d = W(*C), Gb
    reg = bm.verts.layers.float_color.new('reg')    # R sleeve, G strap, B palm, A gauntlet
    sdl = bm.verts.layers.float.new('sdist')         # how far along the arm from the wrist (m)
    tint = bm.verts.layers.float_color.new('tint')  # R sleeve, G strap
    angl = bm.verts.layers.float.new('ang')          # round the arm: 0 the back of the hand, +-1 the palm
    # (the palm's way at the wrist: towards the grip's axis)
    rw = wr - axis_c
    back = rw - axis_d * rw.dot(axis_d)
    back = (back - uf * back.dot(uf)).normalized()
    across = uf.cross(back)
    offs = []
    for v in bm.verts:
        s = (v.co - wr).dot(uf)
        if s < 0.004:
            t = GLOVE_T
        elif s < CUFF_END:
            t = GLOVE_T + (CUFF_T - GLOVE_T) * min(1, (s - 0.004) / 0.018)
        elif s < CUFF_END + RIB:
            t = SLEEVE_T + 0.0008  # the suit's knit cuff, under the gauntlet's lip
        else:
            t = SLEEVE_T
        # the palm side: facing the grip's axis
        rel = v.co - axis_c
        to_axis = -(rel - axis_d * rel.dot(axis_d))
        palm = 0.0
        if s < 0.01 and to_axis.length > 1e-6:
            k = v.normal.dot(to_axis.normalized())
            palm = max(0.0, min(1.0, (k - 0.05) / 0.4))
        # the padding: over the knuckles, and a thinner panel over the back of the hand
        fing, seg = v[fing_l], v[seg_l]
        if palm < 0.5 and fing > 1.6:
            t += GLOVE_PAD * max(0.0, 1 - abs(seg - 0.55) / 0.28) * (1 - 2 * palm)
            if seg < 0.3 and -0.07 < s < -0.016:
                t += GLOVE_PAD * 0.4 * (1 - 2 * palm)
        offs.append(v.normal * t)
        radial = v.co - wr - uf * s
        v[angl] = math.atan2(radial.dot(across), radial.dot(back)) / math.pi
        sleeve = 1.0 if s >= CUFF_END else 0.0
        strap = 1.0 if STRAP[0] <= s <= STRAP[1] else 0.0
        gaunt = 1.0 if 0.004 <= s < CUFF_END else 0.0
        v[reg] = (sleeve, strap, palm, gaunt)
        # (the knit cuff isn't the suit's colour)
        v[tint] = (sleeve if s >= CUFF_END + RIB else 0.0, strap, 0.0, 1.0)
        v[sdl] = s
    for v, o in zip(bm.verts, offs):
        v.co += o
    # the forearm's sleeve, which fills much of the view at a big lock, subdivided once (smoothed)
    # so its outline doesn't show facets
    fore_len = (el - wr).length
    sleeve_faces = [f for f in bm.faces if all(CUFF_END + RIB - 0.004 < v[sdl] < fore_len - SMOOTH_SHORT for v in f.verts)]
    edges = list({e for f in sleeve_faces for e in f.edges})
    bmesh.ops.subdivide_edges(bm, edges=edges, cuts=1, smooth=1.0, use_grid_fill=True)
    bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 3])
    bm.normal_update()
    o = obj_from_bm('arm.L', bm, material('glove', (0.05, 0.05, 0.05), 0.8))
    for g in groups:
        o.vertex_groups.new(name=g)
    # (bmesh deform layer indices map onto the groups in order)
    bpy.data.objects.remove(human)
    bpy.data.objects.remove(rig)
    return o, joints, r_fit


def make_rig(joints):
    arm = bpy.data.armatures.new('arms')
    rig = bpy.data.objects.new('arms', arm)
    bpy.context.scene.collection.objects.link(rig)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode='EDIT')
    up = W(0, 1, 0)
    for side, sgn in (('L', 1), ('R', -1)):
        m = lambda p: Vector((p.x * sgn, p.y, p.z))
        prev = None
        for name, a, b in (('upper', 'shoulder', 'elbow'), ('fore', 'elbow', 'wrist'), ('hand', 'wrist', 'knuckle')):
            eb = arm.edit_bones.new(f'{name}_{side}')
            eb.head, eb.tail = m(joints[a]), m(joints[b])
            eb.align_roll(up)
            if prev:
                eb.parent = prev
                eb.use_connect = True
            prev = eb
    bpy.ops.object.mode_set(mode='OBJECT')
    return rig


def mirror_arm(o):
    r = o.copy()
    r.data = o.data.copy()
    r.name = 'arm.R'
    bpy.context.scene.collection.objects.link(r)
    me = r.data
    for v in me.vertices:
        v.co.x = -v.co.x
    me.flip_normals()
    for g in r.vertex_groups:
        g.name = g.name[:-2] + '_R'
    return r


# ---------------------------------------------------------------- the arms' texture

def node(nt, kind, **inputs):
    n = nt.nodes.new(kind)
    for k, v in inputs.items():
        if k.startswith('_'):
            setattr(n, k[1:], v)
        else:
            n.inputs[k].default_value = v
    return n


def math_node(nt, op, a, b=None, clamp=False):
    n = nt.nodes.new('ShaderNodeMath')
    n.operation = op
    n.use_clamp = clamp
    for i, x in enumerate((a, b)):
        if x is None:
            continue
        if isinstance(x, (int, float)):
            n.inputs[i].default_value = x
        else:
            nt.links.new(x, n.inputs[i])
    return n.outputs[0]


def bake_material():
    """The glove and the sleeve, procedurally: their colour, the team-accent mask and a bump to
    bake. Returns the material and its emission node (the accent mask, baked on its own).

    The glove after a real race glove's: a dark knit back with separate finger panels, the seams
    between them stitched in a lighter thread; padded knuckles and a padded panel over the back
    of the hand, flex ribs over the middle knuckles; a grey suede palm with silicone grip dots and
    silicone fingertip caps; a gauntlet with a trim at its end and a strap round the wrist (the
    team's accent, with a small plain mark of two chevrons, no lettering). The race suit's sleeve
    ends in a dark ribbed knit cuff, under the gauntlet's lip."""
    m = bpy.data.materials.new('glove_bake')
    nt = m.node_tree
    for n in list(nt.nodes):
        nt.nodes.remove(n)
    out = node(nt, 'ShaderNodeOutputMaterial')
    bsdf = node(nt, 'ShaderNodeBsdfPrincipled')
    nt.links.new(bsdf.outputs[0], out.inputs['Surface'])
    attr = lambda name: node(nt, 'ShaderNodeAttribute', _attribute_name=name).outputs['Fac']
    reg = node(nt, 'ShaderNodeAttribute', _attribute_name='reg')
    sep = node(nt, 'ShaderNodeSeparateColor')
    nt.links.new(reg.outputs['Color'], sep.inputs[0])
    sleeve, strap, palm = sep.outputs[0], sep.outputs[1], sep.outputs[2]
    gaunt = reg.outputs['Alpha']
    sd, fing, seg, ang = attr('sdist'), attr('fing'), attr('seg'), attr('ang')
    co = node(nt, 'ShaderNodeTexCoord').outputs['Object']
    M = lambda op, a, b=None, clamp=False: math_node(nt, op, a, b, clamp)
    add = lambda a, b: M('ADD', a, b)
    sub = lambda a, b: M('SUBTRACT', a, b)
    mul = lambda a, b: M('MULTIPLY', a, b)
    inv = lambda a: M('SUBTRACT', 1.0, a, True)

    def ramp(x, lo, hi):
        """0 below lo .. 1 above hi, smoothly."""
        n = nt.nodes.new('ShaderNodeMapRange')
        n.interpolation_type = 'SMOOTHSTEP'
        n.clamp = True
        nt.links.new(x, n.inputs['Value'])
        n.inputs['From Min'].default_value, n.inputs['From Max'].default_value = lo, hi
        return n.outputs['Result']

    def line(x, c, w):
        """1 on x = c, falling to 0 by w either side."""
        return inv(ramp(M('ABSOLUTE', sub(x, c)), w * 0.35, w))

    def noise(scale, detail=2.0, rough=0.5):
        n = node(nt, 'ShaderNodeTexNoise', Scale=scale, Detail=detail, Roughness=rough)
        nt.links.new(co, n.inputs['Vector'])
        return n.outputs['Fac']

    def mix(a, b, f):
        n = nt.nodes.new('ShaderNodeMix')
        n.data_type = 'FLOAT'
        for i, x in ((0, f), (2, a), (3, b)):
            if isinstance(x, (int, float)):
                n.inputs[i].default_value = x
            else:
                nt.links.new(x, n.inputs[i])
        return n.outputs[0]

    knit = noise(1400.0, 1.0)
    grain = noise(220.0, 3.0)
    folds = noise(26.0, 2.0, 0.6)
    vor = node(nt, 'ShaderNodeTexVoronoi', Scale=420.0)
    nt.links.new(co, vor.inputs['Vector'])
    fine = node(nt, 'ShaderNodeTexVoronoi', Scale=900.0)
    nt.links.new(co, fine.inputs['Vector'])
    # stitches: a dash pattern through space (a dashed thread along any seam it lies beside)
    xyz = node(nt, 'ShaderNodeSeparateXYZ')
    nt.links.new(co, xyz.inputs[0])
    F = 2 * math.pi / 0.0026
    wave = mul(mul(M('SINE', mul(xyz.outputs[0], F)), M('SINE', mul(xyz.outputs[1], F))), M('SINE', mul(xyz.outputs[2], F)))
    dash = ramp(M('ABSOLUTE', wave), 0.08, 0.22)

    # the regions
    hand = mul(inv(gaunt), inv(sleeve))           # the glove past the wrist
    back = mul(inv(palm), hand)
    fingers4 = ramp(fing, 1.5, 1.7)               # the four fingers (not the thumb)
    on_finger = ramp(seg, 0.4, 0.7)
    tip = mul(ramp(seg, 2.3, 2.55), hand)          # the fingertips
    rib = mul(sleeve, inv(ramp(sd, CUFF_END + RIB - 0.0015, CUFF_END + RIB + 0.0015)))

    # the seams: (groove, its stitched flanks)
    seams = []
    def seam(x, c, w, mask):
        g = mul(line(x, c, w), mask)
        flank = mul(sub(line(x, c, w * 2.6), line(x, c, w * 1.3)), mask)
        seams.append((g, M('MAXIMUM', flank, 0.0)))
    seam(palm, 0.5, 0.14, hand)                                     # palm to back, up each finger
    seam(seg, 1.0, 0.07, mul(back, fingers4))                       # the finger panels' base, past the knuckle pads
    seam(seg, 2.32, 0.05, hand)                                     # the fingertip caps
    seam(M('FRACT', add(fing, 0.5)), 0.5, 0.07, mul(mul(back, fingers4), inv(on_finger)))  # between the finger panels
    seam(sd, -0.016, 0.0013, mul(back, fingers4))                    # the back panel's wrist edge
    seam(sd, 0.004, 0.0012, inv(sleeve))                            # glove to gauntlet
    groove = seams[0][0]
    stitch = seams[0][1]
    for g, fl in seams[1:]:
        groove = M('MAXIMUM', groove, g)
        stitch = M('MAXIMUM', stitch, fl)
    stitch = mul(mul(stitch, dash), inv(groove))

    # the padding: the knuckles (a pad over each), the back panel; flex ribs over the middle knuckles
    pad = mul(mul(inv(ramp(M('ABSOLUTE', sub(seg, 0.55)), 0.2, 0.32)), back), fingers4)
    panel = mul(mul(mul(ramp(sd, -0.07, -0.062), inv(ramp(sd, -0.018, -0.016))), inv(on_finger)), mul(back, fingers4))
    flex = mul(mul(mul(M('ABSOLUTE', M('SINE', mul(seg, math.pi * 9))), ramp(seg, 1.25, 1.35)), inv(ramp(seg, 1.75, 1.85))), back)
    # the palm's silicone grip dots and the fingertips' finer ones
    dots = inv(mul(sub(vor.outputs['Distance'], 0.22), 12.0))
    palm_hi = M('MULTIPLY', sub(palm, 0.55), 4.0, True)
    dots = mul(M('MAXIMUM', dots, 0.0), mul(mul(palm_hi, hand), inv(tip)))
    fdots = mul(M('MAXIMUM', inv(mul(sub(fine.outputs['Distance'], 0.25), 10.0)), 0.0), tip)

    # the strap's edges and its mark (two chevrons on the back of the wrist)
    def band(lo, hi, soft=0.0015):
        return mul(M('MULTIPLY', sub(sd, lo), 1 / soft, True), M('MULTIPLY', sub(hi, sd), 1 / soft, True))
    edge = band(CUFF_END - 0.007, CUFF_END - 0.002)
    strap_edge = add(band(STRAP[0], STRAP[0] + 0.0025, 0.0008), band(STRAP[1] - 0.0025, STRAP[1], 0.0008))
    u = mul(M('ABSOLUTE', ang), math.pi * 0.032)                     # m from the back's middle
    v = sub(sd, (STRAP[0] + STRAP[1]) / 2 + 0.002)
    chev = add(line(sub(v, mul(u, 0.8)), 0.0025, 0.0013), line(sub(v, mul(u, 0.8)), -0.0025, 0.0013))
    mark = mul(mul(mul(chev, inv(ramp(u, 0.006, 0.0068))), inv(ramp(M('ABSOLUTE', v), 0.0075, 0.0085))), strap)

    # colour (linear): the knit back near black, the padding a touch lighter, the palm a dark
    # grey suede with lighter dots, silicone fingertips, light thread; the strap and the sleeve
    # light (tinted in the game), the knit cuff dark
    back_c = add(0.026, mul(knit, 0.02))
    c = mix(back_c, add(0.09, mul(grain, 0.03)), pad)                 # grey padded knuckles
    c = mix(c, add(0.055, mul(grain, 0.02)), panel)
    c = mix(c, add(0.075, mul(grain, 0.035)), palm)
    c = mix(c, 0.16, dots)
    c = mix(c, add(0.13, mul(grain, 0.03)), tip)
    c = mix(c, 0.22, fdots)
    c = mix(c, 0.01, groove)
    c = mix(c, 0.55, stitch)
    c = mix(c, mix(back_c, 0.6, edge), gaunt)
    c = mix(c, 0.5, mul(line(sd, -0.0135, 0.0009), mul(back, fingers4)))  # the piping
    c = mix(c, mix(mix(0.72, 0.3, strap_edge), 0.025, mark), strap)
    sleeve_c = add(0.56, mul(add(folds, mul(knit, 0.3)), 0.16))
    sleeve_c = mix(sleeve_c, mul(sleeve_c, 0.55), mul(sleeve, inv(ramp(sd, CUFF_END + RIB, CUFF_END + RIB + 0.006))))
    rib_c = add(0.03, mul(knit, 0.015))
    c = mix(c, mix(sleeve_c, rib_c, rib), sleeve)
    nt.links.new(c, bsdf.inputs['Base Color'])
    bsdf.inputs['Roughness'].default_value = 0.8
    # the team accent's mask (the albedo's alpha): the gauntlet's trim, a piping round the back
    # panel and the stitching
    accent = M('MAXIMUM', M('MAXIMUM', mul(edge, gaunt), mul(line(sd, -0.0135, 0.0009), mul(back, fingers4))), stitch)
    emit = node(nt, 'ShaderNodeEmission', Strength=1.0)
    nt.links.new(accent, emit.inputs['Color'])
    # height: the knit, the seams' grooves and raised stitches, the padding, the flex ribs, the
    # grip dots, the knit cuff's ribs, the sleeve's folds, the strap's edges
    h = mul(knit, 0.25)
    h = add(h, mul(dots, 0.6))
    h = add(h, mul(fdots, 0.5))
    h = sub(h, mul(groove, 1.4))
    h = add(h, mul(stitch, 0.5))
    h = add(h, mul(pad, 1.6))
    h = add(h, mul(panel, 0.6))
    h = sub(h, mul(flex, 0.7))
    h = add(h, mul(mul(M('ABSOLUTE', M('SINE', mul(ang, math.pi * 34))), rib), 1.2))
    h = add(h, mul(mul(folds, mul(sleeve, inv(rib))), 2.5))
    h = sub(h, mul(strap_edge, 0.6))
    h = sub(h, mul(edge, 0.4))
    h = sub(h, mul(mark, 0.3))
    bump = node(nt, 'ShaderNodeBump', Strength=1.0, Distance=0.0006)
    nt.links.new(h, bump.inputs['Height'])
    nt.links.new(bump.outputs['Normal'], bsdf.inputs['Normal'])
    return m, emit, out


def bake_arm(o):
    """Unwraps the left arm and bakes its colour and normal map; returns the image files."""
    bpy.context.view_layer.objects.active = o
    for x in bpy.context.selected_objects:
        x.select_set(False)
    o.select_set(True)
    # the hand and the sleeve unwrapped apart, the sleeve's islands shrunk (it is mostly further
    # from the eye, and plain), then all packed together
    bpy.ops.object.mode_set(mode='EDIT')
    bm = bmesh.from_edit_mesh(o.data)
    sdl = bm.verts.layers.float['sdist']
    far = {f.index for f in bm.faces if sum(v[sdl] for v in f.verts) / len(f.verts) > CUFF_END - 0.012}
    for want in (True, False):
        for f in bm.faces:
            f.select = (f.index in far) == want
        bmesh.update_edit_mesh(o.data)
        bpy.ops.uv.smart_project(angle_limit=math.radians(72), island_margin=0.004, area_weight=0.0, scale_to_bounds=False)
        bm = bmesh.from_edit_mesh(o.data)
    uvl = bm.loops.layers.uv.active
    for f in bm.faces:
        if f.index in far:
            for lp in f.loops:
                lp[uvl].uv *= SLEEVE_UV
    for f in bm.faces:
        f.select = True
    bmesh.update_edit_mesh(o.data)
    bpy.ops.uv.select_all(action='SELECT')
    bpy.ops.uv.pack_islands(rotate=True, margin=0.004)
    bpy.ops.object.mode_set(mode='OBJECT')
    keep = o.data.materials[0]
    m, emit, mout = bake_material()
    o.data.materials.clear()
    o.data.materials.append(m)
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    sc.cycles.device = 'CPU'
    sc.cycles.samples = 4
    sc.render.bake.margin = 8
    files = {}
    imgs = {}
    for kind, name, cs in (('EMIT', 'hands-accent', 'Non-Color'), ('DIFFUSE', 'hands-albedo', 'sRGB'), ('NORMAL', 'hands-normal', 'Non-Color')):
        img = bpy.data.images.new(name, TEX, TEX, alpha=kind == 'DIFFUSE', float_buffer=False)
        imgs[kind] = img
        img.colorspace_settings.name = cs
        tn = m.node_tree.nodes.new('ShaderNodeTexImage')
        tn.image = img
        for n in m.node_tree.nodes:
            n.select = False
        tn.select = True
        m.node_tree.nodes.active = tn
        if kind == 'EMIT':
            surf = mout.inputs['Surface'].links[0].from_socket
            m.node_tree.links.new(emit.outputs[0], mout.inputs['Surface'])
            bpy.ops.object.bake(type='EMIT', margin=8)
            m.node_tree.links.new(surf, mout.inputs['Surface'])
            m.node_tree.nodes.remove(tn)
            continue
        if kind == 'DIFFUSE':
            sc.render.bake.use_pass_direct = False
            sc.render.bake.use_pass_indirect = False
            sc.render.bake.use_pass_color = True
            bpy.ops.object.bake(type='DIFFUSE', pass_filter={'COLOR'}, margin=8)
            # the accent mask into the albedo's alpha (inverted: opaque but for the accent)
            import numpy as np
            px = np.empty(TEX * TEX * 4, dtype=np.float32)
            img.pixels.foreach_get(px)
            acc = np.empty_like(px)
            imgs['EMIT'].pixels.foreach_get(acc)
            px[3::4] = 1.0 - acc[0::4]
            img.pixels.foreach_set(px)
        else:
            sc.render.bake.normal_space = 'TANGENT'
            bpy.ops.object.bake(type='NORMAL', margin=8)
        f = os.path.join(OUT, name + '.png')
        img.filepath_raw = f
        img.file_format = 'PNG'
        img.save()
        files[kind] = f
        m.node_tree.nodes.remove(tn)
    o.data.materials.clear()
    o.data.materials.append(keep)
    return files


# ---------------------------------------------------------------- export

def export(wheel, arms, rig):
    for x in bpy.context.selected_objects:
        x.select_set(False)
    # the arms: skinned to the rig
    arms.parent = rig
    mod = arms.modifiers.new('rig', 'ARMATURE')
    mod.object = rig
    me = arms.data
    for a in list(me.attributes):
        if a.name in ('reg', 'sdist', 'fing', 'seg', 'ang') or (a.name in me.color_attributes and a.name != 'tint'):
            me.attributes.remove(me.attributes[a.name])
    me.color_attributes['tint'].name = 'Col'  # (the one colour the export takes, as the buttons')
    for o in wheel + [arms, rig]:
        o.select_set(True)
    bpy.ops.export_scene.gltf(filepath=os.path.join(OUT, 'cockpit.glb'), export_format='GLB', use_selection=True,
                              export_yup=True, export_apply=False, export_skins=True, export_animations=False,
                              export_morph=False, export_vertex_color='NAME', export_vertex_color_name='Col', export_all_vertex_colors=False, export_normals=True,
                              export_texcoords=True, export_tangents=False, export_materials='EXPORT', export_extras=False)


# ---------------------------------------------------------------- preview

def preview(path, views):
    sc = bpy.context.scene
    sc.render.engine = 'BLENDER_WORKBENCH'
    sc.display.shading.light = 'STUDIO'
    sc.display.shading.color_type = 'MATERIAL'
    sc.render.resolution_x, sc.render.resolution_y = 768, 432
    cam = bpy.data.cameras.new('pc')
    co = bpy.data.objects.new('pc', cam)
    sc.collection.objects.link(co)
    sc.camera = co
    MATS['glove'].diffuse_color = (0.55, 0.22, 0.08, 1)
    MATS['rubber'].diffuse_color = (0.05, 0.12, 0.25, 1)
    for name, eye, at, lens in views:
        if lens < 0:  # a vertical field of view (degrees), as the game's
            cam.sensor_fit = 'VERTICAL'
            cam.angle_y = math.radians(-lens)
        else:
            cam.sensor_fit = 'AUTO'
            cam.lens = lens
        e, t = W(*eye), W(*at)
        co.location = e
        co.rotation_euler = (t - e).to_track_quat('-Z', 'Y').to_euler()
        sc.render.filepath = os.path.join(OUT, f'preview_{name}.png')
        bpy.ops.render.render(write_still=True)
    bpy.data.objects.remove(co)


def tris(o):
    return sum(len(p.vertices) - 2 for p in o.data.polygons)


clear()
for o in list(bpy.data.objects):
    bpy.data.objects.remove(o)
wheel = build_wheel()
armL, joints, r_fit = build_arm()
report = {'wheel_tris': {o.name: tris(o) for o in wheel}, 'arm_tris': tris(armL), 'fist_radius': round(r_fit, 4),
          'joints': {k: [round(c, 4) for c in (v.x, v.z, -v.y)] for k, v in joints.items()},
          'fore': round((joints['wrist'] - joints['elbow']).length, 4), 'upper': round((joints['elbow'] - joints['shoulder']).length, 4)}
print('REPORT', json.dumps(report))
if not PREVIEW:
    files = bake_arm(armL)
    armR = mirror_arm(armL)  # (again, with the uvs)
    arms = join([armL, armR], 'arms')
    rig = make_rig(joints)
    export(wheel, arms, rig)
    report['arms_tris'] = tris(arms)
    report['total_tris'] = sum(tris(o) for o in wheel) + tris(arms)
    json.dump(report, open(os.path.join(OUT, 'report.json'), 'w'), indent=1)
    print('REPORT', json.dumps(report))
if PREVIEW:
    armR = mirror_arm(armL)
    preview('wheel', [
        ('eye', (0, 0.02, -0.39), (0, 0.02 + 0.144, -0.39 + 0.99), -58),
        ('side', (0.4, 0.05, -0.15), (0.1, 0, 0), 40),
        ('top', (0.05, 0.35, -0.1), (0.1, 0, 0), 40),
    ])
