// Turns a MapBuilder description into render geometry with lightmap charts, runs the light baker, and writes public/assets/map/*.
// Usage: node tools/assets/world.ts [cradle|range|all] [quality=1]
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { buildCradle } from '../../src/shared/map/cradle.ts';
import { buildRange } from '../../src/shared/map/range.ts';
import type { Face, MapBuilder, P3 } from '../../src/shared/map/kit.ts';
import { MATS } from '../../src/shared/map/materials.ts';
import { LIGHT, sunDir, PROBE } from '../../src/shared/map/light.ts';
import type { BrushDef } from '../../src/shared/collision.ts';
import { dress } from '../../src/shared/map/dress.ts';
import { DECALS } from '../../src/shared/map/decals.ts';

const EYE_MAX = 5.6; // nobody's camera gets higher than this, so faces that only look upward above it are never drawn
const PAD = 2; // atlas texels between charts
interface Chart {
  f: Face;
  org: P3;
  T: P3;
  B: P3;
  a0: number;
  b0: number;
  W: number;
  H: number;
  draw: boolean;
  x: number;
  y: number;
  w: number;
  h: number;
  tile: number;
  local: boolean;
  probe: number;
  zone: number;
  far: boolean;
  decal?: [number, number, number, number];
}
const dot = (a: P3, b: P3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: P3, b: P3): P3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: P3): P3 => {
  const l = Math.hypot(...a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const lin = (h: number): P3 => [(h >> 16) & 255, (h >> 8) & 255, h & 255].map((v) => (v / 255) ** 2.2) as P3;

class Solids {
  private cells = new Map<number, BrushDef[]>();
  private list: BrushDef[];
  constructor(l: BrushDef[]) {
    this.list = l;
    for (const b of l)
      for (let x = Math.floor(b.min[0] / 4); x <= Math.floor(b.max[0] / 4); x++)
        for (let z = Math.floor(b.min[2] / 4); z <= Math.floor(b.max[2] / 4); z++) {
          const k = x * 1000 + z;
          let c = this.cells.get(k);
          if (!c) this.cells.set(k, (c = []));
          c.push(b);
        }
  }
  inside(x: number, y: number, z: number): boolean {
    for (const b of this.cells.get(Math.floor(x / 4) * 1000 + Math.floor(z / 4)) ?? []) {
      if (x <= b.min[0] || x >= b.max[0] || y <= b.min[1] || y >= b.max[1] || z <= b.min[2] || z >= b.max[2]) continue;
      let ok = true;
      for (let i = 0; i < b.planes.length; i += 4)
        if (b.planes[i]! * x + b.planes[i + 1]! * y + b.planes[i + 2]! * z > b.planes[i + 3]! - 0.0005) {
          ok = false;
          break;
        }
      if (ok) return true;
    }
    return false;
  }
  get size() {
    return this.list.length;
  }
}

function frame(n: P3): { T: P3; B: P3 } {
  const T: P3 = Math.abs(n[1]) > 0.8 ? unit([1 - n[0] * n[0], -n[0] * n[1], -n[0] * n[2]]) : unit(cross([0, 1, 0], n));
  return { T, B: cross(T, n) };
}

function charts(def: MapBuilder): { list: Chart[]; solids: Solids } {
  const vis = def.brushes.filter((b) => b.col && b.faces.length),
    solids = new Solids(vis.map((b) => b.col!)),
    out: Chart[] = [],
    bd = def.bounds,
    zoneAt = zoner(def);
  for (const b of def.brushes)
    for (const f of b.faces) {
      const { T, B } = frame(f.n);
      let a0 = 1e9,
        a1 = -1e9,
        b0 = 1e9,
        b1 = -1e9;
      const c: P3 = [0, 0, 0];
      for (const v of f.v) {
        const a = dot(v, T),
          q = dot(v, B);
        a0 = Math.min(a0, a);
        a1 = Math.max(a1, a);
        b0 = Math.min(b0, q);
        b1 = Math.max(b1, q);
        for (let i = 0; i < 3; i++) c[i]! += v[i]! / f.v.length;
      }
      const W = a1 - a0,
        H = b1 - b0;
      if (W < 1e-4 || H < 1e-4) continue;
      const far = b.tag === 'far';
      let draw = f.glow > 0 || far;
      if (!draw) {
        // Keep a face when any sample just outside it is in the open, inside the bounds, and could be seen from a playable height.
        const nx = Math.min(24, Math.max(3, Math.ceil(W / 0.3))),
          ny = Math.min(24, Math.max(3, Math.ceil(H / 0.3)));
        const poly = f.v.map((v) => [dot(v, T), dot(v, B)] as const),
          inPoly = (a: number, q: number) => {
            let s = 0;
            for (let i = 0; i < poly.length; i++) {
              const p = poly[i]!,
                r = poly[(i + 1) % poly.length]!,
                k = (r[0] - p[0]) * (q - p[1]) - (r[1] - p[1]) * (a - p[0]);
              if (Math.abs(k) < 1e-9) continue;
              if (s && Math.sign(k) !== s) return false;
              s = Math.sign(k);
            }
            return true;
          };
        const d = dot(f.n, f.v[0]!);
        for (let i = 0; i < nx && !draw; i++)
          for (let j = 0; j < ny; j++) {
            const a = a0 + W * (0.03 + (0.94 * i) / (nx - 1)),
              q = b0 + H * (0.03 + (0.94 * j) / (ny - 1));
            if (!inPoly(a, q)) continue;
            const e = d + 0.006,
              x = T[0] * a + B[0] * q + f.n[0] * e,
              y = T[1] * a + B[1] * q + f.n[1] * e,
              z = T[2] * a + B[2] * q + f.n[2] * e;
            if (y < 0.001 || x < bd.x0 || x > bd.x1 || z < bd.z0 || z > bd.z1) continue;
            if (f.n[1] > 0.9 && y > EYE_MAX) continue;
            if (!solids.inside(x, y, z)) {
              draw = true;
              break;
            }
          }
      }
      const rotated =
          (Math.abs(f.n[0]) > 0.02 && Math.abs(f.n[0]) < 0.98) || (Math.abs(f.n[2]) > 0.02 && Math.abs(f.n[2]) < 0.98),
        z = zoneAt(c[0] + f.n[0] * 0.5, c[1] + f.n[1] * 0.5, c[2] + f.n[2] * 0.5);
      out.push({
        f,
        org: c,
        T,
        B,
        a0,
        b0,
        W,
        H,
        draw,
        x: 0,
        y: 0,
        w: 0,
        h: 0,
        tile: MATS[f.mat]!.tile,
        local: f.edge || rotated,
        probe: z,
        zone: z,
        far,
      });
    }
  for (const d of def.decals) {
    const r = DECALS[d.text];
    if (!r) throw new Error('decal ' + d.text);
    if (d.h < 0.05) continue;
    const up = d.up ?? [0, 1, 0],
      T = cross(up, d.n),
      B = cross(T, d.n),
      W = d.w || (d.h * r[2]) / r[3],
      o: P3 = [d.x + d.n[0] * 0.02, d.y + d.n[1] * 0.004, d.z + d.n[2] * 0.02],
      q = (a: number, b: number): P3 => [0, 1, 2].map((i) => o[i]! + (T[i]! * a * W) / 2 + (B[i]! * b * d.h) / 2) as P3;
    const f: Face = {
        v: [q(-1, 1), q(1, 1), q(1, -1), q(-1, -1)],
        n: d.n,
        mat: 14,
        tint: d.tint,
        dens: 0.5,
        edge: false,
        glow: 0,
      },
      z = zoneAt(...o);
    out.push({
      f,
      org: o,
      T,
      B,
      a0: dot(o, T) - W / 2,
      b0: dot(o, B) - d.h / 2,
      W,
      H: d.h,
      draw: true,
      x: 0,
      y: 0,
      w: 0,
      h: 0,
      tile: 1,
      local: true,
      probe: z,
      zone: z,
      far: false,
      decal: r,
    });
  }
  return { list: out, solids };
}
function zoner(def: MapBuilder): (x: number, y: number, z: number) => number {
  return (x, y, z) => {
    let best = 0,
      bd = 1e9;
    def.zones.forEach((q, i) => {
      const dx = Math.max(q.x0 - x, x - q.x1, 0),
        dz = Math.max(q.z0 - z, z - q.z1, 0),
        dy = Math.max((q.y0 ?? 0) - y, y - (q.y1 ?? 9), 0),
        d = dx * dx + dz * dz + dy * dy + (q.x1 - q.x0) * (q.z1 - q.z0) * 1e-5;
      if (d < bd) {
        bd = d;
        best = i;
      }
    });
    return best;
  };
}

/** Skyline packer. Returns false when the charts do not fit. */
function pack(list: Chart[], size: number, dens: number): boolean {
  for (const c of list) {
    const d = dens * c.f.dens;
    c.w = Math.max(2, Math.min(size - 8, Math.ceil(c.W * d) + 1));
    c.h = Math.max(2, Math.min(size - 8, Math.ceil(c.H * d) + 1));
  }
  const order = [...list].sort((a, b) => b.h - a.h || b.w - a.w);
  let sky: { x: number; y: number; w: number }[] = [{ x: 0, y: 0, w: size }];
  for (const c of order) {
    const w = c.w + PAD * 2,
      h = c.h + PAD * 2;
    let best = -1,
      by = 1e9,
      bx = 0;
    for (let i = 0; i < sky.length; i++) {
      const x = sky[i]!.x;
      if (x + w > size) break;
      let y = 0,
        k = i,
        left = w;
      while (left > 0) {
        y = Math.max(y, sky[k]!.y);
        left -= sky[k]!.w - (k === i ? 0 : 0);
        k++;
        if (k > sky.length) return false;
      }
      if (y + h <= size && y < by) {
        by = y;
        best = i;
        bx = x;
      }
    }
    if (best < 0) return false;
    c.x = bx + PAD;
    c.y = by + PAD;
    const next: typeof sky = [];
    for (const s of sky) {
      const e = s.x + s.w;
      if (e <= bx || s.x >= bx + w) {
        next.push(s);
        continue;
      }
      if (s.x < bx) next.push({ x: s.x, y: s.y, w: bx - s.x });
      if (e > bx + w) next.push({ x: bx + w, y: s.y, w: e - bx - w });
    }
    next.push({ x: bx, y: by + h, w });
    next.sort((a, b) => a.x - b.x);
    sky = [];
    for (const s of next) {
      const l = sky[sky.length - 1];
      if (l && l.y === s.y) l.w += s.w;
      else sky.push(s);
    }
  }
  return true;
}

class Out {
  parts: Buffer[] = [];
  i32(...v: number[]) {
    this.parts.push(Buffer.from(new Int32Array(v).buffer));
  }
  f32(...v: number[]) {
    this.parts.push(Buffer.from(new Float32Array(v).buffer));
  }
}

export async function bake(id: string, quality: number) {
  const t0 = performance.now(),
    def = id === 'range' ? buildRange() : buildCradle();
  if (id === 'cradle') dress(def, def.archEnd);
  const { list, solids } = charts(def),
    drawn = list.filter((c) => c.draw && c.f.dens > 0);
  const size = id === 'range' ? 1024 : 2048;
  let lo = 0.5,
    hi = 40;
  for (let i = 0; i < 18; i++) {
    const m = (lo + hi) / 2;
    if (pack(drawn, size, m)) lo = m;
    else hi = m;
  }
  if (!pack(drawn, size, lo)) throw new Error('atlas');
  const mean = JSON.parse(readFileSync('public/assets/tex/mean.json', 'utf8')) as Record<string, number[]>,
    sun = sunDir(def.sun);
  const area = drawn.reduce((s, c) => s + c.W * c.H, 0);
  console.log(
    `${id}: ${def.brushes.length} brushes, ${list.length} faces, ${drawn.length} drawn (${area.toFixed(0)} m2), ${lo.toFixed(1)} texels/m in ${size}², ${solids.size} solids, ${def.lamps.length} lamps, ${def.zones.length} zones`,
  );
  // Reflection probes: one per zone, at head height in its most open spot.
  const probes = def.zones.map((z) => {
    let best: P3 = [(z.x0 + z.x1) / 2, (z.y0 ?? 0) + 1.7, (z.z0 + z.z1) / 2],
      bs = -1;
    for (let i = 0; i < 9; i++)
      for (let j = 0; j < 9; j++) {
        const x = z.x0 + (z.x1 - z.x0) * (0.14 + 0.09 * i),
          q = z.z0 + (z.z1 - z.z0) * (0.14 + 0.09 * j),
          y = (z.y0 ?? 0) + 1.7;
        let clear = 0;
        for (let r = 0.4; r < 4; r += 0.4) {
          let ok = true;
          for (let a = 0; a < 8; a++)
            if (solids.inside(x + Math.cos(a * 0.785) * r, y, q + Math.sin(a * 0.785) * r)) {
              ok = false;
              break;
            }
          if (!ok) break;
          clear = r;
        }
        const s = clear - 0.05 * Math.hypot(x - (z.x0 + z.x1) / 2, q - (z.z0 + z.z1) / 2);
        if (s > bs) {
          bs = s;
          best = [x, y, q];
        }
      }
    return best;
  });
  const bd = def.bounds,
    g = { nx: Math.ceil((bd.x1 - bd.x0) / PROBE.step) + 1, nz: Math.ceil((bd.z1 - bd.z0) / PROBE.step) + 1 };
  const o = new Out();
  o.i32(0x4b414254, 3, size, list.length, solidsOf(def).length, def.lamps.length, probes.length, g.nx, PROBE.ys.length, g.nz);
  o.f32(
    quality,
    ...sun,
    ...LIGHT.sun,
    LIGHT.sunSize,
    ...LIGHT.zenith,
    ...LIGHT.horizon,
    ...LIGHT.ground,
    ...LIGHT.glow,
    bd.x0,
    bd.z0,
    PROBE.step,
    ...PROBE.ys,
  );
  for (const c of list) {
    const m = mean[MATS[c.f.mat]!.name]!,
      t = lin(c.f.tint),
      k = c.draw && c.f.dens > 0 ? 1 : 0;
    o.i32(c.f.v.length, k, c.f.glow > 0 || c.decal ? 1 : 0, c.x, c.y, c.w, c.h);
    o.f32(c.a0, c.b0, c.W, c.H, ...c.T, ...c.B, ...c.f.n, m[0]! * t[0], m[1]! * t[1], m[2]! * t[2], c.f.glow);
    c.f.v.forEach((v, i) => o.f32(...v, ...(c.f.sn?.[i] ?? c.f.n)));
  }
  for (const s of solidsOf(def)) {
    o.i32(s.planes.length / 4);
    o.f32(...s.min, ...s.max, ...s.planes);
  }
  for (const l of def.lamps) {
    const c = lin(l.color);
    o.f32(l.x, l.y, l.z, l.r, c[0] * l.power, c[1] * l.power, c[2] * l.power, l.dx ?? 0, l.dy ?? 0, l.dz ?? 0, l.cone ?? -2);
  }
  for (const p of probes) o.f32(...p);
  mkdirSync('build/bake', { recursive: true });
  mkdirSync('public/assets/map', { recursive: true });
  writeFileSync(`build/bake/${id}.scene`, Buffer.concat(o.parts));
  const exe = 'build/bake/baker';
  if (!existsSync(exe) || statSync(exe).mtimeMs < statSync('native/baker.cpp').mtimeMs)
    execFileSync('g++', ['-O3', '-march=native', '-ffast-math', '-std=c++20', '-pthread', '-o', exe, 'native/baker.cpp'], {
      stdio: 'inherit',
    });
  execFileSync(exe, [`build/bake/${id}.scene`, `build/bake/${id}`], { stdio: 'inherit' });
  execFileSync('python3', ['tools/assets/encode.py', id, String(LIGHT.lmRange), String(LIGHT.reflRange)], { stdio: 'inherit' });
  writeFileSync(`public/assets/map/${id}.json`, JSON.stringify(mesh(def, list, size, probes, g)));
  console.log(`${id} done in ${((performance.now() - t0) / 1000).toFixed(1)} s`);
}
const solidsOf = (def: MapBuilder) =>
  def.brushes.filter((b) => b.col && b.faces.length && b.faces.some((f) => f.glow === 0)).map((b) => b.col!);

/** Vertex layout, 36 bytes: position f32x3 | uv f16-ish i16x2 (1/512 tile) | lightmap u16x2 | normal i8x3 + layer u8 | tangent i8x3 + probe u8 | tint u8x3 + flags u8 | edge u16x2 x2 (mm) */
function mesh(def: MapBuilder, list: Chart[], size: number, probes: P3[], g: { nx: number; nz: number }) {
  const groups = new Map<string, Chart[]>();
  for (const c of list)
    if (c.draw) {
      const k = c.decal
        ? 'decal'
        : c.far
          ? c.f.glow > 0
            ? 'farglow'
            : Math.hypot(c.org[0], c.org[2]) > 88 && !(Math.abs(c.org[0]) < 45 && c.org[2] < -60 && c.org[2] > -100)
              ? 'far2'
              : 'far1'
          : c.f.glow > 0
            ? 'glow'
            : `${Math.floor(c.org[0] / 14)},${Math.floor(c.org[2] / 14)}`;
      let l = groups.get(k);
      if (!l) groups.set(k, (l = []));
      l.push(c);
    }
  let nv = 0,
    ni = 0;
  for (const l of groups.values())
    for (const c of l) {
      nv += c.f.v.length;
      ni += (c.f.v.length - 2) * 3;
    }
  const S = 36,
    buf = new ArrayBuffer(nv * S),
    dv = new DataView(buf),
    idx = new Uint32Array(ni),
    chunks: { first: number; count: number; glow: number; far: number; min: P3; max: P3 }[] = [];
  let v = 0,
    i = 0;
  for (const [k, l] of groups) {
    const ch = {
      first: i,
      count: 0,
      glow: k === 'decal' ? 2 : k.endsWith('glow') ? 1 : 0,
      far: k === 'far2' ? 2 : k.startsWith('far') ? 1 : 0,
      min: [1e9, 1e9, 1e9] as P3,
      max: [-1e9, -1e9, -1e9] as P3,
    };
    l.sort((a, b) => b.W * b.H - a.W * a.H);
    for (const c of l) {
      const base = v,
        f = c.f,
        ou = c.local ? c.a0 : 0,
        ov = c.local ? c.b0 : 0;
      f.v.forEach((p, j) => {
        const a = dot(p, c.T),
          b = dot(p, c.B),
          at = v * S,
          n = f.sn?.[j] ?? f.n;
        // One millimetre of overlap hides T-junction cracks between neighbouring brushes.
        const ga = ((a - c.a0) / c.W) * 2 - 1,
          gb = ((b - c.b0) / c.H) * 2 - 1,
          q: P3 = [0, 1, 2].map((m) => p[m]! + (c.T[m]! * ga + c.B[m]! * gb) * 0.001) as P3;
        for (let m = 0; m < 3; m++) {
          dv.setFloat32(at + m * 4, q[m]!, true);
          ch.min[m] = Math.min(ch.min[m]!, q[m]!);
          ch.max[m] = Math.max(ch.max[m]!, q[m]!);
        }
        const cl = (x: number, r: number) => Math.max(-r, Math.min(r, Math.round(x)));
        const D = c.decal;
        if (D) {
          dv.setInt16(at + 12, cl((D[0] + (D[2] * (ga + 1)) / 2) * 32767, 32767), true);
          dv.setInt16(at + 14, cl((D[1] + (D[3] * (gb + 1)) / 2) * 32767, 32767), true);
        } else {
          dv.setInt16(at + 12, cl(((a - ou) / c.tile) * 512, 32767), true);
          dv.setInt16(at + 14, cl(((b - ov) / c.tile) * 512, 32767), true);
        }
        dv.setUint16(at + 16, Math.round(((c.x + 0.5 + ((a - c.a0) / c.W) * (c.w - 1)) / size) * 65535), true);
        dv.setUint16(at + 18, Math.round(((c.y + 0.5 + ((b - c.b0) / c.H) * (c.h - 1)) / size) * 65535), true);
        for (let m = 0; m < 3; m++) {
          dv.setInt8(at + 20 + m, Math.round(n[m]! * 127));
          dv.setInt8(at + 24 + m, Math.round(c.T[m]! * 127));
        }
        dv.setUint8(at + 23, f.mat);
        dv.setUint8(at + 27, c.probe);
        dv.setUint8(at + 28, (f.tint >> 16) & 255);
        dv.setUint8(at + 29, (f.tint >> 8) & 255);
        dv.setUint8(at + 30, f.tint & 255);
        dv.setUint8(at + 31, (f.edge ? 1 : 0) | (f.glow > 0 ? 2 : 0) | (f.dens === 0 ? 4 : 0));
        dv.setUint8(at + 32, Math.round(((ga + 1) / 2) * 255));
        dv.setUint8(at + 33, Math.round(((gb + 1) / 2) * 255));
        dv.setUint8(at + 34, Math.min(255, Math.round(c.W * 20)));
        dv.setUint8(at + 35, Math.min(255, Math.round(c.H * 20)));
        v++;
      });
      for (let j = 2; j < f.v.length; j++) {
        idx[i++] = base;
        idx[i++] = base + j - 1;
        idx[i++] = base + j;
      }
    }
    ch.count = i - ch.first;
    chunks.push(ch);
  }
  const vb = Buffer.from(buf),
    hash = createHash('sha1').update(vb).digest('hex').slice(0, 10);
  console.log(`mesh: ${nv} vertices, ${ni / 3} triangles, ${chunks.length} chunks, ${(vb.length / 1e6).toFixed(2)} MB`);
  return {
    id: def.name,
    hash,
    stride: S,
    nv,
    ni,
    size,
    vb: vb.toString('base64'),
    ib: Buffer.from(idx.buffer).toString('base64'),
    chunks,
    probes,
    zones: def.zones,
    grid: { ...g, x0: def.bounds.x0, z0: def.bounds.z0, step: PROBE.step, ys: PROBE.ys },
  };
}

if (process.argv[1]?.endsWith('world.ts')) {
  const w = process.argv[2] ?? 'all',
    q = +(process.argv[3] ?? 1);
  for (const id of w === 'all' ? ['cradle', 'range'] : [w]) await bake(id, q);
}
