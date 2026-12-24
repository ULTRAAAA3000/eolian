"""One wav per spoken line of the reels, silence trimmed, and their lengths.  python voice.py --models DIR"""

import argparse
import json
import os

import numpy as np
import soundfile as sf
from kokoro_onnx import Kokoro

p = argparse.ArgumentParser()
p.add_argument("--models", default=".")
p.add_argument("--voice", default="am_puck")
p.add_argument("--speed", type=float, default=1.08)
a = p.parse_args()
here = os.path.dirname(os.path.abspath(__file__))
out = os.path.join(here, "..", "out", "reels")
kokoro = Kokoro(os.path.join(a.models, "model.onnx"), os.path.join(a.models, "voices.npz"))
lengths = {}
for reel, lines in json.load(open(os.path.join(here, "voice.json"), encoding="utf-8")).items():
    os.makedirs(os.path.join(out, reel), exist_ok=True)
    for key, text in lines.items():
        audio, rate = kokoro.create(text, voice=a.voice, speed=a.speed, lang="en-us")
        loud = np.flatnonzero(np.abs(audio) > 0.012)
        audio = audio[max(0, loud[0] - 400) : loud[-1] + 1600]
        sf.write(os.path.join(out, reel, key + ".wav"), audio, rate)
        lengths[f"{reel}.{key}"] = round(len(audio) / rate, 3)
json.dump(lengths, open(os.path.join(out, "lengths.json"), "w"), indent=1)
print(lengths)
