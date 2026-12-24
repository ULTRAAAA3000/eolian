"""Pictures of the watch shop from the Blender renders.  python pictures.py RENDERS_DIR"""
import os
import sys

from PIL import Image, ImageEnhance

src = os.path.abspath(sys.argv[1])
os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), "site"))
os.makedirs("old", exist_ok=True)


def cut(name, size):
    a = Image.open(f"{src}/{name}.png").convert("RGB")
    w, h = a.size
    r = size[0] / size[1]
    if w / h > r:
        a = a.crop(((w - int(h * r)) // 2, 0, (w + int(h * r)) // 2, h))
    else:
        a = a.crop((0, (h - int(w / r)) // 2, w, (h + int(w / r)) // 2))
    return a.resize(size, Image.LANCZOS)


# as people saved pictures in 2012: small and pressed hard
for name, dst, size in (("top", "movement", (560, 314)), ("cream", "watch", (400, 274)), ("macro", "bench", (400, 274))):
    ImageEnhance.Color(cut(name, size)).enhance(0.85).save(f"old/{dst}.jpg", quality=62)
tile = Image.new("RGB", (8, 8), (125, 138, 153))
for i in range(8):
    tile.putpixel((i, i), (112, 125, 141))
    tile.putpixel((i, 7 - i), (112, 125, 141))
tile.save("old/tile.png")
cut("hero", (2200, 1240)).save("hero.webp", quality=88)
cut("top", (1400, 960)).save("movement.webp", quality=88)
cut("macro", (1400, 780)).save("bench.webp", quality=88)
