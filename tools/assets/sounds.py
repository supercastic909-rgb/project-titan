"""Synthesises every sound in the game. No samples, no recordings, nothing licensed.

Three ideas do most of the work:
  blast()  a Friedlander pressure wave plus octave-band noise where every band has its own decay: how a muzzle blast behaves
  modes()  decaying partials of struck metal, the way a bolt, a casing or a grate rings
  grit()   filtered friction noise for slides, cloth, gravel and gas
Output: public/assets/audio/pack.json  { name: { d: base64 mp3, g: gain, l: loop length } }
Usage: python3 tools/assets/sounds.py [name-prefix,...]   (--sheet writes spectrograms to build/audio)
"""

import base64, json, os, subprocess, sys, zlib
from concurrent.futures import ThreadPoolExecutor
import numpy as np
from scipy.signal import butter, sosfilt, sosfiltfilt, fftconvolve

SR = 44100
OUT, TMP = "public/assets/audio", "build/audio"
os.makedirs(OUT, exist_ok=True)
os.makedirs(TMP, exist_ok=True)
R = np.random.default_rng(1)


def seed(s):
    global R
    R = np.random.default_rng(zlib.crc32(str(s).encode()))


def N(d):
    return int(d * SR)


def T(n):
    return np.arange(n) / SR


def white(n):
    return R.standard_normal(n)


def filt(x, lo=None, hi=None, order=2):
    if lo and hi:
        s = butter(order, [lo, min(hi, SR * 0.49)], "band", fs=SR, output="sos")
    elif lo:
        s = butter(order, lo, "high", fs=SR, output="sos")
    else:
        s = butter(order, min(hi, SR * 0.49), "low", fs=SR, output="sos")
    return sosfilt(s, x)


def unit(x):
    return x / (np.max(np.abs(x)) + 1e-9)


def sat(x, k):
    return np.tanh(x * k) / np.tanh(k)


def put(buf, x, at=0.0, g=1.0):
    i = max(0, N(at))
    n = min(len(x), len(buf) - i)
    if n > 0:
        buf[i : i + n] += x[:n] * g
    return buf


def fade(x, a=0.0, b=0.01):
    x = x.copy()
    n = N(a)
    m = min(len(x), N(b))
    if n:
        x[:n] *= np.linspace(0, 1, n)
    if m:
        x[-m:] *= np.linspace(1, 0, m) ** 1.5
    return x


def decay(n, tau, attack=0.0004):
    t = T(n)
    return np.exp(-t / tau) * np.minimum(1, t / attack + 0.05)


OCT = [45, 90, 180, 355, 710, 1400, 2800, 5600, 11200]


def bands(d, amp, tau, attack=0.0005, rise=None):
    """Noise split into nine octaves, each with its own level (dB) and decay (s)."""
    n = N(d)
    X = np.fft.rfft(white(n * 2))
    f = np.fft.rfftfreq(n * 2, 1 / SR)
    y = np.zeros(n)
    t = T(n)
    for c, a, k in zip(OCT, amp, tau):
        if a <= -60:
            continue
        w = np.exp(-0.5 * (np.log2(np.maximum(f, 1) / c) / 0.42) ** 2)
        s = np.fft.irfft(X * w)[:n]
        s /= np.std(s) + 1e-9
        y += s * 10 ** (a / 20) * np.exp(-t / k) * np.minimum(1, t / (attack if rise is None else rise) + 0.02)
    return y


def friedlander(d, td, b=1.1):
    t = T(N(d))
    return (1 - t / td) * np.exp(-b * t / td)


def drop(d, f0, f1, k, tau):
    t = T(N(d))
    f = f1 + (f0 - f1) * np.exp(-t / k)
    return np.sin(2 * np.pi * np.cumsum(f) / SR) * decay(N(d), tau, 0.0012)


def modes(d, f, tau, amp=None, spread=0.012):
    n = N(d)
    t = T(n)
    y = np.zeros(n)
    for i, q in enumerate(f):
        if q > SR * 0.46:
            continue
        k = tau[i] if hasattr(tau, "__len__") else tau * (f[0] / q) ** 0.55
        a = amp[i] if amp is not None else (1 / (1 + i * 0.45))
        y += a * np.sin(2 * np.pi * q * (1 + R.uniform(-spread, spread)) * t + R.uniform(0, 6.28)) * np.exp(-t / k)
    return y * np.minimum(1, t / 0.0003 + 0.1)


STEEL = np.array([1, 1.58, 2.24, 2.92, 3.76, 4.7, 5.9])


def clack(f=1900, size=1.0, d=0.11, dull=0.0):
    """Two hard parts meeting: a click, a damped metallic colour and the weight behind it."""
    n = N(d)
    y = put(np.zeros(n), filt(white(N(0.004)), 1500) * decay(N(0.004), 0.0009), 0, 0.55 / 3)
    y += modes(d, STEEL * f, 0.013 * (1 + size * 0.4)) * 0.34 * (1 - dull)
    y += drop(d, 260 / size**0.4, 120 / size**0.5, 0.008, 0.016 * size) * 0.55 * size**0.3
    y += filt(white(n), 500, 5200) * decay(n, 0.007 * size) * 0.16
    return y


def thud(f=130, d=0.12, tau=0.028, noise=0.22):
    n = N(d)
    return drop(d, f * 1.7, f, 0.010, tau) + filt(white(n), 90, 900) * decay(n, tau * 0.5) * noise


def grit(d, lo, hi, a=0.3, chatter=0.0, shape=1.0):
    n = N(d)
    t = np.linspace(0, 1, n)
    e = np.minimum(1, t / a) * np.minimum(1, (1 - t) / (1 - a + 1e-6)) ** shape
    x = filt(white(n), lo, hi)
    x /= np.std(x) + 1e-9
    m = 1 + (0 if not chatter else chatter * np.repeat(R.uniform(-1, 1, n // 90 + 1), 90)[:n])
    return x * e * m * 0.3


def hiss(d, f0, f1, tau=0.3, q=0.6):  # swept air
    n = N(d)
    t = T(n)
    x = white(n)
    y = np.zeros(n)
    B = 256
    ph = 0
    lo = hi = 0.0
    fc = f0 * (f1 / f0) ** (t / d)
    # one-pole pair, vectorised in blocks
    out = np.zeros(n)
    for i in range(0, n, B):
        c = fc[i]
        s = butter(2, [max(30, c * (1 - q * 0.6)), min(SR * 0.48, c * (1 + q))], "band", fs=SR, output="sos")
        a, b = max(0, i - 800), min(n, i + B)
        out[i:b] = sosfilt(s, x[a:b])[i - a :]
    return out / (np.std(out) + 1e-9) * 0.3


# ---- Weapons -------------------------------------------------------------------------------------------------------
GUN = {
    # crack td (ms) and level | body sweep | octave levels dB | octave decays s | drive | action delay, pitch, weight | metal ring f, tau, level | length
    "rivet": dict(
        air=0.35,
        td=0.34,
        crack=1.0,
        body=(210, 92, 0.012, 0.030, 0.85),
        amp=[-30, -14, -6, -3, -2, -1, -1, -4, -10],
        tau=[0.05, 0.05, 0.045, 0.038, 0.032, 0.026, 0.020, 0.013, 0.008],
        drive=2.3,
        act=(0.030, 2500, 0.55, 0.26),
        ring=(1870, 0.050, 0.035),
        d=0.34,
        tail="S",
    ),
    "anvil": dict(
        air=1.05,
        td=0.75,
        crack=1.0,
        body=(165, 58, 0.020, 0.075, 1.25),
        amp=[-12, -4, -1, 0, -1, -2, -4, -8, -14],
        tau=[0.10, 0.10, 0.085, 0.070, 0.055, 0.042, 0.030, 0.018, 0.010],
        drive=3.0,
        act=None,
        ring=(620, 0.24, 0.060),
        d=0.55,
        tail="L",
    ),
    "sinter": dict(
        air=0.35,
        td=0.28,
        crack=0.85,
        body=(230, 108, 0.010, 0.022, 0.70),
        amp=[-36, -18, -8, -4, -1, 0, -1, -5, -12],
        tau=[0.03, 0.035, 0.032, 0.028, 0.024, 0.021, 0.016, 0.010, 0.006],
        drive=2.2,
        act=(0.021, 2950, 0.5, 0.34),
        ring=(2400, 0.035, 0.030),
        d=0.26,
        tail="S",
    ),
    "slag": dict(
        air=0.85,
        td=1.0,
        crack=0.80,
        body=(135, 46, 0.026, 0.095, 1.35),
        amp=[-8, -2, 0, 0, 0, -1, -3, -6, -11],
        tau=[0.12, 0.12, 0.11, 0.095, 0.078, 0.060, 0.042, 0.024, 0.012],
        drive=3.4,
        act=None,
        ring=(390, 0.10, 0.030),
        d=0.62,
        tail="L",
    ),
    "temper": dict(
        air=0.7,
        td=0.46,
        crack=1.15,
        body=(190, 66, 0.015, 0.046, 1.10),
        amp=[-18, -7, -2, -1, -1, 0, -1, -4, -9],
        tau=[0.075, 0.075, 0.066, 0.055, 0.045, 0.037, 0.028, 0.017, 0.009],
        drive=2.9,
        act=(0.034, 2150, 0.8, 0.24),
        ring=(1240, 0.085, 0.038),
        d=0.42,
        tail="M",
    ),
    "ingot": dict(
        air=0.9,
        td=0.60,
        crack=1.0,
        body=(170, 60, 0.018, 0.056, 1.2),
        amp=[-14, -5, -1, 0, -1, -1, -3, -6, -12],
        tau=[0.085, 0.085, 0.075, 0.062, 0.050, 0.038, 0.027, 0.016, 0.009],
        drive=3.0,
        act=(0.040, 1500, 1.25, 0.30),
        ring=(830, 0.090, 0.046),
        d=0.44,
        tail="M",
    ),
    "awl": dict(
        air=1.15,
        td=0.62,
        crack=1.35,
        body=(150, 42, 0.024, 0.110, 1.35),
        amp=[-8, -2, 0, -1, -1, 0, 0, -3, -7],
        tau=[0.16, 0.15, 0.13, 0.11, 0.088, 0.070, 0.052, 0.032, 0.016],
        drive=3.6,
        act=None,
        ring=(960, 0.20, 0.050),
        d=0.80,
        tail="L",
    ),
}


def shot(k, v):
    g = GUN[k]
    seed(f"{k}{v}")
    d = g["d"]
    n = N(d)
    det = 1 + (v - 1) * 0.018
    y = np.zeros(n)
    y += friedlander(d, g["td"] / 1000 * det) * g["crack"] * 1.5
    y -= friedlander(d, g["td"] / 1000 * 7) * 0.45  # blast, then the slower gas behind it
    f0, f1, k1, tau, a = g["body"]
    y += drop(d, f0 * det, f1 * det, k1, tau) * a
    y += bands(d, g["amp"], g["tau"]) * 0.42
    y = sat(y, g["drive"] * 0.55)
    y = filt(y, 28)
    y = filt(y, None, 16000) + g["air"] * filt(
        np.sign(y) * np.abs(y) ** 0.8, 1900, 9000
    )  # presence after saturation keeps the crack on small speakers
    e = np.zeros(n)
    [put(e, y * (1 if i % 2 else -1), t, a) for i, (t, a) in enumerate([(0.0113, 0.16), (0.0191, 0.12), (0.0307, 0.09)])]
    y = y + filt(e, None, 3800)
    if g["act"]:
        t, f, w, a = g["act"]
        put(y, clack(f * det, w, 0.10), t, a)
        put(y, clack(f * det * 1.28, w * 0.7, 0.08), t + 0.024 + 0.010 * w, a * 0.75)
    f, tau, a = g["ring"]
    y += modes(d, STEEL[:5] * f * det, tau) * a * np.minimum(1, T(n) / 0.012)
    return fade(unit(sat(y * 0.92, 1.15)), 0, d * 0.35)


def tail(size, inside, ch):
    seed(f"tail{size}{inside}{ch}")
    k = {"S": 0.72, "M": 1.0, "L": 1.4}[size]
    d = (0.75 if inside else 1.9) * (0.75 + 0.25 * k)
    lo = {"S": -16, "M": -8, "L": -3}[size]
    if inside:
        y = bands(
            d,
            [lo - 8, lo, -3, 0, 0, -2, -6, -13, -24],
            np.array([0.15, 0.15, 0.15, 0.14, 0.125, 0.105, 0.08, 0.05, 0.025]) * k,
            rise=0.006,
        )
    else:
        y = (
            bands(
                d,
                [lo - 6, lo, -2, 0, -2, -6, -12, -21, -34],
                np.array([0.42, 0.42, 0.38, 0.32, 0.26, 0.20, 0.14, 0.08, 0.04]) * k,
                rise=0.030,
            )
            * 0.8
        )  # the drydock walls answer in slaps
        for i in range(5):
            t = 0.070 + i * 0.083 + R.uniform(0, 0.05)
            put(
                y,
                bands(
                    0.25,
                    [lo, lo + 4, 0, 0, -2, -5, -11, -20, -34],
                    np.array([0.05, 0.05, 0.05, 0.045, 0.04, 0.03, 0.02, 0.012, 0.008]) * 1.2,
                    rise=0.004,
                ),
                t,
                (0.9, 0.66, 0.5, 0.36, 0.24)[i] * R.uniform(0.7, 1.1),
            )
    return fade(y, 0.002, d * 0.5)


def far(k):
    g = GUN[k]
    seed("far" + k)
    big = {"S": 0.7, "M": 1.0, "L": 1.35}[g["tail"]]
    d = 1.15 * big
    y = np.zeros(N(d))
    near = filt(np.pad(shot(k, 1), (0, N(d))), None, 1500, 2)[: N(d)]
    y += near * 0.9
    y += (
        bands(
            d,
            [-14, -5, 0, 0, -4, -10, -18, -30, -60],
            np.array([0.24, 0.24, 0.21, 0.17, 0.12, 0.08, 0.05, 0.03, 0.02]) * big,
            rise=0.010,
        )
        * 0.30
    )
    for i in range(4):
        put(y, filt(near, None, 900 - i * 120), 0.11 + i * 0.105 + R.uniform(0, 0.03), 0.42 * 0.62**i)
    return fade(unit(sat(y, 1.3)), 0.0015, d * 0.5)


# ---- Handling: every cue the animations call for -------------------------------------------------------------------
def seq(d, *ev):
    y = np.zeros(N(d))
    [put(y, x, t, g) for t, g, x in ev]
    return fade(y, 0, min(0.05, d * 0.3))


HAND = {
    "magOut": lambda: seq(
        0.30,
        (0, 0.8, clack(2700, 0.5, 0.06)),
        (0.022, 0.55, grit(0.13, 1500, 6500, 0.2, 0.5)),
        (0.120, 0.5, clack(1300, 0.8, 0.09, 0.3)),
        (0.10, 0.35, grit(0.16, 300, 1800, 0.3)),
    ),
    "magIn": lambda: seq(
        0.34,
        (0, 0.5, grit(0.075, 1300, 6000, 0.8, 0.5)),
        (0.070, 1.15, clack(1150, 1.5, 0.13, 0.1)),
        (0.074, 0.9, thud(150, 0.12, 0.026)),
        (0.118, 0.55, clack(3100, 0.4, 0.06)),
    ),
    "magOutS": lambda: seq(
        0.22,
        (0, 0.7, clack(3300, 0.4, 0.05)),
        (0.016, 0.5, grit(0.09, 2000, 7500, 0.2, 0.5)),
        (0.082, 0.4, clack(1900, 0.5, 0.07, 0.3)),
    ),
    "magInS": lambda: seq(
        0.26,
        (0, 0.45, grit(0.050, 1800, 7000, 0.8, 0.5)),
        (0.047, 1.1, clack(1700, 1.0, 0.10, 0.1)),
        (0.050, 0.7, thud(210, 0.09, 0.018)),
        (0.080, 0.4, clack(3900, 0.35, 0.05)),
    ),
    "bolt": lambda: seq(
        0.36,
        (0, 0.55, grit(0.085, 1000, 5000, 0.7, 0.6)),
        (0.082, 0.95, clack(1500, 1.1, 0.11)),
        (0.165, 0.5, grit(0.035, 1600, 6500, 0.6, 0.4)),
        (0.196, 1.25, clack(1150, 1.6, 0.15)),
        (0.198, 0.7, thud(170, 0.10, 0.022)),
    ),
    "boltS": lambda: seq(
        0.24,
        (0, 0.6, clack(2300, 0.7, 0.08)),
        (0.052, 0.4, grit(0.05, 1500, 6000, 0.6, 0.4)),
        (0.094, 0.9, clack(1700, 1.0, 0.11)),
    ),
    "slide": lambda: seq(
        0.22,
        (0, 0.5, clack(2900, 0.5, 0.06)),
        (0.018, 0.45, grit(0.040, 1800, 7000, 0.6, 0.4)),
        (0.056, 1.15, clack(1900, 1.0, 0.12)),
    ),
    "slideS": lambda: seq(
        0.26,
        (0, 0.4, grit(0.060, 1700, 6500, 0.7, 0.5)),
        (0.056, 0.75, clack(2500, 0.7, 0.08)),
        (0.110, 0.4, grit(0.030, 2000, 7000, 0.6)),
        (0.136, 1.0, clack(1950, 0.9, 0.11)),
    ),
    "cylOut": lambda: seq(
        0.24,
        (0, 0.7, clack(2500, 0.6, 0.07)),
        (0.030, 0.3, grit(0.09, 2200, 8000, 0.3)),
        (0.100, 0.8, clack(1450, 1.0, 0.10)),
        (0.10, 0.16, modes(0.13, STEEL * 1050, 0.045)),
    ),
    "shellsOut": lambda: seq(
        0.62,
        (0, 0.7, clack(2000, 0.6, 0.07)),
        *[
            (0.05 + i * 0.038 + R.uniform(0, 0.02), R.uniform(0.3, 0.55), modes(0.30, STEEL[:5] * R.uniform(2900, 4300), 0.055))
            for i in range(6)
        ],
    ),
    "cylIn": lambda: seq(
        0.30,
        *[(i * 0.017, 0.4, clack(R.uniform(2300, 3300), 0.4, 0.05)) for i in range(5)],
        (0.10, 0.9, clack(1500, 1.0, 0.11)),
        (0.102, 0.5, thud(200, 0.09, 0.018)),
    ),
    "cylShut": lambda: seq(
        0.26,
        (0, 0.35, grit(0.045, 2000, 8000, 0.7)),
        (0.042, 1.2, clack(1250, 1.4, 0.14)),
        (0.042, 0.25, modes(0.20, STEEL * 910, 0.070)),
        (0.10, 0.4, clack(3600, 0.3, 0.05)),
    ),
    "shellIn": lambda: seq(
        0.24,
        (0, 0.5, grit(0.050, 900, 4200, 0.7, 0.4)),
        (0.045, 1.0, clack(1350, 0.9, 0.10, 0.35)),
        (0.048, 0.5, thud(230, 0.08, 0.016)),
        (0.090, 0.5, clack(2700, 0.5, 0.06)),
    ),
    "pump": lambda: seq(
        0.42,
        (0, 0.8, grit(0.075, 700, 4200, 0.75, 0.5)),
        (0.070, 1.15, clack(1050, 1.7, 0.14)),
        (0.072, 0.7, thud(140, 0.10, 0.024)),
        (0.165, 0.8, grit(0.070, 800, 4800, 0.75, 0.5)),
        (0.232, 1.3, clack(1250, 1.8, 0.16)),
        (0.234, 0.8, thud(155, 0.11, 0.024)),
    ),
    "cover": lambda: seq(
        0.32, (0, 0.8, clack(2100, 0.8, 0.08)), (0.03, 0.4, grit(0.12, 900, 4600, 0.4, 0.6)), (0.150, 0.9, clack(980, 1.4, 0.14))
    ),
    "boxOut": lambda: seq(
        0.36,
        (0, 0.7, clack(1500, 1.0, 0.10)),
        (0.04, 0.6, grit(0.16, 500, 3600, 0.3, 0.6)),
        (0.17, 0.5, clack(850, 1.4, 0.14, 0.3)),
        *[(0.06 + i * 0.024, 0.16, clack(R.uniform(2600, 3800), 0.3, 0.04)) for i in range(5)],
    ),
    "boxIn": lambda: seq(
        0.44,
        (0, 0.5, grit(0.09, 600, 4000, 0.8, 0.6)),
        (0.085, 1.2, clack(780, 2.0, 0.18, 0.2)),
        (0.088, 1.0, thud(115, 0.15, 0.036)),
        *[(0.16 + i * 0.021, 0.22, clack(R.uniform(2400, 3900), 0.3, 0.04)) for i in range(7)],
    ),
    "coverShut": lambda: seq(
        0.28,
        (0, 0.3, grit(0.05, 900, 4600, 0.8)),
        (0.045, 1.3, clack(900, 1.9, 0.17)),
        (0.047, 0.9, thud(150, 0.11, 0.026)),
        (0.105, 0.5, clack(2500, 0.5, 0.06)),
    ),
    "boltUp": lambda: seq(
        0.36,
        (0, 0.75, clack(2400, 0.7, 0.08)),
        (0.060, 0.7, grit(0.120, 1000, 5200, 0.7, 0.5)),
        (0.172, 1.05, clack(1350, 1.2, 0.13)),
    ),
    "boltDown": lambda: seq(
        0.32,
        (0, 0.7, grit(0.095, 1100, 5600, 0.6, 0.5)),
        (0.090, 1.1, clack(1200, 1.4, 0.14)),
        (0.150, 0.85, clack(2300, 0.7, 0.08)),
    ),
    "cloth": lambda: seq(
        0.26,
        (0, 0.55, grit(0.20, 500, 3800, 0.35, 0.35)),
        (0.05, 0.35, grit(0.16, 2500, 8000, 0.3, 0.4)),
        (0.10, 0.25, clack(1700, 0.5, 0.06, 0.4)),
    ),
    "blade": lambda: seq(
        0.50,
        (0, 0.45, grit(0.12, 2600, 9500, 0.6, 0.2)),
        (0.075, 0.30, modes(0.40, [2350, 3890, 5210, 7480], 0.11)),
        (0.076, 0.5, clack(3100, 0.4, 0.05)),
    ),
    "dry": lambda: seq(0.10, (0, 1.0, clack(2900, 0.5, 0.07)), (0.002, 0.3, thud(260, 0.05, 0.010))),
}


# ---- Feet ----------------------------------------------------------------------------------------------------------
def step(mat, v, heavy=1.0):
    seed(f"step{mat}{v}{heavy}")
    d = 0.34
    y = np.zeros(N(d))
    toe = R.uniform(0.052, 0.074)
    u = lambda a, b: R.uniform(a, b)

    def foot(at, g):
        if mat == "concrete":
            put(y, thud(u(92, 108), 0.14, 0.020, 0.5), at, 0.95 * g)
            put(y, filt(white(N(0.05)), 900, 5200) * decay(N(0.05), 0.008), at, 0.19 * g)
            put(y, grit(0.07, 2200, 8500, 0.15, 0.8), at + 0.006, 0.28 * g)
        elif mat == "metal":
            put(y, thud(u(110, 130), 0.13, 0.022, 0.3), at, 0.75 * g)
            put(y, modes(0.24, np.array([1, 1.52, 2.31, 3.12, 4.4, 6.1]) * u(305, 365), 0.060), at, 0.24 * g)
            put(y, clack(u(1500, 1900), 0.7, 0.08), at, 0.32 * g)
        elif mat == "grate":
            put(y, thud(u(125, 150), 0.11, 0.016, 0.3), at, 0.55 * g)
            put(y, modes(0.28, np.array([1, 1.33, 1.91, 2.72, 3.6, 5.1, 7.2]) * u(560, 690), 0.075), at, 0.24 * g)
            put(y, clack(u(2300, 2900), 0.5, 0.07), at, 0.45 * g)
            put(y, clack(u(2600, 3300), 0.4, 0.06), at + 0.017, 0.30 * g)
        elif mat == "gravel":
            put(y, thud(u(85, 100), 0.11, 0.018, 0.5), at, 0.50 * g)
            [
                put(
                    y,
                    filt(white(N(0.006)), u(900, 2500), u(4500, 9500)) * decay(N(0.006), 0.0012),
                    at + abs(R.normal(0, 0.038)),
                    u(0.10, 0.42) * g,
                )
                for _ in range(34)
            ]
            put(y, grit(0.13, 1200, 7500, 0.25, 0.9), at, 0.42 * g)
        elif mat == "wood":
            put(y, thud(u(128, 150), 0.16, 0.032, 0.35), at, 1.0 * g)
            put(y, modes(0.12, np.array([1, 1.9, 2.8, 4.1]) * u(270, 320), 0.020), at, 0.34 * g)
            put(y, filt(white(N(0.04)), 700, 3600) * decay(N(0.04), 0.007), at, 0.16 * g)
        elif mat == "enamel":
            put(y, thud(u(118, 138), 0.13, 0.018, 0.3), at, 0.75 * g)
            put(y, modes(0.14, np.array([1, 1.71, 2.62, 3.7]) * u(880, 1060), 0.018), at, 0.26 * g)
            put(y, clack(u(2400, 2900), 0.5, 0.06, 0.3), at, 0.30 * g)
        else:
            put(y, thud(u(95, 112), 0.12, 0.020, 0.4), at, 0.80 * g)
            put(y, grit(0.06, 500, 2600, 0.2, 0.4), at, 0.30 * g)

    foot(0, 1.0)
    foot(toe, 0.55 * heavy)
    if heavy > 1:
        put(y, thud(62, 0.2, 0.05, 0.4), 0, 0.9)
        put(y, grit(0.16, 500, 3500, 0.3, 0.4), 0.02, 0.3)
    put(y, grit(0.15, 1500, 6000, 0.4, 0.5), 0.01, 0.07)
    return fade(sat(y, 1.1), 0, 0.08)


# ---- Bullets meeting things ----------------------------------------------------------------------------------------
def impact(mat, v):
    seed(f"imp{mat}{v}")
    d = 0.42
    y = np.zeros(N(d))
    u = lambda a, b: R.uniform(a, b)
    put(y, filt(white(N(0.02)), 1200) * decay(N(0.02), 0.0022), 0, 0.5)
    if mat == "concrete":
        put(y, thud(u(190, 260), 0.10, 0.014, 0.6), 0, 0.7)
        put(y, grit(0.20, 1400, 8000, 0.04, 0.9, 3), 0.004, 0.7)
        [put(y, clack(u(2600, 4400), 0.3, 0.04, 0.6), u(0.05, 0.26), u(0.05, 0.16)) for _ in range(6)]
    elif mat == "metal":
        put(y, modes(0.40, np.array([1, 1.47, 2.09, 2.83, 3.9, 5.3]) * u(1150, 1700), 0.085), 0, 0.42)
        put(y, clack(u(1500, 2100), 1.0, 0.10), 0, 0.7)
        put(y, hiss(0.26, u(5200, 6800), u(1700, 2600)) * decay(N(0.26), 0.07, 0.01), 0.012, 0.4 if v % 2 else 0.12)
    elif mat == "gravel":
        put(y, thud(120, 0.10, 0.02, 0.7), 0, 0.7)
        [
            put(y, filt(white(N(0.007)), 1200, 8000) * decay(N(0.007), 0.0014), abs(R.normal(0.03, 0.06)), u(0.08, 0.3))
            for _ in range(34)
        ]
    elif mat == "wood":
        put(y, thud(u(210, 270), 0.14, 0.022, 0.5), 0, 0.9)
        put(y, modes(0.14, np.array([1, 1.8, 2.7, 3.9]) * u(420, 560), 0.022), 0, 0.5)
        put(y, grit(0.10, 1500, 6500, 0.05, 0.9, 3), 0.003, 0.4)
    elif mat == "enamel":
        put(y, modes(0.30, np.array([1, 1.63, 2.41, 3.3, 4.6]) * u(1900, 2600), 0.045), 0, 0.42)
        put(y, clack(u(2300, 3000), 0.7, 0.08), 0, 0.6)
        [put(y, modes(0.10, [u(4000, 7800)], 0.018), u(0.04, 0.24), u(0.05, 0.16)) for _ in range(7)]
    elif mat == "glass":
        [put(y, modes(0.22, [u(2600, 8800), u(4200, 11000)], 0.040), abs(R.normal(0, 0.06)), u(0.08, 0.30)) for _ in range(15)]
        put(y, clack(3200, 0.5, 0.06), 0, 0.5)
    else:
        put(y, hiss(0.30, 900, 3800) * decay(N(0.30), 0.08, 0.004), 0, 0.6)
        put(y, modes(0.36, [420, 633, 951], 0.12), 0, 0.35)
    return fade(y, 0, 0.15)


def flesh(v):
    seed(f"flesh{v}")
    y = np.zeros(N(0.22))
    put(y, thud(R.uniform(120, 150), 0.16, 0.026, 0.9), 0, 1.0)
    put(y, filt(white(N(0.10)), 350, 2400) * decay(N(0.10), 0.020), 0, 0.40)
    put(y, grit(0.09, 900, 4200, 0.1, 0.6), 0.008, 0.3)
    return fade(y, 0, 0.08)


def plate(v):
    seed(f"plate{v}")
    y = np.zeros(N(0.40))
    put(y, clack(1700, 1.1, 0.12), 0, 0.9)
    put(y, modes(0.36, np.array([1, 1.51, 2.27, 3.31, 4.2]) * R.uniform(1330, 1480), 0.080), 0, 0.42)
    put(y, thud(170, 0.10, 0.02), 0, 0.6)
    return fade(y, 0, 0.15)


def casing(v, big=False):
    seed(f"case{v}{big}")
    y = np.zeros(N(0.55))
    t = 0
    g = 1.0
    for i in range(4):
        (
            (
                put(y, thud(R.uniform(420, 520), 0.07, 0.010, 0.3), t, g * 0.5),
                put(y, modes(0.10, np.array([1, 1.7, 2.6]) * R.uniform(900, 1100), 0.012), t, g * 0.4),
            )
            if big
            else put(y, modes(0.24, np.array([1, 1.62, 2.44, 3.4]) * R.uniform(3300, 4500), 0.034), t, g * 0.5)
        )
        t += R.uniform(0.06, 0.12) * (0.75**i)
        g *= 0.52
    return fade(y, 0, 0.15)


# ---- Abilities, Igniter, gates -------------------------------------------------------------------------------------
def fx(name):
    seed(name)
    y = np.zeros(
        N(
            {
                "blast": 3.6,
                "gate": 1.8,
                "ring": 1.6,
                "defused": 1.6,
                "wallbreak": 1.1,
                "wall": 1.25,
                "sounding": 1.5,
                "hiss": 1.4,
                "arm": 1.0,
            }.get(name, 0.8)
        )
    )
    if name == "dash":
        put(y, thud(74, 0.22, 0.055, 0.5), 0, 1.0)
        put(y, clack(1100, 1.4, 0.12), 0, 0.6)
        put(y, hiss(0.42, 700, 3600, q=0.8) * decay(N(0.42), 0.12, 0.02), 0.005, 1.1)
        put(y, hiss(0.34, 5200, 1500) * decay(N(0.34), 0.10, 0.01), 0.03, 0.5)
    elif name == "throw":
        put(y, hiss(0.30, 600, 1900) * np.sin(np.linspace(0, np.pi, N(0.30))) ** 1.5, 0, 1.0)
        put(y, grit(0.18, 900, 5000, 0.4), 0.02, 0.4)
        put(y, clack(3000, 0.4, 0.05), 0, 0.35)
    elif name == "fuse":
        put(y, clack(3300, 0.4, 0.05), 0, 0.6)
        put(y, filt(white(N(0.8)), 3200, 9500) * np.linspace(0.4, 1, N(0.8)) ** 2, 0, 0.22)
        t = T(N(0.8))
        put(y, np.sin(2 * np.pi * np.cumsum(900 + 2600 * (t / 0.8) ** 2) / SR) * (t / 0.8) ** 1.5, 0, 0.16)
    elif name == "flare":
        put(y, friedlander(0.8, 0.0006), 0, 1.6)
        put(y, bands(0.8, [-14, -5, -1, 0, 0, 0, -1, -4, -8], [0.09, 0.09, 0.08, 0.07, 0.06, 0.05, 0.04, 0.03, 0.018]), 0, 0.40)
        put(y, modes(0.8, [2960, 4410, 6100], 0.20), 0.01, 0.18)
        y = sat(y, 1.9)
    elif name == "sounding":  # a struck hull: two falling partials and their echo
        for at, g in ((0, 1.0), (0.31, 0.40), (0.62, 0.17)):
            t = T(N(0.9))
            put(y, np.sin(2 * np.pi * np.cumsum(760 + 260 * np.exp(-t / 0.05)) / SR) * np.exp(-t / 0.16), at, 0.8 * g)
            put(y, modes(0.9, np.array([1, 2.76, 5.40]) * 378, 0.30, [1, 0.42, 0.2]), at, 0.5 * g)
        put(y, clack(1500, 0.9, 0.10), 0, 0.5)
    elif name == "ping":
        put(y, modes(0.8, np.array([1, 2.76, 5.4]) * 1130, 0.16, [1, 0.5, 0.2]), 0, 0.7)
        put(y, modes(0.8, [1512, 3024], 0.12), 0.07, 0.5)
    elif name == "mimic":
        [put(y, clack(R.uniform(2200, 3600), 0.35, 0.05), i * 0.045 + R.uniform(0, 0.012), 0.6) for i in range(7)]
        t = T(N(0.42))
        put(y, np.sign(np.sin(2 * np.pi * 92 * t)) * (1 - t / 0.42) * 0.3, 0, 0.5)
        put(y, modes(0.4, [640, 960, 1440], 0.08), 0.32, 0.5)
    elif name == "shroud":
        put(y, thud(98, 0.20, 0.045, 0.7), 0, 0.9)
        put(y, clack(1500, 0.9, 0.10), 0, 0.5)
        put(y, hiss(0.75, 3000, 900, q=0.9) * decay(N(0.75), 0.30, 0.02), 0.01, 0.9)
    elif name == "hiss":
        put(y, hiss(1.4, 2400, 800, q=0.9) * decay(N(1.4), 0.50, 0.05), 0, 0.9)
        put(y, filt(white(N(1.4)), 120, 480) * decay(N(1.4), 0.45, 0.06), 0, 0.28)
    elif name == "wall":
        t = T(N(0.30))
        put(y, np.sin(2 * np.pi * np.cumsum(120 + 260 * (t / 0.30)) / SR) * 0.4 + filt(white(N(0.30)), 700, 3200) * 0.28, 0, 0.7)
        [put(y, clack(R.uniform(900, 1300), 1.2, 0.12), 0.05 + i * 0.06, 0.5) for i in range(4)]
        put(y, thud(52, 0.42, 0.11, 0.6), 0.30, 1.6)
        put(y, clack(620, 2.6, 0.24), 0.30, 1.2)
        put(y, modes(0.85, np.array([1, 1.57, 2.31, 3.3]) * 246, 0.26), 0.30, 0.40)
        put(y, hiss(0.45, 2600, 700) * decay(N(0.45), 0.16), 0.36, 0.4)
    elif name == "wallbreak":
        put(y, thud(58, 0.4, 0.09, 0.8), 0, 1.3)
        put(y, bands(1.1, [-10, -4, 0, 0, -1, -3, -6, -10, -18], np.full(9, 0.11)), 0, 0.30)
        [
            put(y, modes(0.30, STEEL[:4] * R.uniform(500, 1900), 0.06), abs(R.normal(0.05, 0.20)), R.uniform(0.1, 0.34))
            for _ in range(18)
        ]
    elif name == "wallhit":
        put(y, clack(980, 1.7, 0.16), 0, 1.0)
        put(y, modes(0.7, np.array([1, 1.57, 2.31, 3.3]) * 330, 0.16), 0, 0.4)
    elif name == "arm":
        [put(y, modes(0.12, [f, f * 2.01], 0.030), i * 0.125, 0.7) for i, f in enumerate((880, 880, 1174, 1568))]
        put(y, clack(900, 2.0, 0.18), 0.52, 1.1)
        put(y, thud(78, 0.24, 0.06), 0.52, 1.0)
        t = T(N(0.40))
        put(y, np.sin(2 * np.pi * np.cumsum(110 + 330 * (t / 0.4) ** 2) / SR) * (t / 0.4), 0.55, 0.22)
    elif name == "key":
        put(y, modes(0.10, [1175, 2360], 0.026), 0, 0.8)
        put(y, clack(3000, 0.4, 0.05), 0, 0.5)
    elif name == "ratchet":
        [put(y, clack(R.uniform(1700, 2200), 0.6, 0.06), i * 0.085, R.uniform(0.5, 0.9)) for i in range(5)]
        put(y, grit(0.40, 900, 4200, 0.4, 0.8), 0, 0.30)
    elif name == "beep":
        put(y, modes(0.8, np.array([1, 2.0, 3.01]) * 987, 0.055, [1, 0.35, 0.12]), 0, 0.8)
        put(y, modes(0.8, np.array([1, 2.76]) * 247, 0.16, [1, 0.3]), 0, 0.55)
    elif name == "defused":
        [
            put(y, modes(1.1, np.array([1, 2.0, 2.99, 4.1]) * f, 0.30, [1, 0.4, 0.2, 0.1]), i * 0.10, 0.6)
            for i, f in enumerate((587, 880, 1175))
        ]
        put(y, hiss(1.0, 1800, 220, q=0.8) * decay(N(1.0), 0.34), 0.05, 0.5)
        put(y, clack(900, 1.8, 0.16), 0, 0.9)
    elif name == "blast":
        put(y, friedlander(3.6, 0.006), 0, 2.2)
        put(y, drop(3.6, 88, 24, 0.12, 0.75), 0, 2.4)
        put(y, bands(3.6, [6, 5, 3, 1, -1, -4, -8, -13, -20], [0.95, 0.85, 0.70, 0.55, 0.42, 0.30, 0.22, 0.15, 0.08]), 0, 0.55)
        [
            put(
                y,
                bands(0.5, [0, 0, 0, -1, -3, -6, -10, -16, -24], np.full(9, 0.09)),
                0.12 + i * 0.16 + R.uniform(0, 0.08),
                0.5 * 0.7**i,
            )
            for i in range(6)
        ]
        [
            put(y, modes(0.8, STEEL[:5] * R.uniform(240, 1300), 0.16), abs(R.normal(0.35, 0.5)), R.uniform(0.05, 0.24))
            for _ in range(26)
        ]
        y = sat(y, 1.5)
    elif name == "gate":
        t = T(N(0.62))
        put(
            y,
            filt(np.sign(np.sin(2 * np.pi * np.cumsum(38 + 26 * t) / SR)), 60, 900) * 0.4
            + filt(white(N(0.62)), 300, 2600) * 0.22,
            0,
            0.6,
        )
        [put(y, clack(R.uniform(800, 1200), 1.2, 0.12), 0.03 + i * 0.052, 0.36) for i in range(11)]
        put(y, thud(46, 0.7, 0.16, 0.7), 0.63, 2.0)
        put(y, clack(480, 3.4, 0.30), 0.63, 1.5)
        put(y, modes(1.15, np.array([1, 1.47, 2.09, 2.83, 3.9]) * 151, 0.42), 0.63, 0.55)
    elif name == "ring":
        t = T(N(1.6))
        y += np.sin(2 * np.pi * 5400 * t) * 0.55 + np.sin(2 * np.pi * 5437 * t) * 0.4 + np.sin(2 * np.pi * 7210 * t) * 0.15
        y *= np.minimum(1, t / 0.02) * np.exp(-t / 0.55)
    elif name == "swing":
        put(y, hiss(0.24, 900, 3400, q=0.7) * np.sin(np.linspace(0, np.pi, N(0.24))) ** 2, 0, 1.0)
        put(y, modes(0.2, [3120, 4870], 0.05), 0.08, 0.08)
    elif name == "swingHit":
        put(y, thud(140, 0.16, 0.028, 0.8), 0, 1.0)
        put(y, modes(0.30, [2350, 3890, 5210], 0.06), 0, 0.22)
        put(y, grit(0.10, 900, 5200, 0.1, 0.5), 0, 0.45)
    elif name == "jump":
        put(y, grit(0.16, 500, 3600, 0.3, 0.4), 0, 0.7)
        put(y, thud(105, 0.09, 0.016), 0, 0.5)
    elif name == "slideOn":
        put(y, grit(0.55, 500, 4600, 0.15, 0.5, 1.4), 0, 0.8)
        put(y, filt(white(N(0.55)), 120, 700) * np.linspace(1, 0, N(0.55)), 0, 0.20)
    elif name == "whiz":
        put(y, hiss(0.20, 5200, 1300, q=0.7) * np.sin(np.linspace(0, np.pi, N(0.20)) ** 0.7) ** 2, 0, 1.0)
        put(y, friedlander(0.02, 0.00022), 0.045, 0.9)
    elif name == "pickup":
        put(y, HAND["cloth"](), 0, 0.8)
        put(y, clack(1500, 1.0, 0.1), 0.10, 0.8)
    return fade(y, 0, min(0.4, len(y) / SR * 0.4))


# ---- Interface: struck metal, tuned to the same D minor as the music -------------------------------------------------
BELL = np.array([1, 2.0, 2.76, 5.40, 8.93])


def bell(f, d=0.5, tau=0.12, g=(1, 0.30, 0.34, 0.16, 0.06)):
    return modes(d, BELL * f, tau, g, 0.001)


UI = {
    "hover": lambda: seq(0.09, (0, 1.0, bell(1480, 0.09, 0.016)), (0, 0.3, clack(4200, 0.2, 0.03))),
    "click": lambda: seq(0.14, (0, 1.0, clack(2300, 0.6, 0.07)), (0, 0.5, bell(988, 0.14, 0.030))),
    "back": lambda: seq(0.16, (0, 0.9, clack(1700, 0.7, 0.07)), (0, 0.5, bell(659, 0.16, 0.034))),
    "confirm": lambda: seq(
        0.55, (0, 1.0, bell(587, 0.55, 0.13)), (0.075, 1.0, bell(880, 0.45, 0.14)), (0, 0.6, clack(1800, 0.8, 0.08))
    ),
    "buy": lambda: seq(
        0.32, (0, 0.9, clack(1500, 1.0, 0.1)), (0.05, 0.8, bell(1175, 0.27, 0.055)), (0.05, 0.5, clack(2900, 0.4, 0.05))
    ),
    "deny": lambda: seq(
        0.24, (0, 1.0, bell(233, 0.24, 0.050)), (0.075, 0.9, bell(220, 0.16, 0.045)), (0, 0.5, clack(800, 1.0, 0.08))
    ),
    "hit": lambda: seq(0.07, (0, 1.0, clack(3300, 0.28, 0.05)), (0, 0.32, bell(2350, 0.07, 0.012))),
    "hitPlate": lambda: seq(0.11, (0, 0.8, clack(2300, 0.4, 0.05)), (0, 0.60, bell(1760, 0.11, 0.022))),
    "hitHead": lambda: seq(
        0.22, (0, 0.8, clack(3700, 0.3, 0.05)), (0, 1.0, bell(2960, 0.22, 0.044)), (0.018, 0.5, bell(4430, 0.18, 0.035))
    ),
    "kill": lambda: seq(
        0.62,
        (0, 1.0, thud(92, 0.2, 0.042)),
        (0, 0.8, clack(1050, 1.5, 0.14)),
        (0.012, 0.85, bell(587, 0.6, 0.17)),
        (0.012, 0.5, bell(1175, 0.5, 0.11)),
    ),
    "killHead": lambda: seq(
        0.72,
        (0, 1.0, thud(92, 0.2, 0.042)),
        (0, 0.9, clack(1300, 1.5, 0.14)),
        (0.012, 0.8, bell(880, 0.7, 0.19)),
        (0.050, 0.8, bell(1760, 0.6, 0.15)),
    ),
    "roundStart": lambda: seq(
        1.9,
        *[(i * 0.0, g, bell(f, 1.9, 0.52)) for i, (f, g) in enumerate(((146.8, 1.0), (220, 0.6), (293.7, 0.5)))],
        (0, 1.4, thud(55, 0.6, 0.16)),
        (0, 0.9, clack(520, 3.0, 0.3)),
    ),
    "tick": lambda: seq(0.10, (0, 1.0, bell(1175, 0.1, 0.022)), (0, 0.5, clack(2600, 0.4, 0.05))),
    "tickLast": lambda: seq(0.4, (0, 1.0, bell(1760, 0.4, 0.085)), (0, 0.5, clack(2600, 0.5, 0.05))),
    "gatePick": lambda: seq(
        1.0, (0, 1.0, bell(293.7, 1.0, 0.26)), (0.11, 0.8, bell(349.2, 0.9, 0.24)), (0, 0.7, clack(700, 2.0, 0.2))
    ),
    "level": lambda: seq(
        1.7, *[(i * 0.095, 0.75, bell(f, 1.3, 0.30)) for i, f in enumerate((587, 698, 880, 1175))], (0, 0.7, thud(73, 0.4, 0.10))
    ),
    "heart": lambda: seq(0.52, (0, 1.0, thud(54, 0.2, 0.05, 0.1)), (0.17, 0.72, thud(48, 0.22, 0.055, 0.1))),
}


# ---- Music and air -------------------------------------------------------------------------------------------------
def room(d, tau, bright=5200):
    n = N(d)
    L = np.stack([filt(white(n), 120, bright) for _ in range(2)], 1)
    t = T(n)[:, None]
    return L * np.exp(-t / tau) * np.minimum(1, t / 0.012) / np.sqrt(n * 0.08)


def wrap(x, n):  # fold the tail back onto the start so a loop has no seam
    y = np.zeros((n, 2))
    [y.__iadd__(np.pad(x[i : i + n], ((0, max(0, n - len(x[i : i + n]))), (0, 0)))) for i in range(0, len(x), n)]
    return y


HZ = lambda m: 440 * 2 ** ((m - 69) / 12)


def pad(m, d, bright, det=0.0035):
    n = N(d)
    t = T(n)
    out = np.zeros((n, 2))
    [
        out.__setitem__(
            (slice(None), c),
            out[:, c]
            + sum(
                np.sin(2 * np.pi * HZ(m) * (1 + s * det) * h * t + R.uniform(0, 6.28)) / h**1.25 * np.exp(-h * 0.16 / bright)
                for h in range(1, 13)
                if HZ(m) * h < 9000
            ),
        )
        for c in range(2)
        for s in (-1, 0.3 * (c * 2 - 1), 1)
    ]
    return out * (np.minimum(1, t / (d * 0.35)) * np.minimum(1, (d - t) / (d * 0.35)))[:, None] ** 0.8


def pan(x, p):
    return np.stack([x * np.cos((p + 1) * np.pi / 4), x * np.sin((p + 1) * np.pi / 4)], 1)


def drum(f=52, d=1.1):
    return (
        drop(d, f * 2.6, f, 0.026, 0.24) + filt(white(N(d)), 60, 420) * decay(N(d), 0.06) * 0.4 + clack(700, 1.6, d, 0.5) * 0.25
    )


def add(b, x, at, g=1.0):
    i = N(at)
    n = min(len(x), len(b) - i)
    b[i : i + n] += x[:n] * g


def song(kind):
    seed("song" + kind)
    bpm = {"menu": 72, "tense": 112}.get(kind, 90)
    beat = 60 / bpm
    if kind == "menu":
        L = 16 * 4 * beat
        b = np.zeros((N(L + 9), 2))
        dry = np.zeros_like(b)
        prog = [(38, 50, 57, 62, 65), (34, 50, 58, 62, 65), (31, 50, 55, 58, 65), (33, 49, 57, 61, 64)]
        for k in range(4):  # Dm - Bb - Gm - A, four bars each
            at = k * 16 * beat
            [add(b, pad(m, 17.5 * beat, 0.7 if m < 40 else 1.9), at, 0.075 if m < 40 else 0.070) for m in prog[k]]
            for bar in range(4):
                add(dry, pan(drum(), 0), at + bar * 4 * beat, 0.9 if bar % 2 == 0 else 0.55)
                add(dry, pan(drum(64, 0.7), -0.2), at + (bar * 4 + 2.5) * beat, 0.30)
            mel = (
                [(0, 74, 1.0), (3, 69, 0.7), (6, 72, 0.8), (8, 70, 0.9), (11, 65, 0.7), (14, 69, 0.6)]
                if k % 2 == 0
                else [(0, 77, 1.0), (3, 74, 0.7), (5, 70, 0.7), (8, 69, 0.9), (12, 73, 0.8)]
            )
            [add(b, pan(bell(HZ(m), 3.2, 0.62) * 1.0, R.uniform(-0.5, 0.5)), at + t * beat, 0.19 * g) for t, m, g in mel]
            for s in range(64):  # hammers in the yard
                g = (0.9 if s % 16 == 0 else 0.5 if s % 8 == 6 else 0.16 if s % 4 == 2 else 0) * (0.6 if k == 0 else 1)
                g and add(
                    dry,
                    pan(clack(R.uniform(1700, 2600), 0.7, 0.2) + modes(0.2, STEEL[:4] * 1960, 0.05) * 0.2, R.uniform(-0.7, 0.7)),
                    at + s * beat / 4 + R.uniform(0, 0.006),
                    g * 0.13,
                )
        wet = fftconvolve(b + dry * 0.35, room(3.2, 0.85), axes=0)[: len(b)]
        y = wrap(b * 0.8 + dry * 0.8 + wet * 0.55, N(L))
        return y, L
    if kind == "tense":
        L = 8 * 4 * beat
        b = np.zeros((N(L + 5), 2))
        for bar in range(8):
            at = bar * 4 * beat
            root = (26, 26, 27, 24)[bar // 2]
            add(b, pad(root + 12, 4.4 * beat, 0.9), at, 0.085)
            add(b, pad(root + 24, 4.4 * beat, 1.2, 0.006), at, 0.075)
            add(b, pad(root + 43, 4.4 * beat, 1.6, 0.004), at, 0.022)
            for s in range(16):
                g = 1.0 if s in (0, 6, 10) else 0.45 if s % 2 == 0 else 0.2
                add(b, pan(drop(0.22, HZ(root + 24) * 1.02, HZ(root + 24), 0.01, 0.055), 0), at + s * beat / 4, 0.32 * g)
                s % 4 == 2 and add(b, pan(clack(2400, 0.6, 0.1), R.uniform(-0.6, 0.6)), at + s * beat / 4, 0.26)
            add(b, pan(drum(50, 0.9), 0), at, 0.8)
            add(b, pan(drum(66, 0.6), 0.2), at + 2.5 * beat, 0.42)
        wet = fftconvolve(b, room(1.6, 0.4), axes=0)[: len(b)]
        return wrap(b + wet * 0.3, N(L)), L
    d, notes, low = {
        "win": (5.2, [(0, 62), (0, 69), (0.18, 74), (0.36, 77), (0.54, 81), (1.1, 86)], 38),
        "lose": (5.2, [(0, 62), (0.35, 60), (0.7, 58), (1.1, 57), (1.1, 50)], 31),
        "roundWin": (2.6, [(0, 69), (0.12, 74), (0.24, 81)], 38),
        "roundLose": (2.6, [(0, 65), (0.16, 62), (0.32, 57)], 33),
    }[kind]
    b = np.zeros((N(d), 2))
    [add(b, pan(bell(HZ(m), d - 0.1, 0.55), R.uniform(-0.4, 0.4)), t, 0.30) for t, m in notes]
    add(b, pad(low, d * 0.95, 0.6), 0, 0.24)
    add(b, pad(low + 12, d * 0.9, 0.8), 0, 0.10)
    add(b, pan(drum(48, 1.4), 0), 0, 1.0)
    kind in ("win", "lose") and add(b, pan(drum(48, 1.4), 0), 1.1, 0.9)
    b = b + fftconvolve(b, room(2.4, 0.7), axes=0)[: len(b)] * 0.5
    return b * np.minimum(1, (d - T(len(b))) / (d * 0.4))[:, None], 0


def air(kind):
    seed("air" + kind)
    L = 22.0
    n = N(L)
    b = np.zeros((N(L + 4), 2))
    t = T(len(b))
    if kind == "out":
        for c in range(2):
            w = filt(white(len(b)), 90, 620)
            g = np.interp(t, np.linspace(0, L + 4, 27), np.r_[(q := R.uniform(0.25, 1, 22)), q[:5]])
            b[:, c] = w * g * 0.55 + filt(white(len(b)), 1400, 4200) * g**2 * 0.035
        [
            add(
                b,
                pan(filt(modes(3.2, np.array([1, 1.47, 2.09, 2.9]) * R.uniform(88, 210), 0.9), None, 900), R.uniform(-0.8, 0.8)),
                a,
                R.uniform(0.015, 0.045),
            )
            for a in (2.1, 7.4, 12.2, 17.6)
        ]
        [
            add(b, pan(filt(clack(R.uniform(700, 1500), 1.5, 0.3), None, 1800), R.uniform(-0.9, 0.9)), a + j * 0.62, 0.05)
            for a in (4.9, 14.6)
            for j in range(3)
        ]
        b = b + fftconvolve(b, room(2.6, 0.8, 1800), axes=0)[: len(b)] * 0.25
    else:
        hum = sum(
            np.sin(2 * np.pi * f * t + R.uniform(0, 6)) * a
            for f, a in ((50, 0.5), (100, 0.32), (150, 0.12), (200.3, 0.08), (301, 0.03))
        )
        for c in range(2):
            b[:, c] = hum * 0.22 + filt(white(len(b)), 60, 380) * 0.30 + filt(white(len(b)), 700, 2600) * 0.020
        [
            add(b, pan(modes(0.5, [R.uniform(1500, 2600)], 0.05), R.uniform(-0.8, 0.8)), a, 0.030)
            for a in (1.7, 5.2, 9.9, 13.1, 18.8)
        ]
        b = b + fftconvolve(b, room(1.8, 0.5, 2400), axes=0)[: len(b)] * 0.35
    return wrap(b, n), L


# ---- Loudness, encoding, packing -----------------------------------------------------------------------------------
KW = [butter(2, 1500, "high", fs=SR, output="sos"), butter(2, 60, "high", fs=SR, output="sos")]


def loud(x):  # loudest 60 ms, K-weighted, dB
    m = x if x.ndim == 1 else x.mean(1)
    k = sosfilt(KW[1], m)
    k = k + 0.58 * sosfilt(KW[0], k)
    w = N(0.06)
    p = np.convolve(k**2, np.ones(w) / w)[: len(k) + w]
    return 10 * np.log10(p.max() + 1e-12)


LIST = {}


def item(name, target, f, q=4, loop=False):
    LIST[name] = (target, f, q, loop)


SHOT = dict(rivet=-13, anvil=-9.5, sinter=-13.5, slag=-9, temper=-10.5, ingot=-10.5, awl=-7.5)
for k in GUN:
    [item(f"{k}{v}", SHOT[k], lambda k=k, v=v: shot(k, v), 2) for v in range(3)]
    item(f"far_{k}", SHOT[k] - 4, lambda k=k: far(k), 4)
for s in "SML":
    [
        item(
            f'tail{s}_{"in" if i else "out"}',
            {"S": -23, "M": -19.5, "L": -16}[s] + (2 if i else 0),
            lambda s=s, i=i: np.stack([tail(s, i, 0), tail(s, i, 1)], 1),
            4,
        )
        for i in (0, 1)
    ]
for k, f in HAND.items():
    item(k, -25 if k == "cloth" else -20.5, f)
for m in ("concrete", "metal", "grate", "gravel", "wood", "enamel", "rubber"):
    [item(f"step_{m}{v}", -21, lambda m=m, v=v: step(m, v)) for v in range(4)]
    item(f"land_{m}", -16, lambda m=m: step(m, 9, 1.6))
for m in ("concrete", "metal", "gravel", "wood", "enamel", "glass", "energy"):
    [item(f"imp_{m}{v}", -19, lambda m=m, v=v: impact(m, v)) for v in range(3)]
for v in range(3):
    item(f"flesh{v}", -17, lambda v=v: flesh(v))
    item(f"case{v}", -31, lambda v=v: casing(v))
item("plate0", -16, lambda: plate(0))
item("plate1", -16, lambda: plate(1))
item("hull0", -29, lambda: casing(0, True))
for k, g in dict(
    dash=-14,
    throw=-22,
    fuse=-20,
    flare=-8,
    sounding=-15,
    ping=-18,
    mimic=-18,
    shroud=-16,
    hiss=-21,
    wall=-13,
    wallbreak=-12,
    wallhit=-18,
    arm=-15,
    key=-21,
    ratchet=-21,
    beep=-17,
    defused=-13,
    blast=-5,
    gate=-12,
    ring=-17,
    swing=-20,
    swingHit=-15,
    jump=-24,
    slideOn=-21,
    whiz=-17,
    pickup=-21,
).items():
    item(k, g, lambda k=k: fx(k), 3 if k in ("blast", "flare", "gate") else 4)
for k, f in UI.items():
    item(
        "ui_" + k,
        dict(
            hover=-31,
            click=-24,
            back=-24,
            hit=-20,
            hitPlate=-19,
            hitHead=-16,
            kill=-14.5,
            killHead=-13.5,
            roundStart=-14,
            heart=-19,
        ).get(k, -20),
        f,
    )
for k in ("menu", "tense", "win", "lose", "roundWin", "roundLose"):
    item("m_" + k, {"menu": -19, "tense": -19}.get(k, -15), lambda k=k: song(k), 5, k in ("menu", "tense"))
for k in ("out", "in"):
    item("air_" + k, -31, lambda k=k: air(k), 6, True)

XF = 1.0  # loops carry their first second again at the end, so two copies can be cross-faded with no gap


def make(name):
    target, f, q, loop = LIST[name]
    seed("item" + name)
    x = f()
    L = 0
    if isinstance(x, tuple):
        x, L = x
    if L:
        x = np.concatenate([x, x[: N(XF)]])
    x = np.asarray(x)
    x = x - x.mean(0)
    pk = np.max(np.abs(x))
    x = x / pk * 0.89
    g = 10 ** ((target - loud(x)) / 20)
    p = f"{TMP}/{name}"
    ch = 1 if x.ndim == 1 else 2
    raw = (np.clip(x, -1, 1) * 32767).astype("<i2").tobytes()
    subprocess.run(
        [
            "ffmpeg",
            "-v",
            "error",
            "-y",
            "-f",
            "s16le",
            "-ar",
            str(SR),
            "-ac",
            str(ch),
            "-i",
            "-",
            "-c:a",
            "libmp3lame",
            "-q:a",
            str(q),
            f"{p}.mp3",
        ],
        input=raw,
        check=True,
    )
    return name, dict(d=base64.b64encode(open(f"{p}.mp3", "rb").read()).decode(), g=round(float(g), 4), l=round(L, 5)), x


if __name__ == "__main__":
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    pre = tuple(args[0].split(",")) if args else None
    names = [n for n in LIST if not pre or n.startswith(pre)]
    path = f"{OUT}/pack.json"
    pack = json.load(open(path)) if pre and os.path.exists(path) else {}
    res = [make(n) for n in names]
    [pack.__setitem__(n, e) for n, e, _ in res]
    json.dump(pack, open(path, "w"), separators=(",", ":"))
    print(len(pack), "sounds", round(os.path.getsize(path) / 1e6, 2), "MB")
    if "--stats" in sys.argv:
        for n, e, x in res:
            m = x if x.ndim == 1 else x.mean(1)
            a = np.abs(m)
            pk = a.max()
            i0 = int(np.argmax(a > 0.1 * pk))
            i1 = int(np.argmax(a > 0.9 * pk))
            X = np.abs(np.fft.rfft(m)) ** 2
            f = np.fft.rfftfreq(len(m), 1 / SR)
            en = np.cumsum(m**2)
            en /= en[-1]
            low = X[f < 150].sum() / X.sum()
            mid = X[(f >= 150) & (f < 2000)].sum() / X.sum()
            print(
                f'{n:14s} {len(m) / SR:5.2f}s attack {1000 * (i1 - i0) / SR:6.2f}ms  90% energy {np.argmax(en > .9) / SR * 1000:6.0f}ms  centroid {(X * f).sum() / X.sum():6.0f}Hz  low/mid/high {low:.2f}/{mid:.2f}/{1 - low - mid:.2f}  gain {e["g"]:.2f}'
            )
