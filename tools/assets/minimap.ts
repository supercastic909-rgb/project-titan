// Top-down map images for the minimap and the gate picker, drawn from collision and navigation, so they can never be wrong.
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { loadMap } from '../../src/shared/map/load.ts';
import { F_MOVE } from '../../src/shared/collision.ts';
export const PX = 10; // pixels per metre
function png(w: number, h: number, rgba: Uint8Array): Buffer {
  const crc = (b: Buffer) => {
      let c = ~0;
      for (const x of b) {
        c ^= x;
        for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
      }
      return ~c >>> 0;
    },
    ch = (t: string, d: Buffer) => {
      const b = Buffer.concat([Buffer.from(t), d]),
        o = Buffer.alloc(8 + b.length);
      o.writeUInt32BE(d.length, 0);
      b.copy(o, 4);
      o.writeUInt32BE(crc(b), 4 + b.length);
      return o;
    },
    hd = Buffer.alloc(13);
  hd.writeUInt32BE(w, 0);
  hd.writeUInt32BE(h, 4);
  hd.set([8, 6, 0, 0, 0], 8);
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) Buffer.from(rgba.buffer, y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    ch('IHDR', hd),
    ch('IDAT', deflateSync(raw, { level: 9 })),
    ch('IEND', Buffer.alloc(0)),
  ]);
}
mkdirSync('public/assets/ui', { recursive: true });
for (const id of ['cradle', 'range'] as const) {
  const { def, world, nav } = loadMap(id),
    b = def.bounds,
    W = Math.round((b.x1 - b.x0) * PX),
    H = Math.round((b.z1 - b.z0) * PX),
    near = new Float32Array(W * H).fill(1e9),
    hgt = new Float32Array(W * H),
    R = 14,
    img = new Uint8Array(W * H * 4),
    kind = new Uint8Array(W * H);
  for (let n = 0; n < nav.px.length; n++) {
    const cx = (nav.px[n]! - b.x0) * PX,
      cz = (nav.pz[n]! - b.z0) * PX,
      y = nav.py[n]!;
    for (let j = Math.max(0, Math.floor(cz - R)); j < Math.min(H, cz + R); j++)
      for (let i = Math.max(0, Math.floor(cx - R)); i < Math.min(W, cx + R); i++) {
        const d = (i + 0.5 - cx) ** 2 + (j + 0.5 - cz) ** 2 - y * 8,
          k = j * W + i;
        if (d < near[k]!) {
          near[k] = d;
          hgt[k] = y;
        }
      }
  }
  for (let j = 0; j < H; j++)
    for (let i = 0; i < W; i++) {
      const k = j * W + i;
      if (near[k]! > 1e8) continue;
      const x = b.x0 + (i + 0.5) / PX,
        z = b.z0 + (j + 0.5) / PX,
        y = hgt[k]!,
        lo = world.overlaps(x, y + 0.75, z, 0.02, 0.35, 0.02, F_MOVE),
        hi = world.overlaps(x, y + 2.35, z, 0.02, 0.2, 0.02, F_MOVE);
      kind[k] = lo ? (hi ? 3 : 2) : 1;
    }
  for (let j = 0; j < H; j++)
    for (let i = 0; i < W; i++) {
      const k = j * W + i,
        q = kind[k]!;
      let c = [0, 0, 0, 0];
      if (q === 1) {
        const s = 150 + Math.min(1, Math.max(0, hgt[k]!) / 3.2) * 62;
        c = [s * 0.97, s, s * 0.985, 215];
      } else if (q === 2) c = [88, 98, 98, 235];
      else if (q === 3) {
        let edge = false;
        for (let e = -2; e <= 2 && !edge; e++)
          for (let f = -2; f <= 2; f++) {
            const u = i + e,
              v = j + f;
            if (u >= 0 && v >= 0 && u < W && v < H && (kind[v * W + u] === 1 || kind[v * W + u] === 2)) {
              edge = true;
              break;
            }
          }
        c = edge ? [22, 30, 32, 250] : [22, 30, 32, 120];
      }
      img.set(c.map(Math.round), k * 4);
    }
  const f = `public/assets/ui/map_${id}.png`,
    p = png(W, H, img);
  writeFileSync(f, p);
  console.log(f, W, H, (p.length / 1024).toFixed(0), 'KB');
}
