"""Cuts the real screens (shots/) into the pictures the film uses (art/).  python prepare.py"""
import glob, json, os
from PIL import Image, ImageFilter

os.chdir(os.path.dirname(os.path.abspath(__file__)))
for d in ("art/ask", "art/wheel"):
    os.makedirs(d, exist_ok=True)
D = 3
CROPS = {"ask": [262, 696, 756, 76]}


def crop(src, dst, box):
    x, y, w, h = (round(v * D) for v in box)
    Image.open(f"shots/{src}").convert("RGB").crop((x, y, x + w, y + h)).save(f"art/{dst}", quality=95)


def fit(src, width, dst=None, top=None):
    i = Image.open(f"shots/{src}").convert("RGB")
    if top:
        i = i.crop((0, 0, i.width, min(i.height, top * D)))
    i.resize((width, round(i.height * width / i.width)), Image.LANCZOS).save(f"art/{dst or src}", quality=93)


for i in range(1, 29):
    crop(f"ask-{i:02}.jpg", f"ask/{i:02}.jpg", CROPS["ask"])
call = [827, 971, 399, 172]
crop("review.jpg", "your-call.png", call)
crop("blocked.jpg", "publish-off.png", [827, 971, 399, 173])
crop("review.jpg", "before.jpg", [146, 373.3, 390, 576])
crop("review.jpg", "after.jpg", [744, 373.3, 390, 576])
crop("blocked.jpg", "draft-ship.jpg", [744, 373.3, 390, 576])
CROPS["ship"] = [31, 252, 101, 25]
crop("rules.jpg", "rule.png", [311, 829, 330, 62])
CROPS["rule"] = [330, 62]
crop("blocked.jpg", "finding.png", [143, 1070, 532, 36])
CROPS["finding"] = [532, 36]
crop("slot-owner.jpg", "eva.png", [51, 254, 440, 154])
CROPS["eva"] = [440, 154]
crop("history-1.jpg", "history.png", [757, 87, 502, 262])
CROPS["history"] = [502, 262]
CROPS["restore"] = [437, 182]
for n in "site-full site-notext site-sunday final-live".split():
    fit(n + ".jpg", 2560, top=2400 if n.startswith("site") else 1300)
for n in "dash waiting touch-0 touch-1 touch-2 touch-3 touch-4 touch-c1 touch-c2 touch-c3".split():
    fit(n + ".jpg", 2560)
# the page after a check, from its header down
i = Image.open("shots/doctor-full.jpg").convert("RGB")
i.crop((0, 536 * D, i.width, 1936 * D)).resize((2560, 2800), Image.LANCZOS).save("art/doctor-full.jpg", quality=93)
fit("review.jpg", 2560, top=800)
for f in glob.glob("shots/b-*.jpg") + glob.glob("shots/bn-*.jpg") + glob.glob("shots/be-*.jpg") + ["shots/m-full.jpg"]:
    fit(os.path.basename(f), 1170)
for f in glob.glob("shots/piece-*.png"):
    Image.open(f).save("art/" + os.path.basename(f))
wheel = sorted(glob.glob("art/wheel/*.jpg"))
if wheel:
    last = Image.open(wheel[-1]).convert("RGB")
    last.resize((1920, 1080), Image.LANCZOS).save("art/wheel-last.jpg", quality=95)
    b = last.resize((480, 270), Image.LANCZOS).filter(ImageFilter.GaussianBlur(5))
    b = Image.blend(b, Image.new("RGB", b.size, (13, 20, 36)), 0.45)
    b.resize((1920, 1080), Image.BICUBIC).save("art/pot-blur.jpg", quality=92)
with open("art/data.js", "w") as f:
    f.write(f"window.BOXES={open('shots/boxes.json').read()};window.CROPS={json.dumps(CROPS)};window.WHEEL={len(wheel)};\n")
