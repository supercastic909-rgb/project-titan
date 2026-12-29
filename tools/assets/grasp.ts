// Finds how a hand holds a thing: slide the palm in until it touches, then close each finger until it touches.
import type { Mesh } from './models/kit.ts';
import { handPalm, handRadii, handRig } from './models/bodies.ts';
import { apply, mul, move, place, poseHand, type Grip, type M34, type V3 } from '../../src/client/render/hand.ts';

const D = Math.PI / 180;
export interface Spec {
  side: 1 | -1;
  m: M34;
  slide?: V3;
  far?: number;
  parts?: string[];
  trigger?: V3;
  opp: number;
  press?: number;
  max?: number[];
  add?: V3[];
  still?: boolean;
}
export function samples(m: Mesh, parts?: string[], step = 0.0032): V3[] {
  const out: V3[] = [],
    ok = parts?.map((p) => m.bones.indexOf(p));
  for (let t = 0; t < m.idx.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => m.idx[t + k]!) as [number, number, number];
    if (ok && !ok.includes(m.skin[a * 4]!)) continue;
    const P = [a, b, c].map((i) => [m.pos[i * 3]!, m.pos[i * 3 + 1]!, m.pos[i * 3 + 2]!] as V3),
      l = Math.max(...[0, 1, 2].map((i) => Math.hypot(...P[i]!.map((v, k) => v - P[(i + 1) % 3]![k]!)))),
      n = Math.max(1, Math.ceil(l / step));
    for (let i = 0; i <= n; i++)
      for (let j = 0; j <= n - i; j++) {
        const u = i / n,
          v = j / n,
          w = 1 - u - v;
        out.push([0, 1, 2].map((k) => P[0]![k]! * w + P[1]![k]! * u + P[2]![k]! * v) as V3);
      }
  }
  const seen = new Set<string>();
  return out.filter((p) => {
    const k = p.map((v) => Math.round(v / 0.0022)).join();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
const cap = (p: V3, a: V3, b: V3, ra: number, rb: number) => {
  const x = b[0] - a[0],
    y = b[1] - a[1],
    z = b[2] - a[2],
    d = x * x + y * y + z * z,
    t = d > 1e-12 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * x + (p[1] - a[1]) * y + (p[2] - a[2]) * z) / d)) : 0;
  return Math.hypot(p[0] - a[0] - x * t, p[1] - a[1] - y * t, p[2] - a[2] - z * t) - ra - (rb - ra) * t;
};
export function grasp(pts: V3[], s: Spec): Grip {
  const rig = handRig(s.side),
    palm = handPalm(s.side),
    rad = handRadii,
    press = s.press ?? 0.0018;
  let m = s.m;
  if (s.slide && !s.still) {
    const l = Math.hypot(...s.slide),
      d = s.slide.map((v) => v / l) as V3,
      near = pts.filter((p) => Math.hypot(p[0] - m[3]!, p[1] - m[7]!, p[2] - m[11]!) < 0.26);
    for (let q = 0; q < (s.far ?? 0.08); q += 0.0006) {
      const M = mul(move(d[0] * q, d[1] * q, d[2] * q), s.m),
        A = palm.map((b) => ({ a: apply(M, b.a), b: apply(M, b.b), ra: b.ra, rb: b.rb }));
      let hit = false;
      for (const p of near) {
        for (const b of A)
          if (cap(p, b.a, b.b, b.ra, b.rb) < -press) {
            hit = true;
            break;
          }
        if (hit) break;
      }
      m = M;
      if (hit) break;
    }
  }
  const near = pts.filter((p) => Math.hypot(p[0] - m[3]!, p[1] - m[7]!, p[2] - m[11]!) < 0.24),
    g: Grip = { m, f: new Array<number>(15).fill(0), opp: s.opp },
    seg = (f: number, k: number, M: M34[]): [V3, V3, number, number] => {
      const b = 2 + f * 3 + k,
        J = rig.joints[b]!,
        e = k < 2 ? rig.joints[b + 1]! : rig.tips[f]!;
      return [
        [M[b]![3]!, M[b]![7]!, M[b]![11]!],
        apply(M[b]!, [e[0] - J[0], e[1] - J[1], e[2] - J[2]]),
        rad[f]![k]!,
        rad[f]![k + 1]!,
      ];
    };
  const touch = (f: number, k: number, M: M34[], tol = 0.001) => {
    const [a, b, ra, rb] = seg(f, k, M);
    for (const p of near) if (cap(p, a, b, ra, rb) < -tol) return true;
    return false;
  };
  for (let f = 0; f < 5; f++) {
    if (f === 0 && s.trigger) {
      let best = 1e9,
        bf = [0, 0, 0];
      for (let a = -6; a <= 62; a += 2)
        for (let b = 0; b <= 96; b += 3) {
          const t = [a * D, b * D, b * 0.62 * D];
          g.f[0] = t[0]!;
          g.f[1] = t[1]!;
          g.f[2] = t[2]!;
          const M = poseHand(rig, s.side, g, null),
            [p, q] = seg(0, 2, M),
            pad: V3 = [p[0] * 0.35 + q[0] * 0.65, p[1] * 0.35 + q[1] * 0.65, p[2] * 0.35 + q[2] * 0.65],
            e = Math.hypot(pad[0] - s.trigger[0], pad[1] - s.trigger[1], pad[2] - s.trigger[2]);
          if (e >= best) continue;
          if (touch(0, 0, M, 0.0025) || touch(0, 1, M, 0.003) || touch(0, 2, M, 0.005)) continue;
          best = e;
          bf = t;
        }
      g.f.splice(0, 3, ...bf);
      continue;
    }
    const max = f === 4 ? (s.max ?? [24, 58, 62]) : [84, 104, 72],
      done = [false, false, false],
      th = [0, 0, 0];
    for (let it = 0; it < 140 && !(done[0] && done[1] && done[2]); it++) {
      const step = done.map((d, k) => (d || th[k]! >= max[k]! ? 0 : k === 0 ? 1 : k === 1 ? 1.25 : 0.9));
      if (!step.some((v) => v > 0)) break;
      for (let k = 0; k < 3; k++) {
        th[k] = th[k]! + step[k]!;
        g.f[f * 3 + k] = th[k]! * D;
      }
      const M = poseHand(rig, s.side, g, null);
      for (let k = 0; k < 3; k++) if (touch(f, k, M)) for (let j = 0; j <= k; j++) done[j] = true;
      for (let k = 0; k < 3; k++) if (th[k]! >= max[k]!) done[k] = true;
    }
  }
  return { m: g.m.map((v) => +v.toFixed(5)), f: g.f.map((v) => +v.toFixed(4)), opp: +g.opp.toFixed(3) };
}
// Right hand on a pistol grip: palm left, thumb up, fingers forward and down along the lean of the grip.
const right = (x: number, y: number, z: number, lean: number, trig: V3): Spec => ({
  side: 1,
  m: place(x, y, z, -lean, -0.16, -Math.PI / 2),
  slide: [-1, 0, -0.18],
  far: 0.08,
  opp: 1.32,
  trigger: trig,
  max: [10, 58, 40],
});
// Left hand from below: palm up and in, fingers forward-right around the far side.
const under = (x: number, y: number, z: number, yaw = -0.62, roll = 2.62, up: V3 = [0.42, 1, 0]): Spec => ({
  side: -1,
  m: place(x, y, z, 0.1, yaw, roll),
  slide: up,
  far: 0.12,
  opp: 0.62,
  max: [18, 40, 40],
});
const magPinch = (x: number, y: number, z: number, lean = 0): Spec => ({
  side: -1,
  m: place(x, y, z, 0.05 - lean, -0.1, Math.PI / 2 + 0.05),
  slide: [1, 0, 0],
  far: 0.09,
  opp: 1.1,
  parts: ['mag'],
  max: [20, 50, 40],
});
const cup: Spec = {
  side: -1,
  m: place(-0.075, -0.052, 0.112, -0.42, -0.42, Math.PI / 2 + 0.1),
  slide: [1, 0, -0.25],
  far: 0.09,
  opp: 0.35,
  max: [8, 20, 20],
  press: 0.003,
};
export const GRASP: Record<string, Record<string, Spec>> = {
  temper: {
    R: right(0.075, -0.03, 0.144, 0.34, [0, -0.026, -0.02]),
    L: under(-0.055, -0.075, -0.205),
    M: magPinch(-0.078, -0.118, -0.018, -0.24),
  },
  sinter: {
    R: right(0.075, -0.026, 0.14, 0.26, [0, -0.024, -0.02]),
    L: under(-0.05, -0.09, -0.112),
    M: magPinch(-0.076, -0.13, 0.0),
  },
  slag: {
    R: right(0.078, -0.028, 0.146, 0.36, [0, -0.022, -0.014]),
    L: under(-0.052, -0.085, -0.246),
    M: { side: -1, m: place(-0.03, -0.11, 0.02, 0.9, -0.25, Math.PI + 0.2), opp: 0.9, still: true },
  },
  ingot: {
    R: right(0.08, -0.034, 0.148, 0.32, [0, -0.03, -0.014]),
    L: under(-0.055, -0.09, -0.262),
    M: magPinch(-0.12, -0.1, -0.02),
  },
  awl: {
    R: right(0.076, -0.026, 0.144, 0.24, [0, -0.024, -0.016]),
    L: under(-0.055, -0.095, -0.15),
    M: magPinch(-0.08, -0.052, 0.002),
  },
  rivet: { R: right(0.076, -0.01, 0.126, 0.27, [0, -0.004, -0.028]), L: cup, M: magPinch(-0.078, -0.096, 0.13, -0.2) },
  anvil: {
    R: right(0.076, -0.012, 0.132, 0.36, [0, -0.014, -0.018]),
    L: { ...cup, m: place(-0.075, -0.056, 0.12, -0.42, -0.42, Math.PI / 2 + 0.1) },
    M: { side: -1, m: place(-0.045, 0.02, 0.125, 0.0, -0.1, Math.PI / 2 + 0.6), opp: 1.0, still: true },
  },
  tine: {
    R: {
      side: 1,
      m: [0, 1, 0, 0.06, 0, 0, 1, 0.055, 1, 0, 0, 0.032],
      slide: [-1, 0, 0],
      far: 0.08,
      opp: 1.15,
      max: [18, 58, 50],
    },
  },
  igniter: {
    R: { side: 1, m: place(0.2, 0.18, 0.1, 0, 0.35, -Math.PI / 2), slide: [-1, 0, -0.4], far: 0.14, opp: 0.7 },
    L: { side: -1, m: place(-0.2, 0.18, 0.1, 0, -0.35, Math.PI / 2), slide: [1, 0, -0.4], far: 0.14, opp: 0.7 },
  },
  can: {
    L: {
      side: -1,
      m: [0, -1, 0, -0.07, -1, 0, 0, 0, 0, 0, -1, 0.05].map((v, i) => (i === 10 ? 1 : i === 1 ? -1 : i === 4 ? 1 : v)),
      slide: [1, 0, 0],
      far: 0.08,
      opp: 1.05,
      max: [18, 58, 50],
    },
  },
};
