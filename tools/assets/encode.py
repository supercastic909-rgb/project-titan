"""Float buffers from the baker -> small images. Stored as sqrt(value / range), which keeps shadow detail in 8 bits."""

import sys, numpy as np
from PIL import Image

i, LM, RF = sys.argv[1], float(sys.argv[2]), float(sys.argv[3])
B = f"build/bake/{i}"
O = f"public/assets/map/{i}"


def load(e, ch):
    a = np.fromfile(f"{B}.{e}", np.float32)
    n = int(round((a.size / ch) ** 0.5))
    return a.reshape(n, n, ch)


rng = np.random.default_rng(1)


def enc(a, r):
    q = np.sqrt(np.clip(a / r, 0, 1)) * 255
    return np.clip(q + rng.random(q.shape) - 0.0, 0, 255).astype(np.uint8) if False else np.clip(q + 0.5, 0, 255).astype(np.uint8)


lm = load("lm", 3)
Image.fromarray(enc(lm, LM)).save(f"{O}_lm.webp", quality=93, method=5)
d = load("dir", 3)
n = d.shape[0] // 2
d = d.reshape(n, 2, n, 2, 3).mean((1, 3))
Image.fromarray(np.clip(d * 127.5 + 128, 0, 255).astype(np.uint8)).save(f"{O}_dir.webp", quality=88, method=5)
s = load("sun", 1)[..., 0]
g = np.clip(s * 255 + 0.5, 0, 255).astype(np.uint8)
Image.fromarray(np.stack([g] * 3, -1)).save(f"{O}_sun.webp", quality=78, method=5)
r = np.fromfile(f"{B}.refl", np.float32).reshape(-1, 256, 3)
Image.fromarray(enc(r, RF)).save(f"{O}_refl.webp", quality=92, method=5)
p = np.fromfile(f"{B}.probes", np.float32)
np.sqrt(np.clip(p / LM, 0, 1), out=p)
q = (p * 255 + 0.5).astype(np.uint8)
w = 1024
n = q.size // 3
h = -(-n // w)
im = np.zeros((h * w, 3), np.uint8)
im[:n] = q.reshape(-1, 3)
Image.fromarray(im.reshape(h, w, 3)).save(f"{O}_probes.png", optimize=True)
import os

print(
    "  "
    + ", ".join(
        f"{e} {os.path.getsize(O + e) / 1024:.0f} KB" for e in ("_lm.webp", "_dir.webp", "_sun.webp", "_refl.webp", "_probes.png")
    ),
    f"| mean light {lm[lm.sum(-1) > 0].mean():.3f}, max {lm.max():.1f}",
)
