// Convex-brush collision world (the approach Quake-lineage shooters use): every solid is a set of planes,
// the player is an axis-aligned hull swept against planes pushed out by the hull size. Sweeps are exact,
// so nothing can tunnel through a wall at any speed, and bullets get entry *and* exit points for free.

export const F_MOVE = 1; // blocks players
export const F_SHOT = 2; // blocks bullets
export const F_SIGHT = 4; // blocks vision (bots, flashes, network visibility)
export const F_ALL = 7;
export const F_CLIP = 8; // stops bodies only: grenades, bullets and eyes pass through
export const F_BODY = F_MOVE | F_CLIP; // everything a player bumps into

export interface BrushDef {
  /** Flat [nx,ny,nz,d]*: inside when n.p <= d. */
  planes: number[];
  min: [number, number, number];
  max: [number, number, number];
  mat: number;
  flags: number;
  tag?: string;
}

export interface Hit {
  t: number; // 0..1 along the sweep, 1 = no hit
  nx: number;
  ny: number;
  nz: number;
  mat: number;
  brush: number; // index into brushes (>= 0) or -1
  startSolid: boolean;
  exit: number; // for rays: fraction where the ray leaves the brush it hit
}
export const newHit = (): Hit => ({ t: 1, nx: 0, ny: 0, nz: 0, mat: 0, brush: -1, startSolid: false, exit: 1 });

const EPS = 0.001; // stop 1 mm short of surfaces so the next sweep never starts inside one

export class World {
  brushes: BrushDef[];
  private planes: Float64Array;
  private first: Int32Array;
  private count: Int32Array;
  private bb: Float64Array; // 6 per brush
  private flags: Uint8Array;
  // BVH, flattened. Leaf when left < 0.
  private nb: Float64Array;
  private left: Int32Array;
  private right: Int32Array;
  private lf: Int32Array;
  private lc: Int32Array;
  private order: Int32Array;
  private nodeCount = 0;
  private stack = new Int32Array(128);
  /** Doors, gates, deployed walls. Tested linearly, always few. */
  dynamic: { def: BrushDef; on: boolean; id: number }[] = [];
  private dynId = 1;

  constructor(brushes: BrushDef[]) {
    this.brushes = brushes;
    const n = brushes.length;
    let total = 0;
    for (const b of brushes) total += b.planes.length / 4;
    this.planes = new Float64Array(total * 4);
    this.first = new Int32Array(n);
    this.count = new Int32Array(n);
    this.bb = new Float64Array(n * 6);
    this.flags = new Uint8Array(n);
    let p = 0;
    for (let i = 0; i < n; i++) {
      const b = brushes[i]!;
      this.first[i] = p;
      this.count[i] = b.planes.length / 4;
      this.planes.set(b.planes, p * 4);
      p += b.planes.length / 4;
      this.bb.set([...b.min, ...b.max], i * 6);
      this.flags[i] = b.flags;
    }
    const cap = Math.max(1, n * 2);
    this.nb = new Float64Array(cap * 6);
    this.left = new Int32Array(cap).fill(-1);
    this.right = new Int32Array(cap).fill(-1);
    this.lf = new Int32Array(cap);
    this.lc = new Int32Array(cap);
    this.order = Int32Array.from({ length: n }, (_, i) => i);
    if (n) this.build(0, n);
  }

  private build(a: number, b: number): number {
    const id = this.nodeCount++;
    const o = id * 6,
      bb = this.bb,
      ord = this.order;
    let x0 = Infinity,
      y0 = Infinity,
      z0 = Infinity,
      x1 = -Infinity,
      y1 = -Infinity,
      z1 = -Infinity;
    for (let i = a; i < b; i++) {
      const k = ord[i]! * 6;
      x0 = Math.min(x0, bb[k]!);
      y0 = Math.min(y0, bb[k + 1]!);
      z0 = Math.min(z0, bb[k + 2]!);
      x1 = Math.max(x1, bb[k + 3]!);
      y1 = Math.max(y1, bb[k + 4]!);
      z1 = Math.max(z1, bb[k + 5]!);
    }
    this.nb.set([x0, y0, z0, x1, y1, z1], o);
    if (b - a <= 3) {
      this.lf[id] = a;
      this.lc[id] = b - a;
      return id;
    }
    // Surface-area heuristic over sorted centroids; maps are small so an exact sweep is affordable.
    let best = Infinity,
      bestAxis = 0,
      bestI = (a + b) >> 1;
    const n = b - a,
      la = new Float64Array(n);
    for (let axis = 0; axis < 3; axis++) {
      const s = ord.subarray(a, b);
      s.sort((p, q) => bb[p * 6 + axis]! + bb[p * 6 + 3 + axis]! - (bb[q * 6 + axis]! + bb[q * 6 + 3 + axis]!));
      const area = (m: number[]) => {
        const dx = m[3]! - m[0]!,
          dy = m[4]! - m[1]!,
          dz = m[5]! - m[2]!;
        return dx * dy + dy * dz + dz * dx;
      };
      const grow = (m: number[], k: number) => {
        for (let q = 0; q < 3; q++) {
          m[q] = Math.min(m[q]!, bb[k * 6 + q]!);
          m[q + 3] = Math.max(m[q + 3]!, bb[k * 6 + 3 + q]!);
        }
      };
      let m = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
      for (let i = 0; i < n; i++) {
        grow(m, s[i]!);
        la[i] = area(m) * (i + 1);
      }
      m = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
      for (let i = n - 1; i > 0; i--) {
        grow(m, s[i]!);
        const c = la[i - 1]! + area(m) * (n - i);
        if (c < best) {
          best = c;
          bestAxis = axis;
          bestI = a + i;
        }
      }
    }
    const s = ord.subarray(a, b),
      ax = bestAxis;
    s.sort((p, q) => bb[p * 6 + ax]! + bb[p * 6 + 3 + ax]! - (bb[q * 6 + ax]! + bb[q * 6 + 3 + ax]!));
    const l = this.build(a, bestI),
      r = this.build(bestI, b);
    this.left[id] = l;
    this.right[id] = r;
    return id;
  }

  addDynamic(def: BrushDef, on = true): number {
    const id = this.dynId++;
    this.dynamic.push({ def, on, id });
    return id;
  }
  setDynamic(id: number, on: boolean) {
    const d = this.dynamic.find((x) => x.id === id);
    if (d) d.on = on;
  }
  removeDynamic(id: number) {
    const i = this.dynamic.findIndex((x) => x.id === id);
    if (i >= 0) this.dynamic.splice(i, 1);
  }

  /** Sweep a box (half extents h) from s along d. h = 0 gives an exact ray. */
  trace(
    sx: number,
    sy: number,
    sz: number,
    dx: number,
    dy: number,
    dz: number,
    hx: number,
    hy: number,
    hz: number,
    mask: number,
    out: Hit,
  ): Hit {
    out.t = 1;
    out.nx = out.ny = out.nz = 0;
    out.mat = 0;
    out.brush = -1;
    out.startSolid = false;
    out.exit = 1;
    const ix = dx !== 0 ? 1 / dx : 1e30,
      iy = dy !== 0 ? 1 / dy : 1e30,
      iz = dz !== 0 ? 1 / dz : 1e30;
    const st = this.stack,
      nb = this.nb;
    let sp = 0;
    if (this.nodeCount) st[sp++] = 0;
    while (sp) {
      const id = st[--sp]!,
        o = id * 6;
      // Slab test against the node grown by the hull.
      let a = (nb[o]! - hx - EPS - sx) * ix,
        b = (nb[o + 3]! + hx + EPS - sx) * ix;
      let t0 = a < b ? a : b,
        t1 = a < b ? b : a;
      a = (nb[o + 1]! - hy - EPS - sy) * iy;
      b = (nb[o + 4]! + hy + EPS - sy) * iy;
      if (a > b) {
        const q = a;
        a = b;
        b = q;
      }
      if (a > t0) t0 = a;
      if (b < t1) t1 = b;
      a = (nb[o + 2]! - hz - EPS - sz) * iz;
      b = (nb[o + 5]! + hz + EPS - sz) * iz;
      if (a > b) {
        const q = a;
        a = b;
        b = q;
      }
      if (a > t0) t0 = a;
      if (b < t1) t1 = b;
      if (t1 < 0 || t0 > t1 || t0 > out.t) continue;
      const l = this.left[id]!;
      if (l < 0) {
        const f = this.lf[id]!,
          e = f + this.lc[id]!;
        for (let i = f; i < e; i++) {
          const k = this.order[i]!;
          if (this.flags[k]! & mask)
            this.clip(
              this.planes,
              this.first[k]!,
              this.count[k]!,
              k,
              this.brushes[k]!.mat,
              sx,
              sy,
              sz,
              dx,
              dy,
              dz,
              hx,
              hy,
              hz,
              out,
            );
        }
      } else {
        st[sp++] = l;
        st[sp++] = this.right[id]!;
      }
    }
    for (let i = 0; i < this.dynamic.length; i++) {
      const d = this.dynamic[i]!;
      if (d.on && d.def.flags & mask)
        this.clip(d.def.planes, 0, d.def.planes.length / 4, 100000 + d.id, d.def.mat, sx, sy, sz, dx, dy, dz, hx, hy, hz, out);
    }
    return out;
  }

  private clip(
    pl: ArrayLike<number>,
    first: number,
    count: number,
    id: number,
    mat: number,
    sx: number,
    sy: number,
    sz: number,
    dx: number,
    dy: number,
    dz: number,
    hx: number,
    hy: number,
    hz: number,
    out: Hit,
  ) {
    let enter = -1,
      leave = 1e30,
      cx = 0,
      cy = 0,
      cz = 0,
      startOut = false,
      endOut = false;
    for (let i = first, e = first + count; i < e; i++) {
      const o = i * 4,
        nx = pl[o]!,
        ny = pl[o + 1]!,
        nz = pl[o + 2]!;
      const D = pl[o + 3]! + (nx < 0 ? -nx : nx) * hx + (ny < 0 ? -ny : ny) * hy + (nz < 0 ? -nz : nz) * hz;
      const d1 = nx * sx + ny * sy + nz * sz - D;
      const dn = nx * dx + ny * dy + nz * dz;
      const d2 = d1 + dn;
      if (d1 > 0) startOut = true;
      if (d2 > 0) endOut = true;
      if (d1 > 0 && d2 >= d1) return; // moving away from an outside plane
      if (dn < 0) {
        // entering
        if (d1 > 0 && d2 > EPS) return; // never reaches it
        const f = (d1 - EPS) / -dn;
        if (d1 > 0 || f > enter) {
          const g = f < 0 ? 0 : f;
          if (d1 > 0 && g > enter) {
            enter = g;
            cx = nx;
            cy = ny;
            cz = nz;
          }
        }
      } else if (dn > 0) {
        // leaving
        const f = -d1 / dn;
        if (f < leave) leave = f;
      } else if (d1 > 0) return;
    }
    if (!startOut) {
      out.startSolid = true;
      if (!endOut || (hx === 0 && hy === 0 && hz === 0)) {
        out.t = 0;
        out.brush = id;
        out.mat = mat;
        out.exit = leave;
      }
      return;
    }
    if (enter < leave && enter > -1 && enter < out.t) {
      out.t = enter;
      out.nx = cx;
      out.ny = cy;
      out.nz = cz;
      out.mat = mat;
      out.brush = id;
      out.exit = leave;
    }
  }

  /** True when anything matching mask lies between two points. */
  blocked(ax: number, ay: number, az: number, bx: number, by: number, bz: number, mask: number): boolean {
    return this.trace(ax, ay, az, bx - ax, by - ay, bz - az, 0, 0, 0, mask, SCRATCH).t < 1 || SCRATCH.startSolid;
  }

  /** Box overlap test (box centre + half extents). */
  overlaps(x: number, y: number, z: number, hx: number, hy: number, hz: number, mask: number): boolean {
    this.trace(x, y, z, 0, 0, 0, hx, hy, hz, mask, SCRATCH);
    return SCRATCH.startSolid;
  }
}
const SCRATCH = newHit();

// ---- Brush constructors -------------------------------------------------------------------------

export function boxBrush(
  x0: number,
  y0: number,
  z0: number,
  x1: number,
  y1: number,
  z1: number,
  mat: number,
  flags = F_ALL,
  tag?: string,
): BrushDef {
  return {
    planes: [1, 0, 0, x1, -1, 0, 0, -x0, 0, 1, 0, y1, 0, -1, 0, -y0, 0, 0, 1, z1, 0, 0, -1, -z0],
    min: [x0, y0, z0],
    max: [x1, y1, z1],
    mat,
    flags,
    tag,
  };
}

/** Convex brush from outward faces (vertex loops). Adds the axial bevel planes that make box sweeps exact at slanted edges. */
export function hullBrush(faces: number[][][], mat: number, flags = F_ALL, tag?: string): BrushDef {
  const min: [number, number, number] = [Infinity, Infinity, Infinity],
    max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  const planes: number[] = [];
  const has = (x: number, y: number, z: number) => {
    for (let i = 0; i < planes.length; i += 4)
      if (planes[i]! * x + planes[i + 1]! * y + planes[i + 2]! * z > 0.99999) return true;
    return false;
  };
  const mid = [0, 0, 0];
  let nv = 0;
  for (const f of faces)
    for (const v of f) {
      nv++;
      for (let k = 0; k < 3; k++) {
        min[k] = Math.min(min[k]!, v[k]!);
        max[k] = Math.max(max[k]!, v[k]!);
        mid[k]! += v[k]!;
      }
    }
  for (let k = 0; k < 3; k++) mid[k]! /= nv;
  for (const f of faces) {
    // Newell normal: robust for any planar loop.
    let nx = 0,
      ny = 0,
      nz = 0;
    for (let i = 0; i < f.length; i++) {
      const a = f[i]!,
        b = f[(i + 1) % f.length]!;
      nx += (a[1]! - b[1]!) * (a[2]! + b[2]!);
      ny += (a[2]! - b[2]!) * (a[0]! + b[0]!);
      nz += (a[0]! - b[0]!) * (a[1]! + b[1]!);
    }
    let l = Math.hypot(nx, ny, nz) || 1;
    // Point every plane away from the centroid, so face winding can never produce an inside-out solid.
    if (nx * (f[0]![0]! - mid[0]!) + ny * (f[0]![1]! - mid[1]!) + nz * (f[0]![2]! - mid[2]!) < 0) l = -l;
    nx = nx / l + 0;
    ny = ny / l + 0;
    nz = nz / l + 0;
    if (!has(nx, ny, nz)) planes.push(nx, ny, nz, nx * f[0]![0]! + ny * f[0]![1]! + nz * f[0]![2]!);
  }
  const ax: [number, number, number, number][] = [
    [1, 0, 0, max[0]],
    [-1, 0, 0, -min[0]],
    [0, 1, 0, max[1]],
    [0, -1, 0, -min[1]],
    [0, 0, 1, max[2]],
    [0, 0, -1, -min[2]],
  ];
  for (const [x, y, z, d] of ax) if (!has(x, y, z)) planes.push(x, y, z, d);
  // Edge bevels: a box leaning in two directions needs the planes between its edges and the axes too, or bodies would
  // rest on invisible corners a few centimetres outside it. Straight and singly tilted shapes already have them all.
  const eq = (x: number, y: number, z: number) => {
    for (let i = 0; i < planes.length; i += 4) if (planes[i]! * x + planes[i + 1]! * y + planes[i + 2]! * z > 0.9999) return true;
    return false;
  };
  for (const f of faces)
    for (let i = 0; i < f.length; i++) {
      const a = f[i]!,
        b = f[(i + 1) % f.length]!,
        e = [b[0]! - a[0]!, b[1]! - a[1]!, b[2]! - a[2]!];
      for (let k = 0; k < 3; k++)
        for (const s of [-1, 1]) {
          const n = k === 0 ? [0, e[2]! * s, -e[1]! * s] : k === 1 ? [-e[2]! * s, 0, e[0]! * s] : [e[1]! * s, -e[0]! * s, 0],
            l = Math.hypot(n[0]!, n[1]!, n[2]!);
          if (l < 1e-4) continue;
          const x = n[0]! / l + 0,
            y = n[1]! / l + 0,
            z = n[2]! / l + 0;
          if (eq(x, y, z)) continue;
          const d = x * a[0]! + y * a[1]! + z * a[2]!;
          if (faces.every((g) => g.every((v) => x * v[0]! + y * v[1]! + z * v[2]! <= d + 1e-5))) planes.push(x, y, z, d);
        }
    }
  return { planes, min, max, mat, flags, tag };
}

/** Everything above a solid, up to `top`, as one convex block for bodies. Its sides stand straight over the solid's outline
 *  and its underside is the solid's own, so it is never felt by anyone walking beside or beneath. */
export function columnBrush(b: BrushDef, pts: number[][], top: number): BrushDef {
  const planes: number[] = [];
  for (let i = 0; i < b.planes.length; i += 4)
    if (b.planes[i + 1]! < -1e-6) planes.push(b.planes[i]!, b.planes[i + 1]!, b.planes[i + 2]!, b.planes[i + 3]!);
  // Outline seen from above (monotone chain), one vertical plane per edge.
  const p = pts.map((v) => [v[0]!, v[2]!] as const).sort((a, c) => a[0] - c[0] || a[1] - c[1]),
    cross = (o: readonly number[], a: readonly number[], c: readonly number[]) =>
      (a[0]! - o[0]!) * (c[1]! - o[1]!) - (a[1]! - o[1]!) * (c[0]! - o[0]!);
  const half = (l: typeof p) => {
    const h: (readonly [number, number])[] = [];
    for (const q of l) {
      while (h.length > 1 && cross(h[h.length - 2]!, h[h.length - 1]!, q) <= 1e-7) h.pop();
      h.push(q);
    }
    h.pop();
    return h;
  };
  const ring = [...half(p), ...half([...p].reverse())];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!,
      c = ring[(i + 1) % ring.length]!,
      l = Math.hypot(c[0] - a[0], c[1] - a[1]);
    if (l < 1e-6) continue;
    const nx = (c[1] - a[1]) / l,
      nz = -(c[0] - a[0]) / l;
    if (Math.max(Math.abs(nx), Math.abs(nz)) < 0.99999) planes.push(nx, 0, nz, nx * a[0] + nz * a[1]);
  }
  planes.push(1, 0, 0, b.max[0], -1, 0, 0, -b.min[0], 0, 1, 0, top, 0, -1, 0, -b.min[1], 0, 0, 1, b.max[2], 0, 0, -1, -b.min[2]);
  return { planes, min: [...b.min], max: [b.max[0], top, b.max[2]], mat: b.mat, flags: F_CLIP, tag: 'cap' };
}
