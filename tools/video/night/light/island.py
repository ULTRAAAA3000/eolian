"""The island with the lighthouse: photos of the made-up site and the nights of the film.
island.py OUT.jpg SHOT WIDTH SAMPLES LOOK      SHOT: wide | hero | boat      LOOK: dusk | night | asleep | dawn"""
import sys, os, math, time, random
here = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [os.path.join(here, '../../main/clay')]
from clay import *

out, shot, W, S, look = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4]), sys.argv[5]
H = {'hero': W * 5 // 8}.get(shot, W * 9 // 16)
s = reset(W, H, S)
s.cycles.max_bounces = 6; s.cycles.glossy_bounces = 3; s.cycles.adaptive_threshold = .04
TAU = 2 * math.pi
random.seed(4)
asleep = look == 'asleep'             # the same night, the windows of the house are dark
look = 'night' if asleep else look
night = look == 'night'


def emit(name, col, power):
    m, t, b = nt(name)
    b.inputs['Base Color'].default_value = (0, 0, 0, 1)
    b.inputs['Emission Color'].default_value = (*col, 1); b.inputs['Emission Strength'].default_value = power
    return m


# ---------------------------------------------------------------- the sea
def sea():
    m, t, b = nt('sea')
    b.inputs['Base Color'].default_value = (.006, .022, .032, 1)
    b.inputs['Roughness'].default_value = .09
    b.inputs['IOR'].default_value = 1.33
    n = tex(t, 'Noise', 5, Detail=5); bump(t, b, n.outputs[0], .22, .05)
    # foam where the water breaks on the rock
    return m


bpy.ops.mesh.primitive_plane_add(size=1); o = bpy.context.object; o.name = 'sea'
q = o.modifiers.new('o', 'OCEAN'); q.geometry_mode = 'GENERATE'; q.resolution = 16 if shot != 'boat' else 18; q.viewport_resolution = q.resolution
q.repeat_x = q.repeat_y = 5; q.spatial_size = 60; q.size = 1; q.wave_scale = .42; q.choppiness = 1.1; q.wind_velocity = 6; q.time = 3.2; q.random_seed = 7
o.data.materials.append(sea())
e = o.evaluated_get(bpy.context.evaluated_depsgraph_get()); c = [v.co for v in e.data.vertices]
x0, x1, y0 = min(v.x for v in c), max(v.x for v in c), min(v.y for v in c)
o.location = (-(x0 + x1) / 2, -14 - y0, 0); FAR_Y = max(v.y for v in c) - y0 - 14
bpy.ops.mesh.primitive_plane_add(size=6000, location=(0, 3000 + FAR_Y - 1, 0)); bpy.context.object.data.materials.append(sea())


# ---------------------------------------------------------------- the rock
def rock():
    m, t, b = nt('rock')
    n = tex(t, 'Noise', .55, Detail=12, Roughness=.62); v = tex(t, 'Voronoi', .8)
    stone = mix(t, ramp(t, n.outputs[0], [(.35, (0, 0, 0)), (.65, (1, 1, 1))]), (.055, .05, .048), (.21, .19, .17))
    g = t.nodes.new('ShaderNodeNewGeometry'); x = t.nodes.new('ShaderNodeSeparateXYZ'); t.links.new(g.outputs['Normal'], x.inputs[0])
    y = t.nodes.new('ShaderNodeSeparateXYZ'); t.links.new(g.outputs['Position'], y.inputs[0])
    up = ramp(t, x.outputs[2], [(.70, (0, 0, 0)), (.88, (1, 1, 1))])
    high = t.nodes.new('ShaderNodeMapRange'); high.inputs[1].default_value = 1.6; high.inputs[2].default_value = 2.8; t.links.new(y.outputs[2], high.inputs[0])
    k = t.nodes.new('ShaderNodeMath'); k.operation = 'MULTIPLY'; t.links.new(up, k.inputs[0]); t.links.new(high.outputs[0], k.inputs[1])
    gn = tex(t, 'Noise', 2.2, Detail=8)
    grass = mix(t, gn.outputs[0], (.035, .06, .02), (.17, .16, .06))
    c = mix(t, k.outputs[0], stone, grass)
    wet = t.nodes.new('ShaderNodeMapRange'); wet.inputs[1].default_value = .35; wet.inputs[2].default_value = 1.0; t.links.new(y.outputs[2], wet.inputs[0])
    t.links.new(mix(t, wet.outputs[0], (.018, .018, .02), c), b.inputs['Base Color'])
    r = t.nodes.new('ShaderNodeMapRange'); r.inputs[1].default_value = .3; r.inputs[2].default_value = 1.1; r.inputs[3].default_value = .25; r.inputs[4].default_value = .9
    t.links.new(y.outputs[2], r.inputs[0]); t.links.new(r.outputs[0], b.inputs['Roughness'])
    bump(t, b, n.outputs[0], .9, .25); bump(t, b, v.outputs['Distance'], .4, .12)
    return m


ROCK = rock()


def height(x, y, rx, ry, top, seed):
    a = math.atan2(y / ry, x / rx); r = math.hypot(x / rx, y / ry)
    edge = 1 + .22 * noise.noise(Vector((math.cos(a) * 1.3 + seed, math.sin(a) * 1.3, seed)))
    k = max(0, 1 - (r / edge) ** 2.6)
    p = Vector((x * .16, y * .16, seed))
    n = noise.fractal(p, .9, 2.1, 7) * 1.5 + abs(noise.fractal(p * 2.4, .8, 2, 6)) * 1.3
    base = top * k ** .55
    z = base + n * (1.0 if k < .75 else .45) * min(1, k * 4) - .9 * (1 - min(1, k * 6))
    step = .55                                                        # ledges
    q = math.floor(z / step) * step; f = (z - q) / step
    return z * .45 + .55 * (q + step * f ** 2.6)


def island(cx, cy, rx, ry, top, seed, n=420):
    v = []; f = []
    for j in range(n):
        for i in range(n):
            x = (i / (n - 1) * 2 - 1) * rx * 1.35; y = (j / (n - 1) * 2 - 1) * ry * 1.35
            v.append((x + cx, y + cy, height(x, y, rx, ry, top, seed)))
    for j in range(n - 1):
        for i in range(n - 1): f.append((j * n + i, j * n + i + 1, (j + 1) * n + i + 1, (j + 1) * n + i))
    me = bpy.data.meshes.new('rock'); me.from_pydata(v, [], f); me.materials.append(ROCK)
    me.polygons.foreach_set('use_smooth', [True] * len(f)); me.update()
    o = bpy.data.objects.new('rock', me); bpy.context.collection.objects.link(o)
    return lambda x, y: height(x - cx, y - cy, rx, ry, top, seed)


X, Y = 13, 62
at = island(X, Y, 15, 9, 4.2, 3.7)
island(X + 21, Y + 6, 4.5, 3, 1.3, 9.1, 160)
island(X - 21, Y - 6, 3.2, 2, .8, 5.5, 140)

# ---------------------------------------------------------------- the tower
plaster = plain('plaster', (.80, .78, .73), .75, .25, 2.2)
black = plain('black', (.018, .02, .024), .35, 0)
red = plain('red', (.36, .035, .02), .45, .1, 3)
slate = plain('slate', (.05, .055, .065), .6, .3, 5)
wood = plain('wood', (.16, .10, .06), .7, .3, 3)
pane = emit('pane', (1, .60, .25), {'dusk': 3.2, 'night': 1.6, 'dawn': .0}[look] * (not asleep))
TX, TY = X + 3.2, Y - .5
Z = at(TX, TY) - .35
lathe('foot', [(.0005, 0), (2.15, 0), (2.15, .9), (1.98, 1.05), (.0005, 1.05)], plaster, 64, loc=(TX, TY, Z))
lathe('tower', [(1.86, .9), (1.74, 2.4), (1.52, 5.4), (1.36, 8.2), (1.30, 9.6), (1.36, 9.9), (1.62, 10.15), (1.95, 10.28), (1.95, 10.48), (.0005, 10.48)], plaster, 96, loc=(TX, TY, Z))
lathe('band', [(1.655, 3.9), (1.60, 4.6), (1.52, 5.7)], red, 96, loc=(TX, TY, Z)).scale = (1.012, 1.012, 1)
TOP = Z + 10.48
for i in range(20):
    a = TAU * i / 20
    tube([(TX + 1.86 * math.cos(a), TY + 1.86 * math.sin(a), TOP), (TX + 1.86 * math.cos(a), TY + 1.86 * math.sin(a), TOP + .9)], .022, black)
for z in (.48, .9):
    lathe('rail', [(1.84, z - .02), (1.88, z - .02), (1.88, z + .02), (1.84, z + .02), (1.84, z - .02)], black, 64, loc=(TX, TY, TOP))
lathe('drum', [(1.12, 0), (1.12, .55), (1.18, .6), (.0005, .6)], black, 48, loc=(TX, TY, TOP))
lathe('roof', [(1.32, 2.35), (1.30, 2.45), (.95, 2.95), (.30, 3.32), (.16, 3.5), (.20, 3.62), (.0005, 3.8), ], black, 48, loc=(TX, TY, TOP))
for i in range(10):
    a = TAU * i / 10; tube([(TX + 1.1 * math.cos(a), TY + 1.1 * math.sin(a), TOP + .55), (TX + 1.1 * math.cos(a), TY + 1.1 * math.sin(a), TOP + 2.4)], .03, black)
lamp = emit('lamp', (1, .72, .38), {'dusk': 14, 'night': 30, 'dawn': 3}[look])
lathe('light', [(.0005, .75), (.42, .8), (.5, 1.5), (.42, 2.15), (.0005, 2.2)], lamp, 32, loc=(TX, TY, TOP))
for z, a in ((2.6, -1.9), (5.9, -1.2), (8.0, -1.75)):
    r = 1.72 - z * .045
    o = box('window', (.34, .16, .62), (TX + r * math.cos(a), TY + r * math.sin(a), Z + z), pane, .02, a + TAU / 4)
door = box('door', (.75, .2, 1.5), (TX + 1.98 * math.cos(-1.65), TY + 1.98 * math.sin(-1.65), Z + 1.0), red, .02, -1.65 + TAU / 4)

# the keeper's house
HX, HY = X - 4.4, Y - .8
hz = min(at(HX + a, HY + b) for a in (-2.2, 0, 2.2) for b in (-1.4, 1.4)) - .1
box('house', (5.0, 3.1, 2.7), (HX, HY, hz + 1.35), plaster, .03)
me = bpy.data.meshes.new('roof'); a, b, c = 2.75, 1.85, 1.65
me.from_pydata([(-a, -b, 0), (a, -b, 0), (a, b, 0), (-a, b, 0), (-a, 0, c), (a, 0, c)], [], [(0, 1, 5, 4), (2, 3, 4, 5), (1, 2, 5), (3, 0, 4), (0, 3, 2, 1)])
me.materials.append(slate); o = bpy.data.objects.new('roof', me); bpy.context.collection.objects.link(o); o.location = (HX, HY, hz + 2.65)
box('chimney', (.5, .5, 1.2), (HX + 1.6, HY + .2, hz + 4.1), plaster, .03)
for dx in (-1.55, 1.55):
    box('w', (.8, .1, .9), (HX + dx, HY - 1.53, hz + 1.55), pane, .01)
    for u in (-.42, 0, .42): box('f', (.05, .06, 1.0), (HX + dx + u, HY - 1.59, hz + 1.55), plaster, .005)
    for u in (-.47, 0, .47): box('f', (.9, .06, .05), (HX + dx, HY - 1.59, hz + 1.55 + u), plaster, .005)
box('d', (.8, .1, 1.7), (HX, HY - 1.53, hz + .95), red, .01)
# the jetty
JX = X - 7.5
for i in range(17): box('plank', (1.7, .36, .07), (JX + random.uniform(-.03, .03), Y - 6.4 - i * .42, 1.0), wood, .01, random.uniform(-.02, .02))
for i in range(5):
    for u in (-.75, .75): tube([(JX + u, Y - 6.3 - i * 1.6, -1), (JX + u, Y - 6.3 - i * 1.6, 1.12)], .09, wood)


# ---------------------------------------------------------------- the boat
def boat(x, y, z, turn, size=1, tilt=.03):
    e = bpy.data.objects.new('boat', None); bpy.context.collection.objects.link(e)
    e.location = (x, y, z); e.rotation_euler = (tilt, -.02, turn); e.scale = (size,) * 3
    hull = plain('hull', (.72, .71, .66), .35, .05, 2); trim = plain('trim', (.02, .10, .16), .35, 0)
    L, N = 6.4, 48
    def section(u):                       # half width, keel, sheer
        w = 1.12 * max(0, 1 - abs(u * 1.0 - (-.12)) ** 2.6 / (1.12 ** 2.6 if u > -.12 else 1.4)) ** .62 if u < 1 else 0
        return w, -.42 + .62 * max(0, u) ** 3, .52 + .34 * max(0, u) ** 2 + .06 * u * u
    def skin(inset, mat, up):
        v = []; f = []; M = 11
        for i in range(N + 1):
            u = -1 + 2 * i / N; w, k, sh = section(u); w = max(.001, w - inset); k += inset * 1.2
            for j in range(M):
                g = j / (M - 1) * 2 - 1; q = abs(g)
                v.append((u * L / 2, math.copysign(w * q ** .62, g), k + (sh + up - k) * q ** 2.3))
        for i in range(N):
            for j in range(M - 1): f.append((i * M + j, (i + 1) * M + j, (i + 1) * M + j + 1, i * M + j + 1))
        me = bpy.data.meshes.new('hull'); me.from_pydata(v, [], f); me.materials.append(mat)
        me.polygons.foreach_set('use_smooth', [True] * len(f)); me.update()
        o = bpy.data.objects.new('hull', me); bpy.context.collection.objects.link(o); o.parent = e
        m = o.modifiers.new('s', 'SOLIDIFY'); m.thickness = .02
    skin(0, hull, 0); skin(.05, wood, -.02)
    w, k, sh = section(-1); v = [(-L / 2 + .02, math.copysign(w * abs(g) ** .62, g), k + (sh - k) * abs(g) ** 2.3) for g in [j / 10 * 2 - 1 for j in range(11)]]
    me = bpy.data.meshes.new('transom'); me.from_pydata(v, [], [tuple(range(11))]); me.materials.append(hull)
    o = bpy.data.objects.new('transom', me); bpy.context.collection.objects.link(o); o.parent = e
    m = o.modifiers.new('s', 'SOLIDIFY'); m.thickness = .05
    for side in (1, -1):
        pts = []
        for i in range(0, N + 1, 3):
            u = -1 + 2 * i / N; w, k, sh = section(u); pts.append((u * L / 2, side * (w + .01), sh))
        tube(pts, .05, trim, e)
    for u in (-.55, -.15, .25):
        w, k, sh = section(u); b = box('thwart', (.32, 2 * w * .86, .05), (u * L / 2, 0, sh - .16), wood, .01); b.parent = e
    # a small cabin lamp on a post
    tube([(-.8 * L / 2, 0, .1), (-.8 * L / 2, 0, 1.5)], .03, trim, e)
    b = lathe('lantern', [(.0005, 0), (.09, .02), (.09, .2), (.0005, .24)], emit('l', (1, .55, .2), {'dusk': 25, 'night': 8, 'dawn': 0}[look]), 20, loc=(-.8 * L / 2, 0, 1.5)); b.parent = e
    b = box('floor', (4.4, 1.1, .03), (-.1, 0, -.12), wood, .005); b.parent = e
    return e


if shot == 'boat': boat(.35, 9.2, .12, math.radians(158), 1, .05)
else: boat(X - 12.6, Y - 12.5, .05, math.radians(14), .9)

# ---------------------------------------------------------------- the far coast, one shade per distance
FAR = {'dusk': [(.10, .10, .16), (.17, .15, .21), (.27, .20, .25)], 'night': [(.004, .008, .018), (.007, .013, .028), (.010, .018, .038)], 'dawn': [(.17, .19, .30), (.32, .29, .38), (.58, .42, .40)]}[look]
for d, (y, hmax, sd) in enumerate([(700, 46, 2.0), (1100, 100, 11.0), (1700, 170, 23.0)]):
    m = emit(f'far{d}', FAR[d], 1); v = []; n = 700
    for i in range(n):
        x = (i / (n - 1) * 2 - 1) * y * 1.3; k = noise.fractal(Vector((x / y * 2.6 + sd, sd, 0)), .95, 2.1, 9)
        v += [(x, y, -20), (x, y, max(-2, hmax * (.45 + k * .75) * (1 - .55 * math.exp(-((x / y - .15) / .35) ** 2))))]
    me = bpy.data.meshes.new('far'); me.from_pydata(v, [], [(2 * i, 2 * i + 2, 2 * i + 3, 2 * i + 1) for i in range(n - 1)]); me.materials.append(m)
    bpy.context.collection.objects.link(bpy.data.objects.new('far', me))

# ---------------------------------------------------------------- sky and light
w = bpy.data.worlds.new('w'); s.world = w; w.use_nodes = True; t = w.node_tree; bg = t.nodes['Background']
tc = t.nodes.new('ShaderNodeTexCoord'); sx = t.nodes.new('ShaderNodeSeparateXYZ'); t.links.new(tc.outputs['Generated'], sx.inputs[0])
SKY = {
    'dusk': [(0, (.62, .27, .15)), (.04, (.80, .40, .22)), (.12, (.52, .34, .34)), (.28, (.16, .20, .34)), (.6, (.035, .07, .17)), (1, (.012, .03, .09))],
    'night': [(0, (.020, .036, .070)), (.08, (.013, .026, .058)), (.3, (.006, .013, .036)), (1, (.002, .005, .017))],
    'dawn': [(0, (1.0, .50, .24)), (.05, (1.0, .58, .32)), (.14, (.86, .60, .48)), (.30, (.36, .50, .68)), (.6, (.12, .27, .54)), (1, (.06, .16, .42))],
}[look]
col = ramp(t, sx.outputs[2], SKY)
mp = t.nodes.new('ShaderNodeMapping'); mp.inputs['Scale'].default_value = (1.1, 1.1, 7.5); t.links.new(tc.outputs['Generated'], mp.inputs[0])
c1 = t.nodes.new('ShaderNodeTexNoise'); c1.inputs['Scale'].default_value = 2.1; c1.inputs['Detail'].default_value = 9; c1.inputs['Roughness'].default_value = .58; t.links.new(mp.outputs[0], c1.inputs['Vector'])
cl = ramp(t, c1.outputs[0], [(.50, (0, 0, 0)), (.72, (1, 1, 1))])
tint = {'dusk': (.95, .36, .24), 'night': (.014, .024, .048), 'dawn': (1.05, .70, .60)}[look]
k = t.nodes.new('ShaderNodeMath'); k.operation = 'MULTIPLY'; k.inputs[1].default_value = .6; t.links.new(cl, k.inputs[0])
col = mix(t, k.outputs[0], col, tint)
if night:
    st = t.nodes.new('ShaderNodeTexVoronoi'); st.inputs['Scale'].default_value = 170; t.links.new(tc.outputs['Generated'], st.inputs['Vector'])
    a = ramp(t, st.outputs['Distance'], [(.0, (1, 1, 1)), (.055, (0, 0, 0))])
    ch = t.nodes.new('ShaderNodeSeparateColor'); t.links.new(st.outputs['Color'], ch.inputs[0])
    pw = t.nodes.new('ShaderNodeMath'); pw.operation = 'POWER'; pw.inputs[1].default_value = 7; t.links.new(ch.outputs[0], pw.inputs[0])
    mu = t.nodes.new('ShaderNodeMath'); mu.operation = 'MULTIPLY'; t.links.new(a, mu.inputs[0]); t.links.new(pw.outputs[0], mu.inputs[1])
    ad = t.nodes.new('ShaderNodeMix'); ad.data_type = 'RGBA'; ad.blend_type = 'ADD'; ad.inputs[0].default_value = 1
    t.links.new(col, ad.inputs[6]); sc = mix(t, mu.outputs[0], (0, 0, 0), (2.6, 2.9, 3.6)); t.links.new(sc, ad.inputs[7]); col = ad.outputs[2]
t.links.new(col, bg.inputs[0]); bg.inputs[1].default_value = {'dusk': .9, 'night': 1.3, 'dawn': .95}[look]
sun = bpy.data.lights.new('sun', 'SUN'); so = bpy.data.objects.new('sun', sun); bpy.context.collection.objects.link(so)
sun.energy, sun.color, d, sun.angle = {'dusk': (1.5, (1, .50, .27), (-1, .35, -.13), .02), 'night': (.055, (.55, .72, 1), (-.8, .9, -.75), .02), 'dawn': (2.6, (1, .66, .42), (-1, .45, -.20), .02)}[look]
so.rotation_euler = Vector(d).to_track_quat('-Z', 'Y').to_euler()
if not look == 'dawn':
    p = bpy.data.lights.new('p', 'POINT'); p.energy = 900 if night else 500; p.color = (1, .70, .38); p.shadow_soft_size = .4
    o = bpy.data.objects.new('p', p); bpy.context.collection.objects.link(o); o.location = (TX, TY - 2.4, TOP + 1.5)

SHOTS = {
    'wide': ((0, 0, 3.0), (0, 62, 7.3), 34, None, None),
    'hero': ((-1.5, 6, 2.4), (6.0, 62, 6.6), 40, None, None),
    'boat': ((2.6, 0, 1.75), (.2, 9.4, .55), 46, 1.2, (.2, 8.6, .4)),
}
c = camera(*SHOTS[shot]); c.data.clip_end = 9000
if shot == 'boat': c.data.dof.aperture_fstop = .18
s.render.image_settings.file_format = 'JPEG'; s.render.image_settings.quality = 96; s.render.filepath = out
q = time.time(); bpy.ops.render.render(write_still=True); print('S', shot, sys.argv[5], round(time.time() - q, 1), flush=True)
