// Visual-only set dressing for CRADLE. Nothing here has collision, so it is built only by the asset pipeline:
// it sits above head height, hugs walls to within a few centimetres, or stands outside the arena.
import { MapBuilder, rot, type Opt, type P3 } from './kit.ts';
import { M } from './materials.ts';
import { TINT } from './cradle.ts';
import type { BrushDef } from '../collision.ts';

const V: Opt = { flags: 0, edge: true },
  LAMP = 0xffdfb0,
  COOL = 0xcfe6ff;

export function dress(b: MapBuilder, archEnd: number) {
  const solids = b.brushes.filter((q) => q.col && q.faces.length).map((q) => q.col!),
    arch = b.brushes.slice(0, archEnd).filter((q) => q.col && q.col.mat === M.concrete && q.faces.length === 6);
  const inside = (x: number, y: number, z: number) =>
    solids.some((s) => {
      if (x <= s.min[0] || x >= s.max[0] || y <= s.min[1] || y >= s.max[1] || z <= s.min[2] || z >= s.max[2]) return false;
      for (let i = 0; i < s.planes.length; i += 4)
        if (s.planes[i]! * x + s.planes[i + 1]! * y + s.planes[i + 2]! * z > s.planes[i + 3]!) return false;
      return true;
    });
  trims(
    b,
    arch.map((q) => q.col!),
    inside,
  );
  frames(b);
  pipes(b);
  lights(b);
  overhead(b);
  ground(b);
  signs(b);
  skyline(b);
}

/** Which side of the map this is, by colour. */
export function sideTint(x: number, z: number): number {
  return z > 26 || z < -25 ? 0xb7bcbf : Math.abs(x) < 7.6 ? TINT.mid : x < 0 ? TINT.a : TINT.b;
}

function trims(b: MapBuilder, walls: BrushDef[], inside: (x: number, y: number, z: number) => boolean) {
  const bd = b.bounds,
    open = (x: number, y: number, z: number) => x > bd.x0 && x < bd.x1 && z > bd.z0 && z < bd.z1 && !inside(x, y, z);
  const run = (w: BrushDef, side: 0 | 1 | 2 | 3, y: number, fn: (a: number, c: number) => void) => {
    const [x0, , z0] = w.min,
      [x1, , z1] = w.max,
      along = side < 2 ? [z0, z1] : [x0, x1],
      at = side === 0 ? x1 + 0.07 : side === 1 ? x0 - 0.07 : side === 2 ? z1 + 0.07 : z0 - 0.07;
    let s = NaN;
    const st = 0.1;
    for (let t = along[0]! + st / 2; ; t += st) {
      const ok = t < along[1]! && (side < 2 ? open(at, y, t) : open(t, y, at));
      if (ok && Number.isNaN(s)) s = t - st / 2;
      if (!ok && !Number.isNaN(s)) {
        if (t - st / 2 - s > 0.5) fn(s, Math.min(along[1]!, t - st / 2));
        s = NaN;
      }
      if (t >= along[1]!) break;
    }
  };
  const slab = (w: BrushDef, side: number, a: number, c: number, y0: number, y1: number, p: number, mat: number, o: Opt) => {
    const [x0, , z0] = w.min,
      [x1, , z1] = w.max;
    if (side === 0) b.box(x1, y0, a, x1 + p, y1, c, mat, { ...o, skip: 'w' });
    if (side === 1) b.box(x0 - p, y0, a, x0, y1, c, mat, { ...o, skip: 'e' });
    if (side === 2) b.box(a, y0, z1, c, y1, z1 + p, mat, { ...o, skip: 'n' });
    if (side === 3) b.box(a, y0, z0 - p, c, y1, z0, mat, { ...o, skip: 's' });
  };
  for (const w of walls) {
    if (w.min[1] > 0.1 || w.max[1] < 4) continue;
    const top = w.max[1];
    for (const side of [0, 1, 2, 3] as const) {
      run(w, side, 0.2, (a, c) =>
        slab(w, side, a, c, 0, 0.3, 0.035, M.concrete, { flags: 0, tint: 0x6f7479, edge: true, skip: 'd' }),
      );
      run(w, side, 2.72, (a, c) => {
        const m = (a + c) / 2,
          x = side < 2 ? w.min[0] : m,
          z = side < 2 ? m : w.min[2];
        slab(w, side, a, c, 2.62, 2.8, 0.014, M.paint, {
          flags: 0,
          tint: sideTint(
            side === 0 ? w.max[0] + 0.5 : side === 1 ? x - 0.5 : x,
            side === 2 ? w.max[2] + 0.5 : side === 3 ? z - 0.5 : z,
          ),
        });
      });
      run(w, side, top - 0.2, (a, c) => {
        if (top < 9.5) slab(w, side, a, c, top - 0.34, top + 0.02, 0.09, M.concrete, { flags: 0, tint: 0x8f9396, edge: true });
        // Buttress ribs every five metres give long walls a rhythm and a sense of scale.
        const n = Math.floor((c - a) / 5.2);
        for (let i = 1; i <= n; i++) {
          const t = a + ((c - a) * i) / (n + 1);
          if (
            !(side < 2
              ? open(side === 0 ? w.max[0] + 0.07 : w.min[0] - 0.07, 1, t)
              : open(t, 1, side === 2 ? w.max[2] + 0.07 : w.min[2] - 0.07))
          )
            continue;
          slab(w, side, t - 0.27, t + 0.27, 0.3, top - 0.34, 0.05, M.concrete, { flags: 0, tint: 0x9da1a3, edge: true });
          slab(w, side, t - 0.17, t + 0.17, 3.3, 3.62, 0.065, M.steel, { flags: 0, tint: 0x7a8087, edge: true });
        }
      });
    }
  }
}

function frames(b: MapBuilder) {
  // [axis the passage runs along, near mouth, far mouth, side a, side b, height, tint]
  const D: ['x' | 'z', number, number, number, number, number, number][] = [
    ['x', -12, -11, 29.5, 33.5, 3.4, TINT.a],
    ['x', 11, 12, 29.5, 33.5, 3.4, TINT.b],
    ['z', 26, 27, -3, 3, 3.8, TINT.mid],
    ['x', -12, -7, -6, -2, 3.3, TINT.a],
    ['x', 7, 12, -1.5, 2.5, 3.3, TINT.b],
    ['x', -12, -7, 19.5, 23, 3.1, TINT.a],
    ['x', 7, 12, 19.5, 23, 3.1, TINT.b],
    ['z', -25, -17, -2.5, 2.5, 3.6, TINT.mid],
    ['x', -12, -11, -34, -29, 3.6, TINT.a],
    ['x', 11, 12, -34, -29, 3.6, TINT.b],
    ['z', -28, -19, -24, -19.5, 3.6, TINT.a],
    ['z', -28, -19, 19.5, 24, 3.6, TINT.b],
  ];
  const g = (ax: 'x' | 'z', a0: number, a1: number, s0: number, s1: number, y0: number, y1: number, mat: number, o: Opt) =>
    ax === 'x' ? b.box(a0, y0, s0, a1, y1, s1, mat, o) : b.box(s0, y0, a0, s1, y1, a1, mat, o);
  for (const [ax, m0, m1, s0, s1, h, tint] of D)
    for (const m of [m0, m1]) {
      const d = m === m0 ? -1 : 1,
        a = Math.min(m, m + d * 0.06),
        c = Math.max(m, m + d * 0.06),
        i0 = Math.min(m, m - d * 0.3),
        i1 = Math.max(m, m - d * 0.3),
        o: Opt = { ...V, tint: 0x767d84 },
        k: Opt = { ...V, tint };
      g(ax, Math.min(a, i0), Math.max(c, i1), s0 - 0.02, s0 + 0.03, 0, h, M.steel, o);
      g(ax, Math.min(a, i0), Math.max(c, i1), s1 - 0.03, s1 + 0.02, 0, h, M.steel, o);
      g(ax, Math.min(a, i0), Math.max(c, i1), s0, s1, h - 0.03, h + 0.02, M.steel, o);
      g(ax, a, c, s0 - 0.24, s0, 0, h + 0.24, M.steel, o);
      g(ax, a, c, s1, s1 + 0.24, 0, h + 0.24, M.steel, o);
      g(ax, a, c, s0, s1, h, h + 0.24, M.paint, k);
    }
  // Hazard blocks beside the three SHIFT gates
  for (const q of b.gates) {
    const [x0, , z0, x1, h, z1] = q.box;
    if (q.axis === 'x') for (const z of [z0, z1]) b.box(x0 - 0.25, 0, z - 0.035, x1 + 0.25, h, z + 0.035, M.hazard, { flags: 0 });
    else for (const x of [x0, x1]) b.box(x - 0.035, 0, z0 - 0.25, x + 0.035, h, z1 + 0.25, M.hazard, { flags: 0 });
  }
}

function pipes(b: MapBuilder) {
  const run = (
    ax: 'x' | 'z',
    a0: number,
    a1: number,
    off: number,
    y: number,
    r: number,
    mat: number,
    tint: number,
    wall: number,
  ) => {
    b.cyl(ax, ax === 'x' ? off : off, y, r, a0, a1, mat, { flags: 0, tint, dens: 0.6 }, 10);
    const n = Math.max(1, Math.round((a1 - a0) / 2.6));
    for (let i = 0; i <= n; i++) {
      const t = a0 + 0.25 + ((a1 - a0 - 0.5) * i) / n,
        w0 = Math.min(off, wall),
        w1 = Math.max(off, wall);
      if (ax === 'z') {
        b.box(
          w0 - (wall > off ? r + 0.02 : 0),
          y - r - 0.03,
          t - 0.05,
          w1 + (wall < off ? r + 0.02 : 0),
          y + r + 0.03,
          t + 0.05,
          M.steel,
          { ...V, tint: 0x6a7077, dens: 0.6 },
        );
      } else
        b.box(
          t - 0.05,
          y - r - 0.03,
          w0 - (wall > off ? r + 0.02 : 0),
          t + 0.05,
          y + r + 0.03,
          w1 + (wall < off ? r + 0.02 : 0),
          M.steel,
          { ...V, tint: 0x6a7077, dens: 0.6 },
        );
    }
  };
  // Spine
  run('z', -6, 19, -6.78, 4.1, 0.13, M.paint, TINT.mid, -7);
  run('z', -6, 19, -6.82, 4.45, 0.08, M.steel, 0x8e959c, -7);
  run('z', 3, 19, 6.78, 4.3, 0.16, M.paint, 0xc7cacb, 7);
  run('z', -16.8, -2, 6.8, 4.6, 0.1, M.bronze, TINT.joint, 7);
  // Hand
  run('z', -18.8, -6.4, -12.2, 4.0, 0.16, M.paint, TINT.a, -12);
  run('z', -18.8, -6.4, -12.16, 4.42, 0.09, M.steel, 0x8e959c, -12);
  run('x', -34, -24.5, -18.8, 4.6, 0.12, M.bronze, TINT.joint, -19);
  // Heart: a bundle over the attackers' entrance and along the east wall
  run('x', 13, 37.6, 3.16, 5.5, 0.2, M.paint, TINT.b, 3.4);
  run('x', 13, 37.6, 3.22, 6.0, 0.11, M.steel, 0x8e959c, 3.4);
  run('z', -18.6, 3, 37.78, 4.9, 0.16, M.paint, 0xc7cacb, 38);
  // Yards, Wrist, Lung, Arcades
  run('x', -35.6, -24.4, 17.2, 4.6, 0.14, M.paint, TINT.a, 17);
  run('x', 12.4, 22.6, 17.2, 4.6, 0.14, M.paint, TINT.b, 17);
  run('z', 4.4, 16.6, -24.18, 4.9, 0.1, M.bronze, TINT.joint, -24);
  run('z', 4.4, 16.6, 23.2, 5.0, 0.14, M.paint, TINT.b, 23);
  run('x', -37.6, -12.4, -33.82, 3.7, 0.12, M.paint, TINT.a, -34);
  run('x', 12.4, 37.6, -33.82, 3.7, 0.12, M.paint, TINT.b, -34);
  // Pressure hoses feeding the reactor
  for (const [x0, z0, k] of [
    [21.6, -18.6, 0.6],
    [31.4, -18.6, -0.6],
    [26.5, 3.2, 0],
  ] as const)
    cable(b, [x0, 6.4, z0], [26.5 - k * 2.2, 6.4, -8 + (z0 < 0 ? -1.9 : 1.9)], 1.6, 0.13, M.rubber, 0x5b5d60, 8);
}

/** Hanging cable: a chain of short cylinders along a parabola. */
function cable(b: MapBuilder, a: P3, c: P3, sag: number, r: number, mat: number, tint: number, n = 7, far = false) {
  let p = a;
  for (let i = 1; i <= n; i++) {
    const t = i / n,
      q: P3 = [a[0] + (c[0] - a[0]) * t, a[1] + (c[1] - a[1]) * t - sag * 4 * t * (1 - t), a[2] + (c[2] - a[2]) * t];
    beam(b, p, q, r, r, mat, { flags: 0, tint, dens: 0.3, tag: far ? 'far' : undefined }, 0.02);
    p = q;
  }
}
/** Box beam between two points. */
function beam(b: MapBuilder, a: P3, c: P3, hw: number, hh: number, mat: number, o: Opt, over = 0) {
  const d: P3 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]],
    l = Math.hypot(...d),
    ry = Math.atan2(d[0], d[2]),
    rx = -Math.asin(d[1] / l);
  b.obox((a[0] + c[0]) / 2, (a[1] + c[1]) / 2, (a[2] + c[2]) / 2, hw, hh, l / 2 + over, 0, 0, 0, mat, {
    ...o,
    vis: false,
    flags: 0,
  });
  b.brushes.pop();
  const f = rot(rx, ry, 0),
    P = (x: number, y: number, z: number): P3 => {
      const q = f(x * hw, y * hh, z * (l / 2 + over));
      return [(a[0] + c[0]) / 2 + q[0], (a[1] + c[1]) / 2 + q[1], (a[2] + c[2]) / 2 + q[2]];
    };
  const v = [P(-1, -1, -1), P(1, -1, -1), P(1, -1, 1), P(-1, -1, 1), P(-1, 1, -1), P(1, 1, -1), P(1, 1, 1), P(-1, 1, 1)],
    q = (i: number, j: number, k: number, m: number) => [v[i]!, v[j]!, v[k]!, v[m]!];
  b.hull([q(4, 5, 6, 7), q(0, 1, 2, 3), q(0, 1, 5, 4), q(1, 2, 6, 5), q(2, 3, 7, 6), q(3, 0, 4, 7)], mat, o);
}

function lights(b: MapBuilder) {
  const glow = (c: number): Opt => ({ flags: 0, tint: c, glow: 5, dens: 0 });
  /** Strip light under a ceiling. */
  const strip = (x: number, y: number, z: number, ax: 'x' | 'z', len: number, power: number, col = LAMP) => {
    const h = len / 2;
    if (ax === 'x') {
      b.box(x - h - 0.06, y - 0.1, z - 0.13, x + h + 0.06, y, z + 0.13, M.steel, { ...V, tint: 0x50565c });
      b.box(x - h, y - 0.125, z - 0.08, x + h, y - 0.1, z + 0.08, M.paint, { ...glow(col), skip: 'u' });
    } else {
      b.box(x - 0.13, y - 0.1, z - h - 0.06, x + 0.13, y, z + h + 0.06, M.steel, { ...V, tint: 0x50565c });
      b.box(x - 0.08, y - 0.125, z - h, x + 0.08, y - 0.1, z + h, M.paint, { ...glow(col), skip: 'u' });
    }
    b.lamp(x, y - 0.3, z, col, power, 0.16);
  };
  strip(-9.5, 3.3, -4, 'x', 2.6, 26);
  strip(9.5, 3.3, 0.5, 'x', 2.6, 26);
  strip(-9.5, 3.1, 21.25, 'x', 2.4, 22);
  strip(9.5, 3.1, 21.25, 'x', 2.4, 22);
  strip(0, 3.6, -19.2, 'z', 1.8, 24);
  strip(0, 3.6, -23.2, 'z', 1.8, 24);
  strip(-21.75, 3.6, -21.4, 'z', 1.8, 22);
  strip(-21.75, 3.6, -25.8, 'z', 1.8, 22);
  strip(21.75, 3.6, -21.4, 'z', 1.8, 22);
  strip(21.75, 3.6, -25.8, 'z', 1.8, 22);
  for (const s of [-1, 1]) for (const x of [16, 21.2, 26.4, 31.6, 36]) strip(s * x, 4.4, -31, 'z', 1.6, 15);
  /** Wall floodlight: housing tilted down, a warm face, a cone of light. */
  const flood = (x: number, y: number, z: number, nx: number, nz: number, power: number, col = LAMP) => {
    const yaw = Math.atan2(nx, nz),
      f = rot(0.5, yaw, 0),
      at = (u: number, v: number, w: number): P3 => {
        const q = f(u, v, w);
        return [x + nx * 0.28 + q[0], y + q[1], z + nz * 0.28 + q[2]];
      };
    const c = at(0, 0, 0),
      e = at(0, 0, 0.13);
    b.box(
      x - 0.05 + Math.min(0, nx * 0.3),
      y - 0.03,
      z - 0.05 + Math.min(0, nz * 0.3),
      x + 0.05 + Math.max(0, nx * 0.3),
      y + 0.03,
      z + 0.05 + Math.max(0, nz * 0.3),
      M.steel,
      { ...V, tint: 0x50565c },
    );
    b.obox(...c, 0.34, 0.2, 0.11, 0.5, yaw, 0, M.steel, { ...V, tint: 0x50565c });
    b.obox(...e, 0.28, 0.15, 0.012, 0.5, yaw, 0, M.paint, glow(col));
    const d = f(0, 0, 1),
      l = at(0, 0, 0.3);
    b.lamp(...l, col, power, 0.14, { dx: d[0], dy: d[1], dz: d[2], cone: -0.15 });
  };
  // Heart: floods on the ribs' shoulders plus cool uplight around the reactor
  for (const z of [-14.3, -5.3, 0.6]) {
    flood(12.75, 5.8, z, 1, 0, 120);
    flood(37.9, 5.8, z, -1, 0, 120);
  }
  flood(17.5, 6.6, -18.9, 0, 1, 95);
  flood(32.5, 6.6, -18.9, 0, 1, 95);
  flood(18.2, 6.6, 3.2, 0, -1, 95);
  flood(33.4, 6.6, 3.2, 0, -1, 95);
  strip(15.5, 5.0, -15.8, 'z', 2.2, 20);
  // Lanes
  flood(23.05, 5.6, 14.6, 1, 0, 80);
  flood(23.05, 5.6, 9.6, 1, 0, 80);
  flood(-24.05, 5.6, 10, -1, 0, 60);
  flood(-34, 5.4, 6.2, 1, 0, 50);
  flood(-7, 5.3, 12.4, 1, 0, 45, COOL);
  flood(7, 5.3, 4.6, -1, 0, 45, COOL);
  flood(-7, 5.3, -12.4, 1, 0, 45, COOL);
  flood(-12, 5.2, 24.8, 0, 1, 30);
  flood(12, 5.2, 24.8, 0, 1, 30);
  flood(-9.6, 5.2, 27, 0, 1, 45);
  flood(9.6, 5.2, 27, 0, 1, 45);
  flood(-11, 5.2, -27, 1, 0, 40);
  flood(11, 5.2, -27, -1, 0, 40);
  flood(-20, 5.2, -19, 0, 1, 40);
  flood(-36.3, 5.6, -19, 0, 1, 40);
}

function overhead(b: MapBuilder) {
  const st: Opt = { ...V, tint: 0x727980, dens: 0.35 },
    ye: Opt = { ...V, tint: TINT.mid, dens: 0.35 };
  /** Gantry girder: two flanges and a web, plus a trolley with a hook. */
  const girder = (ax: 'x' | 'z', a0: number, a1: number, off: number, y: number, trolley?: number, drop = 2) => {
    const k = (p0: number, p1: number, s: number, y0: number, y1: number, o: Opt, mat: number = M.paint) =>
      ax === 'x' ? b.box(p0, y0, off - s, p1, y1, off + s, mat, o) : b.box(off - s, y0, p0, off + s, y1, p1, mat, o);
    k(a0, a1, 0.3, y, y + 0.09, ye);
    k(a0, a1, 0.3, y + 0.82, y + 0.91, ye);
    k(a0, a1, 0.05, y + 0.09, y + 0.82, ye);
    for (let t = a0 + 1; t < a1; t += 1.9) k(t - 0.04, t + 0.04, 0.27, y + 0.09, y + 0.82, ye);
    if (trolley !== undefined) {
      k(trolley - 0.6, trolley + 0.6, 0.45, y - 0.42, y - 0.02, st, M.steel);
      const c = (d: number) => (ax === 'x' ? ([trolley + d, off] as const) : ([off, trolley + d] as const));
      for (const d of [-0.22, 0.22]) {
        const [x, z] = c(d);
        b.cyl('y', x, z, 0.025, y - drop, y - 0.42, M.steel, { flags: 0, tint: 0x3f4448, dens: 0.3 }, 5);
      }
      const [x, z] = c(0);
      b.box(x - 0.26, y - drop - 0.45, z - 0.2, x + 0.26, y - drop, z + 0.2, M.hazard, { flags: 0, dens: 0.5 });
      b.box(x - 0.05, y - drop - 0.85, z - 0.05, x + 0.05, y - drop - 0.45, z + 0.05, M.steel, st);
      b.box(x - 0.05, y - drop - 0.95, z - 0.05, x + 0.24, y - drop - 0.83, z + 0.05, M.steel, st);
    }
  };
  girder('x', -7, 7, 16.4, 6.5, 3.4, 1.1);
  girder('x', -7, 7, -8.6, 6.5, -3.2, 1.2);
  girder('x', -41, -12, 27.4, 8.0, -24, 2.4);
  girder('x', 12, 41, 24.0, 8.0, 22.6, 2.4);
  girder('z', -19, 17, -14.6, 6.5, -2.2, 1.4);
  girder('x', -34.4, -24, 9.6, 6.5, -29.8, 1.2);
  // Titan sinews: cables from the fingertips to the walls
  for (const [x, y, z, wx, wy, wz] of [
    [-30, 7.6, -11, -38, 7.6, -13],
    [-27.3, 8, -10.8, -27.3, 6.4, -19],
    [-24.7, 7.8, -10.8, -24.7, 6.4, -19],
    [-21.9, 6.6, -11, -12, 6.4, -14],
  ] as const)
    cable(b, [x, y, z], [wx, wy, wz], 0.7, 0.05, M.rubber, 0x44474a);
  for (const [x0, z0, x1, z1] of [
    [-7, 13, 7, 11.5],
    [-7, 1.5, 7, 3],
    [-7, -14, 7, -13],
  ] as const)
    cable(b, [x0, 6.2, z0], [x1, 6.2, z1], 0.9, 0.035, M.rubber, 0x3d4043);
  // Heart roof trusses
  for (const z of [-16.6, -7.6, 1.4]) {
    b.box(13, 8.72, z - 0.1, 37.6, 8.9, z + 0.1, M.steel, st);
    for (let x = 14; x < 37; x += 3.8) beam(b, [x, 8.8, z], [x + 1.9, 9.38, z], 0.05, 0.05, M.steel, st);
  }
}

function ground(b: MapBuilder) {
  const p = (x0: number, z0: number, x1: number, z1: number, mat: number, tint: number, y = 0, h = 0.008) =>
    b.box(x0, y, z0, x1, y + h, z1, mat, { flags: 0, tint, skip: 'd' });
  // Launch rails run the length of the slipway and mid, sunk flush with the slab
  for (const x of [-1.75, 1.75]) {
    p(x - 0.09, 27, x + 0.09, 37.9, M.steel, 0x9aa1a8);
    p(x - 0.2, 27, x - 0.11, 37.9, M.steel, 0x4a4f54);
    p(x + 0.11, 27, x + 0.2, 37.9, M.steel, 0x4a4f54);
  }
  // Drains and thresholds
  for (const [x0, z0, x1, z1] of [
    [-7, 24.9, 7, 25.25],
    [-34, 16.75, -24, 17.05],
    [23, 16.75, 33, 17.05],
    [-34, 3.85, -24, 4.15],
    [23, 3.85, 33, 4.15],
    [-11, -25.3, 11, -25],
  ] as const)
    p(x0, z0, x1, z1, M.tread, 0x6d7378);
  // Site outlines in worn paint
  const line = (x0: number, z0: number, x1: number, z1: number, t: number, y: number) => {
    const w = 0.1;
    p(x0, z0, x1, z0 + w, M.paint, t, y, 0.006);
    p(x0, z1 - w, x1, z1, M.paint, t, y, 0.006);
    p(x0, z0 + w, x0 + w, z1 - w, M.paint, t, y, 0.006);
    p(x1 - w, z0 + w, x1, z1 - w, M.paint, t, y, 0.006);
  };
  for (const s of b.sites) line(s.x0, s.z0, s.x1, s.z1, s.id === 'A' ? TINT.a : TINT.b, s.y);
  for (const q of b.gates) {
    const [x0, , z0, x1, , z1] = q.box;
    if (q.axis === 'x') {
      p(x0 - 0.75, z0, x0 - 0.25, z1, M.hazard, 0xffffff);
      p(x1 + 0.25, z0, x1 + 0.75, z1, M.hazard, 0xffffff);
    } else {
      p(x0, z0 - 0.75, x1, z0 - 0.25, M.hazard, 0xffffff);
      p(x0, z1 + 0.25, x1, z1 + 0.75, M.hazard, 0xffffff);
    }
  }
}

function signs(b: MapBuilder) {
  const d = (text: string, x: number, y: number, z: number, n: P3, h: number, tint: number, up?: P3) =>
    b.decals.push({ text, x, y, z, n, w: 0, h, tint, up });
  const S: P3 = [0, 0, 1],
    N: P3 = [0, 0, -1],
    E: P3 = [1, 0, 0],
    W: P3 = [-1, 0, 0],
    U: P3 = [0, 1, 0],
    nn: P3 = [0, 0, -1],
    ww: P3 = [-1, 0, 0],
    ee: P3 = [1, 0, 0],
    wh = 0xe9e6de;
  // Site letters: big, high, visible on approach from both teams
  d('A', -17.4, 5.0, -19, S, 2.3, TINT.a);
  d('A', -12, 5.0, -1.9, W, 2.0, TINT.a);
  d('A', -18, 4.6, 4, N, 2.2, TINT.a);
  d('B', 15.4, 7.8, -19, S, 2.2, TINT.b);
  d('B', 12.6, 7.3, -6.6, E, 2.2, TINT.b);
  d('B', 35.6, 7.6, 3.4, N, 2.0, TINT.b);
  // Route markings
  d('A', -8.2, 4.9, 27, S, 1.2, TINT.a);
  d('arrow', -9.9, 4.9, 27, S, 1.0, TINT.a, ww);
  d('B', 8.2, 4.9, 27, S, 1.2, TINT.b);
  d('arrow', 9.9, 4.9, 27, S, 1.0, TINT.b, ee);
  d('SPINE', 0, 4.95, 27, S, 0.9, wh);
  d('A', -26.6, 0.012, 20.2, U, 1.9, TINT.a, nn);
  d('arrow', -28.6, 0.012, 20.2, U, 1.6, TINT.a, nn);
  d('B', 25.4, 0.012, 18.6, U, 1.9, TINT.b, nn);
  d('arrow', 23.6, 0.012, 18.6, U, 1.6, TINT.b, nn);
  d('A', -14.6, 0.012, -31, U, 1.8, TINT.a, ww);
  d('B', 14.6, 0.012, -30.2, U, 0.01, TINT.b, ee);
  d('A', -4.4, 0.012, -4, U, 1.3, TINT.a, ww);
  d('B', 4.6, 0.012, 0.6, U, 1.3, TINT.b, ee);
  d('HAND', -21.75, 4.7, -28, N, 0.8, TINT.a);
  d('HEART', 21.75, 4.7, -28, N, 0.8, TINT.b);
  d('SPINE', 0, 4.7, -25, N, 0.8, wh);
  d('HAND', -12, 4.6, 31.5, E, 0.01, TINT.a);
  d('GATE1', -7, 3.98, -4, E, 0.5, wh);
  d('GATE3', 7, 3.98, 0.5, W, 0.5, wh);
  d('GATE2', 0, 4.3, -17, S, 0.5, wh);
  d('GATE1', -12, 3.98, -4, W, 0.5, wh);
  d('GATE3', 12.6, 3.98, 0.5, E, 0.5, wh);
  d('CRADLE', -23.8, 5.9, 36, N, 1.5, wh);
  d('07', 23.8, 5.7, 36, N, 2.1, wh);
  d('crest', 0, 5.6, 38, N, 2.6, wh);
  d('crest', 0, 5.4, -38, S, 2.4, wh);
  d('CRADLE', -36, 5.6, 26, E, 1.3, wh);
  d('07', 36, 5.6, 27, W, 2.0, wh);
  d('CROWN', -11, 5.2, -36, E, 0.7, wh);
  d('LOAD', -16.6, 4.9, 17, S, 0.55, 0xd9a93a);
  d('hazard', -20.6, 4.9, 17, S, 0.9, 0xd9a93a);
  d('LOAD', 28, 6.0, 17, S, 0.01, 0xd9a93a);
  d('hazard', 7, 1.7, -13.6, W, 0.8, 0xd9a93a);
  d('hazard', -7, 1.7, 15.8, E, 0.8, 0xd9a93a);
  d('07', -24, 3.9, 13.6, W, 1.2, wh);
  d('07', 23, 3.9, 12.2, E, 1.2, wh);
  // Titan parts carry the dock's crest and serials
  d('07', -25.75, 0.912, -3.9, U, 0.9, 0x6f7a78, nn);
  d('crest', -23, 0.912, -11.1, U, 1.3, 0x6f7a78, nn);
}

/** What towers over the walls: the Titan's head, dock cranes, stacks. North is always the head. */
function skyline(b: MapBuilder) {
  const F: Opt = { flags: 0, dens: 0.09, tag: 'far', edge: false },
    bone = { ...F, tint: TINT.bone },
    br = { ...F, tint: TINT.joint },
    gun = { ...F, tint: 0x596067 },
    dk = { ...F, tint: 0x3c4247 },
    Z = -84,
    from = b.brushes.length,
    eye: Opt = { flags: 0, dens: 0, glow: 5, tint: 0x9fe8ff, tag: 'far' };
  const ob = (
    x: number,
    y: number,
    z: number,
    hx: number,
    hy: number,
    hz: number,
    rx: number,
    ry: number,
    rz: number,
    mat: number,
    o: Opt,
  ) => {
    b.obox(x, y, z, hx, hy, hz, rx, ry, rz, mat, o);
    if (x !== 0) b.obox(-x, y, z, hx, hy, hz, rx, -ry, -rz, mat, o);
  };
  // Neck and shoulders
  b.cyl('y', 0, Z - 3, 8.5, 0, 14, M.rubber, dk, 18);
  for (const y of [5, 9, 13]) b.cyl('y', 0, Z - 3, 9.1, y - 0.7, y + 0.7, M.bronze, br, 18);
  ob(26, 6.5, Z - 4, 15, 6, 10, 0, 0, -0.16, M.enamel, bone);
  ob(40, 7, Z - 4, 7, 9, 9, 0, 0, 0.1, M.bronze, br);
  // Jaw, cheeks, brow, crown
  b.hull(
    [
      [
        [-6.5, 11, Z + 7],
        [6.5, 11, Z + 7],
        [8.4, 17, Z + 8.6],
        [-8.4, 17, Z + 8.6],
      ],
      [
        [-9, 12, Z - 7],
        [9, 12, Z - 7],
        [10.5, 18, Z - 7],
        [-10.5, 18, Z - 7],
      ],
      [
        [-6.5, 11, Z + 7],
        [6.5, 11, Z + 7],
        [9, 12, Z - 7],
        [-9, 12, Z - 7],
      ],
      [
        [-8.4, 17, Z + 8.6],
        [8.4, 17, Z + 8.6],
        [10.5, 18, Z - 7],
        [-10.5, 18, Z - 7],
      ],
      [
        [6.5, 11, Z + 7],
        [8.4, 17, Z + 8.6],
        [10.5, 18, Z - 7],
        [9, 12, Z - 7],
      ],
      [
        [-6.5, 11, Z + 7],
        [-8.4, 17, Z + 8.6],
        [-10.5, 18, Z - 7],
        [-9, 12, Z - 7],
      ],
    ],
    M.enamel,
    bone,
  );
  b.box(-9, 17.3, Z - 7, 9, 26, Z + 6.5, M.steel, dk);
  ob(8.6, 20.6, Z + 1.4, 2.3, 4.3, 8, 0, 0.12, 0.1, M.enamel, bone);
  ob(3.1, 19.1, Z + 8.0, 1.8, 2.6, 0.9, -0.1, 0.3, 0.06, M.enamel, bone);
  b.obox(0, 20.6, Z + 8.9, 1.15, 4.1, 1.0, -0.06, 0, 0, M.enamel, bone);
  ob(4.7, 23.2, Z + 7.1, 2.7, 0.42, 0.35, 0, 0.16, 0.12, M.paint, eye);
  ob(4.9, 25.6, Z + 6.6, 4.6, 1.5, 2.6, 0.14, 0.14, 0.1, M.enamel, bone);
  b.hull(
    [
      [
        [-9.2, 26, Z + 8],
        [9.2, 26, Z + 8],
        [10.6, 26, Z - 8],
        [-10.6, 26, Z - 8],
      ],
      [
        [-5.2, 35, Z + 1.5],
        [5.2, 35, Z + 1.5],
        [6, 34.4, Z - 7],
        [-6, 34.4, Z - 7],
      ],
      [
        [-9.2, 26, Z + 8],
        [9.2, 26, Z + 8],
        [5.2, 35, Z + 1.5],
        [-5.2, 35, Z + 1.5],
      ],
      [
        [10.6, 26, Z - 8],
        [-10.6, 26, Z - 8],
        [-6, 34.4, Z - 7],
        [6, 34.4, Z - 7],
      ],
      [
        [9.2, 26, Z + 8],
        [10.6, 26, Z - 8],
        [6, 34.4, Z - 7],
        [5.2, 35, Z + 1.5],
      ],
      [
        [-9.2, 26, Z + 8],
        [-10.6, 26, Z - 8],
        [-6, 34.4, Z - 7],
        [-5.2, 35, Z + 1.5],
      ],
    ],
    M.enamel,
    bone,
  );
  b.obox(0, 34, Z + 1, 0.8, 4.4, 7, 0.22, 0, 0, M.bronze, br);
  ob(11.4, 23, Z - 1, 1.3, 3.4, 3.4, 0, 0, 0.05, M.bronze, br);
  ob(13, 27.5, Z - 1.5, 0.5, 7.5, 1.4, -0.12, 0, -0.18, M.enamel, bone);
  // Scaffold around the head
  for (const x of [-17, 17]) {
    for (const z of [Z - 6, Z + 6]) b.box(x - 0.45, 0, z - 0.45, x + 0.45, 39, z + 0.45, M.paint, { ...F, tint: TINT.mid });
    for (let y = 6; y < 39; y += 6.5) {
      b.box(x - 0.3, y, Z - 6, x + 0.3, y + 0.55, Z + 6, M.paint, { ...F, tint: TINT.mid });
      beam(b, [x, y - 6, Z - 6], [x, y, Z + 6], 0.2, 0.2, M.steel, gun);
    }
  }
  b.box(-19, 38.6, Z - 1.1, 19, 40.2, Z + 1.1, M.paint, { ...F, tint: TINT.mid });
  for (const x of [-5, 5]) cable(b, [x, 38.6, Z], [x * 0.8, 34, Z - 1], 0, 0.12, M.steel, 0x33383c, 2, true);
  // Built at a handy size, then scaled so it towers over the north wall: a palm ten metres wide needs a head forty metres tall.
  for (const v of new Set(b.brushes.slice(from).flatMap((q) => q.faces.flatMap((f) => f.v)))) {
    v[0] *= 1.42;
    v[1] *= 1.42;
    v[2] = (v[2] - Z) * 1.42 + Z;
  } // a Set, because neighbouring faces share corner objects
  // Hammerhead cranes east and west
  const crane = (x: number, z: number, h: number, yaw: number, reach: number, tint: number) => {
    const o = { ...F, tint },
      f = rot(0, yaw, 0),
      P = (u: number, y: number, v: number): P3 => {
        const q = f(u, 0, v);
        return [x + q[0], y, z + q[2]];
      };
    for (const [u, v] of [
      [-2, -2],
      [2, -2],
      [2, 2],
      [-2, 2],
    ] as const)
      beam(b, P(u * 1.5, 0, v * 1.5), P(u * 0.7, h, v * 0.7), 0.4, 0.4, M.paint, o);
    for (let y = 7; y < h; y += 7)
      for (const s of [-1, 1]) {
        const k = 1.5 - (0.8 * y) / h;
        beam(b, P(-2 * k, y - 6, 2 * s * k), P(2 * k, y, 2 * s * k), 0.16, 0.16, M.steel, gun);
        beam(b, P(2 * s * k, y - 6, -2 * k), P(2 * s * k, y, 2 * k), 0.16, 0.16, M.steel, gun);
      }
    beam(b, P(-reach * 0.42, h + 1.2, 0), P(reach, h + 1.2, 0), 1.1, 1.0, M.paint, o);
    beam(b, P(0, h + 9, 0), P(reach * 0.8, h + 2, 0), 0.14, 0.14, M.steel, gun);
    beam(b, P(0, h + 9, 0), P(-reach * 0.4, h + 2, 0), 0.14, 0.14, M.steel, gun);
    beam(b, P(0, h + 2, 0), P(0, h + 9, 0), 0.5, 0.5, M.paint, o);
    const w = P(-reach * 0.38, h - 0.8, 0);
    b.obox(...w, 2.2, 1.8, 1.5, 0, yaw, 0, M.concrete, { ...F, tint: 0x9a9d9e });
    const c = P(reach * 0.7, 0, 0);
    b.cyl('y', c[0], c[2], 0.12, h - 15, h, M.steel, gun, 5);
    b.box(c[0] - 1.1, h - 17, c[2] - 0.8, c[0] + 1.1, h - 15, c[2] + 0.8, M.hazard, { ...F });
  };
  crane(-64, -18, 40, 0.5, 34, TINT.a);
  crane(66, 6, 44, 2.6, 38, TINT.b);
  crane(-40, 72, 38, 1.2, 32, 0xb7bcbf);
  crane(30, -120, 58, 3.6, 46, TINT.mid);
  // Stacks and sheds on the horizon
  for (const [x, z, r, h] of [
    [-110, -90, 5, 62],
    [-98, -102, 4, 50],
    [118, -70, 6, 70],
    [104, 84, 5, 54],
    [-90, 110, 4.5, 58],
  ] as const) {
    b.cyl('y', x, z, r, 0, h, M.concrete, { ...F, tint: 0xb3b2ae, dens: 0.05 }, 14);
    b.cyl('y', x, z, r + 0.25, h - 9, h - 5, M.paint, { ...F, tint: TINT.b, dens: 0.05 }, 14);
  }
  for (const [x, z, w, d, h] of [
    [-120, -20, 26, 60, 26],
    [126, 20, 28, 70, 24],
    [20, 130, 90, 26, 22],
    [-70, -140, 60, 30, 30],
    [84, -140, 50, 30, 26],
  ] as const) {
    b.box(x - w / 2, 0, z - d / 2, x + w / 2, h, z + d / 2, M.corrugate, { ...F, tint: 0x8d9698, dens: 0.05 });
  }
}
