# The 3D scene behind the "Try a sample" clip: a herring gull swoops in, eyes up a chip, gulps it
# and has a happy shake. Everything is modelled here, so nothing comes from anyone else.
# Run through scripts/sample.mjs, or on its own to check frames:
#   blender -b --factory-startup -P scripts/sample_scene.py -- <folder> [frames,like,this] [--draft]
import math
import random
import sys

import bpy
import numpy as np
from mathutils import Matrix, Vector

argv = sys.argv[sys.argv.index('--') + 1:]
OUT = argv[0]
DRAFT = '--draft' in argv
ONLY = [int(v) for v in argv[1].split(',')] if len(argv) > 1 and argv[1][0].isdigit() else None
FPS, SECONDS = 30, 5
random.seed(4)


def V(*a):
    return np.array(a, float)


def clamp(t):
    return min(1.0, max(0.0, t))


def ease(t):
    t = clamp(t)
    return t * t * (3 - 2 * t)


def span(t, a, b):
    return ease((t - a) / (b - a))


def mix(a, b, t):
    return a + (b - a) * t


def bump(t, a, b):
    return math.sin(math.pi * clamp((t - a) / (b - a)))


def keys(t, pairs):
    """Eased value through (time, value) pairs."""
    if t <= pairs[0][0]:
        return pairs[0][1]
    for (a, u), (b, v) in zip(pairs, pairs[1:]):
        if t <= b:
            return mix(u, v, ease((t - a) / (b - a)))
    return pairs[-1][1]


def rgb(h):
    c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return [x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c]


# ---------------------------------------------------------------- materials
def material(name, colour=None, rough=0.6, sheen=0.0, attr=False, noise=None, metal=0.0, spec=0.5):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    bsdf = nt.nodes['Principled BSDF']
    bsdf.inputs['Roughness'].default_value = rough
    bsdf.inputs['Metallic'].default_value = metal
    bsdf.inputs['Specular IOR Level'].default_value = spec
    bsdf.inputs['Sheen Weight'].default_value = sheen
    if colour:
        bsdf.inputs['Base Color'].default_value = (*rgb(colour), 1)
    if attr:
        a = nt.nodes.new('ShaderNodeAttribute')
        a.attribute_name = 'col'
        nt.links.new(a.outputs['Color'], bsdf.inputs['Base Color'])
    if noise:
        scale, stretch, strength, dark = noise
        co = nt.nodes.new('ShaderNodeTexCoord')
        mp = nt.nodes.new('ShaderNodeMapping')
        mp.inputs['Scale'].default_value = stretch
        tex = nt.nodes.new('ShaderNodeTexNoise')
        tex.inputs['Scale'].default_value = scale
        tex.inputs['Detail'].default_value = 8
        bmp = nt.nodes.new('ShaderNodeBump')
        bmp.inputs['Strength'].default_value = strength
        bmp.inputs['Distance'].default_value = 0.02
        nt.links.new(co.outputs['Object'], mp.inputs['Vector'])
        nt.links.new(mp.outputs['Vector'], tex.inputs['Vector'])
        nt.links.new(tex.outputs['Fac'], bmp.inputs['Height'])
        nt.links.new(bmp.outputs['Normal'], bsdf.inputs['Normal'])
        if dark and colour:
            ramp = nt.nodes.new('ShaderNodeValToRGB')
            ramp.color_ramp.elements[0].position = 0.35
            ramp.color_ramp.elements[0].color = (*rgb(dark), 1)
            ramp.color_ramp.elements[1].position = 0.68
            ramp.color_ramp.elements[1].color = (*rgb(colour), 1)
            nt.links.new(tex.outputs['Fac'], ramp.inputs['Fac'])
            nt.links.new(ramp.outputs['Color'], bsdf.inputs['Base Color'])
    return m


# ---------------------------------------------------------------- mesh helpers
def mesh_object(name, verts, faces, mat, colours=None, smooth=True, parent=None):
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(v) for v in verts], [], faces)
    if colours is not None:
        a = me.color_attributes.new('col', 'FLOAT_COLOR', 'POINT')
        a.data.foreach_set('color', np.c_[np.array(colours), np.ones(len(colours))].ravel())
    me.polygons.foreach_set('use_smooth', [smooth] * len(me.polygons))
    me.materials.append(mat)
    o = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(o)
    o.parent = parent
    return o


def set_verts(o, verts):
    o.data.vertices.foreach_set('co', np.asarray(verts, np.float32).ravel())
    o.data.update()


def grid_faces(rows, cols, closed=True, offset=0):
    faces = []
    for r in range(rows - 1):
        for c in range(cols if closed else cols - 1):
            a, b = offset + r * cols + c, offset + r * cols + (c + 1) % cols
            faces.append((a, b, b + cols, a + cols))
    return faces


def tube(points, radii, segments=12):
    """Rings around a path; used for legs, toes, rope and the like."""
    points = [np.asarray(p, float) for p in points]
    verts = []
    for i, p in enumerate(points):
        d = points[min(i + 1, len(points) - 1)] - points[max(i - 1, 0)]
        d /= np.linalg.norm(d) or 1
        side = np.cross(d, V(0, 0, 1) if abs(d[2]) < 0.9 else V(0, 1, 0))
        side /= np.linalg.norm(side)
        up = np.cross(side, d)
        for s in range(segments):
            a = 2 * math.pi * s / segments
            verts.append(p + (side * math.cos(a) + up * math.sin(a)) * radii[i])
    return verts


def catmull(table, samples):
    table = np.array(table, float)
    out = []
    n = len(table) - 1
    for k in range(samples):
        u = k / (samples - 1) * n
        i = min(int(u), n - 1)
        f = u - i
        p0, p1, p2, p3 = (table[max(0, min(n, i + j))] for j in (-1, 0, 1, 2))
        out.append(0.5 * (2 * p1 + (p2 - p0) * f + (2 * p0 - 5 * p1 + 4 * p2 - p3) * f * f + (3 * p1 - p0 - 3 * p2 + p3) * f ** 3))
    return np.array(out)


# ---------------------------------------------------------------- the gull
# Forward is +X, up is +Z, origin between the feet. Columns: x, z, half width, half height.
SPINE = [
    (-0.50, 0.405, 0.012, 0.008), (-0.40, 0.400, 0.075, 0.045), (-0.24, 0.392, 0.140, 0.120),
    (-0.04, 0.390, 0.190, 0.185), (0.13, 0.425, 0.182, 0.190), (0.24, 0.505, 0.128, 0.140),
    (0.285, 0.600, 0.090, 0.095), (0.310, 0.685, 0.098, 0.098), (0.345, 0.748, 0.116, 0.112),
    (0.405, 0.768, 0.108, 0.103), (0.470, 0.750, 0.072, 0.066), (0.505, 0.736, 0.034, 0.032),
]
RINGS, SEGS = 90, 56
spine = catmull(SPINE, RINGS)
spine[:, 2:] = np.maximum(spine[:, 2:], 0.006)
station = np.linspace(0, len(SPINE) - 1, RINGS)
NECK = V(0.18, 0, 0.47)
HEAD = V(0.31, 0, 0.67)
EYE = V(0.418, 0.094, 0.780)
BILL = V(0.492, 0, 0.740)

WHITE, GREY, BLACK = rgb('f6f4ef'), rgb('8d99a6'), rgb('15181c')


def body_colour(x, z, up, i):
    mantle = clamp((up - 0.25) * 4) * clamp((0.2 - x) * 9) * clamp((x + 0.34) * 9)
    return [mix(w, g, mantle) for w, g in zip(WHITE, GREY)]


ang = np.linspace(0, 2 * math.pi, SEGS, endpoint=False)
rest = np.zeros((RINGS, SEGS, 3))
body_cols = []
for i, (x, z, ry, rz) in enumerate(spine):
    a, b = spine[max(i - 1, 0)], spine[min(i + 1, RINGS - 1)]
    d = V(b[0] - a[0], b[1] - a[1])
    d /= np.linalg.norm(d)
    normal = V(-d[1], 0, d[0])
    for s, t in enumerate(ang):
        rest[i, s] = V(x, 0, z) + V(0, 1, 0) * ry * math.cos(t) + normal * rz * math.sin(t)
        body_cols.append(body_colour(x, z, math.sin(t), i))
REST = rest.reshape(-1, 3)
# How much each ring follows the neck and the head.
ring_neck = np.array([ease((s - 4.0) / 2.6) for s in station])
ring_head = np.array([ease((s - 5.8) / 1.7) for s in station])
W_NECK = np.repeat(ring_neck, SEGS)
W_HEAD = np.repeat(ring_head, SEGS)


def rotate(points, pivot, axis, angles):
    """Rotate each point about a line through pivot by its own angle."""
    p = points - pivot
    k = np.asarray(axis, float)
    c, s = np.cos(angles)[:, None], np.sin(angles)[:, None]
    return p * c + np.cross(k, p) * s + np.outer(p @ k, k) * (1 - c) + pivot


def pose_neck(points, wn, wh, pose):
    """Head nods, tilts and turns about its own joint, then the neck swings the lot."""
    p = rotate(points, HEAD, (1, 0, 0), wh * pose['tilt'])
    p = rotate(p, HEAD, (0, 1, 0), wh * pose['nod'])
    p = rotate(p, HEAD, (0, 0, 1), wh * pose['turn'])
    p = p + np.outer(wn, V(1, 0, 0.25) * pose['reach'])
    return rotate(p, NECK, (0, 1, 0), wn * pose['neck'])


def head_points(points, pose):
    n = len(points)
    return pose_neck(np.asarray(points, float), np.ones(n), np.ones(n), pose)


feather_mat = material('feather', attr=True, rough=0.72, sheen=0.25, spec=0.3, noise=(55, (1, 3, 3), 0.25, None))
skin_bill = material('bill', attr=True, rough=0.32, spec=0.5, noise=(90, (1, 1, 1), 0.08, None))
skin_leg = material('leg', 'e39a8c', rough=0.55, noise=(70, (1, 1, 1), 0.6, 'cc7f74'))
iris_mat = material('iris', 'f2cf4a', rough=0.08, spec=0.8)
pupil_mat = material('pupil', '070707', rough=0.03, spec=0.9)
ring_mat = material('orbital', 'd9482f', rough=0.4)
glint_mat = material('glint', 'ffffff', rough=0.2)
glint_mat.node_tree.nodes['Principled BSDF'].inputs['Emission Color'].default_value = (1, 1, 1, 1)
glint_mat.node_tree.nodes['Principled BSDF'].inputs['Emission Strength'].default_value = 1.6
lid_mat = material('lid', 'eeeae2', rough=0.75)
dark_mat = material('crease', '2a2320', rough=0.6)


def feather_shape(length, width, camber=0.12):
    """A blade in its own frame: x along the shaft, y across, z out of the face."""
    along = [0, 0.12, 0.35, 0.62, 0.82, 0.93, 1.0]
    wide = [0.35, 0.75, 1.0, 0.95, 0.72, 0.45, 0.04]
    local = []
    for u, w in zip(along, wide):
        for side in (-1, -0.5, 0, 0.5, 1):
            z = width * camber * (1 - side * side) - length * 0.05 * u * u + (0.0015 if side == 0 else 0)
            local.append((u * length, side * w * width / 2, z))
    return np.array(local), np.array([u for u in along for _ in range(5)])


FEATHER_FACES = grid_faces(7, 5, closed=False)


class Gull:
    def __init__(self, name):
        self.root = bpy.data.objects.new(name, None)
        bpy.context.scene.collection.objects.link(self.root)
        self.body = mesh_object(name + 'body', REST, grid_faces(RINGS, SEGS) + [tuple(range(SEGS))[::-1], tuple(range((RINGS - 1) * SEGS, RINGS * SEGS))], feather_mat, body_cols, parent=self.root)
        self.make_fuzz(name)
        self.make_bill(name)
        self.make_eyes(name)
        self.make_wings(name)
        self.make_tail(name)
        self.make_legs(name)

    # Thousands of small contour feathers lying toward the tail give the body a soft, broken edge.
    def make_fuzz(self, name):
        anchors, local, cols, faces = [], [], [], []
        for k in range(3600):
            i = int(random.uniform(1, RINGS - 6))
            s = random.randrange(SEGS)
            x = spine[i, 0]
            head = ring_head[i]
            length = mix(0.085, 0.022, head) * random.uniform(0.8, 1.2)
            blade, _ = feather_shape(length, length * mix(0.42, 0.6, head), 0.18)
            blade = blade[[0, 2, 4, 10, 12, 14, 20, 22, 24, 30, 32, 34]]
            base = len(local)
            faces += [tuple(base + v for v in f) for f in grid_faces(4, 3, closed=False)]
            c = body_colour(x, 0, math.sin(ang[s]), i)
            shade = random.uniform(0.95, 1.04)
            for p in blade:
                anchors.append(i * SEGS + s)
                local.append(p)
                cols.append([min(1, v * shade) for v in c])
        self.fuzz_anchor = np.array(anchors)
        self.fuzz_local = np.array(local)
        self.fuzz_lift = 1 - 0.8 * W_HEAD[self.fuzz_anchor]
        self.fuzz = mesh_object(name + 'fuzz', np.zeros((len(local), 3)), faces, feather_mat, cols, parent=self.root)

    def place_fuzz(self, verts):
        g = verts.reshape(RINGS, SEGS, 3)
        back = np.zeros_like(g)
        back[1:] = g[:-1] - g[1:]
        back[0] = back[1]
        back /= np.linalg.norm(back, axis=2, keepdims=True) + 1e-9
        out = g - g.mean(axis=1, keepdims=True)
        out -= back * (out * back).sum(axis=2, keepdims=True)
        out /= np.linalg.norm(out, axis=2, keepdims=True) + 1e-9
        side = np.cross(out, back)
        a, l = self.fuzz_anchor, self.fuzz_local
        o, b, n, s = (x.reshape(-1, 3)[a] for x in (g, back, out, side))
        set_verts(self.fuzz, o + b * l[:, :1] + s * l[:, 1:2] + n * (l[:, 2:3] + 0.002 + l[:, :1] * 0.045 * self.fuzz_lift[:, None]))

    def make_bill(self, name):
        yellow, orange, red, horn = rgb('f5c531'), rgb('eaa21f'), rgb('dd3b24'), rgb('f7df8a')

        def mandible(table, upper):
            rows = catmull(table, 26)
            verts, cols = [], []
            for i, (dx, dz, ry, rz) in enumerate(rows):
                u = i / 25
                for s in range(20):
                    t = 2 * math.pi * s / 20
                    sn = math.sin(t)
                    flat = sn if (sn > 0) == upper else sn * 0.3
                    verts.append(BILL + V(dx, ry * math.cos(t), dz + rz * flat))
                    c = [mix(a, b, clamp((u - 0.7) * 3)) for a, b in zip(yellow, horn)]
                    if not upper:
                        spot = clamp(1.6 - math.hypot((u - 0.66) / 0.11, (abs(math.cos(t)) - 0.9) / 0.6))
                        c = [mix(a, b, spot) for a, b in zip(c, red)]
                    if u < 0.12:
                        c = [mix(a, b, 1 - u / 0.12) for a, b in zip(c, orange)]
                    cols.append(c)
            faces = grid_faces(26, 20) + [tuple(range(25 * 20, 26 * 20))]
            return np.array(verts), faces, cols

        up = [(-0.01, 0.004, 0.040, 0.036), (0.035, 0.000, 0.029, 0.031), (0.085, -0.004, 0.019, 0.025), (0.130, -0.010, 0.014, 0.022), (0.158, -0.024, 0.009, 0.015), (0.166, -0.042, 0.002, 0.004)]
        low = [(-0.008, -0.014, 0.032, 0.018), (0.035, -0.019, 0.023, 0.018), (0.085, -0.022, 0.015, 0.022), (0.108, -0.022, 0.012, 0.018), (0.135, -0.025, 0.006, 0.007), (0.146, -0.025, 0.001, 0.002)]
        self.upper_rest, f, c = mandible(up, True)
        self.upper = mesh_object(name + 'upper', self.upper_rest, f, skin_bill, c, parent=self.root)
        self.lower_rest, f, c = mandible(low, False)
        self.lower = mesh_object(name + 'lower', self.lower_rest, f, skin_bill, c, parent=self.root)

    def place_bill(self, pose):
        gape = pose['gape']
        for o, verts, a in ((self.upper, self.upper_rest, -gape * 0.3), (self.lower, self.lower_rest, gape * 0.7)):
            v = rotate(verts, BILL, (0, 1, 0), np.full(len(verts), a))
            set_verts(o, head_points(v, pose))

    def make_eyes(self, name):
        self.eyes = []
        for side in (1, -1):
            centre = EYE * V(1, side, 1) + V(0, side * 0.004, 0)
            size = 1.22
            look = V(0.42, side * 0.9, 0.08)
            look /= np.linalg.norm(look)
            a = np.cross(V(0, 0, 1), look)
            a /= np.linalg.norm(a)
            b = np.cross(look, a)

            def disc(radius, depth, dome, mat, offset=(0, 0), tag='disc'):
                radius, offset = radius * size, (offset[0] * size, offset[1] * size)
                verts = []
                for r in range(5):
                    q = math.sin(r / 4 * math.pi / 2)
                    lift = depth + dome * math.cos(r / 4 * math.pi / 2)
                    for s in range(20):
                        t = 2 * math.pi * s / 20
                        verts.append(centre + a * (offset[0] + radius * q * math.cos(t)) + b * (offset[1] + radius * q * math.sin(t)) + look * lift)
                return (mesh_object(name + tag, verts, grid_faces(5, 20), mat, parent=self.root), np.array(verts))

            arc = [centre + look * 0.014 + (a * 0.021 * math.cos(t) + b * (0.017 * math.sin(t) - 0.006)) * size for t in np.linspace(0.15, math.pi - 0.15, 12)]
            ring = [centre + look * 0.006 + (a * math.cos(t) + b * math.sin(t)) * 0.0245 * size for t in np.linspace(0, 2 * math.pi, 29)]
            open_parts = [disc(0.0235, 0.004, 0.011, iris_mat, tag='iris'), disc(0.0125, 0.0135, 0.0045, pupil_mat, tag='pupil'),
                          disc(0.0042, 0.0188, 0.001, glint_mat, (0.006, 0.0065), 'glint'), disc(0.0018, 0.0188, 0.001, glint_mat, (-0.005, -0.005), 'glint2')]
            rim = tube(ring, [0.0032] * len(ring), 8)
            open_parts.append((mesh_object(name + 'rim', rim, grid_faces(len(ring), 8), ring_mat, parent=self.root), np.array(rim)))
            closed = [disc(0.025, 0.002, 0.012, lid_mat, tag='lid')]
            crease = tube(arc, [0.0015] + [0.0036] * 10 + [0.0015], 8)
            closed.append((mesh_object(name + 'smile', crease, grid_faces(12, 8), dark_mat, parent=self.root), np.array(crease)))
            self.eyes.append((open_parts, closed))

    def place_eyes(self, pose):
        shut = pose['shut']
        for open_parts, closed in self.eyes:
            for o, verts in open_parts:
                o.hide_render = o.hide_viewport = shut
                set_verts(o, head_points(verts, pose))
            for o, verts in closed:
                o.hide_render = o.hide_viewport = not shut
                set_verts(o, head_points(verts, pose))

    def make_wings(self, name):
        specs = []
        # u: 0 at the shoulder, 1 at the wrist, 2 at the tip. row: how far out of the face it sits.
        for i in range(10):
            k = i / 9
            specs.append(dict(kind='primary', u=1.0 + k * 0.8, length=mix(0.34, 0.46, math.sin(k * 2.2)), width=0.062, sweep=mix(1.35, 0.12, k), row=0, k=k))
        for i in range(12):
            k = i / 11
            specs.append(dict(kind='secondary', u=0.05 + k * 0.95, length=0.27, width=0.082, sweep=1.55, row=0.4, k=k))
        for i in range(17):
            k = i / 16
            specs.append(dict(kind='covert', u=0.02 + k * 1.35, length=0.19, width=0.074, sweep=1.45 - 0.5 * k, row=1.2, k=k))
        for i in range(20):
            k = i / 19
            specs.append(dict(kind='lesser', u=0.0 + k * 1.5, length=0.115, width=0.062, sweep=1.4 - 0.5 * k, row=2.2, k=k))
        self.wing_specs = specs
        self.wings = []
        for side in (1, -1):
            verts, cols, faces = [], [], []
            for spec in specs:
                local, along = feather_shape(spec['length'], spec['width'])
                base = len(verts)
                faces += [tuple(base + v for v in f) for f in FEATHER_FACES]
                for p, u in zip(local, along):
                    edge = abs(p[1]) / (spec['width'] / 2)
                    c = list(GREY)
                    if spec['kind'] == 'primary' and spec['k'] > 0.25:
                        c = [mix(g, b, clamp((u - mix(0.75, 0.3, spec['k'])) * 6)) for g, b in zip(GREY, BLACK)]
                        mirror = clamp(1.5 - abs(u - 0.9) / 0.035) * (spec['k'] > 0.55) * (spec['k'] < 0.9)
                        tip = clamp((u - 0.965) * 30)
                        c = [mix(v, w, max(mirror, tip)) for v, w in zip(c, WHITE)]
                    elif spec['kind'] in ('primary', 'secondary'):
                        c = [mix(g, w, clamp((u - 0.82) * 7)) for g, w in zip(GREY, WHITE)]
                    shade = 1 - 0.14 * (edge > 0.9) - 0.08 * (edge == 0) * (u > 0.1) + 0.03 * spec['row']
                    cols.append([v * shade for v in c])
                    verts.append((0, 0, 0))
            self.wings.append((side, mesh_object(f'{name}wing{side}', verts, faces, feather_mat, cols, parent=self.root)))

    def place_wings(self, pose):
        fold, flap, lag = pose['fold'], pose['flap'], pose['lag']
        for side, o in self.wings:
            out = []
            for spec in self.wing_specs:
                local, _ = feather_shape(spec['length'], spec['width'])
                u, row = spec['u'], spec['row']
                # Spread: the leading edge runs shoulder, elbow, wrist, tip.
                lead = np.array([(0.12, 0.15, 0.50), (0.17, 0.46, 0.52), (-0.02, 0.86, 0.52)])
                seg = min(int(u), 1)
                sp = mix(lead[seg], lead[seg + 1], u - seg)
                sp = sp + V(-0.012 * row, 0, 0.012 * row - 0.0015 * spec['k'])
                direction = V(-math.sin(spec['sweep']), math.cos(spec['sweep']), 0)
                across = V(-direction[1], direction[0], 0)
                spread = sp + np.outer(local[:, 0], direction) + np.outer(local[:, 1], across) + np.outer(local[:, 2], V(0, 0, 1))
                # Flapping bends more toward the tip, which trails the shoulder.
                r = np.maximum(spread[:, 1] - 0.13, 0)
                reach = np.clip(r / 0.9, 0, 1)
                th = flap(reach * lag)
                spread[:, 1] = 0.13 + r * np.cos(th * (0.75 + 0.35 * reach))
                spread[:, 2] += r * np.sin(th * (0.75 + 0.35 * reach))
                # Folded: roots stack along the flank and every shaft points at the tail.
                kind, k = spec['kind'], spec['k']
                if kind == 'primary':
                    x, z, tip_x, tip_z = mix(-0.10, -0.20, k), mix(0.43, 0.47, k), mix(-0.52, -0.68, k), mix(0.40, 0.475, k)
                elif kind == 'secondary':
                    x, z = mix(-0.02, 0.10, k), mix(0.37, 0.47, k)
                    tip_x, tip_z = x - 0.33, z - 0.01
                elif kind == 'covert':
                    x, z = mix(-0.04, 0.17, k), mix(0.45, 0.52, k) + 0.02 * math.sin(k * 3)
                    tip_x, tip_z = x - 0.23, z - 0.055
                else:
                    x, z = mix(-0.02, 0.19, k), mix(0.52, 0.555, k)
                    tip_x, tip_z = x - 0.14, z - 0.05
                shaft = V(tip_x - x, 0, tip_z - z)
                shaft /= np.linalg.norm(shaft)
                up = np.cross(V(0, 1, 0), shaft)
                up = up if up[2] > 0 else -up
                pts = V(x, 0, z) + np.outer(local[:, 0] * min(1.0, math.hypot(tip_x - x, tip_z - z) / spec['length']), shaft) + np.outer(local[:, 1], up)
                # Hug the body: sit just outside the flank at this point along it.
                width = np.interp(pts[:, 0], spine[:, 0][:56], spine[:, 2][:56])
                mid = np.interp(pts[:, 0], spine[:, 0][:56], spine[:, 1][:56])
                tall = np.interp(pts[:, 0], spine[:, 0][:56], spine[:, 3][:56])
                q = np.clip((pts[:, 2] - mid) / np.maximum(tall, 1e-3), -0.92, 0.92)
                flank = width * np.sqrt(1 - q * q)
                flank = np.where(pts[:, 0] < -0.42, 0.035, np.maximum(flank, 0.035))
                pts[:, 1] = flank + 0.014 + row * 0.011 + local[:, 2] * 0.6 + (0.004 * k if kind == 'primary' else 0)
                v = mix(spread, pts, fold)
                v[:, 1] *= side
                out.append(v)
            set_verts(o, np.concatenate(out))

    def make_tail(self, name):
        verts, cols, faces = [], [], []
        self.tail_specs = []
        for i in range(11):
            k = (i - 5) / 5
            local, along = feather_shape(0.24, 0.068)
            base = len(verts)
            faces += [tuple(base + v for v in f) for f in FEATHER_FACES]
            self.tail_specs.append((k, local))
            verts += [(0, 0, 0)] * len(local)
            cols += [list(WHITE)] * len(local)
        self.tail = mesh_object(name + 'tail', verts, faces, feather_mat, cols, parent=self.root)

    def place_tail(self, pose):
        out = []
        for k, local in self.tail_specs:
            a = k * mix(0.14, 0.62, pose['fan']) + pose['wag']
            d = V(-math.cos(a), math.sin(a), -0.04)
            across = V(math.sin(a), math.cos(a), 0)
            out.append(V(-0.34, k * 0.035, 0.405 - 0.006 * abs(k)) + np.outer(local[:, 0], d) + np.outer(local[:, 1], across) + np.outer(local[:, 2] - abs(k) * 0.004, V(0, 0, 1)))
        set_verts(self.tail, np.concatenate(out))

    def make_legs(self, name):
        self.legs = []
        for side in (1, -1):
            leg = mesh_object(f'{name}leg{side}', tube([(0, 0, 0)] * 9, [0] * 9), grid_faces(9, 12), skin_leg, parent=self.root)
            toes = [mesh_object(f'{name}toe{side}{i}', tube([(0, 0, 0)] * 6, [0] * 6), grid_faces(6, 12), skin_leg, parent=self.root) for i in range(3)]
            web = mesh_object(f'{name}web{side}', [(0, 0, 0)] * 21, grid_faces(3, 7, closed=False), skin_leg, parent=self.root)
            self.legs.append((side, leg, toes, web))

    def place_legs(self, feet):
        """feet: {side: (ankle position, toe droop)} in the gull's own space."""
        for side, leg, toes, web in self.legs:
            foot, droop = feet[side]
            hip = V(-0.01, side * 0.085, 0.33)
            d = foot - hip
            dist = min(np.linalg.norm(d), 0.339)
            d /= np.linalg.norm(d)
            foot = hip + d * dist
            back = np.cross(d, V(0, 1, 0))
            back /= np.linalg.norm(back)
            if back[0] > 0:
                back = -back
            knee = hip + d * dist * 0.45 + back * math.sqrt(max(0.17 ** 2 - (dist / 2) ** 2, 0.0004))
            path = [hip, mix(hip, knee, 0.5), mix(hip, knee, 0.9), knee, mix(knee, foot, 0.1), mix(knee, foot, 0.35), mix(knee, foot, 0.65), mix(knee, foot, 0.92), foot]
            set_verts(leg, tube(path, [0.034, 0.024, 0.017, 0.0195, 0.0145, 0.012, 0.012, 0.0145, 0.016]))
            tips = []
            for toe, a in zip(toes, (-0.55, 0.0, 0.55)):
                reach = 0.125 if a == 0 else 0.105
                f = V(math.cos(a) * math.cos(droop), math.sin(a) * math.cos(droop), -math.sin(droop))
                pts = [foot + f * reach * u + V(0, 0, 0.008 * math.sin(u * math.pi) - 0.006 * u) for u in np.linspace(0, 1, 6)]
                tips.append(pts)
                set_verts(toe, tube(pts, [0.014, 0.0125, 0.0105, 0.0095, 0.0075, 0.002]))
            verts = []
            for row, u in enumerate((0, 2, 4)):
                for c in range(7):
                    q = c / 3
                    i = min(int(q), 1)
                    f = q - i
                    p = mix(tips[i][u], tips[i + 1][u], f)
                    verts.append(p - V(0.012 * math.sin(f * math.pi) * (row == 2), 0, 0.003))
            set_verts(web, verts)

    def apply(self, pose, place, feet, size=1.0):
        pos, pitch, roll, yaw = place
        body = pose_neck(REST, W_NECK, W_HEAD, pose)
        swell = 1 + pose['puff'] * np.exp(-((body[:, 0] + 0.02) / 0.22) ** 2) * (1 - W_NECK)
        body[:, 1] *= swell
        body[:, 2] = 0.40 + (body[:, 2] - 0.40) * swell
        if pose['lump'] >= 0:
            # A swallowed chip travelling down the throat.
            ring = mix(70, 40, pose['lump'])
            near = np.repeat(np.exp(-((np.arange(RINGS) - ring) / 4.0) ** 2), SEGS)
            g = body.reshape(RINGS, SEGS, 3)
            out = (g - g.mean(axis=1, keepdims=True)).reshape(-1, 3)
            body += out * (near * 0.24)[:, None]
        set_verts(self.body, body)
        self.place_fuzz(body)
        self.place_bill(pose)
        self.place_eyes(pose)
        self.place_wings(pose)
        self.place_tail(pose)
        # Body transform about the hips; feet are given in the world and brought into that space.
        # Turns happen about the hips; scaling keeps the soles where they are.
        hip = Vector((0, 0, 0.36))
        m = Matrix.Translation(Vector(pos) + hip * size) @ Matrix.Scale(size, 4)
        m = m @ Matrix.Rotation(yaw, 4, 'Z') @ Matrix.Rotation(-pitch, 4, 'Y') @ Matrix.Rotation(roll, 4, 'X') @ Matrix.Translation(-hip)
        self.root.matrix_world = m
        inv = m.inverted()
        self.place_legs({s: (np.array(inv @ Vector(p)), droop) for s, (p, droop) in feet.items()})
        return m


def rest_pose(**over):
    pose = dict(neck=0.0, nod=0.0, turn=0.0, tilt=0.0, reach=0.0, gape=0.0, shut=False, fold=1.0, flap=lambda lag: lag * 0, lag=0.0, fan=0.0, wag=0.0, puff=0.0, lump=-1.0)
    pose.update(over)
    return pose


# ---------------------------------------------------------------- animation of the hero
LAND = 1.45
HOME = V(-0.22, 0, 0)
PECK = dict(neck=1.62, nod=0.12, reach=0.07)


def bill_tip(pose, place_matrix):
    p = BILL + V(0.135, 0, -0.022)
    return np.array(place_matrix @ Vector(head_points(p[None], pose)[0]))


def hero(t):
    air = clamp(t / LAND)
    flying = t < LAND
    # Flight path: in from high left, flaring just before touchdown.
    a, b, c = V(-2.5, -0.1, 0.46), V(-0.95, 0, 0.50), HOME.copy()
    s = 1 - (1 - air) ** 1.7
    pos = a * (1 - s) ** 2 + b * 2 * s * (1 - s) + c * s * s
    pitch = keys(t, [(0, -0.08), (0.75, 0.05), (1.2, 0.62), (LAND, 0.30), (LAND + 0.18, -0.10), (LAND + 0.36, 0.02), (LAND + 0.5, 0)])
    roll = keys(t, [(0, -0.22), (1.0, 0)]) if flying else 0.0
    yaw = 0.0
    # Wing beats slow and deepen as it brakes.
    amp = keys(t, [(0, 0.75), (0.8, 0.85), (1.2, 1.0), (LAND, 0.8), (LAND + 0.25, 0.1)])
    phase = 2 * math.pi * (2.6 * t + 0.35 * t * t) + 1.0

    def flap(lag, phase=phase, amp=amp):
        return 0.18 + amp * np.sin(phase - lag * 1.6)

    pose = rest_pose(fold=span(t, LAND + 0.02, LAND + 0.42), flap=flap, lag=1.0)
    pose['fan'] = keys(t, [(0, 0.2), (1.0, 0.3), (1.25, 1), (LAND + 0.3, 0.2), (LAND + 0.6, 0)])
    pose['neck'] = keys(t, [(0, 0.55), (0.9, 0.3), (1.25, -0.1), (LAND, 0.0), (LAND + 0.15, 0.3), (LAND + 0.38, 0)])
    pose['nod'] = keys(t, [(0, -0.45), (0.9, -0.15), (1.25, 0.35), (LAND + 0.4, 0)])

    # Spot the chip: a double take, a head tilt at the viewer, then lock on.
    turn = keys(t, [(1.85, 0), (2.02, -0.75), (2.28, -0.75), (2.42, 0.06), (2.55, 0), (3.95, 0), (4.2, -0.62), (5, -0.55)])
    pose['turn'] = turn
    pose['tilt'] = keys(t, [(2.02, 0), (2.2, -0.34), (2.4, 0), (4.1, 0), (4.35, 0.3), (4.6, 0.3), (4.8, -0.18), (5, -0.1)])
    if 1.85 <= t < 2.45:
        pose['neck'] += -0.16 * bump(t, 1.85, 2.45)
        pose['nod'] += 0.22 * span(t, 2.3, 2.45)
    elif t >= 2.45:
        # Wind up, strike, lift, toss back and swallow.
        pose['neck'] = keys(t, [(2.45, 0), (2.58, -0.22), (2.78, PECK['neck']), (2.9, PECK['neck']), (3.14, -0.12), (3.28, -0.42), (3.62, -0.3), (3.95, 0)])
        pose['nod'] = keys(t, [(2.45, 0.22), (2.78, PECK['nod']), (2.9, PECK['nod']), (3.14, -0.25), (3.28, -0.85), (3.55, -0.75), (3.9, 0)])
        pose['reach'] = keys(t, [(2.6, 0), (2.78, PECK['reach']), (2.9, PECK['reach']), (3.12, 0)])
        pitch += -0.34 * keys(t, [(2.55, 0), (2.8, 1), (2.9, 1), (3.15, 0)])
    pose['gape'] = keys(t, [(0.3, 0), (0.4, 0.55), (0.62, 0), (2.6, 0), (2.72, 0.6), (2.8, 0.16), (3.08, 0.16), (3.24, 0.85), (3.42, 0.7), (3.5, 0),
                            (4.22, 0), (4.34, 0.8), (4.5, 0.12), (4.6, 0.7), (4.8, 0)])
    pose['lump'] = (t - 3.5) / 0.42 if 3.5 <= t <= 3.92 else -1.0
    pose['shut'] = 1.60 < t < 1.70 or 2.12 < t < 2.20 or 3.36 < t < 4.12 or 4.62 < t < 5.1

    # A happy fluff and shake, then two little bounces while calling.
    shake = bump(t, 3.82, 4.3)
    pose['puff'] = 0.17 * shake + 0.015 * math.sin(t * 5.5) * (not flying)
    roll += 0.13 * shake * math.sin(t * 2 * math.pi * 7.5)
    yaw += 0.05 * shake * math.sin(t * 2 * math.pi * 7.5 + 1)
    pose['wag'] = 0.3 * bump(t, 3.9, 4.55) * math.sin(t * 2 * math.pi * 6)
    if t > 3.82:
        pose['fold'] = 1 - 0.14 * shake
        pose['flap'] = lambda lag: lag * 0 + 0.5 * math.sin(t * 2 * math.pi * 7.5)

    crouch = 0.06 * bump(t, LAND - 0.02, LAND + 0.3) + 0.022 * bump(t, 2.5, 2.68)
    hop = 0.085 * (bump(t, 4.30, 4.56) + 0.7 * bump(t, 4.60, 4.84))
    if not flying:
        pos = HOME + V(0, 0, -crouch + hop)
    feet = {}
    for side in (1, -1):
        ground = HOME + V(0.015 + 0.03 * side, side * 0.095, 0.014 + hop)
        if flying:
            swing = span(t, 0.75, 1.3)
            tucked = pos + V(mix(-0.2, 0.12, swing), side * 0.085, mix(0.2, 0.05, swing))
            p = mix(tucked, ground, span(t, LAND - 0.16, LAND))
            feet[side] = (p, mix(0.9, -0.15, swing))
        else:
            feet[side] = (ground, 0.0 if hop < 0.01 else 0.35)
    return pose, (pos, pitch, roll, yaw), feet


# ---------------------------------------------------------------- the set
scene = bpy.context.scene
for o in list(bpy.data.objects):
    bpy.data.objects.remove(o)


def box(name, size, at, mat, bevel=0.012, rot=(0, 0, 0)):
    x, y, z = (s / 2 for s in size)
    verts = [(i * x, j * y, k * z) for i in (-1, 1) for j in (-1, 1) for k in (-1, 1)]
    faces = [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)]
    o = mesh_object(name, verts, faces, mat, smooth=False)
    o.location, o.rotation_euler = at, rot
    if bevel:
        m = o.modifiers.new('bevel', 'BEVEL')
        m.width, m.segments = bevel, 3
    return o


woods = [material(f'wood{i}', c, rough=0.8, noise=(5, (1, 9, 9), 0.9, d)) for i, (c, d) in enumerate([('a98260', '6d4d38'), ('987152', '5f4130'), ('b58f6b', '7a5941')])]
# The jetty runs across the frame.
for i, y in enumerate((-0.52, -0.25, 0.02, 0.29, 0.56)):
    x = -3.4 + random.uniform(0, 0.6)
    while x < 3.4:
        length = random.uniform(1.6, 2.8)
        box('plank', (length, 0.255, 0.09), (x + length / 2, y, -0.045 - random.uniform(0, 0.006)), woods[random.randrange(3)], 0.014)
        for nail in (0.06, length - 0.06):
            box('nail', (0.022, 0.022, 0.008), (x + nail, y - 0.06, -0.001), material('nail', '4a3d35', rough=0.4, metal=0.8), 0.004)
        x += length + 0.018
box('fascia', (7, 0.08, 0.17), (0, -0.66, -0.14), woods[1], 0.02)


def post(x, y, top, radius):
    pts = [(x, y, z) for z in (-2.6, top - 0.03, top - 0.008, top)]
    o = mesh_object('post', tube(pts, [radius, radius, radius * 0.93, radius * 0.8], 28), grid_faces(4, 28) + [tuple(range(84, 112))], woods[1])
    o.data.polygons[-1].use_smooth = False
    return o


PERCH = (1.02, 1.25, 0.30)
rope_mat = material('rope', 'd8bd8a', rough=0.9, noise=(120, (1, 1, 1), 0.8, 'a98d60'))
for x, y in ((-1.75, 0.66), (PERCH[0], PERCH[1])):
    post(x, y, PERCH[2], 0.11)
    coil = [(x + 0.122 * math.cos(u), y + 0.122 * math.sin(u), 0.17 + u * 0.0042) for u in np.linspace(0, 6 * math.pi, 120)]
    mesh_object('coil', tube(coil, [0.017] * 120, 8), grid_faces(120, 8), rope_mat)
for x in (-2.4, -0.8, 0.8, 2.4):
    post(x, -0.56, -0.09, 0.1)
sag = [(x, mix(0.66, PERCH[1], (x + 1.75) / (PERCH[0] + 1.75)), 0.24 - 0.14 * (1 - (2 * (x + 1.75) / (PERCH[0] + 1.75) - 1) ** 2)) for x in np.linspace(-1.75, PERCH[0], 60)]
mesh_object('rope', tube(sag, [0.017] * 60, 10), grid_faces(60, 10), rope_mat)

# Sea: two scales of ripples on a plane that runs to the horizon.
sea_mat = material('sea', '0d5966', rough=0.09, spec=0.6)
nt = sea_mat.node_tree
co = nt.nodes.new('ShaderNodeTexCoord')
drift = nt.nodes.new('ShaderNodeMapping')
drift.inputs['Scale'].default_value = (0.7, 1.4, 1)
nt.links.new(co.outputs['Object'], drift.inputs['Vector'])
previous = None
for scale, strength, dist in ((0.55, 0.55, 0.45), (3.2, 0.35, 0.08)):
    tex = nt.nodes.new('ShaderNodeTexNoise')
    tex.noise_dimensions = '3D'
    tex.inputs['Scale'].default_value = scale
    tex.inputs['Detail'].default_value = 3
    nt.links.new(drift.outputs['Vector'], tex.inputs['Vector'])
    bmp = nt.nodes.new('ShaderNodeBump')
    bmp.inputs['Strength'].default_value = strength
    bmp.inputs['Distance'].default_value = dist
    nt.links.new(tex.outputs['Fac'], bmp.inputs['Height'])
    if previous:
        nt.links.new(previous.outputs['Normal'], bmp.inputs['Normal'])
    previous = bmp
nt.links.new(previous.outputs['Normal'], nt.nodes['Principled BSDF'].inputs['Normal'])
mesh_object('sea', [(-200, -20, -1.1), (200, -20, -1.1), (200, 300, -1.1), (-200, 300, -1.1)], [(0, 1, 2, 3)], sea_mat)

# Headlands, soft in the distance.
grass = material('headland', '54684a', rough=0.95, noise=(0.4, (1, 1, 1), 1.0, '3b4a38'))
rock = material('rock', '8d7f6f', rough=0.95, noise=(0.7, (1, 1, 1), 1.0, '5b5048'))


def hill(cx, cy, rx, ry, h, mat, z=-1.3):
    rows, cols = 14, 48
    verts = []
    for r in range(rows):
        u = r / (rows - 1)
        for c in range(cols):
            a = 2 * math.pi * c / cols
            k = (1 - u * 0.97) * (1 + 0.13 * math.sin(a * 5 + r) * math.sin(a * 3))
            verts.append((cx + rx * k * math.cos(a), cy + ry * k * math.sin(a), z + h * math.sin(u * math.pi / 2)))
    mesh_object('hill', verts, grid_faces(rows, cols), mat, smooth=False)


hill(19, 52, 14, 6, 2.6, rock)
hill(19.5, 52.5, 12.5, 5, 3.4, grass)
hill(-27, 80, 16, 8, 3.6, grass)
# The snack: a striped paper tray of chips, placed where the bill will strike.
chip_mat = material('chip', 'f0c25a', rough=0.55, noise=(38, (1, 1, 1), 0.5, 'd99a33'))


def chip(name, at, rot, length=0.15):
    o = box(name, (length, 0.028, 0.028), at, chip_mat, 0.008, rot)
    return o


gull = Gull('hero')
# Bend the neck only as far as it takes for the bill to reach the top of the chips.
low, high = 0.6, 2.2
for _ in range(16):
    PECK['neck'] = (low + high) / 2
    pose, place, feet = hero(2.8)
    tip = bill_tip(pose, gull.apply(pose, place, feet))
    low, high = (PECK['neck'], high) if tip[2] > 0.125 else (low, PECK['neck'])
print('peck', PECK['neck'], tip, flush=True)
tray = V(tip[0] + 0.05, tip[1], 0)
paper = material('paper', 'f7f0e0', rough=0.75, noise=(60, (1, 1, 1), 0.25, None))
stripe = material('stripe', 'd8432f', rough=0.7)
n = 24
for i in range(n):
    a, b = i / n, (i + 1) / n
    quad = []
    for u, z, rx, ry in ((a, 0.004, 0.10, 0.075), (b, 0.004, 0.10, 0.075), (b, 0.105, 0.16, 0.12), (a, 0.105, 0.16, 0.12)):
        t = 2 * math.pi * u
        lift = 0.018 * math.cos(t) ** 2 if z > 0.05 else 0
        quad.append(tuple(tray + V(rx * math.cos(t), ry * math.sin(t), z + lift)))
    mesh_object('tray', quad, [(0, 1, 2, 3)], stripe if i % 2 else paper, smooth=False)
for i in range(30):
    a, r = random.uniform(0, 2 * math.pi), random.uniform(0, 0.8)
    chip('pile', tuple(tray + V(0.095 * r * math.cos(a), 0.065 * r * math.sin(a), 0.045 + random.uniform(0, 0.06))),
         (random.uniform(-0.3, 0.3), random.uniform(-0.6, 0.6), random.uniform(0, 3.14)), random.uniform(0.09, 0.14))
for at, turn in (((0.62, -0.3, 0.015), 0.7), ((0.74, -0.18, 0.015), 2.1), ((0.05, -0.36, 0.015), 1.2)):
    chip('dropped', at, (0, 0, turn), 0.11)
snatched = chip('snatched', (tip[0], tip[1], tip[2]), (0.2, -1.2, 0.3), 0.14)

# The neighbour, dozing on the far post.
sleeper = Gull('sleeper')
SIZE = 0.72


def doze(t):
    breathe = math.sin(t * 2.4)
    pose = rest_pose(shut=True, neck=-0.32 + 0.02 * breathe, nod=0.45, turn=-2.55, tilt=0.15, puff=0.09 + 0.025 * breathe)
    pos = V(*PERCH)
    feet = {s: (V(0.02, s * 0.075, 0.016), 0.0) for s in (1, -1)}
    feet = {s: (np.array(Matrix.Rotation(math.pi + 0.45, 4, 'Z') @ Vector(p)) * SIZE + pos, d) for s, (p, d) in feet.items()}
    sleeper.apply(pose, (pos, 0.0, 0.0, math.pi + 0.45), feet, SIZE)


# ---------------------------------------------------------------- light, sky, camera
world = scene.world = bpy.data.worlds.new('sky')
world.use_nodes = True
nt = world.node_tree
co = nt.nodes.new('ShaderNodeTexCoord')
sep = nt.nodes.new('ShaderNodeSeparateXYZ')
nt.links.new(co.outputs['Generated'], sep.inputs[0])
ramp = nt.nodes.new('ShaderNodeValToRGB')
els = ramp.color_ramp.elements
els[0].position, els[0].color = 0.0, (*rgb('f7dcb4'), 1)
els[1].position, els[1].color = 0.07, (*rgb('bfe0ef'), 1)
e = els.new(0.3)
e.color = (*rgb('5ea6dc'), 1)
e = els.new(1.0)
e.color = (*rgb('2f6fb4'), 1)
nt.links.new(sep.outputs['Z'], ramp.inputs['Fac'])
mp = nt.nodes.new('ShaderNodeMapping')
mp.inputs['Scale'].default_value = (1.6, 1.6, 6.5)
nt.links.new(co.outputs['Generated'], mp.inputs['Vector'])
clouds = nt.nodes.new('ShaderNodeTexNoise')
clouds.inputs['Scale'].default_value = 1.7
clouds.inputs['Detail'].default_value = 9
clouds.inputs['Roughness'].default_value = 0.62
nt.links.new(mp.outputs['Vector'], clouds.inputs['Vector'])
cover = nt.nodes.new('ShaderNodeMapRange')
cover.inputs['From Min'].default_value = 0.5
cover.inputs['From Max'].default_value = 0.72
cover.clamp = True
nt.links.new(clouds.outputs['Fac'], cover.inputs['Value'])
mixc = nt.nodes.new('ShaderNodeMix')
mixc.data_type = 'RGBA'
nt.links.new(cover.outputs['Result'], mixc.inputs['Factor'])
nt.links.new(ramp.outputs['Color'], mixc.inputs['A'])
mixc.inputs['B'].default_value = (*rgb('fff3e2'), 1)
bg = nt.nodes['Background']
nt.links.new(mixc.outputs['Result'], bg.inputs['Color'])
bg.inputs['Strength'].default_value = 0.85


def sun(name, energy, colour, direction, angle):
    light = bpy.data.lights.new(name, 'SUN')
    light.energy, light.color, light.angle = energy, rgb(colour), angle
    o = bpy.data.objects.new(name, light)
    scene.collection.objects.link(o)
    o.rotation_euler = Vector(direction).to_track_quat('Z', 'Y').to_euler()


sun('key', 3.3, 'ffe2bd', (0.55, -0.6, 0.62), math.radians(6))
sun('rim', 2.6, 'ffd49a', (-0.7, 0.55, 0.45), math.radians(3))

cam = bpy.data.cameras.new('cam')
cam.lens = 58
cam.dof.use_dof = True
cam.dof.aperture_fstop = 1.6
camera = scene.camera = bpy.data.objects.new('cam', cam)
scene.collection.objects.link(camera)


def aim(t):
    # A slow push in, following the bird a little as it arrives.
    push = ease(t / SECONDS)
    look = V(keys(t, [(0, -0.50), (1.6, 0.02), (3.2, 0.06), (5, -0.02)]), 0, keys(t, [(0, 0.74), (1.6, 0.48), (5, 0.50)]))
    at = V(mix(0.55, 0.34, push), mix(-3.55, -3.05, push), mix(0.98, 0.90, push))
    camera.location = at
    camera.rotation_euler = Vector(look - at).to_track_quat('-Z', 'Y').to_euler()
    cam.dof.focus_distance = float(np.linalg.norm(V(0.0, -0.08, 0.6) - at))


scene.render.engine = 'CYCLES'
prefs = bpy.context.preferences.addons['cycles'].preferences
for kind in ('OPTIX', 'METAL', 'HIP', 'ONEAPI', 'CUDA'):
    try:
        prefs.compute_device_type = kind
    except TypeError:
        continue
    prefs.get_devices()
    if any(d.type == kind for d in prefs.devices):
        for d in prefs.devices:
            d.use = d.type == kind
        scene.cycles.device = 'GPU'
        break
scene.cycles.samples = 24 if DRAFT else 96
scene.cycles.use_denoising = True
scene.cycles.seed = 3
scene.render.use_persistent_data = True
scene.render.use_motion_blur = False
scene.render.resolution_x, scene.render.resolution_y = (640, 360) if DRAFT else (1280, 720)
scene.view_settings.view_transform = 'AgX'
scene.view_settings.look = 'AgX - Medium High Contrast'
scene.view_settings.exposure = 0.15
scene.render.image_settings.file_format = 'PNG'


def pose_frame(i, t):
    pose, place, feet = hero(t)
    m = gull.apply(pose, place, feet)
    # The chip waits in the tray, rides in the bill, flips up and drops down the throat.
    if t < 2.8:
        snatched.location, snatched.rotation_euler = tuple(tip), (0.2, -1.2, 0.3)
    elif t < 3.14:
        snatched.location = tuple(bill_tip(pose, m))
        snatched.rotation_euler = (0.0, -pose['neck'] * 0.5 - 0.1, math.pi / 2 - 0.2)
    else:
        u = clamp((t - 3.14) / 0.3)
        mouth = np.array(m @ Vector(head_points((BILL + V(0.02, 0, -0.015))[None], pose)[0]))
        start = bill_tip(pose, m)
        snatched.location = tuple(mix(start, mouth, ease(u)) + V(0, 0, 0.16 * math.sin(math.pi * u)))
        snatched.rotation_euler = (0, -1.55 * u - 0.6, math.pi / 2 * (1 - u))
    snatched.hide_render = t > 3.42
    doze(t)
    aim(t)


for i in ONLY or range(FPS * SECONDS):
    pose_frame(i, i / FPS)
    scene.render.filepath = f'{OUT}/{i:03d}.png'
    bpy.ops.render.render(write_still=True)
    print('frame', i, flush=True)
