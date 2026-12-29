import json, sys
from PIL import Image, ImageDraw, ImageFont

D = json.load(open("build/map-debug.json"))
S = 16
b = D["bounds"]
W = int((b["x1"] - b["x0"]) * S)
H = int((b["z1"] - b["z0"]) * S)
im = Image.new("RGB", (W, H), (30, 32, 36))
dr = ImageDraw.Draw(im, "RGBA")
P = lambda x, z: ((x - b["x0"]) * S, (z - b["z0"]) * S)
fs = sorted(D["faces"], key=lambda f: max(v[1] for v in f["v"]))
CEIL = float(sys.argv[1]) if len(sys.argv) > 1 else 3.0
for f in fs:
    y = max(v[1] for v in f["v"])
    lo = min(v[1] for v in f["v"])
    if lo > CEIL and y < 14 and not (6.4 <= y <= 10.3 and lo >= 6.4 and False):
        if y >= 6.4:
            col = (70, 74, 82, 255) if y < 8.05 else None
        else:
            col = None
        if col is None:
            continue
        if y > 8.5:
            continue
        dr.polygon([P(v[0], v[2]) for v in f["v"]], fill=col, outline=(50, 54, 60, 255))
        continue
    t = f["t"]
    k = 0.5 + min(y, 3) / 3 * 0.5
    dr.polygon(
        [P(v[0], v[2]) for v in f["v"]],
        fill=(int((t >> 16 & 255) * k), int((t >> 8 & 255) * k), int((t & 255) * k), 255),
        outline=(40, 40, 40, 140),
    )
if "--nav" in sys.argv:
    for x, y, z, c in D["nav"]:
        px, pz = P(x, z)
        q = (80, 200, 120, 150) if y < 0.3 else (240, 200, 60, 190)
        dr.ellipse([px - 1.6, pz - 1.6, px + 1.6, pz + 1.6], fill=q)
for g in D["gates"]:
    x0, _, z0, x1, _, z1 = g["box"]
    dr.rectangle([*P(x0, z0), *P(x1, z1)], fill=(255, 60, 60, 255))
    dr.text(P(x0, z1), g["name"], fill=(255, 160, 160))
for g in D["barriers"]:
    x0, _, z0, x1, _, z1 = g["box"]
    dr.rectangle([*P(x0, z0), *P(x1, z1)], fill=(80, 160, 255, 200) if g["team"] else (255, 170, 60, 200))
for s in D["sites"]:
    dr.rectangle([*P(s["x0"], s["z0"]), *P(s["x1"], s["z1"])], outline=(255, 255, 120, 255), width=2)
for s in D["spots"]:
    x, z = P(s["x"], s["z"])
    c = {"A": (90, 220, 210), "B": (255, 140, 90), "M": (255, 220, 80), "r": (200, 200, 200)}[s["use"][0]]
    dr.ellipse([x - 4, z - 4, x + 4, z + 4], outline=c, width=2)
    if s["use"].endswith("hold"):
        lx, lz = s["lx"] - s["x"], s["lz"] - s["z"]
        l = (lx * lx + lz * lz) ** 0.5 or 1
        dr.line([x, z, x + lx / l * 22, z + lz / l * 22], fill=c)
for k, c in (("att", (255, 120, 40)), ("def", (60, 150, 255)), ("dm", (230, 80, 230))):
    for s in D["spawns"][k]:
        x, z = P(s["x"], s["z"])
        dr.rectangle([x - 3, z - 3, x + 3, z + 3], fill=c)
for z in D["zones"]:
    x, y = P((z["x0"] + z["x1"]) / 2, (z["z0"] + z["z1"]) / 2)
    dr.text((x - 20, y - 5), z["name"], fill=(255, 255, 255, 255))
im.save("build/map-top.png")
print(im.size)
