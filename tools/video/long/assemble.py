"""Puts the film, the narration, subtitles and chapter times together.  python assemble.py FILM OUT.mp4"""

import json
import os
import subprocess
import sys

import numpy as np
import soundfile as sf

out = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "out", sys.argv[1])
target = os.path.abspath(sys.argv[2])
timeline = json.load(open(os.path.join(out, "timeline.json"), encoding="utf-8"))
track, rate = None, None
for line in timeline["said"]:
    audio, rate = sf.read(os.path.join(out, line["key"] + ".wav"), dtype="float32")
    if track is None:
        track = np.zeros(int((timeline["length"] + 1) * rate), dtype=np.float32)
    start = int(line["t"] * rate)
    track[start : start + len(audio)] += audio[: len(track) - start]
sf.write(os.path.join(out, "voice.wav"), track[: int(timeline["length"] * rate)], rate)


def stamp(t):
    ms = int(round(t * 1000))
    return f"{ms // 3600000:02}:{ms // 60000 % 60:02}:{ms // 1000 % 60:02},{ms % 1000:03}"


base = os.path.splitext(target)[0]
with open(base + ".srt", "w", encoding="utf-8") as f:
    n = 1
    for line in timeline["said"]:
        # one subtitle per sentence, its time shared out by length
        parts = [p.strip() + "." for p in line["text"].rstrip(".").split(". ")]
        if not line["text"].endswith("."):
            parts[-1] = parts[-1][:-1]
        total, t = sum(map(len, parts)), line["t"]
        for part in parts:
            took = line["length"] * len(part) / total
            f.write(f"{n}\n{stamp(t)} --> {stamp(t + took)}\n{part.replace('?.', '?')}\n\n")
            n, t = n + 1, t + took
with open(base + "-chapters.txt", "w", encoding="utf-8") as f:
    for c in timeline["chapters"]:
        f.write(f"{int(c['t']) // 60}:{int(c['t']) % 60:02} {c['title']}\n")

subprocess.run(
    ["ffmpeg", "-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", os.path.join(out, "film.txt"),
     "-i", os.path.join(out, "voice.wav"),
     "-vf", "fps=30,scale=1920:1080:flags=lanczos:in_range=full:out_range=tv:in_color_matrix=bt601:out_color_matrix=bt709,format=yuv420p",
     "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",
     "-af", "loudnorm=I=-14:TP=-1.5:LRA=11", "-ar", "48000", "-ac", "2", "-c:a", "aac", "-b:a", "192k",
     "-t", f"{timeline['length']:.2f}", "-movflags", "+faststart", target],
    check=True,
)  # fmt: skip
