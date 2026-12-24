"""The score of "Bring the website you have": a music box over a watch that starts to run.
120 beats a minute, two for every tick; a bar is 2 s."""
import numpy as np

BEAT = 0.5
BAR = 4 * BEAT
# G major, with E minor for the years when nothing moved
MINOR = [([52, 59, 64, 67, 71], 40), ([48, 55, 60, 64, 67], 36)]
MAJOR = [
    ([55, 59, 62, 67, 74], 31),
    ([54, 57, 62, 66, 74], 38),
    ([52, 59, 64, 67, 71], 40),
    ([48, 55, 60, 64, 74], 36),
]
TUNE = [
    [(0, 83), (1.5, 81), (2, 79)],
    [(0, 78), (1, 81), (2.5, 74)],
    [(0, 76), (1.5, 79), (2, 83)],
    [(0.5, 84), (2, 83), (3, 79)],
]


def play(m):
    R, put, inside, rng = m.R, m.put, m.inside, m.rng
    end = m.sec["end"][0]

    def box(note, v=1.0):
        """A tooth of a music box: a clear tone, a bright upper one, and the pluck."""
        n = int(2.0 * R)
        t = np.arange(n) / R
        f = m.f(note)
        x = np.sin(2 * np.pi * f * t) * np.exp(-t * 3.0)
        x += 0.35 * np.sin(2 * np.pi * f * 2.0 * t) * np.exp(-t * 5) + 0.16 * np.sin(2 * np.pi * f * 5.42 * t) * np.exp(-t * 16)
        return x * np.minimum(1, t / 0.0015) * m.env(n, 0.001, 0.3) * v * 0.2

    def tick(v):
        n = int(0.05 * R)
        t = np.arange(n) / R
        return m.flt(rng.standard_normal(n), "bandpass", [3200, 8200]) * np.exp(-t * 190) * 0.14 * v

    for b in range(m.bars):
        t = b * BAR
        human = lambda: rng.uniform(0, 0.006)
        if b >= m.bars - 3:
            if b == m.bars - 3:
                for i, k in enumerate([43, 50, 55, 59, 62, 67, 71, 74]):
                    put(m.keys, t + i * 0.06, m.felt(k, 5.0, 0.8), (i - 4) / 9)
                for i, k in enumerate([79, 83, 86, 91]):
                    put(m.bells, t + 0.5 + i * 0.25, box(k, 0.6), 0.3)
                put(m.pads, t, m.pad([50, 55, 59, 62], 4.2), g=1.1)
            continue
        old = inside(b, "open", "old")
        chord, root = (MINOR[(b // 2) % 2] if old else MAJOR[(b + (b >= end)) % 4])
        late = b >= end
        # the first note after "winding" waits for the watch alone
        if late and b < end + 2:
            put(m.pads, t, m.pad(chord[:3], BAR), g=0.55)
            continue
        put(m.pads, t, m.pad(chord[:4], BAR), g=1.2 if old or late else 0.8)
        if old:
            for q, k in ((0, 0), (1, 2), (2, 3), (3, 2 if b % 2 else 4)):
                if not (b == 0 and q == 0):
                    put(m.keys, t + q * BEAT + human(), m.felt(chord[k], 3.4, 0.5 if q else 0.62), (k - 2) / 5, 0.9)
            continue
        # the clockwork: eighths on the music box, turning over the chord
        turn = [1, 3, 2, 4, 3, 2, 4, 3]
        for i in range(8):
            v = (0.62 if i % 4 == 0 else 0.42) * (0.75 if inside(b, "name", "paste") else 1)
            put(m.bells, t + i * BEAT / 2 + human(), box(chord[turn[(i + b) % 8]] + 12, v), 0.45 * (-1) ** i)
        put(m.keys, t, m.felt(root + 12, 3.0, 0.6), -0.2, 0.8)
        if inside(b, "copy", "look", "quote", "end"):
            for q, k in TUNE[(b + late) % 4]:
                put(m.keys, t + q * BEAT + human(), m.felt(k, 2.8, 0.78), 0.2, 0.66)
        if not inside(b, "name"):
            for q, d in ((0, 0.9), (1.5, 0.4), (2, 0.9), (3.5, 0.4)):
                put(m.low, t + q * BEAT, m.bass(root, d * BEAT), g=0.85)
        if inside(b, "copy", "look", "fact", "quote") or late:
            for q in (0, 2):
                put(m.drums, t + q * BEAT, m.kick(), g=0.62)
        if inside(b, "copy", "look", "fact", "quote"):
            put(m.drums, t + 1 * BEAT, m.snap(), 0.12, 0.8)
            put(m.drums, t + 3 * BEAT, m.snap(), 0.12, 0.8)
        if not late:  # at the end the real watch ticks
            for i in range(4 if inside(b, "name", "paste", "same") else 8):
                step = BEAT if inside(b, "name", "paste", "same") else BEAT / 2
                put(m.drums, t + i * step, tick(1.0 if i % 2 == 0 else 0.55), 0.3 * (-1) ** i)
