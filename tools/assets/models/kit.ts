// Hard-surface modelling in code. Every corner is chamfered and its normals are blended across the chamfer,
// which is what makes game-ready metal look machined instead of made of cardboard.
export type P2 = [number, number];
export type V3 = [number, number, number];
export const L = {
  concrete: 0,
  floor: 1,
  enamel: 2,
  steel: 3,
  tread: 4,
  bronze: 5,
  corrugate: 6,
  rubber: 7,
  wood: 8,
  ceramic: 9,
  hazard: 10,
  gravel: 11,
  glass: 12,
  glow: 13,
  paint: 14,
  energy: 15,
  fabric: 16,
  webbing: 17,
  polymer: 18,
  gun: 19,
} as const;
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  len = (a: V3) => Math.hypot(a[0], a[1], a[2]);
export const unit = (a: V3): V3 => {
  const l = len(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
export const crossV = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export type M34 = number[]; // row-major 3x4
export const ID: M34 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
export const mulM = (a: M34, b: M34): M34 => {
  const o = new Array<number>(12);
  for (let r = 0; r < 3; r++)
    for (let c = 0; c < 4; c++)
      o[r * 4 + c] = a[r * 4]! * b[c]! + a[r * 4 + 1]! * b[4 + c]! + a[r * 4 + 2]! * b[8 + c]! + (c === 3 ? a[r * 4 + 3]! : 0);
  return o;
};
export const TR = (x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, s = 1): M34 => {
  const cx = Math.cos(rx),
    sx = Math.sin(rx),
    cy = Math.cos(ry),
    sy = Math.sin(ry),
    cz = Math.cos(rz),
    sz = Math.sin(rz);
  /* Y * X * Z */ return [
    (cy * cz + sy * sx * sz) * s,
    (-cy * sz + sy * sx * cz) * s,
    sy * cx * s,
    x,
    cx * sz * s,
    cx * cz * s,
    -sx * s,
    y,
    (-sy * cz + cy * sx * sz) * s,
    (sy * sz + cy * sx * cz) * s,
    cy * cx * s,
    z,
  ];
};

/** Round or chamfer polygon corners. r may be one radius or one per vertex. */
export function round(p: P2[], r: number | number[], seg = 3): P2[] {
  const out: P2[] = [],
    n = p.length;
  for (let i = 0; i < n; i++) {
    const q = Array.isArray(r) ? r[i % r.length]! : r,
      a = p[(i + n - 1) % n]!,
      b = p[i]!,
      c = p[(i + 1) % n]!;
    if (q <= 0) {
      out.push(b);
      continue;
    }
    const u: P2 = [a[0] - b[0], a[1] - b[1]],
      v: P2 = [c[0] - b[0], c[1] - b[1]],
      lu = Math.hypot(...u),
      lv = Math.hypot(...v),
      cs = (u[0] * v[0] + u[1] * v[1]) / (lu * lv),
      an = Math.acos(Math.max(-1, Math.min(1, cs)));
    const d =
        an > 3.05
          ? Math.min(q, lu * 0.3, lv * 0.3)
          : Math.min(
              q / Math.tan(an / 2),
              lu * 0.48,
              lv * 0.48,
            ) /* near-straight corners still emit seg + 1 points, so paired outlines stay paired */,
      A: P2 = [b[0] + (u[0] / lu) * d, b[1] + (u[1] / lu) * d],
      C: P2 = [b[0] + (v[0] / lv) * d, b[1] + (v[1] / lv) * d];
    if (seg < 1) {
      out.push(A, C);
      continue;
    }
    for (let k = 0; k <= seg; k++) {
      const t = k / seg,
        s = 1 - t;
      out.push([A[0] * s * s + 2 * b[0] * s * t + C[0] * t * t, A[1] * s * s + 2 * b[1] * s * t + C[1] * t * t]);
    }
  }
  return out;
}
const areaOf = (p: P2[]) => {
  let s = 0;
  for (let i = 0; i < p.length; i++) {
    const a = p[i]!,
      b = p[(i + 1) % p.length]!;
    s += a[0] * b[1] - b[0] * a[1];
  }
  return s / 2;
};
function inset(p: P2[], d: number): P2[] {
  const n = p.length,
    out: P2[] = [];
  for (let i = 0; i < n; i++) {
    const a = p[(i + n - 1) % n]!,
      b = p[i]!,
      c = p[(i + 1) % n]!,
      e0 = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1,
      e1 = Math.hypot(c[0] - b[0], c[1] - b[1]) || 1,
      n0: P2 = [-(b[1] - a[1]) / e0, (b[0] - a[0]) / e0],
      n1: P2 = [-(c[1] - b[1]) / e1, (c[0] - b[0]) / e1],
      k = 1 + n0[0] * n1[0] + n0[1] * n1[1],
      m = d / Math.max(k, 0.35);
    out.push([b[0] + (n0[0] + n1[0]) * m, b[1] + (n0[1] + n1[1]) * m]);
  }
  return out;
}
function ears(p: P2[]): number[] {
  const ix = p.map((_, i) => i),
    out: number[] = [],
    cr = (a: P2, b: P2, c: P2) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  let guard = 0;
  while (ix.length > 3 && guard++ < 4000) {
    let best = -1,
      bq = -1;
    for (let i = 0; i < ix.length; i++) {
      const a = p[ix[(i + ix.length - 1) % ix.length]!]!,
        b = p[ix[i]!]!,
        c = p[ix[(i + 1) % ix.length]!]!,
        k = cr(a, b, c);
      if (k <= 1e-14) continue;
      let ok = true;
      for (const j of ix) {
        const q = p[j]!;
        if (q === a || q === b || q === c) continue;
        if (cr(a, b, q) >= -1e-14 && cr(b, c, q) >= -1e-14 && cr(c, a, q) >= -1e-14) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;
      const l = Math.max(Math.hypot(a[0] - c[0], a[1] - c[1]), 1e-9),
        qv = k / (l * l);
      if (qv > bq) {
        bq = qv;
        best = i;
      }
    }
    if (best < 0) best = 0;
    out.push(ix[(best + ix.length - 1) % ix.length]!, ix[best]!, ix[(best + 1) % ix.length]!);
    ix.splice(best, 1);
  }
  out.push(ix[0]!, ix[1]!, ix[2]!);
  return out;
}

export class Mesh {
  pos: number[] = [];
  nrm: number[] = [];
  uv: number[] = [];
  mat: number[] = [];
  tint: number[] = [];
  skin: number[] = [];
  idx: number[] = [];
  ao: number[] = [];
  bones: string[] = [];
  meta: Record<string, unknown> = {};
  private T: M34 = ID;
  private layer = 19;
  private col = 0xffffff;
  private tile = 0.35;
  private bone = 0;
  private wear = 0.3;
  private flip = false;
  /** Set the current surface: texture layer, tint, texture size in metres, chamfer brightness. */
  use(layer: number, tint = 0xffffff, tile = 0.35, wear = 0.3): this {
    this.layer = layer;
    this.col = tint;
    this.tile = tile;
    this.wear = wear;
    return this;
  }
  part(name: string): this {
    let i = this.bones.indexOf(name);
    if (i < 0) {
      i = this.bones.length;
      this.bones.push(name);
    }
    this.bone = i;
    return this;
  }
  at(m: M34, fn: () => void): this {
    const t = this.T;
    this.T = mulM(t, m);
    fn();
    this.T = t;
    return this;
  }
  /** Draw fn again mirrored across x = 0. */
  sym(fn: () => void): this {
    fn();
    const t = this.T,
      f = this.flip;
    this.T = mulM(t, [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]);
    this.flip = !f;
    fn();
    this.T = t;
    this.flip = f;
    return this;
  }
  private shade(edge: number): number {
    if (this.col === 0xff00ff) return this.col;
    /* agent colour key */ const k = edge * this.wear,
      c = this.col,
      m = (s: number) => Math.round(((c >> s) & 255) * (1 - k) + 226 * k);
    return (m(16) << 16) | (m(8) << 8) | m(0);
  }
  v(p: V3, n: V3, uv: P2, edge = 0): number {
    const t = this.T,
      i = this.pos.length / 3;
    this.pos.push(
      t[0]! * p[0] + t[1]! * p[1] + t[2]! * p[2] + t[3]!,
      t[4]! * p[0] + t[5]! * p[1] + t[6]! * p[2] + t[7]!,
      t[8]! * p[0] + t[9]! * p[1] + t[10]! * p[2] + t[11]!,
    );
    this.nrm.push(
      ...unit([
        t[0]! * n[0] + t[1]! * n[1] + t[2]! * n[2],
        t[4]! * n[0] + t[5]! * n[1] + t[6]! * n[2],
        t[8]! * n[0] + t[9]! * n[1] + t[10]! * n[2],
      ]),
    );
    this.uv.push(uv[0] / this.tile, uv[1] / this.tile);
    this.mat.push(this.layer);
    this.tint.push(this.shade(edge));
    this.skin.push(this.bone, this.bone, 255, 0);
    this.ao.push(1);
    return i;
  }
  tri(a: number, b: number, c: number) {
    if (this.flip) this.idx.push(a, c, b);
    else this.idx.push(a, b, c);
  }
  /** Quad a-b-c-d, counter-clockwise seen from outside. */
  quad(a: number, b: number, c: number, d: number) {
    this.tri(a, b, c);
    this.tri(a, c, d);
  }

  /** Extrude a side profile. Profile is [z, y] with -z forward, extruded across x from x0 to x1. axis: 'x' (default) | 'y' ([x,z]) | 'z' ([x,y]). */
  ext(poly: P2[], x0: number, x1: number, bev = 0.0015, axis: 'x' | 'y' | 'z' = 'x', smooth = 0.75): this {
    let p = poly;
    const at = (u: number, v: number, w: number): V3 => (axis === 'x' ? [w, v, u] : axis === 'y' ? [u, w, v] : [u, v, w]);
    // Orientation: make the outline run so that the 2D normal (dy, -dx) points outward.
    if (areaOf(p) < 0) p = [...p].reverse();
    const n = p.length,
      b = Math.min(bev, Math.abs(x1 - x0) * 0.45),
      q = inset(p, b),
      hand = axis === 'x' ? -1 : axis === 'y' ? -1 : 1; // sign of (u x v) . w
    const en: P2[] = p.map((a, i) => {
      const c = p[(i + 1) % n]!,
        l = Math.hypot(c[0] - a[0], c[1] - a[1]) || 1;
      return [(c[1] - a[1]) / l, -(c[0] - a[0]) / l];
    });
    const vn = (i: number, e: number): P2 => {
      const a = en[(i + n - 1) % n]!,
        c = en[i]!,
        d = a[0] * c[0] + a[1] * c[1];
      if (d < smooth) return en[e]!;
      const x = a[0] + c[0],
        y = a[1] + c[1],
        l = Math.hypot(x, y);
      return [x / l, y / l];
    };
    const quad = (a: number, c: number, d: number, e: number) => {
      if (hand > 0) this.quad(a, c, d, e);
      else this.quad(e, d, c, a);
    };
    const T = ears(q);
    for (const [w, s] of [
      [x0, -1],
      [x1, 1],
    ] as const) {
      const nn = at(0, 0, s),
        id = q.map((a) => this.v(at(a[0], a[1], w), nn, [a[0], -a[1]]));
      for (let i = 0; i < T.length; i += 3) {
        if (s * hand > 0) this.tri(id[T[i]!]!, id[T[i + 1]!]!, id[T[i + 2]!]!);
        else this.tri(id[T[i]!]!, id[T[i + 2]!]!, id[T[i + 1]!]!);
      }
    }
    let run = 0;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n,
        a = p[i]!,
        c = p[j]!,
        qa = q[i]!,
        qc = q[j]!,
        L0 = run,
        L1 = (run += Math.hypot(c[0] - a[0], c[1] - a[1])),
        na = vn(i, i),
        nc = vn(j, i),
        N = (m: P2, w = 0): V3 => at(m[0], m[1], w);
      const s0 = this.v(at(a[0], a[1], x0 + b), N(na), [x0 + b, L0], b ? 0.35 : 0),
        s1 = this.v(at(c[0], c[1], x0 + b), N(nc), [x0 + b, L1], b ? 0.35 : 0),
        s2 = this.v(at(c[0], c[1], x1 - b), N(nc), [x1 - b, L1], b ? 0.35 : 0),
        s3 = this.v(at(a[0], a[1], x1 - b), N(na), [x1 - b, L0], b ? 0.35 : 0);
      quad(s0, s1, s2, s3);
      if (b > 0)
        for (const [w, ws, s] of [
          [x0, x0 + b, -1],
          [x1, x1 - b, 1],
        ] as const) {
          const c0 = this.v(at(qa[0], qa[1], w), N([na[0] * 0.25, na[1] * 0.25], s), [w, L0], 1),
            c1 = this.v(at(qc[0], qc[1], w), N([nc[0] * 0.25, nc[1] * 0.25], s), [w, L1], 1),
            e1 = this.v(at(c[0], c[1], ws), N(nc, s * 0.25), [ws, L1], 1),
            e0 = this.v(at(a[0], a[1], ws), N(na, s * 0.25), [ws, L0], 1);
          if (s < 0) quad(c0, c1, e1, e0);
          else quad(e0, e1, c1, c0);
        }
    }
    return this;
  }
  /** Closed frame between two outlines with the same number of points: trigger guards, skeleton stocks, scope rings. */
  ring(outer: P2[], inner: P2[], x0: number, x1: number, bev = 0.001): this {
    let o = outer,
      i = inner;
    if (areaOf(o) < 0) {
      o = [...o].reverse();
      i = [...i].reverse();
    }
    const n = o.length,
      at = (p: P2, w: number): V3 => [w, p[1], p[0]],
      oi = inset(o, bev),
      io = inset(i, -bev);
    const nrm = (p: P2[], k: number, s: number): P2 => {
      const a = p[(k + n - 1) % n]!,
        b = p[k]!,
        c = p[(k + 1) % n]!,
        x = c[1] - a[1],
        y = -(c[0] - a[0]),
        l = Math.hypot(x, y) || 1;
      void b;
      return [(x / l) * s, (y / l) * s];
    };
    let run = 0;
    for (let a = 0; a < n; a++) {
      const b = (a + 1) % n,
        d = Math.hypot(o[b]![0] - o[a]![0], o[b]![1] - o[a]![1]),
        u0 = run,
        u1 = (run += d);
      for (const [w, s] of [
        [x0, -1],
        [x1, 1],
      ] as const) {
        const N: V3 = [s, 0, 0],
          q = [oi[a]!, oi[b]!, io[b]!, io[a]!].map((p) => this.v(at(p, w), N, [p[0], -p[1]]));
        if (s > 0) this.quad(q[3]!, q[2]!, q[1]!, q[0]!);
        else this.quad(q[0]!, q[1]!, q[2]!, q[3]!);
        const strip = (P: P2[], Q: P2[], sg: number) => {
          const na = nrm(P, a, sg),
            nb = nrm(P, b, sg),
            c0 = this.v(at(Q[a]!, w), [s, na[1] * 0.3, na[0] * 0.3], [w, u0], 1),
            c1 = this.v(at(Q[b]!, w), [s, nb[1] * 0.3, nb[0] * 0.3], [w, u1], 1),
            e1 = this.v(at(P[b]!, w - s * bev), [s * 0.3, nb[1], nb[0]], [w, u1], 1),
            e0 = this.v(at(P[a]!, w - s * bev), [s * 0.3, na[1], na[0]], [w, u0], 1);
          if (s * sg > 0) this.quad(c0, c1, e1, e0);
          else this.quad(e0, e1, c1, c0);
        };
        strip(o, oi, 1);
        strip(i, io, -1);
      }
      for (const [P, sg] of [
        [o, 1],
        [i, -1],
      ] as const) {
        const na = nrm(P, a, sg),
          nb = nrm(P, b, sg),
          k = [
            this.v(at(P[a]!, x0 + bev), [0, na[1], na[0]], [x0, u0], 0.3),
            this.v(at(P[b]!, x0 + bev), [0, nb[1], nb[0]], [x0, u1], 0.3),
            this.v(at(P[b]!, x1 - bev), [0, nb[1], nb[0]], [x1, u1], 0.3),
            this.v(at(P[a]!, x1 - bev), [0, na[1], na[0]], [x1, u0], 0.3),
          ];
        if (sg > 0) this.quad(k[3]!, k[2]!, k[1]!, k[0]!);
        else this.quad(k[0]!, k[1]!, k[2]!, k[3]!);
      }
    }
    return this;
  }
  box(cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, bev = 0.0015, cr = 0): this {
    const a = cz - sz / 2,
      b = cz + sz / 2,
      c = cy - sy / 2,
      d = cy + sy / 2;
    return this.ext(
      round(
        [
          [a, c],
          [b, c],
          [b, d],
          [a, d],
        ],
        cr || bev,
        cr ? 2 : 0,
      ),
      cx - sx / 2,
      cx + sx / 2,
      bev,
    );
  }
  /** Surface of revolution along -z. pts: [distance forward, radius]. Sharp changes keep hard edges. */
  lathe(cx: number, cy: number, z: number, pts: P2[], seg = 20, a0 = 0, a1 = Math.PI * 2, sq = 1): this {
    const full = Math.abs(a1 - a0 - Math.PI * 2) < 1e-6;
    for (let k = 0; k + 1 < pts.length; k++) {
      const [d0, r0] = pts[k]!,
        [d1, r1] = pts[k + 1]!,
        dl = Math.hypot(d1 - d0, r1 - r0);
      if (dl < 1e-7) continue;
      const nr = (d1 - d0) / dl,
        nz = (r1 - r0) / dl,
        small = dl < 0.0045 && Math.abs(nr) > 0.3 && Math.abs(nr) < 0.97 ? 1 : 0;
      let prev: number[] = [];
      for (let i = 0; i <= seg; i++) {
        const t = a0 + ((a1 - a0) * i) / seg,
          c = Math.cos(t),
          s = Math.sin(t),
          n: V3 = [c * nr, s * nr, nz],
          cur = [
            this.v([cx + c * r0 * sq, cy + s * r0, z - d0], n, [t * Math.max(r0, r1), d0], small),
            this.v([cx + c * r1 * sq, cy + s * r1, z - d1], n, [t * Math.max(r0, r1), d1], small),
          ];
        if (i) {
          if (r0 < 1e-6) this.tri(prev[1]!, prev[0]!, cur[1]!);
          else if (r1 < 1e-6) this.tri(prev[1]!, prev[0]!, cur[0]!);
          else this.quad(prev[1]!, prev[0]!, cur[0]!, cur[1]!);
        }
        prev = cur;
      }
    }
    void full;
    return this;
  }
  /** Solid cylinder along -z from z, chamfered ends. */
  tube(cx: number, cy: number, z: number, l: number, r: number, seg = 16, bev = 0.001): this {
    const b = Math.min(bev, r * 0.4, l * 0.4);
    return this.lathe(
      cx,
      cy,
      z,
      [
        [0, 0],
        [0, r - b],
        [b, r],
        [l - b, r],
        [l, r - b],
        [l, 0],
      ],
      seg,
    );
  }
  /** Cylinder along x (screws, pins, pivots). */
  pin(x0: number, x1: number, cy: number, cz: number, r: number, seg = 12, bev = 0.0007): this {
    return this.at([0, 0, -1, x0, 0, 1, 0, cy, 1, 0, 0, cz], () => {
      this.tube(0, 0, 0, x1 - x0, r, seg, bev);
    });
  }
  /** Cylinder along y. */
  post(cx: number, y0: number, y1: number, cz: number, r: number, seg = 14, bev = 0.001): this {
    return this.at([1, 0, 0, cx, 0, 0, -1, y0, 0, 1, 0, cz], () => {
      this.tube(0, 0, 0, y1 - y0, r, seg, bev);
    });
  }
  /** Bolt head with a hex socket on the +x or -x side. */
  bolt(x: number, cy: number, cz: number, r: number, side = 1): this {
    const s = side;
    this.at([0, 0, -s, x, 0, 1, 0, cy, s, 0, 0, cz], () => {
      this.lathe(
        0,
        0,
        0,
        [
          [0, r],
          [r * 0.45, r],
          [r * 0.65, r * 0.78],
          [r * 0.65, r * 0.46],
          [r * 0.2, r * 0.42],
          [r * 0.2, 0],
        ],
        10,
      );
    });
    return this;
  }
  /** Accessory rail: chamfered base with cross slots. */
  rail(z0: number, z1: number, y: number, w = 0.021, h = 0.0055): this {
    const l = z1 - z0,
      n = Math.max(1, Math.floor(Math.abs(l) / 0.0102)),
      st = l / n;
    this.box(0, y + h * 0.22, (z0 + z1) / 2, w * 0.72, h * 0.45, Math.abs(l), 0.0004);
    for (let i = 0; i < n; i++)
      this.ext(
        [
          [-w / 2, h * 0.62],
          [-w * 0.36, h * 0.3],
          [w * 0.36, h * 0.3],
          [w / 2, h * 0.62],
          [w * 0.4, h],
          [-w * 0.4, h],
        ].map(([a, b]) => [a!, y + b!] as P2),
        z0 + st * (i + 0.24),
        z0 + st * (i + 0.76),
        0.0003,
        'z',
      );
    return this;
  }
  /** Row of raised ribs along z on a side face (serrations, cooling fins). */
  ribs(x: number, cy: number, z0: number, z1: number, n: number, w: number, h: number, t: number, lean = 0): this {
    for (let i = 0; i < n; i++) {
      const z = z0 + ((z1 - z0) * (i + 0.5)) / n,
        a = ((Math.abs(z1 - z0) / n) * w) / 2;
      this.ext(
        [
          [z - a - (lean * h) / 2, cy - h / 2],
          [z + a - (lean * h) / 2, cy - h / 2],
          [z + a + (lean * h) / 2, cy + h / 2],
          [z - a + (lean * h) / 2, cy + h / 2],
        ],
        x - t / 2,
        x + t / 2,
        Math.min(0.0005, t * 0.3),
      );
    }
    return this;
  }
  get tris() {
    return this.idx.length / 3;
  }
  get verts() {
    return this.pos.length / 3;
  }
}

// ---- Signed distance modelling for organic forms (gloves, undersuits) ----------------------------------
export interface Blob {
  a: V3;
  b: V3;
  ra: number;
  rb: number;
  bone: number;
  mat?: number;
  tint?: number;
  k?: number;
  sx?: number;
  sz?: number;
  cut?: boolean;
}
/** Distance to a round cone; sx/sz squash it into an ellipse. */
function cone(p: V3, q: Blob): number {
  const sx = q.sx ?? 1,
    sz = q.sz ?? 1,
    P: V3 = [p[0] / sx, p[1], p[2] / sz],
    A: V3 = [q.a[0] / sx, q.a[1], q.a[2] / sz],
    B: V3 = [q.b[0] / sx, q.b[1], q.b[2] / sz],
    ba = sub(B, A),
    pa = sub(P, A),
    d = ba[0] ** 2 + ba[1] ** 2 + ba[2] ** 2,
    t = d > 1e-12 ? Math.max(0, Math.min(1, (pa[0] * ba[0] + pa[1] * ba[1] + pa[2] * ba[2]) / d)) : 0;
  return (Math.hypot(pa[0] - ba[0] * t, pa[1] - ba[1] * t, pa[2] - ba[2] * t) - (q.ra + (q.rb - q.ra) * t)) * Math.min(sx, sz, 1);
}
/** Surface nets over a smooth union of round cones, with skin weights from the two nearest bones. */
export function blobs(
  m: Mesh,
  list: Blob[],
  cell: number,
  o: {
    k: number;
    mat: number;
    tint: number;
    tile: number;
    blend?: number;
    warp?: (p: V3, d: number) => number;
    clip?: [V3, V3];
    cull?: (p: V3) => boolean;
    pick?: (p: V3, n: V3) => [number, number] | null;
  },
): void {
  const lo: V3 = [1e9, 1e9, 1e9],
    hi: V3 = [-1e9, -1e9, -1e9];
  for (const b of list)
    if (!b.cut)
      for (let i = 0; i < 3; i++)
        for (const [p, r] of [
          [b.a, b.ra],
          [b.b, b.rb],
        ] as const) {
          const s = i === 0 ? (b.sx ?? 1) : i === 2 ? (b.sz ?? 1) : 1;
          lo[i] = Math.min(lo[i]!, p[i]! - r * s - cell * 3);
          hi[i] = Math.max(hi[i]!, p[i]! + r * s + cell * 3);
        }
  if (o.clip)
    for (let i = 0; i < 3; i++) {
      lo[i] = Math.max(lo[i]!, o.clip[0][i]!);
      hi[i] = Math.min(hi[i]!, o.clip[1][i]!);
    }
  const gone = new Set<number>();
  const n = [0, 1, 2].map((i) => Math.ceil((hi[i]! - lo[i]!) / cell) + 1) as V3,
    F = new Float32Array(n[0] * n[1] * n[2]),
    field = (p: V3): number => {
      let d = 1e3;
      for (const b of list) {
        const e = cone(p, b),
          k = b.k ?? o.k;
        if (b.cut) {
          const h = Math.max(0, Math.min(1, 0.5 - (d + e) / (2 * k)));
          d = d + (-e - d) * h + k * h * (1 - h);
        } else {
          const h = Math.max(0, Math.min(1, 0.5 + (e - d) / (2 * k)));
          d = e + (d - e) * h - k * h * (1 - h);
        }
      }
      return o.warp ? o.warp(p, d) : d;
    };
  for (let z = 0, i = 0; z < n[2]; z++)
    for (let y = 0; y < n[1]; y++)
      for (let x = 0; x < n[0]; x++, i++) F[i] = field([lo[0] + x * cell, lo[1] + y * cell, lo[2] + z * cell]);
  const id = new Map<number, number>(),
    sx = n[0],
    sxy = n[0] * n[1],
    E = [
      [0, 1],
      [2, 3],
      [4, 5],
      [6, 7],
      [0, 2],
      [1, 3],
      [4, 6],
      [5, 7],
      [0, 4],
      [1, 5],
      [2, 6],
      [3, 7],
    ] as const,
    off = [0, 1, sx, sx + 1, sxy, sxy + 1, sxy + sx, sxy + sx + 1];
  const segD = (p: V3, b: Blob) => cone(p, b);
  for (let z = 0; z < n[2] - 1; z++)
    for (let y = 0; y < n[1] - 1; y++)
      for (let x = 0; x < n[0] - 1; x++) {
        const c = z * sxy + y * sx + x;
        let mask = 0;
        for (let k = 0; k < 8; k++) if (F[c + off[k]!]! < 0) mask |= 1 << k;
        if (mask === 0 || mask === 255) continue;
        let px = 0,
          py = 0,
          pz = 0,
          cnt = 0;
        for (const [a, b] of E) {
          if (((mask >> a) & 1) === ((mask >> b) & 1)) continue;
          const fa = F[c + off[a]!]!,
            fb = F[c + off[b]!]!,
            t = fa / (fa - fb);
          px += (a & 1) + ((b & 1) - (a & 1)) * t;
          py += ((a >> 1) & 1) + (((b >> 1) & 1) - ((a >> 1) & 1)) * t;
          pz += (a >> 2) + ((b >> 2) - (a >> 2)) * t;
          cnt++;
        }
        const p: V3 = [lo[0] + (x + px / cnt) * cell, lo[1] + (y + py / cnt) * cell, lo[2] + (z + pz / cnt) * cell],
          e = cell * 0.5,
          g = unit([
            field([p[0] + e, p[1], p[2]]) - field([p[0] - e, p[1], p[2]]),
            field([p[0], p[1] + e, p[2]]) - field([p[0], p[1] - e, p[2]]),
            field([p[0], p[1], p[2] + e]) - field([p[0], p[1], p[2] - e]),
          ]);
        let best: Blob | null = null,
          bd = 1e9;
        const w = new Map<number, number>();
        for (const b of list) {
          if (b.cut) continue;
          const d = segD(p, b);
          if (d < bd) {
            bd = d;
            best = b;
          }
          const s = Math.exp(-Math.max(0, d) / (o.blend ?? 0.006));
          w.set(b.bone, Math.max(w.get(b.bone) ?? 0, s));
        }
        const top = [...w].sort((a, b) => b[1] - a[1]),
          b0 = top[0]!,
          b1 = top[1] ?? [b0[0], 0],
          ws = b0[1] + b1[1],
          ax = Math.abs(g[0]),
          ay = Math.abs(g[1]),
          az = Math.abs(g[2]),
          uv: P2 = ax > ay && ax > az ? [p[2], -p[1]] : ay > az ? [p[0], p[2]] : [p[0], -p[1]];
        const pk = o.pick?.(p, g);
        m.use(pk?.[0] ?? best!.mat ?? o.mat, pk?.[1] ?? best!.tint ?? o.tint, o.tile, 0);
        const v = m.v(p, g, uv);
        if (o.cull?.(p)) gone.add(v);
        m.skin[v * 4] = b0[0];
        m.skin[v * 4 + 1] = b1[0];
        m.skin[v * 4 + 2] = Math.round((b0[1] / ws) * 255);
        m.skin[v * 4 + 3] = 255 - m.skin[v * 4 + 2]!;
        id.set(c, v);
      }
  const face = (a: number, b: number, c: number, d: number, f: boolean) => {
    const q = [id.get(a), id.get(b), id.get(c), id.get(d)];
    if (q.some((k) => k === undefined) || (gone.size && q.every((k) => gone.has(k!)))) return;
    if (f) m.quad(q[0]!, q[1]!, q[2]!, q[3]!);
    else m.quad(q[3]!, q[2]!, q[1]!, q[0]!);
  };
  for (let z = 1; z < n[2] - 1; z++)
    for (let y = 1; y < n[1] - 1; y++)
      for (let x = 1; x < n[0] - 1; x++) {
        const c = z * sxy + y * sx + x,
          s = F[c]! < 0;
        if (s !== F[c + 1]! < 0) face(c - sx - sxy, c - sxy, c, c - sx, s);
        if (s !== F[c + sx]! < 0) face(c - 1 - sxy, c - 1, c, c - sxy, s);
        if (s !== F[c + sxy]! < 0) face(c - 1 - sx, c - sx, c, c - 1, s);
      }
}
