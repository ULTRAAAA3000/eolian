"""A watch movement for the film about moving a website. Made up, but it could run.
movement.py still OUT.png SHOT WIDTH SAMPLES [light ...]     one picture, or one per light (OUT-key.jpg); the film adds
                                                             them up on a black ground, so light can move
movement.py run OUT_DIR SHOT WIDTH SAMPLES FROM-TO[:STEP]    the 2 second loop, 120 frames
"""
import sys, os, math, time
sys.path[:0] = [os.path.dirname(os.path.abspath(__file__)), os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../main/clay')]
from clay import *

mode, out, shot, W, S = sys.argv[1], sys.argv[2], sys.argv[3], int(sys.argv[4]), int(sys.argv[5])
rest = sys.argv[6:]
s = reset(W, W * 9 // 16, S)
s.cycles.glossy_bounces = 4
s.cycles.max_bounces = 7
s.cycles.transmission_bounces = 4
from parts import *  # the materials need the empty scene from reset()


# ---------------------------------------------------------------- the movement
lathe('plate', [(.0005, 0), (5.0, 0), (5.06, -.03), (5.08, -.08), (5.08, -.5), (.0005, -.5)], plate_m, 256)
lathe('case', [(5.12, -.6), (5.12, .22), (5.2, .34), (5.6, .42), (6.6, .10), (6.9, -.5)], polish, 256)
lathe('recess', [(1.95, .012), (1.92, -.0), (1.90, -.02)], gold, 128, loc=(2.05, -1.75, 0))

BAL = (2.05, -1.75)       # balance
ESC = (-.35, -2.35)       # escape wheel
FOU = (-1.62, -1.02)      # fourth wheel, mostly under its bridge
BAR = (-1.55, 2.15)       # barrel, the big steel wheel
CRO = (1.35, 2.75)        # crown wheel

# the big bridge over barrel and train, and a finger for the escape wheel
big = smooth([(-4.35, 1.75), (-3.3, 3.45), (-.9, 4.55), (1.9, 4.2), (3.65, 2.75), (3.3, 1.45), (1.6, .95), (.2, .35), (-1.1, .15), (-2.7, .1), (-4.2, .3)])
flat('bridge', [big, circle(-3.55, 1.15, .1), circle(2.95, 2.15, .1)], .62, .34, stripe_m, .05)
fin = smooth([(-4.45, -.35), (-3.1, -.45), (-2.1, -.55), (-1.25, -.72), (-1.15, -1.25), (-1.75, -1.5), (-2.6, -1.35), (-3.6, -1.75), (-4.3, -1.35)])
flat('finger', [fin], .62, .30, stripe2_m, .05)
fin2 = smooth([(-2.9, -3.45), (-1.9, -3.1), (-.95, -2.75), (-.35, -2.03), (-.02, -2.3), (-.32, -2.72), (-1.1, -3.55), (-1.9, -4.15), (-2.7, -4.1)])
flat('finger2', [fin2], .66, .26, stripe2_m, .045)
cock = smooth([(4.55, -.35), (3.55, -.75), (2.6, -1.42), (2.05, -1.42), (1.74, -1.75), (2.05, -2.08), (2.6, -2.02), (3.6, -1.75), (4.5, -1.75), (4.85, -1.0)])
flat('cock', [cock], 1.18, .26, stripe2_m, .045)
box('foot', (.9, .8, .9), (4.2, -1.02, .72), stripe2_m, .05, -.1)

ratchet = flat('ratchet', [teeth(44, 1.52, 1.68, 'ratchet'), circle(0, 0, .30)], .99, .16, steel, .02, BAR)
# a solid wheel: it moves one tooth in a loop, so spokes would jump
lathe('step', [(.0005, .05), (.55, .05), (.6, .02), (.98, .02), (1.0, -.02)], brass, 96, loc=(*FOU, .39))
lathe('hub', [(.0005, .1), (.42, .1), (.46, .06), (.46, -.02)], polish, 64, loc=(*BAR, 1.13))
screw(*BAR, 1.24, .30, .5)
crown = flat('crown', [teeth(26, .90, 1.05, 'ratchet'), circle(0, 0, .22)], .99, .14, steel, .02, CRO)
crown.rotation_euler[2] = .06
lathe('hub', [(.0005, .07), (.46, .07), (.5, .03), (.5, -.02)], gold, 64, loc=(*CRO, 1.12))
screw(*CRO, 1.20, .28, -.4)
for x, y, a in [(-3.55, 1.15, .3), (2.95, 2.15, 1.2), (.25, 3.95, .8), (-3.75, -1.05, 1.0), (-2.45, -3.72, .2), (.95, 1.2, 2.0)]:
    screw(x, y, .98 if y != -1.05 and y != -3.72 else .95, .21, a)
screw(4.25, -1.05, 1.46, .23, .9)
for x, y, z in [(-1.62, -1.02, .93), (-.35, -2.35, .93), (-.35, .75, .97), (-2.3, .62, .97)]:
    jewel(x, y, z, .17 if y < 0 else .2)
jewel(*BAL, 1.45, .2)

# wheels of the train
fourth = flat('fourth', [teeth(60, 1.18, 1.30)], .30, .09, brass, .012, FOU)
centre = flat('centre', [teeth(80, 1.62, 1.75), *windows(5, .5, 1.4, .1)], .42, .1, brass, .012, (.55, -.35))
escape = flat('escape', [teeth(12, .60, .86, 'escape'), *windows(6, .24, .50, .045)], .44, .07, polish, .01, ESC)
pinion = flat('pinion', [teeth(6, .12, .24)], .20, .30, polish, .01, ESC)
for w in (ESC, FOU, (.55, -.35)):
    lathe('axle', [(.0005, .9), (.05, .88), (.09, .6), (.13, .5), (.13, .0)], polish, 32, loc=(*w, 0))
jewel(.55, -.35, .60, .16, False)

# pallet fork: from the escape wheel to the balance
fork = bpy.data.objects.new('forkpivot', None); bpy.context.collection.objects.link(fork)
fork.location = (.62, -2.18, .0)
f = flat('fork', [smooth([(-.52, .34), (-.40, .40), (.0, .16), (.62, .09), (.82, .16), (.80, .03), (.80, -.05), (.62, -.05), (.0, -.14), (-.36, -.38), (-.50, -.34), (-.22, .0)], 6)], .50, .08, polish, .012)
f.parent = fork
for y in (.36, -.35):
    b_ = box('pallet', (.10, .17, .13), (-.47, y, .54), ruby_m, .008); b_.parent = fork

# balance: rim with gold screws, arms, staff, hairspring
balance = bpy.data.objects.new('balance', None); bpy.context.collection.objects.link(balance)
balance.location = (*BAL, 0)
rim = flat('rim', [circle(0, 0, 1.62, 160), *windows(3, .30, 1.40, .085)], .70, .17, gold, .03); rim.parent = balance
for i in range(12):
    a = TAU * (i + .5) / 12
    q = lathe('weight', [(.0005, .13), (.075, .13), (.09, .11), (.09, .0), (.05, -.0), (.05, -.05)], polish if i % 3 else gold, 28)
    q.rotation_euler = (0, math.pi / 2, a); q.location = (1.62 * math.cos(a), 1.62 * math.sin(a), .785); q.parent = balance
staff = lathe('staff', [(.0005, .6), (.05, .58), (.06, .15), (.22, .12), (.22, -.04), (.08, -.06), (.08, -.5)], polish, 40, loc=(0, 0, .78)); staff.parent = balance

spring_c = bpy.data.curves.new('spring', 'CURVE'); spring_c.dimensions = '3D'
spring_c.extrude = .045; spring_c.bevel_depth = .006
sp = spring_c.splines.new('POLY'); TURNS, NP = 9, 900; sp.points.add(NP - 1)
spring_c.materials.append(blue)
bpy.context.collection.objects.link(bpy.data.objects.new('spring', spring_c))
bpy.data.objects['spring'].location = (*BAL, 1.03)
stud = box('stud', (.10, .16, .30), (BAL[0] + 1.03, BAL[1], 1.1), polish, .01)


def pose(t):
    """t in seconds; everything comes back to the same picture after 2 s."""
    swing = math.radians(150) * math.sin(TAU * t)          # one swing there and back a second
    balance.rotation_euler[2] = swing + .4
    for i, q in enumerate(sp.points):
        k = i / (NP - 1)
        r = .20 + (1.03 - .20) * k * (1 + .035 * math.sin(math.pi * k) * math.sin(TAU * t))
        a = TAU * TURNS * k + swing * (1 - k)
        q.co = (r * math.cos(a), r * math.sin(a), 0, 1)
    beats = t * 2                                           # two beats a second, the wheel moves in jumps
    n = math.floor(beats + 1e-6); x = beats - n
    ease = min(1, x / .22); ease = 1 - (1 - ease) ** 3
    step = n - 1 + ease
    escape.rotation_euler[2] = pinion.rotation_euler[2] = -TAU / 24 * step
    fourth.rotation_euler[2] = TAU / 60 * (step / 4) + .02
    side = -1 if n % 2 else 1
    fork.rotation_euler[2] = .045 + math.radians(6) * side * (2 * ease - 1)


pose(float(os.environ.get('AT', .07)))

# ---------------------------------------------------------------- light and camera
LIGHTS = {
    'key': [((-6, 5, 7), (0, 0, .5), 2.2, 900, (1, .86, .70), 5)],
    'rim': [((7, 4, 2.6), (1, -1, .6), 1.2, 520, (.45, .68, 1), 6)],
    'soft': [((0, -3, 10), (0, 0, .5), 7, 420, (.80, .90, 1), None)],
    'low': [((-7, -5, 1.6), (0, -1, .8), 1.0, 420, (1, .70, .42), 4)],
}
which = rest if mode == 'still' and rest else list(LIGHTS)
world((.05, .08, .16), .10 if not (mode == 'still' and rest) else .02)


def lights(names):
    for o in [o for o in bpy.data.objects if o.type == 'LIGHT']: bpy.data.objects.remove(o)
    for n in names:
        for loc, aim, size, power, col, sy in LIGHTS[n]: area(loc, aim, size, power, col, sy)


SHOTS = {  # camera, aim, lens, f, focus
    'wide': ((-1.4, -9.5, 8.2), (-.45, -.15, .4), 52, 1.1, (.4, -1.0, .9)),
    'balance': ((.4, -7.6, 5.4), (1.05, -1.75, .8), 74, 1.3, (1.7, -2.0, 1.0)),
    'train': ((-3.9, -7.2, 4.4), (-.35, -1.35, .7), 66, 1.2, (-.5, -2.0, .85)),
    'top': ((-1.2, -5.6, 12.5), (-1.0, .0, .4), 50, 1.6, (0, -.6, .8)),
}
loc, aim, lens, fstop, focus = SHOTS[shot]
camera(loc, aim, lens, fstop, focus)
s.camera.data.dof.aperture_fstop = fstop * .1
s.cycles.denoising_quality = 'BALANCED'; s.cycles.denoising_prefilter = 'FAST'

if mode == 'still':
    if rest:
        s.render.image_settings.file_format = 'JPEG'; s.render.image_settings.quality = 97
        for n in rest:
            lights([n]); s.render.filepath = f'{out}-{n}.jpg'
            q = time.time(); bpy.ops.render.render(write_still=True); print('L', n, round(time.time() - q, 1), flush=True)
    else:
        lights(LIGHTS); s.render.filepath = out
        q = time.time(); bpy.ops.render.render(write_still=True); print('S', round(time.time() - q, 1), flush=True)
else:
    lights(LIGHTS); os.makedirs(out, exist_ok=True)
    s.render.image_settings.file_format = 'JPEG'; s.render.image_settings.quality = 96
    r, _, st = rest[0].partition(':'); a, b = map(int, r.split('-'))
    for i in range(a, b + 1, int(st or 1)):
        fn = f'{out}/{i:04d}.jpg'
        if os.path.exists(fn): continue
        pose(i / 60); s.render.filepath = fn
        q = time.time(); bpy.ops.render.render(write_still=True); print('F', i, round(time.time() - q, 1), flush=True)
