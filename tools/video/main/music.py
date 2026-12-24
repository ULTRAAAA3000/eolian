"""The score and the sounds of a film, made from nothing but numpy.  python music.py OUT_DIR [FILM_DIR]
100 beats a minute: a bar is 2.4 s, and the cuts of the film fall on bars. Another film brings its
own score.py with BEAT and play(m), where m is this module: its instruments and its buses."""
import importlib.util, json, os, sys
import numpy as np
import soundfile as sf
from scipy.signal import butter, sosfilt, fftconvolve

R = 48000
here = os.path.dirname(os.path.abspath(__file__))
out = sys.argv[1]
other = None
if len(sys.argv) > 2:
    here = os.path.abspath(sys.argv[2])
    spec = importlib.util.spec_from_file_location("score", os.path.join(here, "score.py"))
    other = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(other)
BEAT = other.BEAT if other else 0.6
cues = json.load(open(os.path.join(here, "cues.json")))
LEN = cues["length"]
N = int(LEN * R)
rng = np.random.default_rng(7)
f = lambda m: 440 * 2 ** ((m - 69) / 12)


def flt(x, kind, hz, order=2):
    return sosfilt(butter(order, hz, kind, fs=R, output="sos"), x, axis=0)


def bus():
    return np.zeros((N, 2), np.float32)


def put(b, t, x, pan=0.0, g=1.0):
    i = int(t * R)
    if i >= N or i < 0:
        return
    x = x[: N - i]
    if x.ndim == 1:
        l, r = np.cos((pan + 1) * np.pi / 4), np.sin((pan + 1) * np.pi / 4)
        b[i : i + len(x), 0] += x * g * l * 1.2
        b[i : i + len(x), 1] += x * g * r * 1.2
    else:
        b[i : i + len(x)] += x * g


def env(n, a, r):
    e = np.ones(n)
    a, r = int(a * R), int(r * R)
    e[:a] = np.sin(np.linspace(0, np.pi / 2, a)) ** 2
    e[-r:] *= np.cos(np.linspace(0, np.pi / 2, r)) ** 2
    return e


def felt(m, dur=2.6, v=1.0):
    """A soft felt piano: a few partials that die at their own speed, and the knock of the hammer."""
    n = int(dur * R)
    t = np.arange(n) / R
    x = np.zeros(n)
    for k in range(1, 9):
        fk = f(m) * k * np.sqrt(1 + 0.0004 * k * k)
        if fk > 9000:
            break
        x += np.sin(2 * np.pi * fk * t + rng.random() * 6) * np.exp(-t * (1.1 + 0.75 * k) * (f(m) / 330) ** 0.4) / k ** (2.1 - 0.5 * v)
    knock = flt(rng.standard_normal(n) * np.exp(-t * 90), "lowpass", 900) * 0.10
    a = np.minimum(1, t / 0.006)
    return (x * a + knock) * v * 0.3 * env(n, 0.001, 0.2)


def marimba(m, v=1.0):
    n = int(0.9 * R)
    t = np.arange(n) / R
    return (np.sin(2 * np.pi * f(m) * t) * np.exp(-t * 7) + 0.28 * np.sin(2 * np.pi * f(m) * 3.93 * t) * np.exp(-t * 26)) * np.minimum(1, t / 0.002) * v * 0.3


def pad(notes, dur):
    n = int((dur + 1.6) * R)
    t = np.arange(n) / R
    x = np.zeros((n, 2))
    for m in notes:
        for ch in (0, 1):
            for d in (-0.06, 0.05):
                q = f(m + d + ch * 0.03)
                ph = rng.random() * 6
                for k in range(1, 7):
                    x[:, ch] += np.sin(2 * np.pi * q * k * t + ph * k) / k**1.7
    x = flt(x, "lowpass", 1500)
    return x * env(n, 0.9, 1.5)[:, None] * 0.03


def bass(m, dur):
    n = int(dur * R)
    t = np.arange(n) / R
    x = np.sin(2 * np.pi * f(m) * t) + 0.35 * np.sin(4 * np.pi * f(m) * t) + 0.1 * np.sin(6 * np.pi * f(m) * t)
    return np.tanh(x * 0.9) * env(n, 0.012, 0.12) * 0.24


def kick():
    n = int(0.34 * R)
    t = np.arange(n) / R
    return np.sin(2 * np.pi * (47 * t + 9 * (1 - np.exp(-t * 34)) / 3.4)) * np.exp(-t * 12) * 0.62


def shaker(v):
    n = int(0.09 * R)
    t = np.arange(n) / R
    return flt(rng.standard_normal(n), "highpass", 6500) * np.minimum(1, t / 0.018) * np.exp(-t * 48) * 0.06 * v


def snap():
    n = int(0.2 * R)
    t = np.arange(n) / R
    x = rng.standard_normal(n) * (np.exp(-t * 55) + 0.6 * np.exp(-np.maximum(0, t - 0.012) * 70) * (t > 0.012))
    return flt(flt(x, "highpass", 1100), "lowpass", 5200) * 0.13


# ---- the piece. D major, warm; four chords, two bars each side of the turn
CH = [([50, 57, 62, 66, 69], 38), ([47, 54, 62, 66, 69], 35), ([43, 55, 59, 62, 66], 31), ([45, 57, 61, 64, 71], 33)]
DARK = [([47, 54, 59, 62, 66], 35), ([43, 55, 59, 62, 69], 31)]
BAR = 4 * BEAT
keys, pads, low, drums, bells = bus(), bus(), bus(), bus(), bus()
bars = int(np.ceil(LEN / BAR))
sec = cues["sections"]  # name -> [first bar, last bar)
inside = lambda b, *names: any(sec[n][0] <= b < sec[n][1] for n in names)
MEL = [[(0, 78), (1.5, 76), (2.5, 74)], [(0.5, 73), (2, 74), (3, 69)], [(0, 71), (1.5, 74), (3, 76)], [(0.5, 76), (2, 73), (3, 71)]]


def score():
    for b in range(bars):
        t = b * BAR
        chord, root = (DARK[b % 2] if inside(b, "mess", "rules") else CH[b % 4])
        quiet = inside(b, "open", "end")
        if b >= bars - 2:
            if b == bars - 2:
                for i, m in enumerate([38, 50, 57, 62, 66, 69, 74]):
                    put(keys, t + i * 0.05, felt(m, 4.6, 0.8), (i - 3) / 8)
                put(pads, t, pad([50, 57, 62, 66], 3.0), g=1.1)
            continue
        put(pads, t, pad(chord[:4], BAR), g=1.25 if quiet else 0.9)
        # broken chords on the piano
        pat = [0, 2, 3, 4, 2, 3, 4, 3] if not quiet else [0, None, 2, None, 3, None, 4, None]
        for i, k in enumerate(pat):
            if k is not None:
                put(keys, t + i * BEAT / 2 + rng.uniform(0, 0.008), felt(chord[k] + (12 if not quiet and k else 0), 2.4, 0.55 + 0.25 * (i == 0) + rng.uniform(-0.06, 0.06)), (k - 2) / 5, 0.72)
        if inside(b, "build", "draft", "touch", "book", "safe", "end"):
            for q, m in MEL[b % 4]:
                put(keys, t + q * BEAT, felt(m, 2.8, 0.75), 0.2, 0.62)
        if not inside(b, "open", "mess", "end") and b >= sec["ask"][0]:
            for q, d in ((0, 1.4), (1.5, 0.45), (2.5, 1.3)):
                put(low, t + q * BEAT, bass(root, d * BEAT))
        if inside(b, "build", "ask2", "draft", "touch", "book", "safe"):
            for q in (0, 2, 2.5 if b % 2 else 2):
                put(drums, t + q * BEAT, kick(), g=0.8)
            for q in (1, 3):
                put(drums, t + q * BEAT, snap(), 0.1)
            for i in range(8):
                put(drums, t + i * BEAT / 2, shaker(1.0 if i % 2 else 0.5), -0.25 if i % 4 else 0.25)
        if inside(b, "touch", "book", "safe"):
            for i in range(8):
                put(bells, t + (i + 0.5) * BEAT / 2, marimba(chord[[1, 3, 2, 4, 3, 2, 4, 1][i]] + 12, 0.42), 0.5 * (-1) ** i)
        if inside(b, "rules"):
            for q in (0, 2):
                put(drums, t + q * BEAT, kick(), g=0.55)


other.play(sys.modules[__name__]) if other else score()

# ---- the room
ir_n = int(2.4 * R)
tt = np.arange(ir_n) / R
ir = rng.standard_normal((ir_n, 2)) * np.exp(-tt * 3.1)[:, None]
ir = flt(flt(ir, "lowpass", 4200), "highpass", 220)
ir /= np.sqrt((ir**2).sum(0))
wet = lambda x, g: x + np.stack([fftconvolve(x[:, c], ir[:, c])[:N] for c in (0, 1)], 1) * g
music = wet(keys, 0.42) + wet(pads, 0.3) + low + wet(drums, 0.05) + wet(bells, 0.4)

# ---- sounds: soft and low, each tied to something seen
fx = bus()


def whoosh(d, lo, hi, g):
    n = int(d * R)
    t = np.linspace(0, 1, n)
    x = rng.standard_normal((n, 2))
    y = np.zeros((n, 2))
    # a band that sweeps up and down again, in short overlapping pieces
    step, win = 960, 1920
    w = np.hanning(win)[:, None]
    for i in range(0, n - win, step):
        c = lo + (hi - lo) * np.sin(np.pi * (i / n)) ** 1.5
        s = butter(1, [c * 0.6, min(c * 1.7, 20000)], "band", fs=R, output="sos")
        y[i : i + win] += sosfilt(s, x[max(0, i - 500) : i + win], axis=0)[-win:] * w
    pan = np.stack([np.cos(t * np.pi / 2), np.sin(t * np.pi / 2)], 1)
    return y * pan * (np.sin(np.pi * t**0.75) ** 2)[:, None] * g


def tone(fr, d, dec, g):
    n = int(d * R)
    t = np.arange(n) / R
    return sum(np.sin(2 * np.pi * q * t) for q in fr) * np.exp(-t * dec) * np.minimum(1, t / 0.003) * g


def click():
    n = int(0.05 * R)
    t = np.arange(n) / R
    return (flt(rng.standard_normal(n), "bandpass", [1500, 5000]) * np.exp(-t * 220) * 0.5 + np.sin(2 * np.pi * 210 * t) * np.exp(-t * 110) * 0.35) * 0.5


def key():
    n = int(0.03 * R)
    t = np.arange(n) / R
    return flt(rng.standard_normal(n), "bandpass", [1800 + rng.uniform(-300, 600), 6000]) * np.exp(-t * 260) * 0.11


MAKE = {
    "gust": lambda: whoosh(1.7, 260, 2600, 0.42),
    "whoosh": lambda: whoosh(0.8, 300, 1900, 0.26),
    "click": click,
    "key": key,
    "pop": lambda: tone([f(74)], 0.16, 34, 0.13) + tone([f(50)], 0.16, 30, 0.1),
    "tick": lambda: tone([f(86)], 0.1, 55, 0.06),
    "live": lambda: np.concatenate([tone([f(74)], 0.11, 7, 0.09), tone([f(81), f(86)], 1.4, 3.6, 0.075)]),
    "thud": lambda: tone([58, 87], 0.7, 8, 0.34) + np.pad(flt(rng.standard_normal(int(0.2 * R)) * np.exp(-np.arange(int(0.2 * R)) / R * 40), "lowpass", 700) * 0.4, (0, int(0.7 * R) - int(0.2 * R))),
    "paper": lambda: flt(rng.standard_normal(int(0.16 * R)) * np.exp(-np.arange(int(0.16 * R)) / R * 30), "bandpass", [700, 5200]) * 0.09,
}


def tock(n=[0]):
    """The beat of a watch: two tiny knocks and the ring of the case, every other one lower."""
    n[0] += 1
    k = int(0.16 * R)
    t = np.arange(k) / R
    q = 0.84 if n[0] % 2 else 1.0
    hit = lambda at: flt(rng.standard_normal(k), "bandpass", [2100 * q, 6800 * q]) * np.exp(-np.maximum(0, t - at) * 420) * (t >= at)
    ring = np.sin(2 * np.pi * 3150 * q * t) * np.exp(-t * 60) * 0.10 + np.sin(2 * np.pi * 5230 * q * t) * np.exp(-t * 85) * 0.05
    return (hit(0) * 0.30 + hit(0.011) * 0.42 + ring + np.sin(2 * np.pi * 190 * q * t) * np.exp(-t * 70) * 0.16) * 0.55


MAKE["tock"] = tock
for t, name, *g in cues["fx"]:
    put(fx, t, MAKE[name](), rng.uniform(-0.25, 0.25), g[0] if g else 1)
fx = wet(fx, 0.16)
# at the start a low hum: the turning wheel, or an empty workshop
o = sec["open"][1] * BAR
n = int(o * R)
t = np.arange(n) / R
hum = flt(rng.standard_normal(n), "lowpass", 160) * (0.7 + 0.3 * np.sin(2 * np.pi * 0.62 * t)) * env(n, 1.0, 1.2) * (0.3 if other else 0.55)
put(fx, 0, hum)

# ---- the voice, and the music that makes room for it
voice = np.zeros(N)
for name, t in cues["voice"].items():
    x, sr = sf.read(os.path.join(out, name + ".wav"))
    x = np.interp(np.arange(int(len(x) * R / sr)) / R, np.arange(len(x)) / sr, x)
    voice[int(t * R) : int(t * R) + len(x)] += x[: N - int(t * R)]
voice = flt(voice, "highpass", 75)
level = np.sqrt(np.maximum(0, flt(voice**2, "lowpass", 3, 1)))
duck = 1 - 0.52 * np.clip(level / 0.05, 0, 1)
v = np.tanh(voice * 1.5) / 1.5
vv = np.stack([v, v], 1)
fade = np.ones(N)
fade[-int(1.2 * R) :] = np.linspace(1, 0, int(1.2 * R)) ** 1.5
rms = lambda x: np.sqrt((x[np.abs(x).sum(1) > 0.02] ** 2).mean())
music *= 0.075 / rms(music)
vv *= 0.13 / rms(vv)
for name, m in (("mix", vv + music * duck[:, None] * fade[:, None] + fx * 0.8), ("mix-no-voice", (music * 1.25 + fx * 0.8) * fade[:, None])):
    m = np.tanh(m * 1.15) / 1.15
    sf.write(os.path.join(out, name + ".wav"), m.astype(np.float32), R)
    print(name, "peak", round(float(np.abs(m).max()), 3))
