"""Cuts the real screens (shots/) and the renders into the pictures of the film (art/).
python prepare.py RENDERS_DIR     (RENDERS_DIR holds what watch/movement.py drew)"""
import glob
import json
import os
import re
import sys

from PIL import Image, ImageFilter

R = os.path.abspath(sys.argv[1])
os.chdir(os.path.dirname(os.path.abspath(__file__)))
for d in ("art/type", "art/ask", "art/hours", "art/run", "art/loop"):
    os.makedirs(d, exist_ok=True)
D = 3
B = json.load(open("shots/boxes.json"))
C = {}


def crop(src, dst, box, q=94):
    x, y, w, h = (round(v * D) for v in box)
    Image.open(f"shots/{src}.jpg").convert("RGB").crop((x, y, x + w, y + h)).save(f"art/{dst}.jpg", quality=q)


def fit(src, width=2560, top=None):
    i = Image.open(f"shots/{src}.jpg").convert("RGB")
    k = i.width / (width / 2)
    if top:
        i = i.crop((0, 0, i.width, min(i.height, round(top * k))))
    i.resize((width, round(i.height * width / i.width)), Image.LANCZOS).save(f"art/{src}.jpg", quality=93)


for i in range(6):
    fit(f"old-{i}")
    fit(f"new-{i}")
for n in ("tp-0", "tp-scan", "moved-live", "dash", "waiting", "published", "owner-quote", "owner-yes", "done", "new-full-0", "new-full-2", "new-full-5", "sat-full-0", "sat-full-2", "sat-full-5"):
    fit(n)
# what is typed: only the piece of the screen that changes
x, y, w, h = B["tp.field"]
C["type"] = [x - 6, y - 6, w + 12, h + 12]
for f in sorted(glob.glob("shots/tp-type-*.jpg")):
    crop(os.path.basename(f)[:-4], "type/" + re.search(r"(\d+)\.jpg", f)[1], C["type"])
C["ask"] = [262, 696, 756, 76]
for f in sorted(glob.glob("shots/ask-*.jpg")):
    crop(os.path.basename(f)[:-4], "ask/" + re.search(r"(\d+)\.jpg", f)[1], C["ask"])
x, y, w, h = B["run"]
C["run"] = [w, 112]
for f in sorted(glob.glob("shots/run-*.jpg")):
    crop(os.path.basename(f)[:-4], "run/" + re.search(r"(\d+)\.jpg", f)[1], [x, y, w, 112])
x, y, w, h = B["scan.found"]
C["found"] = [560, h]
crop("tp-scan", "found", [x, y, 560, h])
x, y, w, h = B["scan.proof"]
C["proof"] = [w, h]
crop("tp-scan", "proof", [x, y, w, h])
g = B["scan.go"]
C["go"] = [g[0] - x, g[1] - y, g[2], g[3]]
for s in ("old", "new"):
    x, y, w, h = B["compare." + s]
    crop("compare", "same-" + s, [x, y, w, 352])
C["same"] = [B["compare.old"][2], 352]
for s in ("before", "after"):
    crop("review", s, B["review." + s])
x, y, w, h = B["review.publish"]
C["call"] = [399, 172]
crop("review", "call", [x - 22, y - 106, 399, 172])
# the opening hours, typed and saved
x, y, w, h = B["hours.card"]
C["hours"] = [w, 584]
for f in sorted(glob.glob("shots/hours-*.jpg")):
    n = os.path.basename(f)[:-4]
    crop(n, "hours/" + n[6:], [x, y, w, 584])
C["sat"] = [B["hours.sat"][0] - x, B["hours.sat"][1] - y, *B["hours.sat"][2:]]
C["save"] = [B["hours.save"][0] - x, B["hours.save"][1] - y, *B["hours.save"][2:]]
# phones
for f in glob.glob("shots/q-*.jpg") + glob.glob("shots/c-*.jpg") + ["shots/m-0.jpg", "shots/m-full.jpg"]:
    n = os.path.basename(f)[:-4]
    i = Image.open(f).convert("RGB")
    i.resize((1170, round(i.height * 1170 / i.width)), Image.LANCZOS).save(f"art/{n}.jpg", quality=93)
# the movement: one picture for each lamp, and the running loop
for n in ("wide", "bal"):
    for lamp in ("key", "rim", "soft", "low"):
        f = f"{R}/{n}-{lamp}.jpg"
        i = Image.open(f if os.path.exists(f) else f"{R}/lo-{n}-{lamp}.jpg")
        i.save(f"art/{n}-{lamp}.jpg", quality=95)
loop = sorted(glob.glob(f"{R}/loop/*.jpg"))
for f in loop:
    n = os.path.basename(f)
    if not os.path.exists("art/loop/" + n):
        Image.open(f).save("art/loop/" + n, quality=95)
b = Image.open("art/old-0.jpg").resize((640, 400), Image.LANCZOS).filter(ImageFilter.GaussianBlur(4))
b.resize((1280, 800), Image.BICUBIC).save("art/old-blur.jpg", quality=90)
have = sorted(int(os.path.basename(f)[:-4]) for f in loop)
with open("art/data.js", "w") as f:
    f.write(f"window.BOXES={json.dumps(B)};window.CROPS={json.dumps(C)};window.LOOP={json.dumps(have)};\n")
