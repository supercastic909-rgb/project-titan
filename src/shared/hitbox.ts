// Hit volumes. The renderer poses characters from the same anchor points, so what you see is what you can hit.
import { MOVE, stepLen } from './movement.ts';

export const HEAD = 0,
  BODY = 1,
  LIMB = 2;
export interface Pose {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  crouch: number;
  flags: number;
  vx: number;
  vz: number;
  gait: number;
} // flags: 1 on the ground, 2 sliding
export interface Capsules {
  n: number;
  d: Float64Array;
} // 8 per capsule: a.xyz b.xyz r part
export const newCapsules = (): Capsules => ({ n: 0, d: new Float64Array(8 * 14) });

/** Key heights shared with the character rig. */
export const RIG = {
  headStand: MOVE.eyeStand + 0.02,
  headCrouch: MOVE.eyeCrouch + 0.02,
  leanCrouch: 0.16, // chest and head move forward when crouched
  thigh: 0.426,
  shin: 0.411,
};

// ---- Legs: one function for the picture and for the hit test --------------------------------------
type V3 = [number, number, number];
/** Two-bone solve. Returns the middle joint. */
export function bend(a: V3, c: V3, l1: number, l2: number, pole: V3): V3 {
  const vx = c[0] - a[0],
    vy = c[1] - a[1],
    vz = c[2] - a[2],
    len = Math.hypot(vx, vy, vz) || 1,
    d = Math.max(0.06, Math.min(len, (l1 + l2) * 0.9995)),
    ux = vx / len,
    uy = vy / len,
    uz = vz / len;
  const x = (l1 * l1 - l2 * l2 + d * d) / (2 * d),
    h = Math.sqrt(Math.max(0, l1 * l1 - x * x)),
    k = pole[0] * ux + pole[1] * uy + pole[2] * uz,
    nx = pole[0] - ux * k,
    ny = pole[1] - uy * k,
    nz = pole[2] - uz * k,
    l = Math.hypot(nx, ny, nz) || 1;
  return [a[0] + ux * x + (nx / l) * h, a[1] + uy * x + (ny / l) * h, a[2] + uz * x + (nz / l) * h];
}
/** right, ahead: speed relative to the view. hips: their turn away from the view. move, air, slide: 0..1. back: how far the hips sit behind the eyes. */
export interface Stride {
  phase: number;
  right: number;
  ahead: number;
  move: number;
  crouch: number;
  hips: number;
  air: number;
  slide: number;
  side: number;
  back: number;
}
/** Hips turn towards the direction of travel while the chest keeps facing the view. */
export function hipTurn(right: number, ahead: number): number {
  let h = Math.atan2(-right, ahead);
  if (Math.abs(h) > 1.75) h -= Math.sign(h) * Math.PI;
  return Math.max(-0.95, Math.min(0.95, h));
}
const ease01 = (x: number) => {
  const t = x < 0 ? 0 : x > 1 ? 1 : x;
  return t * t * (3 - 2 * t);
};
/** How far the hips sink while striding, so a planted foot can stay on the ground ahead of and behind the body. */
export const SINK = 0.045;
/**
 * Foot and knee of one leg (s = -1 left, 1 right) hanging from the hip joint `root`. Local space: +x right, -z forward.
 * A step has a stance, where the foot stands still on the floor while the body passes over it, and a swing back to the front.
 */
export function legAt(s: number, root: V3, g: Stride): { foot: V3; knee: V3; pole: V3; toe: number } {
  const L = s < 0,
    k = g.crouch,
    q = g.hips,
    fx = -Math.sin(q),
    fz = -Math.cos(q),
    rx = Math.cos(q),
    rz = -Math.sin(q),
    v = Math.hypot(g.right, g.ahead),
    dx = v > 0.1 ? g.right / v : 0,
    dz = v > 0.1 ? -g.ahead / v : 0;
  const path = Math.min(0.76, 0.3 + 0.17 * v),
    duty = path / (2 * stepLen(v)),
    a = path * 0.42,
    b = path - a,
    u = (((g.phase / (2 * Math.PI) + (L ? 0 : 0.5)) % 1) + 1) % 1;
  let run: number, up: number, toe: number;
  if (u < duty) {
    const e = u / duty,
      off = ease01((e - 0.5) / 0.5);
    run = a - path * e;
    up = 0.115 * off;
    toe = 0.15 * (1 - ease01(e / 0.2)) - 0.85 * off;
  } // the heel comes up before the toes leave
  else {
    const w = (u - duty) / (1 - duty),
      w2 = w * w,
      w3 = w2 * w,
      m = -0.9 * path;
    run = (2 * w3 - 3 * w2 + 1) * -b + (w3 - 2 * w2 + w) * m + (3 * w2 - 2 * w3) * a + (w3 - w2) * m;
    up =
      0.115 * (1 - ease01(w * 1.6)) +
      (0.04 + 0.055 * v) * (1 - 0.45 * k) * Math.sin(Math.PI * Math.pow(w, 0.75)) * (1 - 0.25 * w);
    toe = -0.85 * (1 - ease01(w / 0.75)) + 0.15 * ease01((w - 0.7) / 0.3);
  }
  const wide = (L ? -0.125 : 0.135) * (1 - 0.28 * g.move),
    fa = (L ? -0.1 - 0.18 * k : 0.11 + 0.16 * k) * (1 - g.move),
    n1 = g.move;
  const f: V3 = [
      rx * wide - fx * fa + dx * run * n1 + g.side * 0.3,
      0.095 + up * n1,
      rz * wide - fz * fa + dz * run * n1 + g.back * 0.3 + 0.03 * k,
    ],
    to = (x: number, y: number, z: number, t: number) => {
      f[0] += (x - f[0]) * t;
      f[1] += (y - f[1]) * t;
      f[2] += (z - f[2]) * t;
    };
  if (g.air > 0.01) {
    const e = L ? 0.16 : -0.14;
    to(rx * 0.12 * s + fx * e, Math.max(L ? 0.14 : 0.1, root[1] - (L ? 0.6 : 0.72)), rz * 0.12 * s + fz * e, g.air);
  }
  if (g.slide > 0.01) to(0.13 * s + fx * 0.5, L ? 0.1 : 0.16, L ? -0.7 : -0.38, g.slide);
  const reach = Math.hypot(f[0] - root[0], f[1] - root[1], f[2] - root[2]);
  if (reach > 0.832) {
    const c = 0.832 / reach;
    for (let i = 0; i < 3; i++) f[i] = root[i]! + (f[i]! - root[i]!) * c;
  }
  const n = 1 - g.slide * 0.85,
    pole: V3 = [(fx + rx * 0.18 * s) * n, 0.05 + g.slide * 1.1, (fz + rz * 0.18 * s) * n];
  return {
    foot: f,
    knee: bend(root, f, RIG.thigh, RIG.shin, pole),
    pole,
    toe: toe * n1 * (1 - g.air) - g.air * 0.5 + g.slide * 0.5,
  };
}

/**
 * Fourteen capsules on the same joints as the drawn skeleton (render/people.ts): the head stays on the eye line, the body
 * hangs from it, the arms turn with the aim, and the legs stride, tuck in the air or stretch out in a slide.
 * tools/hitfit.ts measures how well they cover what is drawn; tests/hitbox.test.ts keeps it that way.
 */
export function pose(p: Pose, out: Capsules): Capsules {
  const s = Math.sin(p.yaw),
    c = Math.cos(p.yaw),
    k = p.crouch,
    d = out.d,
    slide = (p.flags & 2) !== 0,
    air = !slide && !(p.flags & 1);
  let n = 0;
  // Local space: +x right, -z forward.
  const add = (ax: number, ay: number, az: number, bx: number, by: number, bz: number, r: number, part: number) => {
    const o = n++ * 8;
    d[o] = p.x + ax * c + az * s;
    d[o + 1] = p.y + ay;
    d[o + 2] = p.z - ax * s + az * c;
    d[o + 3] = p.x + bx * c + bz * s;
    d[o + 4] = p.y + by;
    d[o + 5] = p.z - bx * s + bz * c;
    d[o + 6] = r;
    d[o + 7] = part;
  };
  const right = p.vx * c - p.vz * s,
    ahead = -(p.vx * s + p.vz * c),
    v = Math.hypot(right, ahead),
    move = air || slide ? 0 : Math.min(1, v / 2.2),
    lean = 0.1 * move * Math.max(0, Math.min(1, ahead / 4)) + (ahead > 5.6 && !air && !slide ? 0.1 : 0);
  const mix = (a: number, b: number) => a + (b - a) * k,
    t = Math.max(-1, Math.min(1, p.pitch)),
    head = mix(RIG.headStand, RIG.headCrouch),
    f = -RIG.leanCrouch * k;
  add(0, head - 0.02, f - 0.024, 0, head - 0.002, f + 0.008, 0.124, HEAD);
  // Torso: shoulders, waist, pelvis. Looking up pushes the hips forward, looking down pushes them back.
  const sy = slide ? 0.82 : mix(1.385, 0.845),
    sz = slide ? -0.12 : 0.03 - 0.07 * k - 0.11 * t + 0.1 * lean,
    hy = slide ? 0.42 : mix(0.965, 0.52),
    hz = slide ? -0.07 : 0.05 + 0.1 * k - 0.14 * t + 0.6 * lean;
  add(-0.125, sy, sz, 0.125, sy, sz, 0.16, BODY);
  add(0, sy - 0.1, sz + 0.02, 0, hy + 0.08, hz, 0.165, BODY);
  add(-0.065, hy, hz, 0.065, hy, hz, 0.13, BODY);
  // Arms turn around the eyes with the weapon.
  const ey = head - 0.02,
    cp = Math.cos(p.pitch),
    sp = Math.sin(p.pitch),
    Y = (u: number, w: number) => ey + u * cp + w * sp,
    Z = (u: number, w: number) => f + u * sp - w * cp,
    ay = sy + 0.045,
    az = sz - 0.02;
  add(-0.185, ay, az, -0.115, Y(-0.3, 0.27), Z(-0.3, 0.27), 0.062, LIMB);
  add(-0.115, Y(-0.3, 0.27), Z(-0.3, 0.27), 0.02, Y(-0.22, 0.52), Z(-0.22, 0.52), 0.054, LIMB);
  add(0.19, ay, az + 0.03, 0.245, Y(-0.38, 0.17), Z(-0.38, 0.17), 0.062, LIMB);
  add(0.245, Y(-0.38, 0.17), Z(-0.38, 0.17), 0.09, Y(-0.2, 0.33), Z(-0.2, 0.33), 0.054, LIMB);
  const g: Stride = {
    phase: p.gait,
    right,
    ahead,
    move,
    crouch: k,
    hips: v > 0.6 && !slide ? hipTurn(right, ahead) : 0,
    air: air ? 1 : 0,
    slide: slide ? 1 : 0,
    side: 0,
    back: hz,
  };
  for (const e of [-1, 1]) {
    const root: V3 = [0.1 * e * Math.cos(g.hips), hy - 0.035 - SINK * move, hz - 0.1 * e * Math.sin(g.hips)],
      { foot: a, knee: b, toe } = legAt(e, root, g),
      w = g.hips - e * 0.16,
      fx = -Math.sin(w),
      fz = -Math.cos(w);
    add(root[0], root[1], root[2], b[0], b[1], b[2], 0.092, LIMB);
    add(b[0], b[1], b[2], a[0], a[1], a[2], 0.07, LIMB);
    add(
      a[0] - fx * 0.03,
      a[1] - 0.04,
      a[2] - fz * 0.03,
      a[0] + fx * 0.14,
      a[1] - 0.04 + 0.15 * Math.sin(toe),
      a[2] + fz * 0.14,
      0.055,
      LIMB,
    );
  }
  out.n = n;
  return out;
}

/** Nearest ray hit against a capsule set. dir must be unit length. Returns distance or -1; part in lastPart. */
export let lastPart = BODY;
export function rayCapsules(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  maxT: number,
  cs: Capsules,
): number {
  let best = maxT,
    part = -1;
  for (let i = 0; i < cs.n; i++) {
    const o = i * 8,
      d = cs.d;
    const ax = d[o]!,
      ay = d[o + 1]!,
      az = d[o + 2]!,
      r = d[o + 6]!;
    const bx = d[o + 3]! - ax,
      by = d[o + 4]! - ay,
      bz = d[o + 5]! - az;
    const mx = ox - ax,
      my = oy - ay,
      mz = oz - az;
    const bb = bx * bx + by * by + bz * bz,
      bd = bx * dx + by * dy + bz * dz,
      bm = bx * mx + by * my + bz * mz,
      dm = dx * mx + dy * my + dz * mz,
      mm = mx * mx + my * my + mz * mz;
    const a = bb - bd * bd,
      b = bb * dm - bm * bd,
      c = bb * mm - bm * bm - r * r * bb;
    let t = -1;
    if (a > 1e-9) {
      const h = b * b - a * c;
      if (h < 0) continue;
      const q = (-b - Math.sqrt(h)) / a,
        y = bm + q * bd;
      if (y > 0 && y < bb) t = q;
      else {
        // end caps
        const ex = y <= 0 ? mx : ox - d[o + 3]!,
          ey = y <= 0 ? my : oy - d[o + 4]!,
          ez = y <= 0 ? mz : oz - d[o + 5]!;
        const b2 = dx * ex + dy * ey + dz * ez,
          h2 = b2 * b2 - (ex * ex + ey * ey + ez * ez - r * r);
        if (h2 >= 0) t = -b2 - Math.sqrt(h2);
      }
    } else {
      const b2 = dm,
        h2 = b2 * b2 - (mm - r * r);
      if (h2 >= 0) t = -b2 - Math.sqrt(h2);
    }
    if (t >= 0 && (t < best || (d[o + 7] === HEAD && part !== HEAD && t < best + 0.02))) {
      best = t;
      part = d[o + 7]!;
    }
  }
  if (part < 0) return -1;
  lastPart = part;
  return best;
}
