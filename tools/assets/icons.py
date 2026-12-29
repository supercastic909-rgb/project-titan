"""Weapon and ability icons, rasterised from the real models so the picture always matches the gun. White on transparent."""

import base64, json, sys
import numpy as np
from PIL import Image

D = json.load(open("public/assets/models/guns.json"))
SS = 4
VIEW = {"flare": 1, "shroud": 1, "mimic": 0, "dart": 0, "bulkhead": 2, "igniter": 1}


def tris(m):
    v = np.frombuffer(base64.b64decode(m["vb"]), np.uint8).reshape(-1, 28)
    P = v[:, :12].copy().view("<f4")
    N = v[:, 12:15].copy().view("i1") / 127.0
    mat = v[:, 15]
    tint = v[:, 20:23] / 255.0
    bone = v[:, 24]
    I = np.frombuffer(base64.b64decode(m["ib"]), "<u4" if m["big"] else "<u2")[
        m["lods"][0][0] : m["lods"][0][0] + m["lods"][0][1]
    ].reshape(-1, 3)
    hide = [i for i, b in enumerate(m["bones"]) if b in ("shell", "loader", "frame")]
    I = I[~np.isin(bone[I[:, 0]], hide)]
    return P, N, mat, tint, I


def draw(name, W=440, H=170):
    P, N, mat, tint, I = tris(D[name])
    view = VIEW.get(name)
    if view is None or view == 0:
        X, Y, Z, nz = -P[:, 2], P[:, 1], P[:, 0], N[:, 0]
    else:
        X, Y, Z, nz = P[:, 0], P[:, 1], P[:, 2], N[:, 2]
    if view is not None:
        a = 0.35
        Y2 = Y * np.cos(a) - Z * np.sin(a) * -1 * 0.0
        Y = Y2
    x0, x1, y0, y1 = X[I].min(), X[I].max(), Y[I].min(), Y[I].max()
    w, h = W * SS, H * SS
    s = min((w - 24) / (x1 - x0), (h - 24) / (y1 - y0))
    sx = (X - (x0 + x1) / 2) * s + w / 2
    sy = h / 2 - (Y - (y0 + y1) / 2) * s
    depth = np.full((h, w), -1e9, np.float32)
    val = np.zeros((h, w), np.float32)
    part = np.zeros((h, w), np.int32)
    lum = tint @ [0.3, 0.6, 0.1]
    for t in I:
        ax, ay, bx, by, cx, cy = sx[t[0]], sy[t[0]], sx[t[1]], sy[t[1]], sx[t[2]], sy[t[2]]
        i0, i1 = int(max(0, min(ax, bx, cx))), int(min(w - 1, max(ax, bx, cx)) + 1)
        j0, j1 = int(max(0, min(ay, by, cy))), int(min(h - 1, max(ay, by, cy)) + 1)
        d = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay)
        if abs(d) < 1e-6 or i1 <= i0 or j1 <= j0:
            continue
        gx, gy = np.meshgrid(np.arange(i0, i1) + 0.5, np.arange(j0, j1) + 0.5)
        u = ((bx - gx) * (cy - gy) - (cx - gx) * (by - gy)) / d
        v = ((cx - gx) * (ay - gy) - (ax - gx) * (cy - gy)) / d
        k = 1 - u - v
        ins = (u >= -0.001) & (v >= -0.001) & (k >= -0.001)
        if not ins.any():
            continue
        z = u * Z[t[0]] + v * Z[t[1]] + k * Z[t[2]]
        D0 = depth[j0:j1, i0:i1]
        m = ins & (z > D0)
        D0[m] = z[m]
        val[j0:j1, i0:i1][m] = (u * nz[t[0]] + v * nz[t[1]] + k * nz[t[2]])[m] * 0.5 + 0.5 * np.clip(lum[t[0]] * 1.5, 0.3, 1)
        part[j0:j1, i0:i1][m] = int(mat[t[0]]) + 1
    solid = part > 0
    e = np.zeros_like(solid)  # gaps where depth or material jumps: reads as separate plates
    for dx, dy in ((2, 0), (0, 2), (-2, 0), (0, -2)):
        S = np.roll(np.roll(depth, dy, 0), dx, 1)
        Q = np.roll(np.roll(part, dy, 0), dx, 1)
        e |= solid & (Q > 0) & (((S - depth) > 0.006) | ((Q != part) & (S >= depth - 0.001)))
    a = np.where(solid, np.where(e, 0.22, np.clip(0.62 + 0.45 * (val - 0.5), 0.5, 1.0)), 0)
    im = Image.fromarray((a * 255).astype("uint8")).resize((W, H), Image.LANCZOS)
    out = Image.new("RGBA", (W, H), (255, 255, 255, 0))
    out.putalpha(im)
    return out


for n in sys.argv[1:] or [
    "rivet",
    "anvil",
    "sinter",
    "slag",
    "temper",
    "ingot",
    "awl",
    "tine",
    "flare",
    "shroud",
    "dart",
    "mimic",
    "bulkhead",
    "igniter",
]:
    im = draw(n) if n not in VIEW else draw(n, 200, 200)
    im.save(f"public/assets/ui/i_{n}.webp", lossless=True, method=6)
