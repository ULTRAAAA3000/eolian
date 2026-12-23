"""One wav per narration line, and their lengths, for director.ts.  python tts.py --models DIR"""

import argparse
import json
import os

import soundfile as sf
from kokoro_onnx import Kokoro

p = argparse.ArgumentParser()
p.add_argument("--models", default=".")
p.add_argument("--voice", default="am_puck")
a = p.parse_args()
here = os.path.dirname(os.path.abspath(__file__))
out = os.path.join(here, "..", "out", "long")
os.makedirs(out, exist_ok=True)
kokoro = Kokoro(os.path.join(a.models, "model.onnx"), os.path.join(a.models, "voices.npz"))
lengths = {}
for key, text in json.load(open(os.path.join(here, "narration.json"), encoding="utf-8")).items():
    sounds = kokoro.tokenizer.phonemize(text, "en-us").replace("iːˈɑːliən", "iːˈoʊliən")
    audio, rate = kokoro.create(sounds, voice=a.voice, speed=1.0, lang="en-us", is_phonemes=True)
    sf.write(os.path.join(out, key + ".wav"), audio, rate)
    lengths[key] = len(audio) / rate
json.dump(lengths, open(os.path.join(out, "lengths.json"), "w"))
print(f"{len(lengths)} lines, {sum(lengths.values()):.0f} s of speech")
