// Hand kinematics, shared by the asset tool (which solves grips) and the game (which plays them).
// Matrices are row-major 3x4 number arrays: small, dependency-free, and easy to store in JSON.
export type V3 = [number, number, number];
export type M34 = number[];
export interface HandRig {
  joints: V3[];
  parents: number[];
  tips: V3[];
}
export interface Grip {
  m: M34;
  f: number[];
  opp: number;
}
export const mul = (a: M34, b: M34, o: M34 = new Array<number>(12)): M34 => {
  for (let r = 0; r < 12; r += 4) {
    const x = a[r]!,
      y = a[r + 1]!,
      z = a[r + 2]!;
    const c0 = x * b[0]! + y * b[4]! + z * b[8]!,
      c1 = x * b[1]! + y * b[5]! + z * b[9]!,
      c2 = x * b[2]! + y * b[6]! + z * b[10]!,
      c3 = x * b[3]! + y * b[7]! + z * b[11]! + a[r + 3]!;
    o[r] = c0;
    o[r + 1] = c1;
    o[r + 2] = c2;
    o[r + 3] = c3;
  }
  return o;
};
export const rotAxis = (x: number, y: number, z: number, t: number): M34 => {
  const c = Math.cos(t),
    s = Math.sin(t),
    k = 1 - c;
  return [
    c + x * x * k,
    x * y * k - z * s,
    x * z * k + y * s,
    0,
    y * x * k + z * s,
    c + y * y * k,
    y * z * k - x * s,
    0,
    z * x * k - y * s,
    z * y * k + x * s,
    c + z * z * k,
    0,
  ];
};
export const move = (x: number, y: number, z: number): M34 => [1, 0, 0, x, 0, 1, 0, y, 0, 0, 1, z];
/** Position, then yaw, pitch, roll. */
export const place = (x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0): M34 =>
  mul(mul(move(x, y, z), rotAxis(0, 1, 0, ry)), mul(rotAxis(1, 0, 0, rx), rotAxis(0, 0, 1, rz)));
export const apply = (m: M34, p: V3): V3 => [
  m[0]! * p[0] + m[1]! * p[1] + m[2]! * p[2] + m[3]!,
  m[4]! * p[0] + m[5]! * p[1] + m[6]! * p[2] + m[7]!,
  m[8]! * p[0] + m[9]! * p[1] + m[10]! * p[2] + m[11]!,
];
export const inverse = (m: M34): M34 => {
  const [a, b, c, x, d, e, f, y, g, h, i, z] = m as [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  return [a, d, g, -(a * x + d * y + g * z), b, e, h, -(b * x + e * y + h * z), c, f, i, -(c * x + f * y + i * z)];
};
/** Blend two rigid transforms: straight line for position, normalised quaternions for rotation. */
export function blend(a: M34, b: M34, t: number): M34 {
  if (t <= 0) return a;
  if (t >= 1) return b;
  const p = quat(a),
    q = quat(b);
  let d = p[0] * q[0] + p[1] * q[1] + p[2] * q[2] + p[3] * q[3];
  const s = d < 0 ? -1 : 1,
    r = [0, 1, 2, 3].map((i) => p[i]! * (1 - t) + q[i]! * s * t) as [number, number, number, number];
  d = 1 / Math.hypot(...r);
  return fromQuat(
    r[0] * d,
    r[1] * d,
    r[2] * d,
    r[3] * d,
    a[3]! + (b[3]! - a[3]!) * t,
    a[7]! + (b[7]! - a[7]!) * t,
    a[11]! + (b[11]! - a[11]!) * t,
  );
}
export function quat(m: M34): [number, number, number, number] {
  const a = m[0]!,
    e = m[5]!,
    i = m[10]!,
    t = a + e + i;
  if (t > 0) {
    const s = 0.5 / Math.sqrt(t + 1);
    return [(m[9]! - m[6]!) * s, (m[2]! - m[8]!) * s, (m[4]! - m[1]!) * s, 0.25 / s];
  }
  if (a > e && a > i) {
    const s = 2 * Math.sqrt(1 + a - e - i);
    return [0.25 * s, (m[1]! + m[4]!) / s, (m[2]! + m[8]!) / s, (m[9]! - m[6]!) / s];
  }
  if (e > i) {
    const s = 2 * Math.sqrt(1 + e - a - i);
    return [(m[1]! + m[4]!) / s, 0.25 * s, (m[6]! + m[9]!) / s, (m[2]! - m[8]!) / s];
  }
  const s = 2 * Math.sqrt(1 + i - a - e);
  return [(m[2]! + m[8]!) / s, (m[6]! + m[9]!) / s, 0.25 * s, (m[4]! - m[1]!) / s];
}
export const fromQuat = (x: number, y: number, z: number, w: number, px: number, py: number, pz: number): M34 => [
  1 - 2 * (y * y + z * z),
  2 * (x * y - z * w),
  2 * (x * z + y * w),
  px,
  2 * (x * y + z * w),
  1 - 2 * (x * x + z * z),
  2 * (y * z - x * w),
  py,
  2 * (x * z - y * w),
  2 * (y * z + x * w),
  1 - 2 * (x * x + y * y),
  pz,
];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  norm = (a: V3): V3 => {
    const l = Math.hypot(...a) || 1;
    return [a[0] / l, a[1] / l, a[2] / l];
  };

/** World transform of every bone about its own joint. f = 15 flex angles (index, middle, ring, pinky, thumb), opp = thumb swing under the palm. */
export function poseHand(rig: HandRig, side: number, g: Grip, elbow: V3 | null, out: M34[] = []): M34[] {
  const J = rig.joints;
  out[1] = g.m;
  if (elbow) {
    const w: V3 = [g.m[3]!, g.m[7]!, g.m[11]!],
      z = norm([elbow[0] - w[0], elbow[1] - w[1], elbow[2] - w[2]]),
      up: V3 = [g.m[1]!, g.m[5]!, g.m[9]!],
      x = norm(cross(up, z)),
      y = cross(z, x);
    out[0] = [x[0], y[0], z[0], w[0], x[1], y[1], z[1], w[1], x[2], y[2], z[2], w[2]];
  } else out[0] = g.m;
  for (let f = 0; f < 5; f++) {
    const a = 2 + f * 3,
      d = norm([J[a + 1]![0] - J[a]![0], J[a + 1]![1] - J[a]![1], J[a + 1]![2] - J[a]![2]]),
      thumb = f === 4,
      ax = norm(cross(d, thumb ? [0.966 * side, 0.26, 0] : [0, -1, 0]));
    let P = mul(g.m, move(...J[a]!));
    P = mul(
      P,
      thumb
        ? rotAxis(0, 0, 1, g.opp * side)
        : rotAxis(0, 1, 0, Math.atan2(d[0], -d[2]) * 0.72 * Math.min(1, g.f[f * 3 + 1]! * 1.4)),
    );
    for (let k = 0; k < 3; k++) {
      if (k) {
        const p = J[a + k]!,
          q = J[a + k - 1]!;
        P = mul(P, move(p[0] - q[0], p[1] - q[1], p[2] - q[2]));
      }
      P = mul(P, rotAxis(ax[0], ax[1], ax[2], g.f[f * 3 + k]!));
      out[a + k] = P;
    }
  }
  return out;
}
export const mixGrip = (a: Grip, b: Grip, t: number): Grip => ({
  m: blend(a.m, b.m, t),
  f: a.f.map((v, i) => v + (b.f[i]! - v) * t),
  opp: a.opp + (b.opp - a.opp) * t,
});
