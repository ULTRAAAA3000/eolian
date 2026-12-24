"""Voice and sound effects for a reel, all made here (no samples), laid under the picture.

python sound.py REEL silent.mp4 out.mp4     reads out/reels/REEL-cues.json written by render.mjs
"""

import json
import os
import subprocess
import sys

import numpy as np
import soundfile as sf

SR = 48000
reel, silent, target = sys.argv[1:4]
out = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "out", "reels")
info = json.load(open(os.path.join(out, f"{reel}-cues.json"), encoding="utf-8"))
length = info["length"]
rng = np.random.default_rng(7)


def secs(d):
    return np.arange(int(d * SR)) / SR


def glide(f0, f1, t, fall):
    f = f1 + (f0 - f1) * np.exp(-t / fall)
    return np.sin(2 * np.pi * np.cumsum(f) / SR)


def band(x, low, high):
    """Noise through a band whose edges may move: done in short overlapping blocks."""
    n, hop = 2048, 512
    low, high = np.broadcast_to(low, len(x)), np.broadcast_to(high, len(x))
    y, win = np.zeros(len(x) + n), np.hanning(n)
    freq = np.fft.rfftfreq(n, 1 / SR)
    padded = np.concatenate([x, np.zeros(n)])
    for i in range(0, len(x), hop):
        a, b = low[i], high[i]
        gain = 1 / (1 + (a / np.maximum(freq, 1)) ** 4) / (1 + (freq / b) ** 4)
        y[i : i + n] += np.fft.irfft(np.fft.rfft(padded[i : i + n] * win) * gain, n) * win
    return y[: len(x)] / 1.5


def noise(d):
    return rng.standard_normal(int(d * SR))


def tap(_=0):
    t = secs(0.12)
    return 0.5 * glide(420, 130, t, 0.012) * np.exp(-t / 0.022) + 0.16 * band(noise(0.12), 1500, 6000) * np.exp(-t / 0.004)


def tick(n=0):
    t, f = secs(0.5), 587.33 * 2 ** ([0, 2, 4, 7, 9, 12][int(n) % 6] / 12)
    y = np.sin(2 * np.pi * f * t) * np.exp(-t / 0.11) + 0.35 * np.sin(2 * np.pi * f * 3.93 * t) * np.exp(-t / 0.03)
    return 0.26 * y + np.pad(0.5 * tap(), (0, len(t) - int(0.12 * SR)))


def pop(_=0):
    t = secs(0.14)
    return 0.42 * glide(260, 980, t, 0.03) * np.exp(-t / 0.035)


def key(_=0):
    t = secs(0.05)
    return 0.2 * band(noise(0.05), 900, 4200) * np.exp(-t / 0.006) * rng.uniform(0.7, 1)


def air(d, peak, top, loud, curve=2.0):
    t = secs(d) / d
    shape = np.where(t < peak, (t / peak) ** curve, ((1 - t) / (1 - peak)) ** 1.6)
    return loud * band(noise(d), 160 + top * 0.25 * shape, 500 + top * shape) * shape


def swipe(_=0):
    return air(0.3, 0.35, 2600, 0.2)


def whoosh(_=0):
    return air(0.6, 0.5, 3200, 0.42)


def whip(_=0):
    return air(0.5, 0.75, 5200, 0.75, 3)


def boom(_=0):
    t = secs(1.1)
    return 0.8 * glide(130, 44, t, 0.05) * np.exp(-t / 0.28) + 0.1 * band(noise(1.1), 60, 900) * np.exp(-t / 0.08)


def stretch(d=1.0):
    t = secs(d)
    k = t / d
    f = 150 * 2 ** (1.35 * (k * k * (3 - 2 * k))) * (1 + 0.012 * np.sin(2 * np.pi * 27 * t))
    p = 2 * np.pi * np.cumsum(f) / SR
    y = np.sin(p) + 0.4 * np.sin(2 * p) + 0.18 * np.sin(3 * p)
    return 0.13 * y * np.minimum(1, np.minimum(t / 0.05, (d - t) / 0.08))


def bell(notes, d, soft):
    t, y = secs(d), 0
    for i, n in enumerate(notes):
        f, late = 440 * 2 ** ((n - 69) / 12), np.maximum(0, t - i * 0.07)
        on = np.minimum(1, late / 0.006)
        y = y + on * np.exp(-late / soft) * (np.sin(2 * np.pi * f * late) + 0.25 * np.sin(4 * np.pi * f * late) * np.exp(-late / 0.2))
    return y / len(notes)


def chord(_=0):
    return 0.55 * bell([50, 57, 62, 66, 69, 76], 2.8, 0.9)


def chime(_=0):
    return 0.5 * bell([81, 88], 1.4, 0.35)


def warm(_=0):
    return 0.5 * bell([53, 60, 64, 67, 72], 3.0, 1.1)


def night(d=5.0):
    """A quiet room at night: low air and far crickets."""
    t = secs(d)
    chirp = np.maximum(0, np.sin(2 * np.pi * 17 * t)) ** 3 * (np.sin(2 * np.pi * 0.9 * t) > 0.25)
    fade = np.minimum(1, np.minimum(t / 0.6, (d - t) / 0.8))
    return fade * (0.05 * band(noise(d), 40, 260) + 0.011 * np.sin(2 * np.pi * 4300 * t) * chirp)


def birds(d=3.0):
    t, y = secs(d), np.zeros(int(d * SR))
    for at, f in [(0.1, 3100), (0.32, 3500), (0.5, 3300), (1.25, 2900), (1.42, 3700), (2.2, 3200)]:
        u = np.maximum(0, t - at)
        y += (u > 0) * np.exp(-u / 0.05) * np.sin(2 * np.pi * (f * u + 900 * np.sin(2 * np.pi * 14 * u) / 14))
    return 0.07 * y


def roll(d=1.0):
    """The clock running on: ticks that speed up and slow down."""
    y = np.zeros(int((d + 0.2) * SR))
    k = np.linspace(0, 1, 26)
    for i, at in enumerate((k * k * (3 - 2 * k) + k) / 2 * d):
        s = int(at * SR)
        c = key() * 1.2 + 0
        y[s : s + len(c)] += c
    return y


def add(track, at, x, pan=0.0):
    s = int(at * SR)
    x = x[: max(0, len(track) - s)]
    track[s : s + len(x), 0] += x * min(1, 1 - pan)
    track[s : s + len(x), 1] += x * min(1, 1 + pan)


total = int(length * SR)
effects = np.zeros((total, 2))
for i, (name, at, *arg) in enumerate(info["cues"]["sounds"]):
    add(effects, at, globals()[name](*arg), 0.18 * (-1) ** i)
# a small bright room, so that dry clicks sit in a space
t = secs(0.9)
for c in range(2):
    tail = rng.standard_normal(len(t)) * np.exp(-t / 0.16)
    tail /= np.sqrt((tail**2).sum())
    n = total + len(t)
    wet = np.fft.irfft(np.fft.rfft(effects[:, c], n) * np.fft.rfft(tail, n), n)[:total]
    effects[:, c] += 0.16 * wet

voice = np.zeros((total, 2))
speaking = np.zeros(total)
for k, at in info["cues"]["voice"].items():
    x, rate = sf.read(os.path.join(out, reel, f"{k}.wav"), dtype="float64")
    x = np.interp(np.arange(int(len(x) * SR / rate)) * rate / SR, np.arange(len(x)), x)
    x *= 0.13 / np.sqrt((x**2).mean())
    add(voice, at, np.tanh(x * 1.3) / 1.3)
    s = int(at * SR)
    speaking[s : s + len(x)] = 1
# effects step back a little under the voice
win = np.hanning(int(0.12 * SR))
duck = 1 - 0.35 * np.convolve(speaking, win / win.sum(), "same")
mix = voice + 0.62 * effects * duck[:, None]
mix[-int(0.25 * SR) :] *= np.linspace(1, 0, int(0.25 * SR))[:, None]
wav = os.path.join(out, f"{reel}-mix.wav")
sf.write(wav, mix / max(1, np.abs(mix).max() / 0.98), SR)
subprocess.run(
    [*"ffmpeg -y -v error -i".split(), silent, "-i", wav, *"-map 0:v -map 1:a -c:v copy".split(),
     *"-af loudnorm=I=-14:TP=-1.2:LRA=9 -ar 48000 -c:a aac -b:a 256k -movflags +faststart".split(), target],
    check=True,
)  # fmt: skip
print("voice", round(float(np.sqrt((voice**2).mean())), 4), "effects", round(float(np.sqrt((effects**2).mean())), 4))
