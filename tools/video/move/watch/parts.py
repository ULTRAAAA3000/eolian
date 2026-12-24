"""Metals, ruby and cut plates for the watch pictures. Import after reset()."""
import math, os, sys
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "../../main/clay"))
from clay import *

TAU = 2 * math.pi


# ---------------------------------------------------------------- materials
def metal(name, col, rough=.25, aniso=0):
    m, t, b = nt(name)
    b.inputs['Metallic'].default_value = 1
    b.inputs['Base Color'].default_value = (*col, 1)
    b.inputs['Roughness'].default_value = rough
    b.inputs['Anisotropic'].default_value = aniso
    n = tex(t, 'Noise', 1.4, Detail=7)
    r = t.nodes.new('ShaderNodeMapRange')
    r.inputs[3].default_value = rough * .75
    r.inputs[4].default_value = rough * 1.35
    t.links.new(n.outputs[0], r.inputs[0])
    t.links.new(r.outputs[0], b.inputs['Roughness'])
    return m, t, b


NICKEL = (.62, .62, .64)
GOLD = (.95, .62, .27)
BRASS = (.86, .60, .28)
STEEL = (.56, .57, .60)


def perlage():
    """Overlapping polished circles, as on a real main plate."""
    m, t, b = metal('perlage', (.50, .50, .52), .28)
    v = tex(t, 'Voronoi', 3.1, Randomness=0)
    k = t.nodes.new('ShaderNodeMath'); k.operation = 'MULTIPLY'; k.inputs[1].default_value = 95
    t.links.new(v.outputs['Distance'], k.inputs[0])
    q = t.nodes.new('ShaderNodeMath'); q.operation = 'SINE'
    t.links.new(k.outputs[0], q.inputs[0])
    bump(t, b, q.outputs[0], .22, .006)
    bump(t, b, v.outputs['Distance'], .55, .03)
    return m


def stripes(rot=.35):
    """Geneva stripes: wide bands, each catching the light on its own."""
    m, t, b = metal('stripes', NICKEL, .24)
    c = t.nodes.new('ShaderNodeTexCoord')
    r = t.nodes.new('ShaderNodeMapping'); r.inputs['Rotation'].default_value[2] = rot
    t.links.new(c.outputs['Object'], r.inputs[0])
    w = t.nodes.new('ShaderNodeTexWave'); w.wave_profile = 'SAW'
    w.inputs['Scale'].default_value = .46
    w.inputs['Distortion'].default_value = 0
    t.links.new(r.outputs[0], w.inputs['Vector'])
    bump(t, b, w.outputs[1], 1, .34)
    f = t.nodes.new('ShaderNodeTexWave'); f.inputs['Scale'].default_value = 26
    f.inputs['Distortion'].default_value = 1.5
    f.bands_direction = 'Y'
    t.links.new(r.outputs[0], f.inputs['Vector'])
    bump(t, b, f.outputs[1], .05, .004)
    return m


def sunray(name, col, rough=.2):
    m, t, b = metal(name, col, rough)
    c = t.nodes.new('ShaderNodeTexCoord')
    g = t.nodes.new('ShaderNodeTexGradient'); g.gradient_type = 'RADIAL'
    t.links.new(c.outputs['Object'], g.inputs[0])
    n = t.nodes.new('ShaderNodeTexNoise'); n.noise_dimensions = '1D'; n.inputs['Scale'].default_value = 420
    t.links.new(g.outputs[1], n.inputs['W'])
    bump(t, b, n.outputs[0], .16, .01)
    return m


def ruby():
    m, t, b = nt('ruby')
    b.inputs['Base Color'].default_value = (.75, .008, .06, 1)
    b.inputs['Roughness'].default_value = .04
    b.inputs['Transmission Weight'].default_value = .55
    b.inputs['IOR'].default_value = 1.76
    b.inputs['Coat Weight'].default_value = .6
    b.inputs['Emission Color'].default_value = (.6, .0, .03, 1)
    b.inputs['Emission Strength'].default_value = .05
    return m


plate_m, stripe_m, stripe2_m = perlage(), stripes(.35), stripes(.35)
gold = metal('gold', GOLD, .16)[0]
brass = sunray('brass', BRASS, .22)
steel = sunray('steel', STEEL, .18)
polish = metal('polish', (.72, .73, .76), .10)[0]
blue = metal('blue', (.018, .055, .34), .13)[0]
ruby_m = ruby()
dark = metal('dark', (.03, .035, .05), .5)[0]


# ---------------------------------------------------------------- shapes
def flat(name, outlines, z, thick, mat, bevel=.025, loc=(0, 0)):
    """A plate cut from outlines (the first is the edge, the others are holes)."""
    c = bpy.data.curves.new(name, 'CURVE')
    c.dimensions = '2D'; c.fill_mode = 'BOTH'
    c.extrude = thick / 2 - bevel; c.bevel_depth = bevel; c.bevel_resolution = 3
    c.offset = -bevel
    for pts in outlines:
        p = c.splines.new('POLY'); p.points.add(len(pts) - 1); p.use_cyclic_u = True
        for q, (x, y) in zip(p.points, pts): q.co = (x, y, 0, 1)
    c.materials.append(mat)
    o = bpy.data.objects.new(name, c); bpy.context.collection.objects.link(o)
    o.location = (*loc, z + thick / 2)
    return o


def circle(x, y, r, n=72):
    return [(x + r * math.cos(TAU * i / n), y + r * math.sin(TAU * i / n)) for i in range(n)]


def smooth(pts, n=10):
    """A closed soft outline through a few points."""
    o = []; m = len(pts)
    for i in range(m):
        a, b, c, d = pts[i - 1], pts[i], pts[(i + 1) % m], pts[(i + 2) % m]
        for k in range(n):
            t = k / n
            o.append(tuple(.5 * (2 * b[j] + (c[j] - a[j]) * t + (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j]) * t * t
                                 + (3 * b[j] - a[j] - 3 * c[j] + d[j]) * t ** 3) for j in (0, 1)))
    return o


def teeth(n, r0, r1, kind='gear'):
    p = []
    shape = {'gear': [(-.30, 0), (-.22, .55), (-.10, .95), (.0, 1), (.10, .95), (.22, .55), (.30, 0)],
             'ratchet': [(-.34, 0), (-.20, .9), (-.14, 1), (.14, 1), (.20, .9), (.34, 0)],
             'escape': [(-.10, 0), (.02, .5), (.26, 1), (.36, 1), (.20, .45), (.16, 0)]}[kind]
    for i in range(n):
        for a, h in shape:
            g = TAU * (i + a) / n; r = r0 + (r1 - r0) * h
            p.append((r * math.cos(g), r * math.sin(g)))
    return p


def windows(k, r0, r1, arm):
    """Openings between k spokes."""
    o = []
    for i in range(k):
        a, b = TAU * i / k, TAU * (i + 1) / k
        w = []
        for j in range(17):
            g = a + arm / r1 + (b - a - 2 * arm / r1) * j / 16
            w.append((r1 * math.cos(g), r1 * math.sin(g)))
        for j in range(9):
            g = b - arm / r0 - (b - a - 2 * arm / r0) * j / 8
            w.append((r0 * math.cos(g), r0 * math.sin(g)))
        o.append(w)
    return o


def jewel(x, y, z, r=.2, setting=True):
    if setting:
        lathe('chaton', [(r * 1.02, -.05), (r * 1.02, .03), (r * 1.12, .05), (r * 1.42, .05), (r * 1.5, .02), (r * 1.5, -.05)], gold, 64, loc=(x, y, z))
    lathe('ruby', [(r * .22, -.04), (r * .24, .0), (r * .42, .012), (r * .60, .05), (r * .86, .055), (r * 1.0, .02), (r * 1.02, -.06)], ruby_m, 64, loc=(x, y, z))
    lathe('pivot', [(.0005, .03), (r * .1, .028), (r * .17, .0), (r * .17, -.1)], polish, 24, loc=(x, y, z))


def screw(x, y, z, r=.2, turn=0, mat=None):
    mat = mat or blue
    lathe('sink', [(r * 1.22, .004), (r * 1.06, -.03), (r * 1.05, -.05)], polish, 48, loc=(x, y, z))
    g = .13
    half = [(r * math.cos(a), r * math.sin(a)) for a in [math.asin(g) + (math.pi - 2 * math.asin(g)) * i / 24 for i in range(25)]]
    for k in (0, 1):
        o = flat('head', [half], z - .03, .10, mat, .016, (x, y)); o.rotation_euler[2] = turn + math.pi * k
    lathe('floor', [(.0005, .01), (r * .98, .01)], mat, 40, loc=(x, y, z))
