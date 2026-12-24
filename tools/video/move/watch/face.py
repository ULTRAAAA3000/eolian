"""The front of a watch for the made-up repair shop: face.py OUT.png SHOT WIDTH HEIGHT SAMPLES"""
import sys, os, math, time
here = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [here, os.path.join(here, '../../main/clay')]
from clay import *

out, shot, W, H, S = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4]), int(sys.argv[5])
s = reset(W, H, S)
s.cycles.glossy_bounces = 4; s.cycles.max_bounces = 7
from parts import *

LOOKS = {  # dial, table, warm light
    'hero': ((.012, .055, .045), (.62, .55, .45)),
    'cream': ((.80, .74, .62), (.10, .16, .14)),
}
dial_c, table_c = LOOKS['cream' if shot == 'cream' else 'hero']
dial_m = sunray('dial', dial_c, .34)
dial_m.node_tree.nodes['Principled BSDF'].inputs['Metallic'].default_value = .75
dial_m.node_tree.nodes['Principled BSDF'].inputs['Coat Weight'].default_value = .5
leather = plain('leather', (.20, .085, .04), .55, .35, 26)
thread = plain('thread', (.75, .66, .5), .8, 0)
table = plain('table', table_c, .7, .06, 3)

box('table', (60, 60, .2), (0, 0, -1.35), table, 0)
lathe('dial', [(.0005, 0), (3.9, 0), (4.0, -.02)], dial_m, 256)
lathe('rehaut', [(3.86, .01), (3.88, .06), (4.18, .42), (4.25, .42)], polish, 256)
lathe('case', [(4.2, .40), (4.32, .62), (4.62, .60), (4.80, .36), (4.92, .30), (4.98, .1), (4.98, -.75), (4.7, -1.1), (3, -1.2)], polish, 256)
# markers and minute dots
for i in range(12):
    a = TAU * i / 12
    long = 1.0 if i % 3 else 1.15
    for d in ((-.11, .11) if i == 3 else (0,)):
        m = box('mark', (long * .85, .13, .11), ((3.32 - .0) * math.cos(a) - d * math.sin(a), 3.32 * math.sin(a) + d * math.cos(a), .06), gold, .035, a)
for i in range(60):
    if i % 5:
        a = TAU * i / 60
        box('dot', (.13, .03, .02), (3.72 * math.cos(a), 3.72 * math.sin(a), .012), gold, 0, a)


def hand(length, w, z, ang, tail=.55):
    pts = [(-tail, -w * .5), (0, -w), (length * .72, -w * .62), (length, 0), (length * .72, w * .62), (0, w), (-tail, w * .5)]
    o = flat('hand', [pts], z, .06, gold, .02); o.rotation_euler[2] = ang; return o


clock = lambda minutes, per: math.pi / 2 - TAU * minutes / per
hand(2.05, .15, .13, clock(10 * 60 + 9, 720)); hand(3.15, .12, .21, clock(9, 60))
sec = flat('sec', [[(-.8, -.05), (3.35, -.012), (3.35, .012), (-.8, .05)], ], .30, .025, blue, .005); sec.rotation_euler[2] = clock(36, 60)
lathe('cap', [(.0005, .40), (.12, .39), (.17, .34), (.18, .12)], gold, 48)
# crown and lugs
c = lathe('crown', [(.0005, .62), (.42, .6), (.52, .5), (.52, .0), (.3, -.05)], polish, 48); c.rotation_euler = (0, math.pi / 2, 0); c.location = (4.95, 0, -.3)
for i in range(24):
    a = TAU * i / 24
    box('rib', (.42, .05, .05), (5.2, .53 * math.cos(a), -.3 + .53 * math.sin(a)), polish, .015)
for x in (-1, 1):
    for y in (-1, 1):
        g = box('lug', (.62, 2.2, .7), (x * 2.65, y * 4.75, -.62), polish, .16); g.rotation_euler = (y * -.24, 0, x * y * -.06)
for y in (-1, 1):
    b_ = box('strap', (4.55, 14, .42), (0, y * 11.6, -.98), leather, .16)
    for x in (-1, 1):
        for i in range(26): box('stitch', (.07, .30, .04), (x * 2.02, y * (5.0 + i * .5), -.755), thread, .015)
world((.55, .60, .66) if shot != 'cream' else (.3, .36, .4), .35)
area((-9, 6, 9), (0, 0, 0), 5, 2600, (1, .90, .78), 9); area((9, 3, 5), (0, 0, 0), 3, 700, (.8, .9, 1), 8); area((0, -9, 12), (0, 0, 0), 7, 900)
SHOTS = {
    'hero': ((-1.8, -15, 17.5), (-4.0, .1, 0), 46, .5, (0, -1, .1)),
    'macro': ((-4.5, -7.5, 4.6), (.4, .3, .1), 62, .16, (.2, -.4, .3)),
    'cream': ((2, -10, 17), (0, 0, 0), 52, .5, (0, 0, .1)),
}
loc, aim, lens, f, focus = SHOTS[shot]
camera(loc, aim, lens, f, focus)
s.render.filepath = out
if out.endswith('jpg'): s.render.image_settings.file_format = 'JPEG'; s.render.image_settings.quality = 95
q = time.time(); bpy.ops.render.render(write_still=True); print('S', round(time.time() - q, 1), flush=True)
