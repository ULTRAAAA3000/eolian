"""The score of "The light stays on": a slow piano over the sea, with a low horn when the lens flashes.
96 beats a minute; a bar is 2.5 s, the lens flashes every two bars."""
import numpy as np

BEAT = 0.625
BAR = 4 * BEAT
# D major; the night leans on B minor
DAY = [
    ([50, 57, 62, 66, 69], 38),
    ([55, 59, 62, 66, 71], 43),
    ([47, 54, 59, 62, 66], 35),
    ([45, 52, 57, 61, 64], 33),
]
DARK = [([47, 54, 59, 62, 66], 35), ([55, 59, 62, 66, 69], 43)]
TUNE = [
    [(0, 78), (1.5, 81), (2, 85)],
    [(0, 83), (2.5, 78)],
    [(0, 74), (1.5, 78), (2, 81)],
    [(0.5, 83), (2, 81), (3, 76)],
]


def play(m):
    R, put, inside, rng = m.R, m.put, m.inside, m.rng
    end = m.sec["end"][0]
    total = m.bars * BAR

    # the sea: two layers of soft noise that breathe out of step, quieter under the screens
    n = int((total + 1) * R)
    t = np.arange(n) / R
    near = np.interp(t, [0, 2, 12, 14, 39, 41, 47, 50, 74, 76, 80, 88, 96, 98, total], [0, 1, 1, 0.25, 0.25, 1, 1, 0.42, 0.42, 0.9, 0.35, 0.3, 0.3, 1, 1])
    for hz, slow, pan in (([180, 900], 7.3, -0.35), ([260, 1500], 9.1, 0.35)):
        x = m.flt(rng.standard_normal(n), "bandpass", hz)
        swell = 0.45 + 0.55 * np.sin(np.pi * t / slow) ** 2
        put(m.pads, 0, x * swell * near * 0.075, pan)

    def horn(note, dur, v):
        """Far away over the water: a low reed with a slow start."""
        k = int(dur * R)
        u = np.arange(k) / R
        f = m.f(note) * (1 + 0.0012 * np.sin(2 * np.pi * 4.6 * u))
        ph = 2 * np.pi * np.cumsum(f) / R
        x = sum(np.sin(ph * h) / h**1.5 for h in range(1, 7))
        return m.flt(x, "lowpass", 620) * m.env(k, 0.45, 0.9) * v * 0.15

    def star(note, v):
        k = int(2.6 * R)
        u = np.arange(k) / R
        f = m.f(note)
        x = np.sin(2 * np.pi * f * u) * np.exp(-u * 2.2) + 0.25 * np.sin(2 * np.pi * f * 3.01 * u) * np.exp(-u * 7)
        return x * m.env(k, 0.002, 0.4) * v * 0.16

    for b in range(m.bars):
        at = b * BAR
        late = lambda: rng.uniform(0, 0.007)
        # a flash of the lens: the horn swells through it
        if b % 2 == 0 and (inside(b, "open", "sleep") or b >= end):
            put(m.pads, at + BAR - 0.7, horn(38 if not inside(b, "sleep") else 35, 2.6, 0.9), -0.1)
            put(m.bells, at + BAR, star(86, 0.55), 0.35)
            put(m.bells, at + BAR + 0.16, star(90, 0.35), -0.35)
        if b >= m.bars - 2:
            if b == m.bars - 2:
                for i, k in enumerate([38, 45, 50, 57, 62, 66, 69, 74]):
                    put(m.keys, at + i * 0.07, m.felt(k, 5.0, 0.72), (i - 4) / 9)
                put(m.pads, at, m.pad([50, 57, 62, 66], 4.6), g=1.1)
            continue
        night = inside(b, "open", "sleep", "guest", "seat")
        booked = b >= m.sec["guest"][0] + 6 and inside(b, "guest", "seat")
        chord, root = DARK[(b // 2) % 2] if night and not booked else DAY[b % 4]
        if b == 0:
            put(m.pads, at + 0.6, m.pad(chord[:3], BAR), g=0.7)
            continue
        put(m.pads, at, m.pad(chord[:4], BAR), g=1.15 if night or b >= end else 0.8)
        # the piano turns like the lens: up and round
        if night or b >= end:
            for q, k in ((0, 0), (0.5, 2), (1, 3), (1.5, 4), (2.5, 3), (3, 2)):
                put(m.keys, at + q * BEAT + late(), m.felt(chord[k], 3.2, 0.62 if q == 0 else 0.44), (k - 2) / 5, 0.85)
        else:
            turn = [0, 2, 3, 4, 3, 2, 4, 3]
            for i in range(8):
                put(m.keys, at + i * BEAT / 2 + late(), m.felt(chord[turn[i]] + (12 if i % 2 else 0), 2.2, 0.55 if i % 4 == 0 else 0.4), (turn[i] - 2) / 5, 0.75)
        if inside(b, "agent", "lang", "morning", "storm") or booked:
            for q, k in TUNE[b % 4]:
                put(m.bells, at + q * BEAT + late(), star(k, 0.8), 0.2)
                put(m.keys, at + q * BEAT + late(), m.felt(k, 2.6, 0.55), 0.15, 0.5)
        if not inside(b, "open", "name", "sleep"):
            for q, d in ((0, 1.4), (2.5, 0.9)):
                put(m.low, at + q * BEAT, m.bass(root, d * BEAT), g=0.8)
        if inside(b, "agent", "lang", "guest", "seat", "morning", "storm"):
            quiet = 0.55 if inside(b, "guest", "seat") else 0.8
            for q in (0, 2):
                put(m.drums, at + q * BEAT, m.kick(), g=0.6 * quiet)
            for i in range(8):
                put(m.drums, at + i * BEAT / 2 + late(), m.shaker(0.8 if i % 2 else 0.4), 0.25 * (-1) ** i, quiet)
            if not inside(b, "guest"):
                for q in (1, 3):
                    put(m.drums, at + q * BEAT, m.snap(), 0.12, 0.6)
