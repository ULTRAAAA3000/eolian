"""The turning optic of a lighthouse: eight panels of glass rings around one lamp.
optic.py still OUT.jpg SHOT WIDTH SAMPLES [AT]           one picture, AT seconds into the loop
optic.py run OUT_DIR SHOT WIDTH SAMPLES FROM-TO[:STEP]   the 5 second loop, 300 frames (one panel to the next)
LOOK=dawn gives the end of the film: a pale sky outside."""
import sys, os, math, time
here = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [here, os.path.join(here, '../../main/clay')]
from clay import *

mode, out, shot, W, S = sys.argv[1], sys.argv[2], sys.argv[3], int(sys.argv[4]), int(sys.argv[5])
rest = sys.argv[6:]
dawn = os.environ.get('LOOK') == 'dawn'
s = reset(W, W * 9 // 16, S)
s.cycles.max_bounces = 9
s.cycles.transmission_bounces = 8
s.cycles.glossy_bounces = 3
s.cycles.adaptive_threshold = .08
s.cycles.sample_clamp_indirect = 6
TAU = 2 * math.pi


def glass():
    m, t, b = nt('glass')
    b.inputs['Base Color'].default_value = (.93, 1, .975, 1)
    b.inputs['Roughness'].default_value = .012
    b.inputs['Transmission Weight'].default_value = 1
    b.inputs['IOR'].default_value = 1.52
    return m


def metal(name, col, rough):
    m, t, b = nt(name)
    b.inputs['Metallic'].default_value = 1
    b.inputs['Base Color'].default_value = (*col, 1)
    n = tex(t, 'Noise', 3, Detail=8)
    r = t.nodes.new('ShaderNodeMapRange')
    r.inputs[3].default_value = rough * .6; r.inputs[4].default_value = rough * 1.6
    t.links.new(n.outputs[0], r.inputs[0]); t.links.new(r.outputs[0], b.inputs['Roughness'])
    bump(t, b, n.outputs[0], .05, .01)
    return m


def glow(col, power):
    m = bpy.data.materials.new('lamp'); m.use_nodes = True
    t = m.node_tree; t.nodes.clear()
    e = t.nodes.new('ShaderNodeEmission'); o = t.nodes.new('ShaderNodeOutputMaterial')
    e.inputs[0].default_value = (*col, 1); e.inputs[1].default_value = power
    t.links.new(e.outputs[0], o.inputs[0]); return m


GLASS = glass()
BRASS = metal('brass', (.80, .53, .22), .22)
IRON = metal('iron', (.05, .07, .09), .4)
optic = bpy.data.objects.new('optic', None); bpy.context.collection.objects.link(optic)
D = 1.62


def crisp(o):
    o.data.set_sharp_from_angle(angle=math.radians(24)); return o


def slope(r, d=3.55, n=1.52):
    """How steep the outer face must be at the height r to send what comes from d in front to the lamp."""
    lo, hi = 0, 1.2
    into, want = math.atan(r / d), math.atan(r / D)
    for _ in range(40):
        a = (lo + hi) / 2
        inside = a - math.asin(min(1, math.sin(a + into) / n))      # towards the axis, in the glass
        lo, hi = (lo, a) if n * math.sin(inside) > math.sin(want) else (a, hi)
    return a


def ring(r0, r1, h0, h1, base=0):
    """One prism of the bull's eye: flat to the lamp, sloped to the sea."""
    b = .006
    return [(r0, base), (r1, base), (r1, h1), (r1 - b, h1 + b * .6), (r0 + b, h0), (r0, h0 - b), (r0, base)]


def hang(o, a, z=0):
    """Puts something built around +z on the panel that faces the angle a."""
    o.parent = optic
    o.rotation_mode = 'QUATERNION'
    o.rotation_quaternion = Vector((math.cos(a), math.sin(a), 0)).to_track_quat('Z', 'Y')
    o.location = (D * math.cos(a), D * math.sin(a), z)


radii = [.150, .222, .290, .354, .414, .470, .523, .573, .620]
for k in range(8):
    a = TAU * k / 8
    eye = [(.0005, -.03), (.142, -.03), (.146, .045)] + [(r, .045 + (.146 ** 2 - r * r) * math.tan(slope(.146)) / .292) for r in [.146 * (1 - i / 12) for i in range(1, 12)]] + [(.0005, .045 + .146 * math.tan(slope(.146)) / 2)]
    hang(crisp(lathe('eye', eye, GLASS, 96)), a)
    for r0, r1 in zip(radii, radii[1:]):
        hang(crisp(lathe('ring', ring(r0 + .003, r1 - .003, .075, .075 - (r1 - r0 - .006) * math.tan(slope((r0 + r1) / 2)), -.03), GLASS, 144)), a)
    hang(crisp(lathe('hoop', [(.622, -.05), (.662, -.05), (.662, .075), (.650, .087), (.634, .087), (.622, .075), (.622, -.05)], BRASS, 144)), a)
    # a corner post between two panels
    c = a + TAU / 16; q = D / math.cos(TAU / 16)
    p = box('post', (.05, .075, 3.3), (q * math.cos(c), q * math.sin(c), 0), BRASS, .008, c); p.parent = optic
    for z in (-.70, .70, 1.62, -1.62):
        for u in (-.0,):
            w = 2 * D * math.tan(TAU / 16)
            b = box('rail', (.055, w, .05), (D * math.cos(a), D * math.sin(a), z), BRASS, .008, a); b.parent = optic
    for z in (.70, -.70):
        for u in (-.5, 0, .5):
            h = lathe('screw', [(.0005, .012), (.012, .012), (.017, .006), (.018, -.002)], BRASS, 20)
            hang(h, a, z); h.location = Vector(h.location) + Vector((math.cos(a) * .028 - math.sin(a) * u, math.sin(a) * .028 + math.cos(a) * u, 0))
    # flat bars above and below, bending the rest of the light to the horizon
    for side in (1, -1):
        for i in range(8):
            z = side * (.79 + i * .105); hh = .046
            prof = [(-.05, -hh), (.045 - i * .002, -hh * side if side > 0 else -hh), (.075, hh * (-.35) * side), (-.03, hh), (-.05, hh)]
            w = 2 * D * math.tan(TAU / 16) - .06
            v = [(x, y, zz) for y in (-w / 2, w / 2) for x, zz in prof]; n = len(prof)
            f = [tuple(range(n))[::-1], tuple(range(n, 2 * n))] + [(j, (j + 1) % n, (j + 1) % n + n, j + n) for j in range(n)]
            me = bpy.data.meshes.new('bar'); me.from_pydata(v, [], f); me.materials.append(GLASS); me.update()
            o = bpy.data.objects.new('bar', me); bpy.context.collection.objects.link(o)
            m = o.modifiers.new('b', 'BEVEL'); m.width = .004; m.segments = 2
            o.parent = optic; o.rotation_euler[2] = a; o.location = (D * math.cos(a), D * math.sin(a), z)

# the lamp, its glass and the works below
WARM = (1, .60, .25)
lathe('mantle', [(.0005, .19), (.05, .17), (.075, .06), (.075, -.10), (.05, -.17), (.0005, -.18)], glow((1, .52, .17), 9), 48)
lathe('halo', [(.0005, .34), (.12, .30), (.17, .1), (.17, -.2), (.12, -.30), (.0005, -.32)], glow((1, .42, .12), .55), 48).visible_camera = True
bpy.data.objects['halo'].hide_render = True
lathe('burner', [(.0005, -.34), (.10, -.34), (.12, -.38), (.12, -.5), (.2, -.54), (.2, -.62), (.07, -.66), (.07, -1.9), (.5, -2.0), (.5, -2.2)], BRASS, 64)
lathe('table', [(.0005, -1.72), (1.86, -1.72), (1.9, -1.76), (1.9, -1.86), (1.8, -1.9), (.0005, -1.9)], IRON, 128)
lathe('crown', [(1.86, 1.68), (1.9, 1.72), (1.9, 1.80), (1.6, 1.95), (.5, 2.5), (.0005, 2.55)], IRON, 128)
# the lantern room around it: bars of the windows, out of focus
for i in range(14):
    a = TAU * (i + .5) / 14
    box('mullion', (.10, .06, 7), (4.6 * math.cos(a), 4.6 * math.sin(a), 0), IRON, .01, a)

p = bpy.data.lights.new('p', 'POINT'); p.energy = 170 if not dawn else 70; p.color = WARM; p.shadow_soft_size = .1
o = bpy.data.objects.new('p', p); bpy.context.collection.objects.link(o)
# a window glow and a thin blue rim
if dawn:
    area((-5, -7, 3.2), (0, 0, 0), 5, 520, (1, .72, .55), 4)
    area((6, 3, 3), (0, 0, 0), 4, 300, (.55, .72, 1), 5)
else:
    area((-6, -4.5, 4), (0, 0, .2), 2.2, 240, (.42, .62, 1), 5)
    area((6, -1.5, 2.2), (0, 0, 0), 1.0, 200, (.55, .72, 1), 5)
w = bpy.data.worlds.new('w'); s.world = w; w.use_nodes = True
t = w.node_tree; bg = t.nodes['Background']
tc = t.nodes.new('ShaderNodeTexCoord'); sx = t.nodes.new('ShaderNodeSeparateXYZ')
t.links.new(tc.outputs['Generated'], sx.inputs[0])
sky = [(.0, (.010, .016, .03)), (.47, (.012, .02, .04)), (.505, (.05, .085, .16)), (.62, (.010, .018, .045)), (1, (.004, .007, .02))]
if dawn:
    sky = [(.0, (.10, .11, .15)), (.47, (.20, .19, .22)), (.505, (1.0, .56, .32)), (.58, (.62, .50, .52)), (.75, (.20, .30, .48)), (1, (.08, .16, .34))]
mr = t.nodes.new('ShaderNodeMapRange'); mr.inputs[1].default_value = -1; mr.inputs[2].default_value = 1
t.links.new(sx.outputs[2], mr.inputs[0])
t.links.new(ramp(t, mr.outputs[0], sky), bg.inputs[0]); bg.inputs[1].default_value = 1

SHOTS = {  # camera, aim, lens, f, focus
    'eye': ((.9, -5.0, .55), (.30, -1.5, .06), 62, .09, (.25, -1.68, .1)),
    'room': ((0, -5.17, .1), (-1.05, -1.0, .06), 40, .10, (.0, -1.66, .1)),
    'low': ((-2.1, -4.6, -1.15), (.12, -1.2, .32), 50, .10, (-.1, -1.7, .1)),
    'whole': ((0, -8.4, .3), (0, 0, .02), 50, .2, (0, -1.6, 0)),
}
camera(*SHOTS[shot])
s.cycles.denoising_quality = 'BALANCED'; s.cycles.denoising_prefilter = 'FAST'
s.render.image_settings.file_format = 'JPEG'; s.render.image_settings.quality = 96


def pose(t): optic.rotation_euler[2] = -TAU / 16 + TAU / 8 * t / 5


def draw(t, fn):
    pose(t); s.render.filepath = fn; q = time.time()
    bpy.ops.render.render(write_still=True); print('F', fn, round(time.time() - q, 1), flush=True)


if mode == 'still': draw(float(rest[0]) if rest else 0, out)
else:
    os.makedirs(out, exist_ok=True)
    r, _, st = rest[0].partition(':'); a, b = map(int, r.split('-'))
    for i in range(a, b + 1, int(st or 1)):
        if not os.path.exists(f'{out}/{i:04d}.jpg'): draw(i / 60, f'{out}/{i:04d}.jpg')
