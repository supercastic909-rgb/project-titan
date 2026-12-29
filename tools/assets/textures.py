"""Procedural PBR texture set. Everything here is computed from noise and geometry: no scans, no downloads.
Each layer writes  <name>_a.webp  (albedo, multiplied by a tint in game)  and  <name>_n.webp  (R,G = normal, B = roughness).
Usage: python3 tools/assets/textures.py [out=public/assets/tex] [only=name,name]"""

import sys, os, json
import numpy as np
from scipy import ndimage as nd
from scipy.spatial import cKDTree
from PIL import Image
from multiprocessing import Pool

N = 1024
OUT = sys.argv[1] if len(sys.argv) > 1 else "public/assets/tex"
Y, X = np.mgrid[0:N, 0:N].astype(np.float32) / N
fx = np.fft.fftfreq(N) * N
FR = np.hypot(*np.meshgrid(fx, fx))
FR[0, 0] = 1


def rng(s):
    return np.random.default_rng(s)


def norm(a):
    a = a - a.min()
    return a / (a.max() + 1e-9)


def std(a):
    return (a - a.mean()) / (a.std() + 1e-9)


def noise(seed, beta=2.0, lo=1, hi=512, ax=1.0, ay=1.0):
    """Tileable noise with a power-law spectrum between two frequencies; ax/ay stretch it."""
    F = np.hypot(*(np.meshgrid(fx * ax, fx * ay)))
    F[0, 0] = 1
    w = np.fft.fft2(rng(seed).standard_normal((N, N)))
    a = F ** (-beta / 2)
    a[(F < lo) | (F > hi)] = 0
    a[0, 0] = 0
    return std(np.real(np.fft.ifft2(w * a))).astype(np.float32)


def blur(a, s):
    return nd.gaussian_filter(a, s, mode="wrap")


def ss(a, b, v):
    t = np.clip((v - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def mix(a, b, t):
    if np.ndim(a) == 1 or np.ndim(b) == 1 or (np.ndim(a) == 3):
        t = t[..., None]
    return a * (1 - t) + b * t


def warp(a, dx, dy, k):
    return nd.map_coordinates(
        a, [(np.arange(N)[:, None] + dy * k) % N, (np.arange(N)[None, :] + dx * k) % N], order=1, mode="wrap"
    )


def cells(seed, n, k=2):
    """Tileable Worley noise: distance to the k nearest of n points, and the nearest point's index."""
    p = rng(seed).random((n, 2))
    q = np.concatenate([p + [i, j] for i in (-1, 0, 1) for j in (-1, 0, 1)])
    d, i = cKDTree(q).query(np.stack([X, Y], -1).reshape(-1, 2), k=k)
    return d.reshape(N, N, k).astype(np.float32), (i.reshape(N, N, k)[..., 0] % n)


def dots(seed, n, r0, r1, soft=1.5):
    """n tileable soft discs with random radii in pixels. Returns depth 0..1."""
    r = rng(seed)
    a = np.zeros((N, N), np.float32)
    for _ in range(n):
        x, y, q = r.integers(0, N), r.integers(0, N), r.uniform(r0, r1)
        m = int(q + soft + 2)
        g = np.arange(-m, m + 1)
        d = np.hypot(*np.meshgrid(g, g))
        v = 1 - ss(q - soft, q + soft, d)
        iy = (y + g) % N
        ix = (x + g) % N
        a[np.ix_(iy, ix)] = np.maximum(a[np.ix_(iy, ix)], v)
    return a


def scratches(seed, n, lmin, lmax, ang=None, spread=3.1, w=1.0):
    r = rng(seed)
    a = np.zeros((N, N), np.float32)
    for _ in range(n):
        L = r.uniform(lmin, lmax)
        t = (ang if ang is not None else 0) + r.uniform(-spread, spread)
        m = int(L)
        s = np.linspace(0, 1, m * 2)
        c = r.uniform(-0.0012, 0.0012)
        x = r.uniform(0, N) + s * L * np.cos(t) + (s * L) ** 2 * c * -np.sin(t)
        y = r.uniform(0, N) + s * L * np.sin(t) + (s * L) ** 2 * c * np.cos(t)
        v = np.sin(s * np.pi) ** 0.6 * r.uniform(0.3, 1)
        xi, yi = x.astype(int) % N, y.astype(int) % N
        np.maximum.at(a, (yi, xi), v)
    return np.clip(blur(a, w * 0.55) * (1.6 + w), 0, 1)


def lines(p, period, width, soft=1.0):
    """Grooves along a coordinate (in pixels) with a period. Returns 1 in the groove."""
    d = np.abs((p + period / 2) % period - period / 2)
    return 1 - ss(width / 2, width / 2 + soft, d)


def drips(mask, seed, length, k=0.985):
    """Vertical streaks running down from a mask."""
    a = mask * (0.5 + 0.5 * norm(noise(seed, 1.0, 8, 200, 1, 0.02)))
    out = np.zeros_like(a)
    acc = np.zeros(N, np.float32)
    for _ in range(2):
        for y in range(N):
            acc = np.maximum(acc * k, a[y])
            out[y] = acc
    return blur(out, 1.2) * length


def rgb(h):
    return np.array([(h >> 16 & 255) / 255, (h >> 8 & 255) / 255, (h & 255) / 255], np.float32) ** 2.2


def save(name, alb, height, rough, depth_mm, tile_m, n_extra=None):
    """alb linear 0..1, height arbitrary units scaled by depth_mm, tile_m = metres covered by the texture."""
    if alb.ndim == 2:
        alb = np.repeat(alb[..., None], 3, -1)
    px = tile_m / N
    h = height * depth_mm / 1000 / px
    gx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) / 2
    gy = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) / 2
    # Broad cavity shading: puts large-scale depth into albedo, which survives mip-mapping.
    cav = np.clip(1 + (h - blur(h, 6)) * 0.10, 0.72, 1.12)
    alb = alb * cav[..., None]
    nx, ny = -gx, gy
    l = np.sqrt(nx * nx + ny * ny + 1)
    a = (np.clip(alb, 0, 1) ** (1 / 2.2) * 255 + 0.5).astype(np.uint8)
    n = np.stack([nx / l * 0.5 + 0.5, ny / l * 0.5 + 0.5, np.clip(rough, 0.04, 1)], -1)
    n = (np.clip(n, 0, 1) * 255 + 0.5).astype(np.uint8)
    MEAN[name] = [round(float(v), 4) for v in np.clip(alb, 0, 1).mean((0, 1))] + [round(float(np.clip(rough, 0.04, 1).mean()), 3)]
    Image.fromarray(a).save(f"{OUT}/{name}_a.webp", quality=86, method=5)
    Image.fromarray(n).save(f"{OUT}/{name}_n.webp", quality=90, method=5)


# ---------------------------------------------------------------------------------------------------
def concrete():  # cast panels 3.0 x 1.5 m with tie holes, bug holes, faint form-board grain and rain streaks
    big = noise(1, 2.6, 1, 24)
    mid = noise(2, 1.8, 6, 200)
    fine = noise(3, 0.6, 60, 512)
    grain = noise(4, 1.2, 8, 400, 0.12, 1.6)
    v = 0.60 + 0.045 * big + 0.028 * mid + 0.016 * fine + 0.012 * grain
    seam = np.maximum(lines(Y * N, N / 2, 5, 2), lines(X * N, N, 5, 2))
    lip = blur(seam, 5) * 0.6
    tie = np.zeros((N, N), np.float32)
    ring = tie.copy()
    for cx in (0.125, 0.375, 0.625, 0.875):
        for cy in (0.125, 0.375, 0.625, 0.875):
            d = np.hypot(X - cx, Y - cy) * N
            tie = np.maximum(tie, 1 - ss(8, 10, d))
            ring = np.maximum(ring, (1 - ss(12, 18, d)) * ss(8, 11, d))
    pores = dots(5, 900, 0.6, 2.4, 0.8) * 0.9
    big_p = dots(6, 60, 2.5, 5, 1.2)
    streak = drips(np.clip(seam * 0.7 + tie, 0, 1) * (norm(noise(7, 1.5, 2, 60)) > 0.45), 8, 1, 0.990)
    v = v * (1 - 0.42 * tie) * (1 - 0.35 * pores) * (1 - 0.3 * big_p) * (1 - 0.40 * seam) * (1 - 0.17 * streak)
    v *= 1 - 0.10 * ss(0.4, 1.8, big)
    warm = mix(np.array([1.02, 1.0, 0.965]), np.array([0.97, 1.0, 1.02]), ss(-1.5, 1.5, noise(9, 2.4, 1, 12)))
    h = (
        0.10 * mid
        + 0.05 * fine
        + 0.10 * grain
        - 1.0 * seam * 2.2
        - 3.0 * tie
        - 0.9 * pores
        - 1.6 * big_p
        + 0.4 * lip
        + 0.35 * big
    )
    save("concrete", v[..., None] * warm, h, 0.80 + 0.05 * mid - 0.10 * streak + 0.05 * pores, 1.6, 3)


def floor():  # power-floated slab with saw-cut joints every 2 m, oil, tyre scuffs
    big = noise(11, 2.6, 1, 16)
    mid = noise(12, 1.6, 6, 260)
    fine = noise(13, 0.4, 100, 512)
    d, _ = cells(14, 5200, 1)
    agg = 1 - ss(0.002, 0.005, d[..., 0])
    joint = np.maximum(lines(X * N, N / 2, 4, 1.4), lines(Y * N, N / 2, 4, 1.4))
    oil = ss(0.9, 2.0, noise(15, 2.4, 2, 60))
    scuff = scratches(16, 60, 120, 420, 0.4, 0.5, 5) * 0.6 + scratches(17, 50, 60, 260, 1.8, 0.7, 3) * 0.6
    crack = np.zeros((N, N), np.float32)
    dd, _ = cells(18, 9, 2)
    e = warp(dd[..., 1] - dd[..., 0], noise(19, 1.8, 4, 200), noise(20, 1.8, 4, 200), 16)
    crack = (1 - ss(0.0008, 0.0026, e)) * ss(0.1, 0.9, noise(21, 2, 1, 10))
    v = 0.52 + 0.04 * big + 0.026 * mid + 0.014 * fine
    v = v * (1 - 0.10 * agg) * (1 - 0.5 * joint) * (1 - 0.30 * oil) * (1 - 0.22 * scuff) * (1 - 0.45 * crack)
    h = 0.12 * mid + 0.05 * fine - 2.4 * joint - 1.0 * crack - 0.1 * agg + 0.2 * big
    save(
        "floor",
        v[..., None] * np.array([1.0, 0.985, 0.955]),
        h,
        0.62 + 0.06 * mid - 0.22 * oil + 0.10 * scuff - 0.07 * ss(0, 2, big),
        1.2,
        4,
    )


def enamel():  # Titan armour: vitreous enamel over steel. Flow, hairline crazing, impact chips with rusted hearts
    big = noise(31, 2.6, 1, 14)
    peel = noise(32, 1.0, 30, 160)
    mid = noise(33, 1.9, 4, 120)
    dd, _ = cells(34, 120, 2)
    e = warp(dd[..., 1] - dd[..., 0], noise(35, 1.8, 4, 160), noise(36, 1.8, 4, 160), 9)
    craze = (1 - ss(0.0004, 0.0016, e)) * ss(0.3, 1.2, noise(37, 2.0, 1, 12))
    p = 0.62 * noise(38, 1.5, 9, 200) + 0.30 * noise(39, 0.9, 40, 300) + 0.55 * noise(42, 2.2, 2, 9)
    chip = ss(2.02, 2.16, p + 0.5 * np.exp(-np.minimum(np.minimum(X, 1 - X), np.minimum(Y, 1 - Y)) * 26))
    rim = np.clip(blur(chip, 2.4) - chip, 0, 1) * 1.6
    seam = lines(Y * N + 512 * 0, N, 4, 1.4)
    seam = np.maximum(seam, lines(X * N, N, 4, 1.4))
    riv = np.zeros((N, N), np.float32)
    for i in range(8):
        for a, b in ((i / 8 + 1 / 16, 0.026), (0.026, i / 8 + 1 / 16)):
            riv = np.maximum(riv, 1 - ss(5, 8, np.hypot(X - a, Y - b) * N))
    grime = ss(0.2, 1.8, mid + 0.6 * big) * 0.6 + drips(np.clip(chip + seam * 0.4, 0, 1), 40, 0.75, 0.992)
    v = (0.80 + 0.022 * big + 0.012 * mid)[..., None] * np.array([1.0, 0.992, 0.972])
    v = mix(v, v * np.array([0.72, 0.64, 0.53]), np.clip(grime * 0.42, 0, 1))
    v = v * (1 - 0.35 * craze)[..., None] * (1 - 0.5 * seam)[..., None]
    v = mix(v, np.array([0.19, 0.115, 0.075]) * (1 + 0.25 * noise(41, 1, 20, 300))[..., None], chip)
    v = v + rim[..., None] * 0.05
    h = 0.012 * peel - 1.1 * chip - 0.5 * craze - 2.0 * seam + 1.4 * riv + 0.10 * mid
    save("enamel", v, h, 0.30 + 0.05 * mid + 0.20 * np.clip(grime, 0, 1) + 0.5 * chip + 0.02 * peel, 1.4, 3)


def steel():  # rolled plate: faint grain, handling scratches, heat tint
    grain = noise(51, 0.8, 10, 512, 0.03, 1.8)
    big = noise(52, 2.4, 1, 20)
    mid = noise(53, 1.6, 6, 200)
    sc = scratches(54, 260, 40, 300, 0.1, 0.8, 0.8)
    sc2 = scratches(55, 90, 30, 180, None, 3.1, 1.2)
    pit = dots(56, 260, 0.8, 2.2, 0.8)
    v = 0.60 + 0.03 * big + 0.02 * mid + 0.018 * grain + 0.10 * sc + 0.07 * sc2
    v = v * (1 - 0.35 * pit)
    rust = ss(1.0, 2.2, noise(57, 1.9, 3, 200)) * 0.5
    c = mix(v[..., None] * np.array([0.985, 1.0, 1.02]), np.array([0.32, 0.18, 0.10]), rust)
    save(
        "steel",
        c,
        0.10 * grain - 0.25 * sc - 0.3 * sc2 - 0.5 * pit + 0.12 * mid,
        0.42 + 0.05 * mid + 0.05 * grain - 0.06 * sc + 0.35 * rust,
        0.8,
        2,
    )


def tread():  # raised lozenge plate
    k = 12
    u, v = X * k, Y * k
    h = np.zeros((N, N), np.float32)
    for i in range(-1, k + 1):
        pass
    cu, cv = np.floor(u), np.floor(v)
    fu, fv = u - cu - 0.5, v - cv - 0.5
    s = np.where((cu + cv) % 2 == 0, 1, -1)
    a = (fu + s * fv) / np.sqrt(2)
    b = (fu - s * fv) / np.sqrt(2)
    d = np.hypot(np.clip(np.abs(a) - 0.22, 0, None), b)
    h = 1 - ss(0.085, 0.145, d)
    top = 1 - ss(0.05, 0.09, d)
    mid = noise(62, 1.6, 6, 240)
    big = noise(63, 2.4, 1, 14)
    sc = scratches(64, 200, 30, 200, None, 3.1, 0.9)
    dirt = np.clip(1 - blur(h, 5) * 1.6, 0, 1)
    c = 0.52 + 0.03 * mid + 0.03 * big + 0.16 * top + 0.05 * sc
    c = c * (1 - 0.34 * dirt * ss(-1, 1.5, mid))
    save(
        "tread",
        c[..., None] * np.array([1.0, 0.995, 0.98]),
        h * 1.0 + 0.02 * mid,
        0.46 + 0.05 * mid - 0.12 * top + 0.22 * dirt,
        1.7,
        1.2,
    )


def bronze():  # cast joint metal under verdigris; bare metal on the high spots
    big = noise(71, 2.4, 1, 14)
    mid = noise(72, 1.7, 5, 200)
    fine = noise(73, 0.8, 60, 512)
    cast = noise(74, 1.2, 20, 200)
    pat = ss(-1.9, 0.1, mid * 0.55 + big * 0.75 + 0.12 * fine)
    v = mix(np.array([0.80, 0.60, 0.40]), np.array([0.76, 0.80, 0.75]), pat) * (1 + 0.06 * mid + 0.03 * fine)[..., None]
    dark = ss(0.9, 2.0, noise(75, 1.8, 3, 120))
    v = v * (1 - 0.45 * dark)[..., None]
    groove = lines(Y * N, N / 4, 5, 2)
    v = v * (1 - 0.4 * groove)[..., None]
    save("bronze", v, 0.22 * cast + 0.08 * fine + 0.15 * pat - 1.6 * groove, 0.34 + 0.30 * pat + 0.05 * mid + 0.1 * dark, 1.3, 2)


def corrugate():  # shipping container side: trapezoidal ribs, chalky paint, rust at the folds
    p = (X * 9) % 1
    rib = ss(0.10, 0.24, p) - ss(0.60, 0.74, p)
    fold = np.exp(-(((p - 0.17) / 0.045) ** 2)) + np.exp(-(((p - 0.67) / 0.045) ** 2))
    big = noise(81, 2.5, 1, 12)
    mid = noise(82, 1.8, 5, 200)
    fine = noise(83, 0.7, 60, 512)
    r = ss(1.75, 2.3, 0.85 * mid + 0.55 * fold + 0.22 * fine + 0.55 * big)
    run = drips(r, 84, 0.8, 0.990)
    sc = scratches(85, 70, 60, 420, 0.05, 0.25, 1.4)
    v = (0.80 + 0.035 * big + 0.02 * mid + 0.012 * fine)[..., None] * np.ones(3)
    v = mix(v, v * np.array([0.62, 0.47, 0.36]), np.clip(run * 0.55, 0, 1))
    v = mix(v, np.array([0.30, 0.13, 0.065]) * (1 + 0.3 * fine)[..., None], r)
    v = mix(v, np.array([0.62, 0.61, 0.60]) * 1.0, sc * 0.6)
    save("corrugate", v, rib * 26 + 0.2 * mid - 0.4 * r - 0.3 * sc, 0.48 + 0.05 * mid + 0.40 * r + 0.10 * run, 1.0, 2.4)


def rubber():  # moulded bellows rib
    p = (Y * 8) % 1
    rib = np.sin(p * np.pi) ** 0.7
    mid = noise(91, 1.7, 5, 200)
    fine = noise(92, 0.5, 80, 512)
    dust = ss(0, 2, mid) * (1 - rib)
    v = 0.40 + 0.04 * mid + 0.02 * fine + 0.05 * rib + 0.16 * dust
    save("rubber", v[..., None] * np.array([1.0, 0.985, 0.96]), rib * 10 + 0.1 * fine, 0.80 + 0.05 * mid, 1.0, 1.5)


def wood():  # crate boards: six planks with grain, nail heads and edge gaps
    n = 6
    b = np.floor(Y * n)
    f = Y * n - b
    r = rng(101)
    off = r.random(n)
    shade = r.uniform(0.82, 1.12, n)
    hue = r.uniform(-0.05, 0.05, n)
    bi = b.astype(int) % n
    g = noise(102, 1.6, 4, 400, 0.05, 1.5)
    knots = np.zeros((N, N), np.float32)
    wx = X.copy()
    for i in range(7):
        kx, ky = r.random(), (r.integers(0, n) + r.uniform(0.3, 0.7)) / n
        dx = (X - kx + 0.5) % 1 - 0.5
        dy = Y - ky
        d = np.hypot(dx * 0.6, dy * 1.5) * N
        knots = np.maximum(knots, np.exp(-((d / 11) ** 2)))
        g = g + 1.2 * np.sin(d * 0.35) * np.exp(-((d / 40) ** 2))
    ring = np.sin((Y * 70 + 1.4 * noise(103, 2.4, 1, 30, 0.15, 1) + off[bi] * 9) * 2.0)
    fine = noise(104, 0.7, 60, 512, 0.08, 1)
    v = (0.50 + 0.045 * g + 0.028 * ring + 0.025 * fine) * shade[bi] * (1 - 0.55 * knots)
    gap = 1 - ss(0.012, 0.035, np.minimum(f, 1 - f))
    nail = np.zeros((N, N), np.float32)
    for i in range(n):
        for x in (0.045, 0.5, 0.955):
            for s in (0.28, 0.72):
                nail = np.maximum(nail, 1 - ss(4, 5.5, np.hypot(X - x, Y - (i + s) / n) * N))
    stain = drips(nail, 105, 0.5, 0.97)
    c = np.stack([v * 1.16, v * (0.90 + hue[bi] * 0.4), v * (0.62 + hue[bi])], -1)
    c = c * (1 - 0.85 * gap)[..., None] * (1 - 0.35 * stain)[..., None]
    c = mix(c, np.array([0.34, 0.33, 0.32]) * 1.0, nail)
    save(
        "wood",
        c,
        0.35 * g + 0.10 * ring + 0.12 * fine - 6.0 * gap + 0.9 * nail + 0.8 * (off[bi]),
        0.72 + 0.05 * g - 0.25 * nail,
        0.9,
        1.5,
    )


def ceramic():  # Heart floor: half-metre glazed tiles, worn along the walkways
    k = 4
    cu, cv = np.floor(X * k).astype(int), np.floor(Y * k).astype(int)
    f = np.minimum(np.minimum((X * k) % 1, 1 - (X * k) % 1), np.minimum((Y * k) % 1, 1 - (Y * k) % 1))
    grout = 1 - ss(0.010, 0.018, f)
    pil = ss(0.012, 0.055, f)
    r = rng(111)
    sh = r.uniform(0.90, 1.08, (k, k))[cv, cu]
    tx, ty = r.normal(0, 0.5, (2, k, k))
    tilt = (X * k % 1 - 0.5) * tx[cv, cu] + (Y * k % 1 - 0.5) * ty[cv, cu]
    mid = noise(112, 1.8, 5, 200)
    big = noise(113, 2.4, 1, 12)
    fine = noise(114, 0.6, 60, 512)
    speck = dots(115, 1500, 0.6, 1.4, 0.7)
    wear = ss(0.2, 1.8, big + 0.5 * mid)
    sc = scratches(116, 120, 30, 200, None, 3.1, 0.8)
    v = (0.66 + 0.018 * mid + 0.010 * fine) * sh
    v = v * (1 - 0.14 * speck) * (1 - 0.12 * wear)
    c = v[..., None] * np.array([0.985, 1.0, 1.0])
    c = mix(c, np.array([0.21, 0.20, 0.19]) * (1 + 0.15 * fine)[..., None], grout)
    save("ceramic", c, pil * 1.6 + tilt * 1.2 + 0.03 * mid, 0.26 + 0.24 * wear + 0.5 * grout + 0.10 * sc + 0.03 * mid, 1.1, 2)


def hazard():
    t = ((X + Y) * 6) % 1
    st = ss(0.24, 0.255, t) - ss(0.74, 0.755, t)
    mid = noise(121, 1.7, 5, 200)
    fine = noise(122, 0.7, 60, 512)
    wear = ss(0.75, 1.35, mid + 0.5 * fine)
    sc = scratches(123, 160, 40, 260, None, 3.1, 1.2)
    c = mix(np.array([0.055, 0.055, 0.06]), np.array([0.86, 0.56, 0.07]), st) * (1 + 0.07 * mid)[..., None]
    c = mix(c, np.array([0.34, 0.33, 0.32]) * 1.0, np.clip(wear * 0.8 + sc * 0.7, 0, 1))
    save("hazard", c, -0.4 * wear - 0.3 * sc + 0.05 * fine, 0.48 + 0.15 * wear + 0.04 * mid, 0.7, 1.6)


def gravel():  # crushed stone trodden into dirt
    hh = np.zeros((N, N), np.float32)
    col = np.ones((N, N), np.float32) * 0.36
    big = noise(131, 2.4, 1, 12)
    mid = noise(132, 1.6, 6, 260)
    for s, n, amp in ((133, 420, 1.0), (134, 1700, 0.62), (135, 6500, 0.34)):
        d, i = cells(s, n, 2)
        e = d[..., 1] - d[..., 0]
        w = 0.45 / np.sqrt(n)
        st = ss(0, w * 0.55, e)
        r = rng(s + 50)
        up = r.random(n)[i] > 0.42 - 0.0 * i
        tone = r.uniform(0.36, 0.66, n)[i]
        top = st * up * amp * (0.75 + 0.25 * norm(mid))
        m = top > hh
        hh = np.where(m, top, hh)
        col = np.where(m & (st > 0.12), tone * (0.75 + 0.25 * st), col)
    dirt = ss(0.0, 1.4, big + 0.35 * mid)
    col = col * (1 - 0.22 * dirt) + 0.03 * mid
    c = np.stack([col * 1.05, col * 0.985, col * 0.88], -1)
    c = mix(c, np.array([0.40, 0.34, 0.26]) * (1 + 0.10 * mid)[..., None], np.clip(dirt * (1 - hh) * 0.95, 0, 1))
    save("gravel", c, hh * (1 - 0.55 * dirt) + 0.04 * mid, 0.90 + 0.03 * mid, 15, 4)


def glass():
    mid = noise(141, 1.8, 3, 120)
    smear = drips(dots(142, 60, 1, 5), 143, 0.5, 0.99)
    v = 0.70 + 0.03 * mid - 0.12 * smear
    save("glass", v[..., None] * np.array([0.93, 1.0, 1.0]), 0.04 * mid, 0.10 + 0.05 * ss(0, 2, mid) + 0.25 * smear, 0.4, 3)


def glow():  # reactor plasma: filaments and cells, animated in the shader by scrolling two copies
    a = noise(151, 1.9, 2, 100)
    b = noise(152, 1.9, 2, 100)
    a, b = blur(a, 5), blur(b, 5)
    f = 1 - np.abs(np.sin(a * 1.4 + b * 0.9))
    d, _ = cells(153, 60, 2)
    v = 0.35 + 0.55 * f**3 + 0.12 * (1 - ss(0, 0.05, d[..., 1] - d[..., 0]))
    save("glow", np.clip(v, 0, 1), 0.2 * f, 0.4 * np.ones_like(v), 0.5, 1)


def paint():  # industrial two-coat paint with edge chips and handling marks
    big = noise(161, 2.4, 1, 14)
    mid = noise(162, 1.8, 5, 200)
    peel = noise(163, 1.0, 40, 200)
    fine = noise(164, 0.6, 60, 512)
    p = blur(dots(165, 50, 3, 11, 2), 1.5) + 0.2 * noise(166, 1.2, 10, 200)
    chip = ss(0.52, 0.60, p)
    sc = scratches(167, 110, 40, 300, None, 3.1, 1.0)
    v = (0.80 + 0.025 * big + 0.018 * mid + 0.008 * fine)[..., None] * np.ones(3)
    g = ss(0.3, 2.0, mid + 0.5 * big)
    v = v * (1 - 0.16 * g)[..., None]
    v = mix(v, np.array([0.40, 0.395, 0.39]) * (1 + 0.1 * fine)[..., None], np.clip(chip + 0.55 * sc, 0, 1))
    save("paint", v, 0.05 * peel - 0.8 * chip - 0.25 * sc, 0.40 + 0.05 * mid + 0.12 * g + 0.12 * chip, 0.8, 2)


def energy():  # hexagonal field for gates and barriers
    k = 8
    s3 = np.sqrt(3)
    u, v = X * k, Y * k * (N / N)
    best = np.full((N, N), 9.0, np.float32)
    second = best.copy()
    pts = [(i + (j % 2) * 0.5, j * (8 / 8)) for j in range(-1, k + 1) for i in range(-1, k + 1)]
    for px, py in pts:
        d = np.hypot(u - px, (v - py) * 0.98)
        second = np.where(d < best, best, np.minimum(second, d))
        best = np.minimum(best, d)
    e = 1 - ss(0.02, 0.12, second - best)
    mid = norm(noise(171, 1.8, 2, 80))
    save("energy", np.clip(0.16 + 0.8 * e + 0.15 * mid, 0, 1), e, 0.4 * np.ones_like(e), 0.5, 1)


# ---- Character and weapon surfaces -------------------------------------------------------------------
def fabric():  # heavy twill
    k = 128
    u, v = X * k, Y * k
    tw = 0.5 + 0.5 * np.sin((u + v) * 2 * np.pi)
    warpy = 0.5 + 0.5 * np.sin(u * 4 * np.pi)
    mid = noise(181, 1.8, 4, 160)
    fine = noise(182, 0.4, 100, 512)
    big = noise(183, 2.4, 1, 12)
    fold = noise(184, 2.8, 2, 14, 1, 0.6)
    c = 0.62 + 0.10 * (tw - 0.5) + 0.03 * mid + 0.03 * fine + 0.03 * big
    save("fabric", c, tw * 0.35 + 0.10 * warpy + 1.5 * fold + 0.1 * mid, 0.88 + 0.03 * mid, 0.6, 0.5)


def webbing():  # nylon webbing with stitched rows
    k = 48
    p = (Y * k) % 1
    w = np.sin(p * np.pi) ** 0.6 * (0.6 + 0.4 * (np.floor(X * k * 2) % 2 == np.floor(Y * k) % 2))
    st = lines(Y * N, N / 4, 5, 2) * (((X * 40) % 1) < 0.62)
    mid = noise(191, 1.7, 4, 200)
    c = 0.46 + 0.10 * w + 0.03 * mid + 0.22 * st
    save("webbing", c, w * 0.7 + st * 0.8, 0.78 + 0.03 * mid, 0.6, 0.4)


def polymer():  # moulded grip polymer: fine stipple, faint flow
    mid = noise(201, 1.8, 4, 160)
    d, _ = cells(202, 9000, 1)
    st = 1 - ss(0.002, 0.0055, d[..., 0])
    sc = scratches(203, 70, 30, 200, None, 3.1, 0.8)
    c = 0.50 + 0.02 * mid + 0.03 * st + 0.07 * sc
    save("polymer", c, st * 0.5 + 0.05 * mid - 0.1 * sc, 0.60 + 0.03 * mid - 0.05 * sc, 0.35, 0.25)


def gunmetal():  # bead-blasted, phosphate finish; bright on rubbed scratches
    mid = noise(211, 1.8, 4, 160)
    fine = noise(212, 0.2, 120, 512)
    sc = scratches(213, 130, 30, 240, 0.0, 0.9, 0.7)
    big = noise(214, 2.4, 1, 10)
    c = 0.52 + 0.022 * mid + 0.018 * fine + 0.02 * big + 0.20 * sc
    save(
        "gunmetal",
        c[..., None] * np.array([0.98, 1.0, 1.025]),
        0.10 * fine - 0.2 * sc,
        0.40 + 0.04 * mid + 0.03 * fine - 0.08 * sc,
        0.2,
        0.3,
    )


ALL = [
    concrete,
    floor,
    enamel,
    steel,
    tread,
    bronze,
    corrugate,
    rubber,
    wood,
    ceramic,
    hazard,
    gravel,
    glass,
    glow,
    paint,
    energy,
    fabric,
    webbing,
    polymer,
    gunmetal,
]
MEAN = {}


def run(i):
    ALL[i]()
    n = ALL[i].__name__
    return n, MEAN[n]


if __name__ == "__main__":
    os.makedirs(OUT, exist_ok=True)
    only = sys.argv[2].split(",") if len(sys.argv) > 2 else None
    ids = [i for i, f in enumerate(ALL) if not only or f.__name__ in only]
    path = f"{OUT}/mean.json"
    mean = json.load(open(path)) if os.path.exists(path) else {}  # average albedo, used for bounced light
    with Pool(4) as p:
        for n, m in p.imap_unordered(run, ids):
            mean[n] = m
            print(n, end=" ", flush=True)
    print()
    json.dump(mean, open(path, "w"))
