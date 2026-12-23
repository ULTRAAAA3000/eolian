"""Speaks a video's lines with Kokoro-82M (Apache 2.0, runs locally) and lays them on the video.

python voice.py voice/02-rules.json out/02.mp4 out/02-voice.mp4 --voice af_heart --models DIR
DIR holds model.onnx and voices.npz. Needs ffmpeg, kokoro-onnx and soundfile.
"""

import argparse
import json
import os
import subprocess
import tempfile

import numpy as np
import soundfile as sf
from kokoro_onnx import Kokoro

# The model reads these names wrong on its own.
SAY_AS = {"iːˈɑːliən": "iːˈoʊliən"}  # Eolian

p = argparse.ArgumentParser()
p.add_argument("lines", help='JSON: [{"t": seconds, "text": "..."}]')
p.add_argument("video")
p.add_argument("output")
p.add_argument("--voice", default="af_heart")
p.add_argument("--models", default=".")
a = p.parse_args()

kokoro = Kokoro(os.path.join(a.models, "model.onnx"), os.path.join(a.models, "voices.npz"))
lang = "en-gb" if a.voice.startswith("b") else "en-us"
length = float(
    subprocess.check_output(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", a.video]
    )
)
lines = json.load(open(a.lines, encoding="utf-8"))
track = None
for i, line in enumerate(lines):
    sounds = kokoro.tokenizer.phonemize(line["text"], lang)
    for wrong, right in SAY_AS.items():
        sounds = sounds.replace(wrong, right)
    until = lines[i + 1]["t"] if i + 1 < len(lines) else length
    room = until - line["t"] - 0.1
    speed = 1.0
    while True:
        audio, rate = kokoro.create(sounds, voice=a.voice, speed=speed, lang=lang, is_phonemes=True)
        if len(audio) / rate <= room or speed >= 1.3:
            break
        speed += 0.05
    took = len(audio) / rate
    print(f"{line['t']:5.1f}s  {took:4.1f}s of {room:4.1f}s  x{speed:.2f}  {line['text']}")
    if took > room:
        raise SystemExit("This line does not fit: shorten it or move the next one.")
    if track is None:
        track = np.zeros(int(length * rate), dtype=np.float32)
    start = int(line["t"] * rate)
    track[start : start + len(audio)] += audio[: len(track) - start]

with tempfile.TemporaryDirectory() as tmp:
    wav = os.path.join(tmp, "voice.wav")
    sf.write(wav, track, rate)
    subprocess.run(
        ["ffmpeg", "-y", "-v", "error", "-i", a.video, "-i", wav, "-map", "0:v", "-map", "1:a",
         "-c:v", "copy", "-af", "loudnorm=I=-15:TP=-1.5:LRA=11", "-ar", "48000", "-ac", "2",
         "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", a.output],
        check=True,
    )  # fmt: skip
