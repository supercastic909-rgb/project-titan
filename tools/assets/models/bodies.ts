// Hands and people. Soft parts are smooth-union cones; armour is the same field offset outwards and trimmed to a region,
// so every plate hugs the body it sits on. Bind poses are translation-only: the game poses bones from the joints in meta.
import { blobs, L, Mesh, round, TR, type Blob, type P2, type V3 } from './kit.ts';

export const KEY = 0xff00ff; // replaced by the agent colour in the shader
const SUIT = 0x7f8893,
  SUIT2 = 0x6a727c,
  GLOVE = 0x757d87,
  PAD = 0x4d545b,
  BONE = 0xf2ece0,
  BRZ = 0xd0a676,
  DARK = 0x6a7178,
  RUB = 0x3b3e42;
const mix = (a: V3, b: V3, t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const add = (a: V3, b: V3, s = 1): V3 => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
const smax = (a: number, b: number, k: number) => {
  const h = Math.max(0, Math.min(1, 0.5 + (0.5 * (a - b)) / k));
  return b + (a - b) * h + k * h * (1 - h);
};
type SDF = (p: V3) => number;
const slab =
  (c: V3, h: V3, r = 0.01): SDF =>
  (p) => {
    const x = Math.abs(p[0] - c[0]) - h[0] + r,
      y = Math.abs(p[1] - c[1]) - h[1] + r,
      z = Math.abs(p[2] - c[2]) - h[2] + r;
    return Math.hypot(Math.max(x, 0), Math.max(y, 0), Math.max(z, 0)) + Math.min(Math.max(x, y, z), 0) - r;
  };
const both =
  (...f: SDF[]): SDF =>
  (p) =>
    Math.max(...f.map((g) => g(p)));
/** Armour plate: the body's own surface pushed out by `off`, kept only inside `region`. */
function plate(
  m: Mesh,
  base: Blob[],
  off: number,
  region: SDF,
  box: [V3, V3],
  o: {
    mat?: number;
    tint?: number;
    tile?: number;
    bone: number;
    cell?: number;
    k?: number;
    soft?: number;
    pick?: (p: V3, n: V3) => [number, number] | null;
  },
) {
  const cell = o.cell ?? 0.007,
    fat = base
      .filter((b) => !b.cut)
      .map((b) => ({ ...b, ra: b.ra + off, rb: b.rb + off, bone: o.bone, mat: undefined, tint: undefined })),
    thin = base.filter((b) => !b.cut),
    c = cell * 2.5;
  const inside = (p: V3) => {
    let d = 1e3;
    for (const b of thin) {
      const t = segT(p, b);
      d = Math.min(d, t);
    }
    return d < -0.006;
  };
  blobs(m, fat, cell, {
    k: o.k ?? 0.03,
    mat: o.mat ?? L.paint,
    tint: o.tint ?? BONE,
    tile: o.tile ?? 0.5,
    warp: (p, d) => smax(d, region(p), o.soft ?? 0.007),
    clip: [
      [box[0][0] - c, box[0][1] - c, box[0][2] - c],
      [box[1][0] + c, box[1][1] + c, box[1][2] + c],
    ],
    cull: inside,
    pick: o.pick,
  });
}
const segT = (p: V3, q: Blob) => {
  const sx = q.sx ?? 1,
    sz = q.sz ?? 1,
    P: V3 = [p[0] / sx, p[1], p[2] / sz],
    A: V3 = [q.a[0] / sx, q.a[1], q.a[2] / sz],
    B: V3 = [q.b[0] / sx, q.b[1], q.b[2] / sz],
    x = B[0] - A[0],
    y = B[1] - A[1],
    z = B[2] - A[2],
    d = x * x + y * y + z * z,
    t = d > 1e-12 ? Math.max(0, Math.min(1, ((P[0] - A[0]) * x + (P[1] - A[1]) * y + (P[2] - A[2]) * z) / d)) : 0;
  return (
    (Math.hypot(P[0] - A[0] - x * t, P[1] - A[1] - y * t, P[2] - A[2] - z * t) - (q.ra + (q.rb - q.ra) * t)) * Math.min(sx, sz, 1)
  );
};

// ---- First-person arm: wrist at the origin, fingers along -z, palm down, thumb towards -x on the right hand ---------
export const FINGERS = {
  index: [2, 3, 4],
  middle: [5, 6, 7],
  ring: [8, 9, 10],
  pinky: [11, 12, 13],
  thumb: [14, 15, 16],
} as const;
export function handRig(s: 1 | -1) {
  const J: V3[] = [
      [0, 0, 0.13],
      [0, 0, 0],
    ],
    R: number[] = [0.04, 0.03],
    P: number[] = [-1, 0],
    f = (base: V3, dir: V3, l: number[], r: number[]) => {
      let p = base,
        par = 1;
      const n = Math.hypot(...dir),
        d: V3 = [dir[0] / n, dir[1] / n, dir[2] / n];
      for (let i = 0; i < 3; i++) {
        J.push(p);
        R.push(r[i]!);
        P.push(par);
        par = J.length - 1;
        p = add(p, d, l[i]!);
      }
      return p;
    };
  const tips = [
    f([-0.031 * s, 0.001, -0.088], [-0.11 * s, 0, -1], [0.044, 0.027, 0.021], [0.0104, 0.0096, 0.0088, 0.0078]),
    f([-0.0095 * s, 0.003, -0.094], [-0.02 * s, 0, -1], [0.049, 0.031, 0.022], [0.0106, 0.0098, 0.0089, 0.0079]),
    f([0.0118 * s, 0.001, -0.09], [0.07 * s, 0, -1], [0.045, 0.029, 0.022], [0.0102, 0.0094, 0.0086, 0.0076]),
    f([0.0315 * s, -0.003, -0.079], [0.18 * s, -0.02, -1], [0.036, 0.022, 0.02], [0.0092, 0.0084, 0.0077, 0.0069]),
    f([-0.026 * s, -0.009, -0.02], [-0.66 * s, -0.2, -0.72], [0.043, 0.034, 0.026], [0.0142, 0.0124, 0.011, 0.0094]),
  ];
  return { J, R, P, tips, joints: J, parents: P };
}
export const handPalm = (s: 1 | -1): Blob[] => {
  const X = (x: number, y: number, z: number): V3 => [x * s, y, z];
  return [
    { a: X(0, 0, 0.012), b: X(-0.004, 0, -0.03), ra: 0.0265, rb: 0.025, bone: 1, sx: 1.12 },
    { a: X(-0.006, 0, -0.02), b: X(-0.028, 0.0005, -0.08), ra: 0.02, rb: 0.0142, bone: 1 },
    { a: X(0, 0.001, -0.02), b: X(-0.009, 0.0025, -0.086), ra: 0.02, rb: 0.0146, bone: 1 },
    { a: X(0.004, 0.001, -0.02), b: X(0.012, 0.0005, -0.082), ra: 0.02, rb: 0.014, bone: 1 },
    { a: X(0.01, 0, -0.02), b: X(0.029, -0.003, -0.07), ra: 0.02, rb: 0.0128, bone: 1 },
    { a: X(-0.016, -0.009, -0.014), b: X(-0.032, -0.011, -0.04), ra: 0.0175, rb: 0.0138, bone: 1 },
    { a: X(0.018, -0.008, -0.012), b: X(0.027, -0.007, -0.052), ra: 0.0165, rb: 0.013, bone: 1 },
  ];
};
export const handRadii = [
  [0.0104, 0.0096, 0.0088, 0.0078],
  [0.0106, 0.0098, 0.0089, 0.0079],
  [0.0102, 0.0094, 0.0086, 0.0076],
  [0.0092, 0.0084, 0.0077, 0.0069],
  [0.0142, 0.0124, 0.011, 0.0094],
];
function arm(s: 1 | -1): Mesh {
  const m = new Mesh(),
    { J, tips } = handRig(s);
  m.bones = ['forearm', 'palm', ...['index', 'middle', 'ring', 'pinky', 'thumb'].flatMap((n) => [n + 1, n + 2, n + 3])];
  const X = (x: number, y: number, z: number): V3 => [x * s, y, z],
    palm = handPalm(s);
  const fing: Blob[] = [];
  const rad = handRadii;
  for (let f = 0; f < 5; f++)
    for (let k = 0; k < 3; k++) {
      const i = 2 + f * 3 + k,
        a = J[i]!,
        b = k < 2 ? J[i + 1]! : tips[f]!,
        r = rad[f]!;
      fing.push({ a, b, ra: r[k]!, rb: r[k + 1]!, bone: i, k: 0.0022 });
      if (f < 4 && k < 2)
        fing.push({
          a: add(mix(a, b, 0.3), [0, r[k]! * 0.42, 0]),
          b: add(mix(a, b, 0.74), [0, r[k]! * 0.42, 0]),
          ra: r[k]! * 0.78,
          rb: r[k + 1]! * 0.78,
          bone: i,
          mat: L.polymer,
          tint: PAD,
          k: 0.0009,
        });
      if (k < 2)
        fing.push({
          a: add(b, [0.0015, 0, 0]),
          b: add(b, [-0.0015, 0, 0]),
          ra: r[k + 1]! * 1.06,
          rb: r[k + 1]! * 1.06,
          bone: i,
          k: 0.0016,
        });
    }
  blobs(m, [...palm, ...fing], 0.0019, {
    k: 0.007,
    mat: L.fabric,
    tint: GLOVE,
    tile: 0.05,
    blend: 0.0035,
    pick: (p, n) => (n[1] < -0.45 && p[2] > -0.092 ? [L.rubber, 0x4a4e53] : null),
  });
  // Cuff, sleeve, forearm guard
  const sleeve: Blob[] = [{ a: X(0, 0.001, 0.045), b: X(0.004, -0.002, 0.33), ra: 0.0345, rb: 0.052, bone: 0, sx: 1.1 }];
  blobs(m, sleeve, 0.0045, {
    k: 0.02,
    mat: L.fabric,
    tint: SUIT,
    tile: 0.075,
    warp: (p, d) =>
      d + 0.0016 * Math.sin(p[2] * 150 + Math.sin(p[0] * 60) * 1.6 + p[1] * 40) * Math.exp(-(((p[2] - 0.075) / 0.05) ** 2)),
  });
  m.part('forearm');
  m.use(L.webbing, 0x565c64, 0.08, 0);
  m.lathe(
    0,
    0,
    0.056,
    [
      [0, 0.0325],
      [0.002, 0.0362],
      [0.026, 0.0352],
      [0.03, 0.031],
      [0.036, 0.0285],
    ],
    26,
    0,
    Math.PI * 2,
    1.1,
  );
  m.use(L.paint, KEY, 0.5, 0.15);
  m.lathe(
    0,
    0,
    0.05,
    [
      [0, 0.0364],
      [0.0006, 0.0372],
      [0.0058, 0.037],
      [0.0064, 0.036],
    ],
    26,
    0,
    Math.PI * 2,
    1.1,
  );
  plate(
    m,
    sleeve,
    0.0065,
    both(slab(X(0, 0.03, 0.15), [0.055, 0.04, 0.078], 0.014), (p) => -(p[1] + 0.004 + (p[2] - 0.08) * 0.05)),
    [
      [-0.07, -0.01, 0.065],
      [0.07, 0.075, 0.232],
    ],
    {
      bone: 0,
      cell: 0.0036,
      soft: 0.004,
      tile: 0.4,
      pick: (p) =>
        Math.abs(p[2] - 0.103) < 0.0075 ? [L.paint, KEY] : Math.abs(p[2] - 0.118) < 0.0022 ? [L.paint, 0x5b6168] : null,
    },
  );
  m.part('forearm');
  m.use(L.bronze, BRZ, 0.3, 0.45);
  for (const z of [0.09, 0.206])
    for (const x of [-1, 1])
      m.at(TR(0, 0, z, 0, 0, -x * 0.95), () =>
        m.at([1, 0, 0, 0, 0, 0, 1, z < 0.1 ? 0.0432 : 0.0495, 0, -1, 0, 0], () =>
          m.at([0, 0, 1, 0, 0, 1, 0, 0, -1, 0, 0, 0], () => m.bolt(0, 0, 0, 0.004, 1)),
        ),
      );
  // Knuckle guard
  plate(
    m,
    palm,
    0.0045,
    both(slab(X(-0.001, 0.02, -0.062), [0.037, 0.03, 0.024], 0.008), (p) => 0.004 - p[1]),
    [
      [-0.05, 0.0, -0.092],
      [0.05, 0.04, -0.032],
    ],
    {
      bone: 1,
      cell: 0.0022,
      soft: 0.0022,
      tile: 0.3,
      k: 0.008,
      pick: (p) => (Math.abs(p[2] + 0.046) < 0.0035 ? [L.paint, KEY] : null),
    },
  );
  m.part('palm');
  m.use(L.bronze, BRZ, 0.3, 0.45);
  for (const [x, y] of [
    [-0.024, 0.0185],
    [0.022, 0.017],
  ] as const)
    m.at([0, 1, 0, x * s, 0, 0, 1, y, 1, 0, 0, -0.056], () =>
      m.at([0, 1, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0], () => m.bolt(0, 0, 0, 0.0001, 1)),
    );
  if (s < 0) {
    m.part('forearm');
    m.use(L.polymer, PAD, 0.2, 0.2);
    m.at(TR(0, 0.0485, 0.172, 0.03), () => {
      m.box(0, 0, 0, 0.04, 0.01, 0.052, 0.003);
      m.use(L.glow, 0x59d8c8, 1, 0);
      m.box(0, 0.0052, 0, 0.03, 0.0012, 0.04, 0.0004);
    });
  }
  const r = handRig(s);
  m.meta = { joints: r.J, parents: r.P, radii: r.R, tips: r.tips };
  return m;
}

// ---- People --------------------------------------------------------------------------------------------------
export const BODY_BONES = [
  'hip',
  'spine',
  'chest',
  'head',
  'uarmL',
  'farmL',
  'handL',
  'uarmR',
  'farmR',
  'handR',
  'thighL',
  'shinL',
  'footL',
  'thighR',
  'shinR',
  'footR',
];
export const JOINTS: V3[] = [
  [0, 0.95, 0],
  [0, 1.08, 0],
  [0, 1.24, 0],
  [0, 1.53, 0],
  [-0.185, 1.445, 0],
  [-0.359, 1.227, 0.008],
  [-0.52, 1.024, 0],
  [0.185, 1.445, 0],
  [0.359, 1.227, 0.008],
  [0.52, 1.024, 0],
  [-0.095, 0.93, 0],
  [-0.104, 0.505, -0.008],
  [-0.108, 0.095, 0.012],
  [0.095, 0.93, 0],
  [0.104, 0.505, -0.008],
  [0.108, 0.095, 0.012],
];
const H = (n: string) => BODY_BONES.indexOf(n);
interface Look {
  bulk: number;
  suit: number;
  suit2: number;
}
function suit(o: Look): { torso: Blob[]; arm: (s: 1 | -1) => Blob[]; leg: (s: 1 | -1) => Blob[] } {
  const g = o.bulk,
    S = (s: number, x: number, y: number, z: number): V3 => [x * s, y, z];
  const torso: Blob[] = [
    { a: [-0.055, 0.945, 0.006], b: [0.055, 0.945, 0.006], ra: 0.112 * g, rb: 0.112 * g, bone: 0, sz: 0.94 },
    { a: [0, 1.03, 0], b: [0, 1.13, 0], ra: 0.127 * g, rb: 0.131 * g, bone: 1, sx: 1.12, sz: 0.94 },
    { a: [0, 1.2, 0], b: [0, 1.34, 0], ra: 0.137 * g, rb: 0.139 * g, bone: 2, sx: 1.2, sz: 0.96 },
    { a: [-0.1, 1.38, 0.004], b: [0.1, 1.38, 0.004], ra: 0.098 * g, rb: 0.098 * g, bone: 2 },
    { a: [0, 1.44, 0.006], b: [0, 1.57, -0.004], ra: 0.066, rb: 0.056, bone: 2 },
  ];
  const arm = (s: 1 | -1): Blob[] => {
    const a = s < 0 ? 4 : 7,
      sh = JOINTS[a]!,
      el = JOINTS[a + 1]!,
      wr = JOINTS[a + 2]!;
    return [
      { a: S(s, 0.15, 1.432, 0), b: sh, ra: 0.074 * g, rb: 0.068 * g, bone: a },
      { a: sh, b: el, ra: 0.063 * g, rb: 0.049 * g, bone: a },
      { a: mix(el, wr, 0.06), b: mix(el, wr, 0.42), ra: 0.05 * g, rb: 0.05 * g, bone: a + 1 },
      { a: mix(el, wr, 0.42), b: wr, ra: 0.05 * g, rb: 0.037 * g, bone: a + 1 },
    ];
  };
  const leg = (s: 1 | -1): Blob[] => {
    const a = s < 0 ? 10 : 13,
      hp = JOINTS[a]!,
      kn = JOINTS[a + 1]!,
      an = JOINTS[a + 2]!;
    return [
      { a: hp, b: mix(hp, kn, 0.5), ra: 0.099 * g, rb: 0.09 * g, bone: a },
      { a: mix(hp, kn, 0.5), b: kn, ra: 0.09 * g, rb: 0.069 * g, bone: a },
      { a: kn, b: add(mix(kn, an, 0.34), [0, 0, 0.012]), ra: 0.066 * g, rb: 0.071 * g, bone: a + 1 },
      { a: add(mix(kn, an, 0.34), [0, 0, 0.012]), b: add(an, [0, 0.03, 0]), ra: 0.071 * g, rb: 0.058 * g, bone: a + 1 },
    ];
  };
  return { torso, arm, leg };
}
/** Closed grip: a glove that already wraps a 32 mm handle, so weapons sit in the hand. */
function fist(m: Mesh, s: 1 | -1, tint: number) {
  const b = H(s < 0 ? 'handL' : 'handR'),
    w = JOINTS[b]!,
    d: V3 = [0.62 * s, -0.784, 0],
    at = (u: number, v: number, z: number): V3 => [w[0] + d[0] * u + 0.784 * s * v, w[1] + d[1] * u + 0.62 * v, z]; // u along the arm, v out from the palm (palm faces inwards/down), z forward
  const l: Blob[] = [{ a: at(0.0, 0.0, 0.0), b: at(0.055, 0.004, -0.004), ra: 0.036, rb: 0.038, bone: b, sz: 1.0 }];
  for (let f = 0; f < 4; f++) {
    const z = -0.034 + f * 0.0215;
    l.push(
      { a: at(0.07, 0.012, z), b: at(0.1, -0.004, z), ra: 0.0155, rb: 0.0145, bone: b, k: 0.004 },
      { a: at(0.1, -0.004, z), b: at(0.09, -0.034, z), ra: 0.0145, rb: 0.013, bone: b, k: 0.004 },
      { a: at(0.09, -0.034, z), b: at(0.062, -0.042, z), ra: 0.013, rb: 0.0115, bone: b, k: 0.004 },
    );
  }
  l.push({ a: at(0.022, -0.01, -0.034), b: at(0.052, -0.034, -0.044), ra: 0.0175, rb: 0.014, bone: b, k: 0.006 });
  blobs(m, l, 0.0068, { k: 0.012, mat: L.fabric, tint, tile: 0.09, blend: 0.01 });
  plate(
    m,
    l.slice(0, 1),
    0.008,
    both(slab(at(0.045, 0.045, -0.002), [0.052, 0.052, 0.038], 0.012)),
    [
      [Math.min(w[0], w[0] + 0.11 * s) - 0.04, w[1] - 0.1, -0.05],
      [Math.max(w[0], w[0] + 0.11 * s) + 0.04, w[1] + 0.06, 0.05],
    ],
    { bone: b, cell: 0.0066, tile: 0.4, tint: 0xd8d2c6 },
  );
}
function boots(m: Mesh, s: 1 | -1, g: number) {
  const b = H(s < 0 ? 'footL' : 'footR'),
    a = JOINTS[b]!,
    l: Blob[] = [
      { a: [a[0], 0.165, a[2]], b: [a[0], 0.085, a[2] + 0.006], ra: 0.052 * g, rb: 0.053 * g, bone: b },
      { a: [a[0], 0.066, a[2] + 0.018], b: [a[0] + 0.004 * s, 0.056, -0.105], ra: 0.05 * g, rb: 0.043 * g, bone: b, sx: 0.98 },
    ];
  blobs(m, l, 0.0095, { k: 0.03, mat: L.rubber, tint: 0x7f858c, tile: 0.22, warp: (p, d) => Math.max(d, 0.022 - p[1]) });
  m.part(BODY_BONES[b]!);
  m.use(L.rubber, RUB, 0.12, 0);
  m.ext(
    round(
      [
        [0.082, 0],
        [-0.142, 0.002],
        [-0.156, 0.02],
        [-0.15, 0.034],
        [0.078, 0.034],
        [0.086, 0.018],
      ],
      0.008,
      2,
    ),
    a[0] - 0.05,
    a[0] + 0.05,
    0.008,
  );
  plate(
    m,
    l.slice(1),
    0.007,
    slab([a[0], 0.08, -0.115], [0.06, 0.045, 0.052], 0.02),
    [
      [a[0] - 0.07, 0.03, -0.18],
      [a[0] + 0.07, 0.13, -0.05],
    ],
    { bone: b, cell: 0.0085, tint: 0xd8d2c6 },
  );
}
function person(kind: 'okoro' | 'vesna' | 'halden'): Mesh {
  const m = new Mesh();
  m.bones = [...BODY_BONES];
  const g = kind === 'okoro' ? 1.07 : kind === 'vesna' ? 0.93 : 1.0,
    sc = kind === 'okoro' ? 0x94866f : kind === 'vesna' ? 0x6d8a8c : 0x757f9c,
    sc2 = kind === 'okoro' ? 0x776b5b : kind === 'vesna' ? 0x587173 : 0x5e6780,
    q = suit({ bulk: g, suit: sc, suit2: sc2 }),
    body = [...q.torso, ...q.arm(1), ...q.arm(-1), ...q.leg(1), ...q.leg(-1)];
  const fold = (p: V3) =>
    0.006 *
    (Math.sin(p[1] * 95 + Math.sin(p[0] * 34 + p[2] * 41) * 2.1) *
      (Math.exp(-(((p[1] - 0.56) / 0.07) ** 2)) +
        Math.exp(-(((p[1] - 0.17) / 0.06) ** 2)) +
        0.7 * Math.exp(-(((p[1] - 1.06) / 0.05) ** 2)) +
        (Math.abs(p[0]) > 0.26 && p[1] > 0.98 ? 0.8 * Math.exp(-(((p[1] - 1.24) / 0.06) ** 2)) : 0)));
  blobs(m, body, 0.0105, {
    k: 0.036,
    mat: L.fabric,
    tint: sc,
    tile: 0.13,
    blend: 0.026,
    warp: (p, d) => d + fold(p),
    pick: (p) => (p[1] < 0.93 && p[1] > 0.1 && Math.abs(p[0]) < 0.24 ? [L.fabric, sc2] : null),
  });
  for (const s of [1, -1] as const) {
    fist(m, s, 0x6f767f);
    boots(m, s, g);
  }
  const T = q.torso,
    enam = (tint = BONE) => ({ tint, tile: 0.55 }),
    chestBox: [V3, V3] = [
      [-0.23, 1.13, -0.19],
      [0.23, 1.49, 0.19],
    ],
    stripe = (p: V3): [number, number] | null => null;
  void stripe;
  // Chest rig. Every agent has a front plate, a back plate and a belt; the cut differs.
  const neck: SDF = (p) => 0.092 - Math.hypot(p[0], (p[1] - 1.5) * 0.92),
    arms: SDF = (p) => 0.08 - Math.hypot(Math.abs(p[0]) - 0.232, (p[1] - 1.355) * 0.62),
    front: SDF = (p) => p[2] + 0.01,
    back: SDF = (p) => 0.016 - p[2];
  const lower = kind === 'vesna' ? 1.205 : kind === 'okoro' ? 1.135 : 1.165;
  plate(
    m,
    T,
    0.021,
    both(
      slab([0, (1.475 + lower) / 2, 0], [0.205, (1.475 - lower) / 2, 0.3], 0.03),
      neck,
      arms,
      front,
      (p) => lower + Math.abs(p[0]) * (kind === 'halden' ? -0.1 : 0.3) - p[1],
    ),
    chestBox,
    {
      bone: 2,
      ...enam(),
      pick: (p, n) => {
        const x = Math.abs(p[0]);
        if (Math.abs(n[2]) < 0.35 && x > 0.12) return [L.paint, 0x7d848c];
        if (kind === 'okoro') return p[1] < 1.21 + x * 0.3 ? [L.paint, KEY] : null;
        if (kind === 'vesna') return Math.abs(p[0] - (p[1] - 1.3) * 0.55) < 0.017 ? [L.paint, KEY] : null;
        return p[1] > 1.33 && p[1] < 1.375 ? [L.paint, KEY] : null;
      },
    },
  );
  plate(m, T, 0.019, both(slab([0, 1.32, 0], [0.2, 0.155, 0.3], 0.03), neck, arms, back), chestBox, {
    bone: 2,
    ...enam(0xdcd6ca),
  });
  const chest = (fn: () => void) => {
      m.part('chest');
      fn();
    },
    F = (x: number, y: number, z: number, fn: () => void) => m.at([0, 0, 1, x, 0, 1, 0, y, -1, 0, 0, z], fn); // F: local +x faces +z (back); use mirror for the front
  const front2 = (x: number, y: number, z: number, fn: () => void) => m.at([0, 0, -1, x, 0, 1, 0, y, 1, 0, 0, z], fn);
  chest(() => {
    m.use(L.bronze, BRZ, 0.3, 0.45);
    for (const x of [-1, 1]) {
      front2(x * 0.092, 1.415, -0.128 * g, () => m.bolt(0, 0, 0, 0.0095, -1));
      front2(x * 0.07, lower + 0.075, -0.142 * g, () => m.bolt(0, 0, 0, 0.0095, -1));
    }
  });
  // Shoulders, arms, legs
  for (const s of [1, -1] as const) {
    const A = q.arm(s),
      G = q.leg(s),
      ua = s < 0 ? 4 : 7,
      th = s < 0 ? 10 : 13,
      sh = JOINTS[ua]!,
      el = JOINTS[ua + 1]!,
      wr = JOINTS[ua + 2]!,
      kn = JOINTS[th + 1]!,
      bx = (c: V3, r: number): [V3, V3] => [
        [c[0] - r, c[1] - r, c[2] - r],
        [c[0] + r, c[1] + r, c[2] + r],
      ],
      u: V3 = [0.62 * s, -0.784, 0],
      along = (p: V3, o: V3) => (p[0] - o[0]) * u[0] + (p[1] - o[1]) * u[1],
      outw = (p: V3, o: V3) => (p[0] - o[0]) * 0.784 * s + (p[1] - o[1]) * 0.62;
    const big = kind === 'okoro' || (kind === 'halden' && s > 0);
    plate(
      m,
      A.slice(0, 2),
      big ? 0.027 : 0.018,
      both(
        (p) => Math.abs(along(p, sh) - 0.028) - (big ? 0.092 : 0.072),
        (p) => 0.004 - outw(p, sh) - (big ? 0.02 : 0),
      ),
      bx(add(sh, u, 0.03), 0.17),
      {
        bone: ua,
        ...enam(kind === 'okoro' ? BONE : kind === 'halden' && s > 0 ? KEY : BONE),
        pick: (p) => {
          const k = along(p, sh);
          return k > (big ? 0.094 : 0.076)
            ? [L.paint, 0x7d848c]
            : kind === 'okoro' && k > 0.052 && k < 0.078
              ? [L.paint, KEY]
              : null;
        },
      },
    );
    plate(
      m,
      A.slice(2),
      0.013,
      both(
        (p) => Math.abs(along(p, el) - 0.135) - 0.082,
        (p) => -0.012 - outw(p, el),
      ),
      bx(mix(el, wr, 0.5), 0.17),
      { bone: ua + 1, ...enam(), pick: (p) => (Math.abs(along(p, el) - 0.192) < 0.012 ? [L.paint, KEY] : null) },
    );
    plate(
      m,
      G.slice(0, 2),
      0.014,
      both(slab([kn[0], 0.735, 0], [0.14, 0.112, 0.2], 0.03), (p) => (p[2] + 0.004) * 0.8 - (p[0] - kn[0]) * s * 0.6),
      bx([kn[0], 0.74, 0], 0.18),
      {
        bone: th,
        ...enam(kind === 'okoro' ? 0xdcd6ca : BONE),
        pick: (p) => (kind === 'halden' && p[1] < 0.665 ? [L.paint, KEY] : null),
      },
    );
    plate(
      m,
      G.slice(1, 3),
      0.021,
      both(slab([kn[0], 0.505, -0.06], [0.056, 0.066, 0.09], 0.03)),
      bx([kn[0], 0.505, -0.05], 0.12),
      { bone: th + 1, mat: L.polymer, tint: 0x565c64, tile: 0.2, cell: 0.0075 },
    );
    plate(
      m,
      G.slice(2),
      0.015,
      both(slab([kn[0], 0.3, -0.02], [0.12, 0.125, 0.12], 0.03), (p) => p[2] - 0.022),
      bx([kn[0], 0.3, 0], 0.17),
      { bone: th + 1, ...enam(), pick: (p) => (kind !== 'halden' && Math.abs(p[0] - kn[0]) < 0.012 ? [L.paint, KEY] : null) },
    );
    m.part(BODY_BONES[th]!);
    m.use(L.webbing, 0x4a4f55, 0.08, 0);
    m.lathe(0, 0, 0, [], 3);
  }
  // Abdomen: stacked bands under the chest plate
  if (kind !== 'vesna')
    plate(
      m,
      T.slice(0, 3),
      0.013,
      both(slab([0, 1.095, 0], [0.135, 0.062, 0.3], 0.02), front),
      [
        [-0.2, 1.0, -0.19],
        [0.2, 1.2, 0.03],
      ],
      {
        bone: 1,
        mat: L.polymer,
        tint: 0x6d747c,
        tile: 0.2,
        pick: (p) => (Math.abs(p[1] - 1.095) < 0.006 ? [L.polymer, 0x3b4046] : null),
      },
    );
  // Belt
  const hipOnly = q.torso.slice(0, 2);
  plate(
    m,
    hipOnly,
    0.016,
    slab([0, 1.005, 0], [0.3, 0.024, 0.3], 0.006),
    [
      [-0.24, 0.95, -0.2],
      [0.24, 1.06, 0.2],
    ],
    { bone: 0, mat: L.webbing, tint: 0x565b60, tile: 0.09, soft: 0.004 },
  );
  m.part('hip');
  const pouch = (x: number, z: number, ry: number, w: number, h: number, d: number) =>
    m.at(TR(x, 0.985, z, 0, ry), () => {
      m.use(L.webbing, 0x6b6f70, 0.09, 0.1);
      m.box(0, -0.01, 0, w, h, d, 0.007, 0.012);
      m.use(L.webbing, 0x4a4f55, 0.09, 0.1);
      m.box(0, h * 0.28 - 0.01, 0, w * 1.05, h * 0.34, d * 1.1, 0.006, 0.008);
    });
  pouch(0.152 * g, -0.045, 1.0, 0.06, 0.082, 0.038);
  pouch(-0.152 * g, -0.045, -1.0, 0.06, 0.082, 0.038);
  m.use(L.bronze, BRZ, 0.3, 0.45);
  m.at(TR(0, 1.005, -0.142 * g), () => m.box(0, 0, 0, 0.062, 0.036, 0.012, 0.004));
  const skull: Blob[] = [{ a: [0, 1.625, 0.004], b: [0, 1.675, -0.004], ra: 0.1, rb: 0.098, bone: 3, sx: 0.92 }],
    hb: [V3, V3] = [
      [-0.16, 1.48, -0.18],
      [0.16, 1.83, 0.17],
    ],
    up = (fn: () => void) => m.at([1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0], fn); // up: lathe axis points to +y
  if (kind === 'okoro') {
    // salvage diver: bronze dome, porthole, collar, twin tanks
    plate(m, skull, 0.026, (p) => 1.545 - p[1], hb, { bone: 3, mat: L.bronze, tint: 0xd8ab78, tile: 0.4, cell: 0.0068 });
    m.part('head');
    const port = (r: number, d: number, glow: boolean) => {
      m.use(L.bronze, 0xe2b885, 0.3, 0.5);
      m.lathe(
        0,
        0,
        0,
        [
          [0, r * 0.72],
          [d, r * 0.74],
          [d, r * 0.98],
          [d - 0.006, r * 1.06],
          [-0.022, r * 1.1],
        ],
        24,
      );
      m.use(L.glass, 0x33414a, 0.5, 0);
      m.lathe(
        0,
        0,
        0,
        [
          [d * 0.5, r * 0.73],
          [d * 0.75, r * 0.4],
          [d * 0.8, 0],
        ],
        24,
      );
      if (glow) {
        m.use(L.glow, KEY, 1, 0);
        m.lathe(
          0,
          0,
          0,
          [
            [d + 0.0004, r * 0.8],
            [d + 0.0008, r * 0.86],
          ],
          24,
        );
      }
    };
    m.at(TR(0, 1.648, -0.106), () => port(0.066, 0.026, true));
    m.use(L.bronze, 0xe2b885, 0.3, 0.5);
    for (const x of [-0.021, 0.021]) m.box(x, 1.648, -0.136, 0.0055, 0.098, 0.006, 0.0018);
    m.box(0, 1.648, -0.1365, 0.098, 0.0055, 0.006, 0.0018);
    for (const s of [1, -1]) m.at(TR(0.104 * s, 1.662, -0.004, 0, (-s * Math.PI) / 2), () => port(0.036, 0.016, false));
    m.use(L.bronze, 0xe2b885, 0.3, 0.5);
    m.box(0, 1.782, 0.0, 0.02, 0.02, 0.13, 0.004);
    m.part('chest');
    up(() => {
      m.use(L.bronze, 0xd8ab78, 0.4, 0.5);
      m.lathe(
        0,
        0,
        -1.478,
        [
          [0, 0.15],
          [0.004, 0.156],
          [0.02, 0.15],
          [0.052, 0.122],
          [0.06, 0.122],
          [0.066, 0.116],
          [0.066, 0.08],
        ],
        26,
      );
    });
    for (let i = 0; i < 8; i++)
      m.at(TR(0, 1.494, 0, 0, (i * Math.PI) / 4 + 0.39), () =>
        m.at([0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 0.15], () => m.bolt(0, 0, 0, 0.0085, -1)),
      );
    for (const x of [-0.066, 0.066]) {
      m.use(L.paint, KEY, 0.4, 0.3);
      m.post(x, 1.175, 1.42, 0.176, 0.05, 18, 0.018);
      m.use(L.steel, 0xb4bbc2, 0.3, 0.3);
      m.post(x, 1.418, 1.446, 0.176, 0.018, 12, 0.004);
    }
    m.use(L.webbing, 0x4a4f55, 0.08, 0);
    for (const y of [1.235, 1.355]) m.box(0, y, 0.182, 0.246, 0.024, 0.1, 0.006, 0.03);
    m.use(L.rubber, RUB, 0.1, 0);
    let last: V3 = [0.066, 1.446, 0.176];
    for (const n of [
      [0.11, 1.49, 0.15],
      [0.142, 1.51, 0.08],
      [0.128, 1.56, 0.02],
    ] as V3[]) {
      m.at(link(last, n), () =>
        m.tube(0, 0, 0, Math.hypot(n[0] - last[0], n[1] - last[1], n[2] - last[2]) + 0.006, 0.011, 10, 0.003),
      );
      last = n;
    }
  } else if (kind === 'vesna') {
    // listener: narrow visor, acoustic dishes, cowl
    plate(m, skull, 0.018, (p) => 1.552 + (p[2] > 0 ? 0 : p[2] * -0.1) - p[1], hb, {
      bone: 3,
      tint: BONE,
      cell: 0.0066,
      pick: (p) => {
        const y = p[1] - 1.655 + p[2] * 0.1;
        if (p[2] < -0.035 && Math.abs(y) < 0.031 - Math.abs(p[0]) * 0.13) return [L.glass, 0x2c4a50];
        if (Math.abs(p[0]) < 0.011 && p[1] > 1.7) return [L.paint, KEY];
        return p[1] < 1.605 && p[2] < -0.02 ? [L.polymer, 0x565c64] : null;
      },
    });
    m.part('head');
    m.use(L.glow, KEY, 1, 0);
    m.at(TR(0, 1.618, -0.118, 0.06), () => m.box(0, 0, 0, 0.06, 0.0045, 0.006, 0.001));
    for (const s of [1, -1])
      m.at(TR(0.106 * s, 1.662, 0.012, 0.1, -s * (Math.PI / 2 - 0.22)), () => {
        m.use(L.polymer, 0x565c64, 0.2, 0.3);
        m.lathe(
          0,
          0,
          0.012,
          [
            [0, 0.03],
            [0.012, 0.036],
            [0.014, 0.05],
            [0.02, 0.052],
          ],
          22,
        );
        m.use(L.paint, KEY, 0.4, 0.3);
        m.lathe(
          0,
          0,
          0.012,
          [
            [0.02, 0.052],
            [0.024, 0.05],
            [0.024, 0.046],
          ],
          22,
        );
        m.use(L.bronze, BRZ, 0.3, 0.4);
        m.lathe(
          0,
          0,
          0.012,
          [
            [0.024, 0.046],
            [0.012, 0.018],
            [0.01, 0.012],
          ],
          22,
        );
        m.use(L.glow, KEY, 1, 0);
        m.lathe(
          0,
          0,
          0.012,
          [
            [0.01, 0.012],
            [0.018, 0.009],
            [0.02, 0],
          ],
          14,
        );
      });
    m.use(L.steel, 0xb4bbc2, 0.2, 0.3);
    m.at(TR(0.118, 1.69, 0.03, -0.16, 0, -0.1), () => {
      m.post(0, 0, 0.105, 0, 0.003, 8);
      m.use(L.glow, KEY, 1, 0);
      m.post(0, 0.103, 0.112, 0, 0.0045, 8);
    });
    const cowl: Blob[] = [
      { a: [0, 1.455, 0.01], b: [0, 1.535, 0.006], ra: 0.118, rb: 0.096, bone: 2, sx: 1.18 },
      { a: [-0.11, 1.435, 0.02], b: [0.11, 1.435, 0.02], ra: 0.084, rb: 0.084, bone: 2 },
    ];
    blobs(m, cowl, 0.0088, {
      k: 0.04,
      mat: L.fabric,
      tint: 0x3f7f78,
      tile: 0.1,
      warp: (p, d) =>
        Math.max(
          d + 0.005 * Math.sin(Math.atan2(p[0], p[2]) * 9 + p[1] * 60),
          1.415 - Math.max(0, p[2]) * 0.55 - p[1],
          p[1] - 1.545,
        ),
    });
    m.part('chest');
    m.use(L.polymer, 0x565c64, 0.2, 0.2);
    m.box(0, 1.3, 0.166, 0.19, 0.2, 0.058, 0.01, 0.02);
    m.use(L.paint, BONE, 0.4, 0.3);
    m.box(0, 1.315, 0.196, 0.14, 0.12, 0.012, 0.004, 0.012);
    F(0, 1.318, 0.203, () => {
      m.at([0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 0], () => {
        m.use(L.bronze, BRZ, 0.3, 0.4);
        m.at(TR(0, 0, 0, 0, Math.PI), () =>
          m.lathe(
            0,
            0,
            0,
            [
              [0, 0.046],
              [0.006, 0.046],
              [0.006, 0.04],
              [0.001, 0.01],
              [0.001, 0],
            ],
            22,
          ),
        );
      });
    });
  } else {
    // shaper: hard hat, welding mask with a slit, frame pack
    plate(m, skull, 0.02, (p) => Math.max(1.585 - p[1], p[1] - 1.715), hb, {
      bone: 3,
      mat: L.polymer,
      tint: 0x565c64,
      tile: 0.2,
      cell: 0.007,
    });
    m.part('head');
    up(() => {
      m.use(L.paint, KEY, 0.5, 0.35);
      m.lathe(
        0,
        0.0,
        -1.7,
        [
          [-0.004, 0.11],
          [-0.004, 0.134],
          [0.004, 0.137],
          [0.01, 0.128],
          [0.014, 0.121],
          [0.052, 0.11],
          [0.08, 0.08],
          [0.094, 0.04],
          [0.097, 0],
        ],
        28,
        0,
        Math.PI * 2,
        0.95,
      );
    });
    m.use(L.paint, KEY, 0.5, 0.35);
    m.at(TR(0, 1.702, -0.128, 0.16), () => m.box(0, 0, 0, 0.15, 0.01, 0.05, 0.004, 0.004));
    m.use(L.paint, BONE, 0.5, 0.35);
    m.box(0, 1.775, 0.004, 0.036, 0.04, 0.2, 0.01, 0.018);
    const mask: P2[] = round(
      [
        [-0.086, 1.7],
        [0.086, 1.7],
        [0.092, 1.64],
        [0.058, 1.552],
        [-0.058, 1.552],
        [-0.092, 1.64],
      ],
      0.012,
      2,
    );
    m.use(L.paint, BONE, 0.5, 0.4);
    m.at(TR(0, 0, 0), () => m.ext(mask, -0.128, -0.096, 0.01, 'z'));
    m.use(L.polymer, PAD, 0.2, 0);
    m.box(0, 1.66, -0.1275, 0.136, 0.036, 0.008, 0.003);
    m.use(L.glow, KEY, 1, 0);
    m.box(0, 1.66, -0.1318, 0.118, 0.01, 0.003, 0.0008);
    m.use(L.bronze, BRZ, 0.3, 0.4);
    for (const s of [1, -1]) m.pin(s > 0 ? 0.088 : -0.112, s > 0 ? 0.112 : -0.088, 1.668, -0.028, 0.022, 14, 0.004);
    for (const x of [-0.022, 0, 0.022]) {
      m.use(L.polymer, PAD, 0.2, 0);
      m.box(x, 1.59, -0.1285, 0.01, 0.03, 0.004, 0.001);
    }
    m.part('chest');
    m.use(L.steel, 0x9aa1a8, 0.4, 0.35);
    for (const x of [-0.105, 0.105]) m.box(x, 1.3, 0.178, 0.022, 0.34, 0.026, 0.004);
    for (const y of [1.16, 1.44]) m.box(0, y, 0.178, 0.232, 0.022, 0.024, 0.004);
    m.use(L.paint, KEY, 0.5, 0.45);
    m.box(0, 1.3, 0.176, 0.18, 0.24, 0.04, 0.01, 0.014);
    m.use(L.hazard, 0xffffff, 0.35, 0);
    m.box(0, 1.225, 0.1975, 0.15, 0.03, 0.004, 0.001);
    m.use(L.steel, 0x9aa1a8, 0.4, 0.35);
    for (let i = 0; i < 3; i++) m.box(0, 1.29 + i * 0.038, 0.198, 0.13, 0.02, 0.01, 0.003);
  }
  m.meta = { joints: JOINTS, bulk: g };
  return m;
}
/** Frame whose -z axis runs from a to b. */
function link(a: V3, b: V3): number[] {
  const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]] as V3,
    l = Math.hypot(...d),
    z: V3 = [-d[0] / l, -d[1] / l, -d[2] / l],
    u: V3 = Math.abs(z[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0],
    x0: V3 = [u[1] * z[2] - u[2] * z[1], u[2] * z[0] - u[0] * z[2], u[0] * z[1] - u[1] * z[0]],
    n = Math.hypot(...x0),
    x: V3 = [x0[0] / n, x0[1] / n, x0[2] / n],
    y: V3 = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]];
  return [x[0], y[0], z[0], a[0], x[1], y[1], z[1], a[1], x[2], y[2], z[2], a[2]];
}

export const BODIES: Record<string, () => Mesh> = {
  okoro: () => person('okoro'),
  vesna: () => person('vesna'),
  halden: () => person('halden'),
  armR: () => arm(1),
  armL: () => arm(-1),
};
export const FIRST: Record<string, number> = { okoro: 15000, vesna: 15000, halden: 15000, armR: 9000, armL: 9000 };
void SUIT2;
void DARK;
