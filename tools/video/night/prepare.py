"""Cuts the real screens (shots/) and the renders into the pictures of the film (art/).
python prepare.py RENDERS_DIR     (RENDERS_DIR holds what light/island.py and light/optic.py drew)"""
import glob
import json
import os
import sys

from PIL import Image, ImageFilter

R = os.path.abspath(sys.argv[1])
os.chdir(os.path.dirname(os.path.abspath(__file__)))
os.makedirs("art/loop", exist_ok=True)
B = json.load(open("shots/boxes.json"))
C = {}


def crop(src, dst, box, d=3, q=94):
    x, y, w, h = (round(v * d) for v in box)
    Image.open(f"shots/{src}.jpg").convert("RGB").crop((x, y, x + w, y + h)).save(f"art/{dst}.jpg", quality=q)
    C[dst] = [box[2], box[3]]


def fit(src, width, top=None):
    i = Image.open(f"shots/{src}.jpg").convert("RGB")
    if top:
        i = i.crop((0, 0, i.width, min(i.height, round(top * i.width))))
    i.resize((width, round(i.height * width / i.width)), Image.LANCZOS).save(f"art/{src}.jpg", quality=93)


for n in ("home-en", "home-cs"):
    fit(n, 2560)
P = 3 * 1.34
for f in glob.glob("shots/b-*.jpg") + glob.glob("shots/bn-*.jpg") + glob.glob("shots/be-*.jpg") + ["shots/n-4.jpg", "shots/s-2.jpg"]:
    fit(os.path.basename(f)[:-4], 1170)
fit("m-full", 1170, 7)
for n in ("mail-confirm", "mail-booked", "mail-cancelled"):
    fit(n, 1170, 2)
for n in ("mail-confirm", "mail-cancelled"):
    crop(n, "letter-" + n[5:], [12, 28, 366, 536 if n == "mail-confirm" else 496], P)
# the owner's screens
x, y, w, h = B["off.card"]
crop("own-off", "services", [x, y, w, 356])
x, y, w, h = B["off.switch"]
crop("own-off", "switch-off", [x - 21, y - 62, 380, 138])
x, y, w, h = B["on.switch"]
crop("own-on", "switch-on", [x - 21, y - 62, 380, 138])
x, y, w, h = B["off.chip"]
crop("own-off", "chip-off", [x, y, w, h])
crop("own-on", "chip-on", B["on.chip"])
x, y, w, h = B["am.list"]
crop("morning", "list", B["am.list"])
C["rows"] = {n: [B["am." + n][0] - x, B["am." + n][1] - y, *B["am." + n][2:]] for n in ("Jonas", "Lucy", "Marta", "Eva", "Marek")}
x, y, w, h = B["close.card"]
crop("close-1", "close", B["close.card"])
C["close.go"] = [B["close.go"][0] - x, B["close.go"][1] - y, *B["close.go"][2:]]
x, y, w, h = B["cancel.row"]
crop("close-2", "cancel", [x - 21, y - 62, w + 42, h + 74])
C["cancel.go"] = [B["cancel.go"][0] - x + 21, B["cancel.go"][1] - y + 62, *B["cancel.go"][2:]]
x, y, w, h = B["cancel.note"]
crop("cancel-2", "told", [x - 33, y - 13, w + 63, h + 25])
# the days and times a guest sees: with every seat, after the last seat, after the storm
x, y, w, h = B["when.days"]
crop("b-4", "when", [x, y, 326, 114], P)
x2, y2 = B["after.days"][:2]
crop("n-4", "when-after", [x2, y2, 326, 114], P)
g = B["when.gone"]
crop("b-4", "gone", g, P)
g2 = B["when.last"]
crop("b-4", "last", g2, P)
C["last.at"] = [g2[0] - x, g2[1] - y]
C["gone.at"] = [g[0] - x, g[1] - y]
crop("b-3", "days-open", [x, y, 326, 61], P)
x2, y2 = B["storm.days"][:2]
crop("s-2", "days-shut", [x2, y2, 326, 61], P)
# the island
for n in ("dusk", "night", "asleep", "dawn"):
    Image.open(f"{R}/wide-{n}.jpg").convert("RGB").save(f"art/wide-{n}.jpg", quality=95)
for n in ("asleep", "dawn"):
    i = Image.open(f"{R}/wide-{n}.jpg").convert("RGB").resize((1280, 720), Image.LANCZOS)
    i.filter(ImageFilter.GaussianBlur(9)).save(f"art/blur-{n}.jpg", quality=93)
for f in sorted(glob.glob(f"{R}/loop/*.jpg")):
    n = os.path.basename(f)
    if not os.path.exists("art/loop/" + n):
        Image.open(f).save("art/loop/" + n, quality=95)
have = sorted(int(os.path.basename(f)[:-4]) for f in glob.glob("art/loop/*.jpg"))
with open("art/data.js", "w") as f:
    f.write(f"window.BOXES={json.dumps(B)};window.CROPS={json.dumps(C)};window.LOOP={json.dumps(have)};\n")
