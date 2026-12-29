// CRADLE - a drydock where a dismantled Titan lies in bays.
// Three lanes, two sites, one signature rule: each round one of three connector gates is sealed.
//   Site A = the HAND (open air), Site B = the HEART (indoors, under the ribs), Mid = the SPINE.
// +Z is south (attackers), -Z is north (defenders). Units are metres.
import { MapBuilder, rot, type Opt, type P3 } from './kit.ts';
import { M } from './materials.ts';
import { F_ALL, F_MOVE, F_SHOT } from '../collision.ts';

// Zone colour coding: every trim, pipe and container tells you which side of the map you are on.
export const TINT = {
  wall: 0xc4c6c6,
  wall2: 0xb4b8ba,
  dark: 0x8b9094,
  floor: 0xadb0b1,
  bone: 0xf6f1e7,
  joint: 0x74b5a3,
  a: 0x2f9c92,
  aDark: 0x27716c,
  b: 0xdc6a38,
  bDark: 0xa85230,
  mid: 0xe0aa35,
  steel: 0x8e959c,
  gun: 0x5d646b,
  white: 0xffffff,
};
const E: Opt = { edge: true };

export function buildCradle(): MapBuilder {
  const b = new MapBuilder('CRADLE');
  b.bounds = { x0: -41, z0: -41, x1: 41, z1: 41 };
  // Sun from the west-south-west: side-lit for both teams, so neither side fights into glare.
  b.sun = { az: (248 * Math.PI) / 180, el: (41 * Math.PI) / 180 };
  structure(b);
  b.archEnd = b.brushes.length;
  crown(b);
  siteHand(b);
  siteHeart(b);
  mid(b);
  yards(b);
  spawnsAndSpots(b);
  b.seal(2.75, 14.5); // container tops are the highest place anyone can stand, apart from Heaven
  return b;
}

// ---- Architecture -------------------------------------------------------------------------------

function structure(b: MapBuilder) {
  const W = TINT.wall,
    W2 = TINT.wall2,
    H = 8,
    I = 6.5;
  const wall = (x0: number, z0: number, x1: number, z1: number, h = I, tint = W, mat: number = M.concrete) =>
    b.box(x0, 0, z0, x1, h, z1, mat, { tint });
  const floor = (x0: number, z0: number, x1: number, z1: number, mat: number = M.floor, tint = TINT.floor) =>
    b.box(x0, -0.6, z0, x1, 0, z1, mat, { tint, skip: 'dnsew' });
  const roof = (x0: number, z0: number, x1: number, z1: number, y: number, th = 0.5, tint = W2) =>
    b.box(x0, y, z0, x1, y + th, z1, M.concrete, { tint });

  // Floors, one per space, so footsteps change as you cross thresholds.
  floor(-11, 27, 11, 38, M.floor); // Slipway
  floor(-12, 27, -11, 38, M.steel, TINT.steel);
  floor(11, 27, 12, 38, M.steel, TINT.steel);
  floor(-36, 17, -12, 36, M.gravel, 0xb5aa98); // West Yard
  floor(12, 17, 36, 36, M.gravel, 0xb5aa98); // East Yard
  floor(-34, 4, -24, 17, M.floor); // Wrist
  floor(23, 4, 33, 17, M.steel, TINT.steel); // Lung
  floor(-38, -19, -12, 4, M.floor, 0xb2b4b2); // Hand
  floor(12, -19, 38, 4, M.ceramic, 0xb4babb); // Heart
  floor(-7, -17, 7, 27, M.floor, 0xa3a7a9); // Spine
  floor(-12, -6, -7, -2, M.tread, TINT.steel); // Elbow
  floor(7, -1.5, 12, 2.5, M.tread, TINT.steel); // Artery
  floor(-12, 19.5, -7, 23, M.tread, TINT.steel); // Shoulder
  floor(7, 19.5, 12, 23, M.tread, TINT.steel); // Hip
  floor(-2.5, -25, 2.5, -17, M.tread, TINT.steel); // Throat
  floor(-11, -38, 11, -25, M.floor); // Crown
  floor(-38, -34, -11, -28);
  floor(11, -34, 38, -28); // Arcades
  floor(-24, -28, -19.5, -19, M.steel, TINT.steel);
  floor(19.5, -28, 24, -19, M.steel, TINT.steel); // Links
  floor(-38, -28, -34.5, -19, M.steel, TINT.steel); // Heaven stair well

  // Outer shell
  wall(-41, 36, -11, 38, H);
  wall(11, 36, 41, 38, H);
  wall(-12, 38, 12, 39.5, H);
  wall(-41, 17, -36, 36, H);
  wall(36, 17, 41, 36, H);
  wall(-41, 4, -34, 17, H);
  wall(33, 4, 41, 17, H);
  wall(-41, -34, -38, 4, H);
  wall(38, -34, 41, 4, 10.2);
  wall(-41, -38, -11, -34, H);
  wall(11, -38, 41, -34, H);
  wall(-11, -39.5, 11, -38, H);

  // Slipway side walls with 4 m doors
  for (const s of [-1, 1]) {
    const x0 = s < 0 ? -12 : 11,
      x1 = s < 0 ? -11 : 12;
    wall(x0, 27, x1, 29.5);
    wall(x0, 33.5, x1, 36);
    b.box(x0, 3.4, 29.5, x1, I, 33.5, M.concrete, { tint: W });
  }
  // Slipway north wall with a 6 m door into mid
  wall(-12, 26, -3, 27);
  wall(3, 26, 12, 27);
  b.box(-3, 3.8, 26, 3, I, 27, M.concrete, { tint: W });

  // West mass between mid and the Hand
  wall(-12, -25, -7, -6);
  wall(-12, -2, -7, 19.5);
  wall(-12, 23, -7, 26);
  b.box(-12, 3.3, -6, -7, I, -2, M.concrete, { tint: W });
  b.box(-12, 3.1, 19.5, -7, I, 23, M.concrete, { tint: W });
  // East mass between mid and the Heart
  wall(7, -25, 12, -1.5);
  wall(7, 2.5, 12, 19.5);
  wall(7, 23, 12, 26);
  b.box(7, 3.3, -1.5, 12, I, 2.5, M.concrete, { tint: W });
  b.box(7, 3.1, 19.5, 12, I, 23, M.concrete, { tint: W });
  // Throat
  wall(-7, -25, -2.5, -17);
  wall(2.5, -25, 7, -17);
  b.box(-2.5, 3.6, -25, 2.5, I, -17, M.concrete, { tint: W });
  // Wrist and Lung flanks
  wall(-24, 4, -12, 17);
  wall(12, 4, 23, 17);
  // North masses between sites and arcades
  wall(-34.5, -28, -24, -19);
  wall(-19.5, -28, -12, -19);
  b.box(-24, 3.6, -28, -19.5, I, -19, M.concrete, { tint: W });
  wall(12, -28, 19.5, -19, 10.2);
  wall(24, -28, 38, -19, 10.2);
  b.box(19.5, 3.6, -28, 24, 10.2, -19, M.concrete, { tint: W });
  // Crown side walls
  for (const s of [-1, 1]) {
    const x0 = s < 0 ? -12 : 11,
      x1 = s < 0 ? -11 : 12;
    wall(x0, -38, x1, -34);
    wall(x0, -29, x1, -25);
    b.box(x0, 3.6, -34, x1, I, -29, M.concrete, { tint: W });
  }
  // Arcade roofs (open slots let light stripe the floor)
  for (let x = -38; x < -12.5; x += 5.2) roof(x, -34.05, Math.min(x + 3.9, -12), -27.95, 4.4, 0.6);
  for (let x = 12; x < 37.5; x += 5.2) roof(x, -34.05, Math.min(x + 3.9, 38), -27.95, 4.4, 0.6);

  // Heart roof: skylights between ribs
  const R = 9.4;
  roof(12, -19, 17.5, 4, R, 0.7, TINT.dark);
  roof(33.5, -19, 38, 4, R, 0.7, TINT.dark);
  for (const z of [-19, -14.4, -9.9, -5.4, -0.9]) roof(17.5, z, 33.5, z + (z === -0.9 ? 4.9 : 2.0), R, 0.7, TINT.dark);
  // The masses that meet the Heart are taller, so no sky gap shows under its roof.
  b.box(12, I, -1.5, 12.6, R, 4, M.concrete, { tint: W });
  b.box(12, I, -19, 12.6, R, -1.5, M.concrete, { tint: W });
  b.box(12, I, 3.4, 38, R, 4, M.concrete, { tint: W });
  b.box(23, 4.4, 3.4, 33, I, 4.4, M.concrete, { tint: W });

  // Nobody leaves the drydock: clip everything above the walls.
  b.clip(-41, 14, -41, 41, 15, 41);
  b.clip(-42, 0, -42, -41, 15, 42);
  b.clip(41, 0, -42, 42, 15, 42);
  b.clip(-42, 0, -42, 42, 15, -39.5);
  b.clip(-42, 0, 39.5, 42, 15, 42);

  // The SHIFT gates
  b.gates.push({ id: 0, name: 'ELBOW', box: [-10.1, 0, -6, -9.5, 3.3, -2], axis: 'x' });
  b.gates.push({ id: 1, name: 'THROAT', box: [-2.5, 0, -21.3, 2.5, 3.6, -20.7], axis: 'z' });
  b.gates.push({ id: 2, name: 'ARTERY', box: [9.5, 0, -1.5, 10.1, 3.3, 2.5], axis: 'x' });

  // Setup barriers (buy phase). team = who is held back. 0 attackers, 1 defenders.
  const bar = (team: number, x0: number, z0: number, x1: number, z1: number, h: number) =>
    b.barriers.push({ team, box: [x0, 0, z0, x1, h, z1] });
  bar(0, -34, 16.4, -24, 16.7, 8);
  bar(0, -7, 17.4, 7, 17.7, 8);
  bar(0, 23, 16.4, 33, 16.7, 8);
  bar(1, -34, 4.3, -24, 4.6, 8);
  bar(1, 23, 4.3, 33, 4.6, 8);
  bar(1, -7, 4.3, 7, 4.6, 8);

  b.zone('Slipway', -12, 26, 12, 39);
  b.zone('West Yard', -36, 17, -12, 36);
  b.zone('East Yard', 12, 17, 36, 36);
  b.zone('Wrist', -34, 4, -24, 17);
  b.zone('Lung', 23, 4, 33, 17);
  b.zone('Shoulder', -12, 19.5, -7, 23);
  b.zone('Hip', 7, 19.5, 12, 23);
  b.zone('Elbow', -12, -6, -7, -2);
  b.zone('Artery', 7, -1.5, 12, 2.5);
  b.zone('Heaven', -38, -28, -34.4, -5.8, 1.2, 9);
  b.zone('Knuckles', -38, -19, -19, -13.6);
  b.zone('Hand', -38, -19, -12, 4);
  b.zone('Control', 12, -19, 18.6, -11.5, 1.4, 9);
  b.zone('Heart', 12, -19, 38, 4);
  b.zone('Lower Spine', -7, 10, 7, 27);
  b.zone('Spine', -7, -7, 7, 10);
  b.zone('Upper Spine', -7, -17, 7, -7);
  b.zone('Throat', -2.5, -25, 2.5, -17);
  b.zone('Crown', -12, -39, 12, -25);
  b.zone('West Arcade', -38, -34, -11, -28);
  b.zone('East Arcade', 11, -34, 38, -28);
  b.zone('A Link', -24, -28, -19.5, -19);
  b.zone('B Link', 19.5, -28, 24, -19);
}

// ---- Cover helpers ------------------------------------------------------------------------------

/** Military crate. h 0.95 can be jumped on, 1.35 hides a crouched player, 1.9 a standing one. */
export function crate(
  b: MapBuilder,
  x: number,
  z: number,
  w: number,
  h: number,
  d: number,
  yaw: number,
  tint = 0xffffff,
  y = 0,
  mat: number = M.wood,
) {
  b.obox(x, y + h / 2, z, w / 2, h / 2, d / 2, 0, yaw, 0, mat, { edge: true, tint });
  const r = rot(0, yaw, 0),
    trim: Opt = { flags: 0, tint: mat === M.wood ? 0x8f969c : 0x6c7278, edge: true };
  // Corner straps give scale and catch light.
  for (const sx of [-1, 1])
    for (const sz of [-1, 1]) {
      const p = r(sx * (w / 2 - 0.045), 0, sz * (d / 2 - 0.045));
      b.obox(x + p[0], y + h / 2, z + p[2], 0.06, h / 2 + 0.012, 0.06, 0, yaw, 0, M.steel, trim);
    }
}

export function container(b: MapBuilder, x: number, z: number, len: number, yaw: number, tint: number, y = 0) {
  const w = 2.44,
    h = 2.6,
    r = rot(0, yaw, 0);
  b.obox(x, y + h / 2, z, len / 2, h / 2, w / 2, 0, yaw, 0, M.corrugate, { tint });
  const t: Opt = { flags: 0, tint, edge: true };
  for (const sz of [-1, 1])
    for (const yy of [0.08, h - 0.08]) {
      const p = r(0, 0, (sz * w) / 2);
      b.obox(x + p[0], y + yy, z + p[2], len / 2 + 0.03, 0.09, 0.07, 0, yaw, 0, M.paint, t);
    }
  for (const sx of [-1, 1]) {
    for (const yy of [0.08, h - 0.08]) {
      const p = r((sx * len) / 2, 0, 0);
      b.obox(x + p[0], y + yy, z + p[2], 0.07, 0.09, w / 2 + 0.03, 0, yaw, 0, M.paint, t);
    }
    for (const sz of [-1, 1]) {
      const p = r(sx * (len / 2 - 0.02), 0, sz * (w / 2 - 0.02));
      b.obox(x + p[0], y + h / 2, z + p[2], 0.09, h / 2 + 0.02, 0.09, 0, yaw, 0, M.paint, t);
    }
  }
  // Door bars at one end
  for (const o of [-0.75, -0.3, 0.3, 0.75]) {
    const p = r(len / 2 + 0.05, 0, o);
    b.obox(x + p[0], y + h / 2, z + p[2], 0.025, h / 2 - 0.15, 0.025, 0, yaw, 0, M.steel, {
      flags: 0,
      tint: 0xb8bcc0,
      edge: true,
    });
  }
}

/** Concrete road barrier with sloped skirts. */
export function barrier(b: MapBuilder, x: number, z: number, len: number, yaw: number, h = 1.1, tint = TINT.wall) {
  const r = rot(0, yaw, 0),
    P = (u: number, y: number, v: number): P3 => {
      const q = r(u, 0, v);
      return [x + q[0], y, z + q[2]];
    };
  const L = len / 2,
    sec: [number, number][] = [
      [-0.32, 0],
      [0.32, 0],
      [0.32, 0.12],
      [0.15, 0.42],
      [0.11, h],
      [-0.11, h],
      [-0.15, 0.42],
      [-0.32, 0.12],
    ];
  const lo = sec.map(([v, y]) => P(-L, y, v)),
    hi = sec.map(([v, y]) => P(L, y, v)),
    loops = [lo, hi];
  for (let i = 0; i < sec.length; i++) {
    const j = (i + 1) % sec.length;
    loops.push([lo[i]!, lo[j]!, hi[j]!, hi[i]!]);
  }
  b.hull(loops, M.concrete, { tint, edge: true, flags: 0 });
  b.obox(x, h / 2, z, L, h / 2, 0.24, 0, yaw, 0, M.concrete, { vis: false });
}

// ---- Site A: the Hand ---------------------------------------------------------------------------

/** Crown: the crest of the Titan's helm sits in the middle of the defenders' spawn and splits the arcade-to-arcade sightline. */
function crown(b: MapBuilder) {
  const bone: Opt = { tint: TINT.bone, edge: true };
  b.box(-2.3, 0, -34.6, 2.3, 0.7, -29.6, M.steel, { tint: TINT.gun, edge: true });
  b.hull(
    [
      [
        [-1.9, 0.7, -34.2],
        [1.9, 0.7, -34.2],
        [1.9, 0.7, -30.0],
        [-1.9, 0.7, -30.0],
      ],
      [
        [-1.1, 3.4, -33.4],
        [1.1, 3.4, -33.4],
        [1.1, 3.0, -31.0],
        [-1.1, 3.0, -31.0],
      ],
      [
        [-1.9, 0.7, -34.2],
        [1.9, 0.7, -34.2],
        [1.1, 3.4, -33.4],
        [-1.1, 3.4, -33.4],
      ],
      [
        [1.9, 0.7, -34.2],
        [1.9, 0.7, -30.0],
        [1.1, 3.0, -31.0],
        [1.1, 3.4, -33.4],
      ],
      [
        [1.9, 0.7, -30.0],
        [-1.9, 0.7, -30.0],
        [-1.1, 3.0, -31.0],
        [1.1, 3.0, -31.0],
      ],
      [
        [-1.9, 0.7, -30.0],
        [-1.9, 0.7, -34.2],
        [-1.1, 3.4, -33.4],
        [-1.1, 3.0, -31.0],
      ],
    ],
    M.enamel,
    bone,
  );
  b.obox(0, 4.0, -32.4, 0.16, 1.1, 1.7, 0.2, 0, 0, M.bronze, { tint: TINT.joint, edge: true });
  // Arcade baffles: break the long corridor lines on both flanks.
  for (const s of [-1, 1]) {
    b.box(s * 14.2 - 0.5, 0, -31.7, s * 14.2 + 0.5, 4.4, -28, M.concrete, { tint: TINT.wall2 });
    b.box(s * 14.2 - 0.56, 0.9, -31.76, s * 14.2 + 0.56, 1.15, -28, M.paint, { tint: s < 0 ? TINT.a : TINT.b, flags: 0 });
  }
  crate(b, -20.6, -33.0, 1.8, 1.9, 1.8, 0, TINT.a, 0, M.paint);
  crate(b, -31.2, -29.2, 1.7, 1.35, 1.7, 0.1);
  crate(b, 20.4, -33.0, 1.8, 1.9, 1.8, 0, TINT.b, 0, M.paint);
  crate(b, 31.0, -29.2, 1.7, 1.35, 1.7, -0.1);
}

function siteHand(b: MapBuilder) {
  const bone: Opt = { tint: TINT.bone, edge: true },
    joint: Opt = { tint: TINT.joint },
    dark: Opt = { tint: TINT.gun, edge: true };
  const X0 = -31,
    X1 = -20.5,
    Z0 = -13,
    Z1 = -3,
    T = 0.9;
  // Palm: a raised plate of armour. This is the plant area.
  b.box(X0, 0, Z0, X1, T - 0.14, Z1, M.steel, { tint: TINT.gun });
  b.box(X0 - 0.12, T - 0.14, Z0, X1 + 0.12, T, Z1 + 0.12, M.enamel, { ...bone });
  b.ramp(-29.2, Z1 + 0.12, -25.2, 0.6, 0, T, 'n', M.tread, { tint: TINT.steel });
  b.stairs(X1 + 0.12, -9.6, X1 + 1.7, -6.2, 0, T, 'w', M.steel, { tint: TINT.steel });
  b.stairs(-24.2, Z0 - 1.6, -22.9, Z0, 0, T, 's', M.steel, { tint: TINT.steel });
  // Raised hydraulic ridge in the middle of the palm: chest-high while planting, never full safety.
  b.box(-26.6, T, -9.3, -24.6, T + 1.15, -8.1, M.bronze, { ...joint, edge: true });
  b.sites.push({ id: 'A', x0: X0 + 0.8, z0: Z0 + 1.2, x1: X1 - 0.6, z1: Z1 - 0.4, y: T });

  // Four fingers rise behind the palm and curl overhead.
  const finger = (x: number, s: number, lean: number) => {
    const w = 0.72 * s;
    const seg = (y0: number, z0: number, y1: number, z1: number, hw: number, ht: number, o = bone, mat: number = M.enamel) => {
      const len = Math.hypot(y1 - y0, z1 - z0),
        a = Math.atan2(z1 - z0, y1 - y0);
      b.obox(x, (y0 + y1) / 2, (z0 + z1) / 2, hw, len / 2, ht, a, 0, 0, mat, o);
    };
    const k: [number, number][] = [
      [0.9, -13.75],
      [4.5 * s, -14.35 - lean],
      [7.3 * s, -12.6],
      [8.0 * s, -10.2 + lean],
    ];
    b.box(x - w - 0.12, 0, -14.7, x + w + 0.12, 1.0, -13.0, M.steel, dark);
    b.cyl('x', -13.85, 1.25, 0.78, x - w - 0.04, x + w + 0.04, M.bronze, joint, 14);
    for (let i = 0; i < 3; i++) {
      const [y0, z0] = k[i]!,
        [y1, z1] = k[i + 1]!,
        t = 1 - i * 0.16;
      seg(y0 + (i ? 0 : 0.5), z0, y1, z1, w * 0.62 * t, 0.42 * t, dark, M.steel);
      const u = (f: number): [number, number] => [y0 + (y1 - y0) * f, z0 + (z1 - z0) * f];
      const p = u(i ? 0.2 : 0.27),
        q = u(i === 2 ? 1.12 : 0.82);
      seg(p[0], p[1], q[0], q[1], w * t, 0.6 * t);
      if (i < 2) b.cyl('x', z1, y1, 0.66 * t, x - w * t - 0.05, x + w * t + 0.05, M.bronze, joint, 14);
    }
  };
  finger(-30.0, 0.92, 0.2);
  finger(-27.3, 1.0, 0);
  finger(-24.7, 0.97, 0.1);
  finger(-21.9, 0.8, 0.5);
  // Thumb: the site's signature cover, folding in from the west.
  b.box(-33.5, 0, -7.4, -31.2, 1.35, -4.8, M.steel, dark);
  b.cyl('z', -32.3, 1.75, 0.85, -7.3, -4.9, M.bronze, joint, 14);
  b.obox(-31.75, 3.1, -6.1, 0.55, 1.35, 0.95, 0, 0, -0.38, M.enamel, bone);
  b.cyl('z', -31.1, 4.5, 0.62, -7.0, -5.2, M.bronze, joint, 14);
  b.obox(-29.95, 5.05, -6.1, 1.2, 0.45, 0.8, 0, 0, 0.42, M.enamel, bone);

  // Heaven: defenders' catwalk on the west wall.
  b.box(-38, 3.15, -19, -34.6, 3.35, -6, M.tread, { tint: TINT.steel, edge: true, tag: 'walk' });
  for (const z of [-18.4, -12.5, -6.6]) {
    b.box(-34.95, 0, z - 0.14, -34.67, 3.15, z + 0.14, M.steel, { tint: TINT.a, edge: true });
  }
  b.rail(-34.65, -19, -34.65, -8.2, 3.35, TINT.a);
  b.rail(-38, -6.05, -34.65, -6.05, 3.35, TINT.a);
  b.box(-34.75, 3.35, -13.6, -34.55, 4.4, -11.0, M.paint, { tint: TINT.a, edge: true }); // shield plate on the railing
  b.stairs(-38, -26.4, -34.6, -19, 0, 3.35, 's', M.steel, { tint: TINT.steel });

  // Floor cover
  container(b, -34.4, 0.2, 6, 0, TINT.a); // south-west pocket
  crate(b, -16.2, -11.4, 1.7, 1.9, 1.7, 0.08, 0xffffff);
  crate(b, -16.5, -9.55, 1.4, 0.95, 1.4, -0.1, 0xe8dfc8);
  crate(b, -13.6, -16.9, 1.8, 1.35, 1.8, 0, TINT.a, 0, M.paint);
  barrier(b, -20.4, 0.9, 3.0, 0.06);
  barrier(b, -15.2, -1.0, 2.4, Math.PI / 2);
  crate(b, -13.2, 2.7, 1.6, 1.35, 1.6, 0.05, 0xdfe3e4, 0, M.paint);
}

// ---- Site B: the Heart --------------------------------------------------------------------------

function siteHeart(b: MapBuilder) {
  const bone: Opt = { tint: TINT.bone, edge: true },
    joint: Opt = { tint: TINT.joint };
  const cx = 26.5,
    cz = -8;
  // Reactor: always-lit landmark and the site's central obstacle.
  b.cyl('y', cx, cz, 2.9, 0, 0.42, M.steel, { tint: TINT.gun }, 20);
  b.cyl('y', cx, cz, 2.35, 0.42, 1.25, M.bronze, joint, 20);
  b.cyl('y', cx, cz, 1.45, 1.25, 5.9, M.glow, { tint: 0x9fe8ff, glow: 3.2, dens: 0 }, 18);
  b.cyl('y', cx, cz, 2.3, 5.9, 6.8, M.bronze, joint, 20);
  b.cyl('y', cx, cz, 1.5, 6.8, 9.4, M.steel, { tint: TINT.gun }, 14);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.3;
    b.obox(cx + Math.cos(a) * 1.95, 3.6, cz + Math.sin(a) * 1.95, 0.16, 2.4, 0.2, 0, -a, 0, M.enamel, bone);
  }
  b.lamp(cx, 3.4, cz, 0x8fdcff, 95, 1.5);
  b.sites.push({ id: 'B', x0: 20.2, z0: -15.2, x1: 33.2, z1: -1.4, y: 0 });
  // Broken containment ring: waist-high arcs.
  const arc = (a0: number, a1: number, h: number) => {
    const n = 4;
    for (let i = 0; i < n; i++) {
      const a = a0 + ((a1 - a0) * (i + 0.5)) / n,
        len = (5.1 * (a1 - a0)) / n / 2 + 0.05;
      b.obox(cx + Math.cos(a) * 5.1, h / 2, cz + Math.sin(a) * 5.1, 0.2, h / 2, len, 0, -a, 0, M.enamel, bone);
    }
  };
  arc(0.45, 1.25, 1.1);
  arc(2.75, 3.55, 1.1);
  arc(4.4, 5.05, 1.75);

  // Ribs: structural arches; their feet are cover along both walls.
  const A = 11.6,
    Bh = 8.9;
  for (const z of [-16.6, -12.1, -7.6, -3.1, 1.4]) {
    const n = 11;
    for (let i = 0; i < n; i++) {
      const t0 = (Math.PI * i) / n,
        t1 = (Math.PI * (i + 1)) / n;
      const x0 = 25 + A * Math.cos(t0),
        y0 = Bh * Math.sin(t0),
        x1 = 25 + A * Math.cos(t1),
        y1 = Bh * Math.sin(t1);
      const len = Math.hypot(x1 - x0, y1 - y0),
        a = Math.atan2(y1 - y0, x1 - x0),
        k = Math.abs(i - (n - 1) / 2) / ((n - 1) / 2);
      b.obox((x0 + x1) / 2, (y0 + y1) / 2, z, len / 2 + 0.1, 0.24 + 0.2 * k, 0.3 + 0.16 * k, 0, 0, a, M.enamel, bone);
    }
    for (const s of [-1, 1])
      b.box(25 + s * 11.6 - 0.62, 0, z - 0.62, 25 + s * 11.6 + 0.62, 1.5, z + 0.62, M.bronze, { ...joint, edge: true });
  }

  // Control: raised booth in the north-west corner, defenders' overlook.
  b.box(12.6, 0, -19, 18.4, 2.1, -12.6, M.concrete, { tint: TINT.wall2, top: M.tread, topTint: TINT.steel, tag: 'walk' });
  b.stairs(15.4, -12.6, 17.6, -8.9, 0, 2.1, 'n', M.steel, { tint: TINT.steel });
  b.box(18.15, 2.1, -19, 18.4, 3.15, -12.6, M.paint, { tint: TINT.b, edge: true });
  b.box(12.6, 2.1, -12.85, 15.4, 3.15, -12.6, M.paint, { tint: TINT.b, edge: true });
  b.box(17.6, 2.1, -12.85, 18.4, 3.15, -12.6, M.paint, { tint: TINT.b, edge: true });
  for (const [x, z] of [
    [18.27, -16.2],
    [18.27, -12.73],
    [12.75, -12.73],
  ] as const)
    b.box(x - 0.12, 3.15, z - 0.12, x + 0.12, 5.0, z + 0.12, M.steel, { tint: TINT.gun, edge: true });
  b.box(12.6, 5.0, -19, 18.6, 5.3, -12.4, M.steel, { tint: TINT.gun, edge: true });

  // Floor cover
  const tank = (x: number, z: number, h: number, tint: number) => {
    b.cyl('y', x, z, 0.92, 0, 0.16, M.steel, { tint: TINT.gun }, 16);
    b.cyl('y', x, z, 0.84, 0.16, h, M.paint, { tint }, 16);
    b.cyl('y', x, z, 0.6, h, h + 0.22, M.steel, { tint: TINT.gun }, 12);
  };
  tank(19.2, 1.4, 2.3, TINT.b);
  tank(34.2, -14.8, 2.3, TINT.b);
  tank(34.2, -12.7, 2.3, 0xd8d2c5);
  crate(b, 33.4, -1.2, 1.7, 1.9, 1.7, 0.05);
  crate(b, 33.6, 0.65, 1.5, 0.95, 1.5, -0.08, 0xe8dfc8);
  crate(b, 21.0, -2.6, 2.4, 1.2, 1.1, 0.0, 0xdfe3e4, 0, M.paint);
  crate(b, 30.6, -16.9, 2.2, 1.35, 1.4, 0, TINT.b, 0, M.paint);
  crate(b, 16.4, -5.0, 1.8, 1.35, 1.8, 0.1);
}

// ---- Mid: the Spine -----------------------------------------------------------------------------

function mid(b: MapBuilder) {
  const bone: Opt = { tint: TINT.bone, edge: true },
    joint: Opt = { tint: TINT.joint, edge: true };
  // Vertebrae alternate chest-high and full-height, so mid is a sequence of peeks rather than one long lane.
  const vert = (z: number, tall: boolean, x = 0) => {
    const h = tall ? 2.15 : 1.12,
      w = 1.45,
      l = 1.1;
    b.box(x - w, 0, z - l, x + w, h, z + l, M.enamel, bone);
    b.box(x - w - 0.16, 0.18, z - l + 0.3, x + w + 0.16, h - 0.22, z + l - 0.3, M.bronze, joint);
    b.box(x - 0.42, 0.12, z + l, x + 0.42, Math.min(h, 1.0), z + l + 0.95, M.rubber, { tint: 0x6a6a68 }); // disc to the next vertebra
    if (tall) {
      b.obox(x, h + 0.75, z + 0.1, 0.2, 0.95, 0.62, -0.32, 0, 0, M.enamel, bone); // dorsal fin
      for (const s of [-1, 1]) b.obox(x + s * 1.75, h - 0.1, z, 0.62, 0.17, 0.42, 0, 0, s * 0.42, M.enamel, bone);
    }
  };
  vert(14.2, true, -0.4);
  vert(10.1, false, 0.1);
  vert(6.0, true, 0.5);
  vert(1.9, false, 0.2);
  vert(-2.6, true, -0.4);
  vert(-6.8, false, -0.1);
  // Upper Spine sits one step sequence higher: defenders look down the lane.
  b.box(-7, 0, -17, 7, 0.9, -11.6, M.concrete, { tint: TINT.wall2, top: M.floor, topTint: 0xa3a7a9 });
  b.stairs(-7, -11.6, -3.4, -10.0, 0, 0.9, 'n', M.steel, { tint: TINT.steel });
  b.stairs(3.4, -11.6, 7, -10.0, 0, 0.9, 'n', M.steel, { tint: TINT.steel });
  b.box(-3.0, 0.9, -12.05, 3.0, 1.95, -11.6, M.paint, { tint: TINT.mid, edge: true });
  // Throat floor meets the platform
  b.ramp(-2.5, -20.2, 2.5, -17, 0, 0.9, 's', M.tread, { tint: TINT.steel });

  // The weave: in each side lane a wall block and a transverse process overlap, so no straight line runs the length of mid.
  const block = (x0: number, z0: number, x1: number, z1: number) => {
    b.box(x0, 0, z0, x1, 2.6, z1, M.concrete, { tint: TINT.wall2, edge: true });
    b.box(x0 - 0.05, 0.85, z0 - 0.05, x1 + 0.05, 1.1, z1 + 0.05, M.paint, { tint: TINT.mid, flags: 0 });
  };
  const wing = (x0: number, x1: number, z: number) => {
    b.box(x0, 0, z - 0.62, x1, 0.4, z + 0.62, M.steel, { tint: TINT.gun, edge: true });
    b.box(x0, 0.4, z - 0.5, x1, 2.3, z + 0.5, M.enamel, bone);
    b.cyl('x', z, 2.3, 0.5, x0, x1, M.enamel, { tint: TINT.bone }, 12);
    const tip = Math.abs(x0) > Math.abs(x1) ? x0 : x1;
    b.cyl('y', tip, z, 0.62, 0.3, 2.62, M.bronze, joint, 12);
  };
  block(-7, 9.6, -4.1, 10.9);
  wing(-4.2, -0.9, 6.0);
  block(3.9, 8.2, 7, 9.5);
  wing(1.0, 4.1, 14.2);
  crate(b, -6.1, 8.75, 1.4, 1.35, 1.4, 0.05);
  crate(b, 6.2, 10.3, 1.3, 0.95, 1.3, 0.08, 0xe8dfc8);
  crate(b, -5.8, 3.4, 1.3, 0.95, 1.3, 0.1, TINT.mid, 0, M.paint);
  crate(b, 5.9, -5.4, 1.6, 1.35, 1.6, 0, TINT.mid, 0, M.paint);
  barrier(b, 0, 22.6, 4.2, 0, 1.75);
  barrier(b, 0, 20.5, 3.6, Math.PI / 2, 1.75);
  barrier(b, -5.2, 24.4, 2.2, 0.1);
  barrier(b, 5.2, 18.6, 2.2, 0.0);
}

// ---- Attack side: yards, Wrist, Lung ------------------------------------------------------------

function yards(b: MapBuilder) {
  const bone: Opt = { tint: TINT.bone, edge: true },
    joint: Opt = { tint: TINT.joint };
  // West Yard
  container(b, -19.2, 25.4, 6, 0, TINT.a);
  container(b, -20.4, 25.4, 6, 0, 0xd8d2c5, 2.6);
  container(b, -33.2, 29.2, 6, Math.PI / 2, TINT.aDark);
  crate(b, -26.2, 21.3, 1.7, 1.9, 1.7, 0.12);
  crate(b, -24.6, 21.6, 1.4, 0.95, 1.4, -0.2, 0xe8dfc8);
  barrier(b, -29.4, 19.2, 3.0, 0.0);
  crate(b, -14.0, 33.8, 1.8, 1.35, 1.8, 0.1, TINT.a, 0, M.paint);
  crate(b, -26.4, 32.4, 2.0, 1.35, 1.4, 0.4);
  // Wrist: the forearm fills the west side of the lane.
  b.cyl('z', -32.9, 1.55, 2.0, 3.2, 17, M.enamel, { tint: TINT.bone }, 16);
  for (const z of [5.2, 8.6, 12.0, 15.4]) b.cyl('z', -32.9, 1.55, 2.14, z - 0.32, z + 0.32, M.bronze, joint, 16);
  b.box(-34, 0, 3.2, -31.6, 0.5, 17, M.steel, { tint: TINT.gun });
  // S-bend: nobody sees the site from staging, and the exit is a choke that can be held, smoked or flashed.
  container(b, -26.1, 12.6, 4.2, 0, TINT.a);
  container(b, -26.1, 12.6, 4.2, 0, 0xd8d2c5, 2.6);
  b.box(-30.95, 0, 6.05, -26.9, 0.55, 7.35, M.steel, { tint: TINT.gun, edge: true });
  b.obox(-29.75, 2.35, 6.62, 1.25, 1.85, 0.4, 0, 0.1, 0, M.enamel, bone);
  b.obox(-27.75, 2.35, 6.75, 0.85, 1.85, 0.4, 0, -0.16, 0, M.enamel, bone); // vambrace plates
  b.cyl('y', -28.6, 6.72, 0.46, 0.5, 4.35, M.bronze, joint, 12);
  b.box(-30.95, 4.1, 6.3, -26.95, 4.4, 7.1, M.bronze, { ...joint, edge: true });
  // East Yard
  container(b, 16.2, 26.6, 6, Math.PI / 2, TINT.b);
  container(b, 32.9, 31.6, 6, 0.0, TINT.bDark);
  crate(b, 25.4, 21.0, 1.7, 1.9, 1.7, -0.1);
  crate(b, 27.05, 20.7, 1.4, 0.95, 1.4, 0.18, 0xe8dfc8);
  barrier(b, 28.8, 18.9, 3.0, 0.0);
  crate(b, 14.2, 33.9, 1.8, 1.35, 1.8, -0.1, TINT.b, 0, M.paint);
  // A shoulder plate leaning in the yard: landmark and full cover.
  b.obox(24.2, 1.75, 28.6, 2.5, 1.85, 0.34, -0.3, 0.35, 0, M.enamel, bone);
  b.obox(24.45, 0.75, 27.75, 1.6, 0.75, 0.3, 0, 0.35, 0, M.steel, { tint: TINT.gun, edge: true });
  // Lung: a windpipe runs along the east wall.
  b.cyl('z', 32.0, 1.6, 1.75, 3.2, 17, M.rubber, { tint: 0x9a9790 }, 16);
  for (let z = 4.4; z < 17; z += 1.8) b.cyl('z', 32.0, 1.6, 1.92, z - 0.22, z + 0.22, M.bronze, joint, 16);
  b.box(30.6, 0, 3.2, 33, 0.45, 17, M.steel, { tint: TINT.gun });
  // S-bend, mirrored in intent but not in shape: a compressor, then stacked containers.
  b.box(26.3, 0, 12.0, 30.3, 1.0, 14.2, M.steel, { tint: TINT.gun, edge: true });
  b.box(26.5, 1.0, 12.2, 30.3, 3.3, 14.0, M.enamel, { tint: TINT.bone, edge: true });
  b.cyl('x', 13.1, 3.3, 0.9, 26.45, 30.3, M.bronze, joint, 16);
  for (const x of [27.2, 28.5, 29.8]) b.cyl('x', 13.1, 3.3, 1.02, x - 0.14, x + 0.14, M.steel, { tint: TINT.gun }, 16);
  container(b, 25.2, 7.4, 4.4, 0, TINT.b);
  container(b, 25.2, 7.4, 4.4, 0, TINT.bDark, 2.6);
  void F_ALL;
  void F_MOVE;
  void F_SHOT;
  void E;
}

// ---- Spawns and AI knowledge --------------------------------------------------------------------

function spawnsAndSpots(b: MapBuilder) {
  for (const [x, z] of [
    [0, 34.5],
    [-3.2, 33.6],
    [3.2, 33.6],
    [-6.2, 34.8],
    [6.2, 34.8],
  ] as const)
    b.spawns.att.push({ x, y: 0, z, yaw: 0 });
  for (const [x, z] of [
    [0, -27.4],
    [-3.4, -28.0],
    [3.4, -28.0],
    [-6.6, -29.4],
    [6.6, -29.4],
  ] as const)
    b.spawns.def.push({ x, y: 0, z, yaw: Math.PI });
  // x, z, look x, look z
  const dm: [number, number, number, number][] = [
    [-8, 36, 0, 28],
    [8, 36, 0, 28],
    [-34, 34, -24, 24],
    [-14, 29, -24, 22],
    [34, 34.6, 24, 26],
    [14, 21, 24, 24],
    [-29, 14.5, -27, 4],
    [27, 15, 27, 4],
    [-36.5, 2.8, -26, -4],
    [-14, -14.6, -24, -8],
    [-36, -17, -28, -8],
    [14.5, 2.8, 24, -4],
    [36.6, -5.4, 27, -8],
    [36.4, -17.6, 28, -10],
    [-5.9, 21.6, 0, 14],
    [5.8, 21, 0, 10],
    [-6, -8.9, 0, 2],
    [5.6, -15.4, 0, -4],
    [-9, -36, 0, -28],
    [9, -36, 0, -28],
    [-36, -31, -22, -30],
    [36, -31, 22, -30],
    [-22, -26, -22, -14],
    [21.6, -26, 22, -14],
  ];
  for (const [x, z, lx, lz] of dm) b.spawns.dm.push({ x, y: 0, z, yaw: Math.atan2(-(lx - x), -(lz - z)) });

  const S = (use: string, l: [number, number, number, number, number?, boolean?][]) => {
    for (const [x, z, lx, lz, y, c] of l) b.spot(use, x, z, lx, lz, y, c);
  };
  // Defensive holds: position, then what to watch.
  S('A_hold', [
    [-28.65, -15.6, -25.5, 6],
    [-23.3, -16.2, -25.5, 6],
    [-36.4, -9.4, -25.5, 6, 3.35],
    [-36.4, -15.0, -25, 5, 3.35],
    [-15.0, -13.6, -25.4, 5],
    [-13.4, 0.9, -25.4, 5.4],
    [-36.6, 2.6, -25.4, 5.4],
    [-34.2, -9.2, -25.6, 5.4],
    [-29.9, 3.4, -25.4, 5.2],
    [-20.6, -0.4, -25.4, 5.6],
  ]);
  S('B_hold', [
    [16.6, -14.0, 28.6, 6, 2.1],
    [35.2, -10.8, 28.8, 6],
    [21.6, -17.6, 28.8, 6],
    [35.8, 2.4, 28.8, 5],
    [15.2, -9.4, 28.4, 5],
    [30.6, -18.2, 28.8, 6],
    [17.6, 2.6, 28.6, 5],
    [19.4, -10.4, 28.6, 6],
    [24.2, 3.2, 28.4, 5],
    [31.7, 1.8, 28.8, 5],
  ]);
  S('M_hold', [
    [-4.6, -13.4, -5.6, 6, 0.9],
    [4.6, -13.4, 3, 9, 0.9],
    [5.9, -7.4, 3, 9],
    [-11, -4, -4, -2],
    [11, 0.4, 4, 0],
    [0, -14.2, -4, 2, 0.9, true],
  ]);
  // Attack staging, entry, plant and post-plant.
  S('A_stage', [
    [-27, 14.9, -27, 0],
    [-25.4, 15.0, -26, 0],
    [-29.2, 15.2, -27, 0],
    [-28.2, 18.4, -27, 4],
    [-25.0, 18.6, -26, 4],
  ]);
  S('B_stage', [
    [27.4, 15.3, 27, 0],
    [25.2, 14.9, 26, 0],
    [29.4, 15.3, 27, 0],
    [28.0, 17.9, 27, 4],
    [25.2, 18.4, 26, 4],
  ]);
  S('M_stage', [
    [-3.2, 19.4, 0, 0],
    [3.4, 20.2, 0, 0],
    [-5.4, 16.0, -4, 0],
    [4.8, 15.4, 4, 0],
  ]);
  S('A_plant', [
    [-29.4, -10.9, -27, 3, 0.9],
    [-22.2, -10.8, -26, 3, 0.9],
    [-28.2, -9.0, -27, 3, 0.9],
    [-22.4, -5.0, -27, 3, 0.9],
    [-29.0, -4.6, -27, 3, 0.9],
  ]);
  S('B_plant', [
    [22.0, -4.4, 26, 3],
    [30.9, -4.0, 27, 3],
    [31.6, -12.0, 27, 3],
    [21.6, -12.2, 25, 3],
    [26.2, -2.6, 27, 4],
  ]);
  S('A_post', [
    [-25.6, 9.0, -25.6, -8],
    [-29.8, 5.4, -26, -8],
    [-13.4, 1.0, -25, -8],
    [-36.4, 2.6, -26, -8],
    [-15.4, -7.9, -25, -9],
    [-21.8, 2.3, -25, -8],
  ]);
  S('B_post', [
    [28.7, 9.6, 28.4, -6],
    [29.4, 5.2, 28, -8],
    [14.4, 2.6, 25, -6],
    [35.6, 2.2, 28, -8],
    [17.6, 2.6, 25, -6],
    [35.4, -8.6, 28, -8],
  ]);
  S('A_retake', [
    [-22, -20.5, -25, -8],
    [-36.2, -17.0, -26, -8, 3.35],
    [-11.0, -4.0, -24, -8],
  ]);
  S('B_retake', [
    [21.8, -20.5, 26, -8],
    [15.6, -15.4, 26, -8, 2.1],
    [11.0, 0.4, 24, -6],
  ]);
  S('roam', [
    [-22, 30.4, -28, 20],
    [-30, 23, -27, 10],
    [23, 23, 27, 10],
    [30, 26, 27, 14],
    [0, 24.6, 0, 8],
    [-4.8, 11.5, 0, -10],
    [4.6, 4.0, 0, -10],
    [-22, -1.5, -25, -8],
    [-17.6, -16.6, -25, -8],
    [22, -15, 27, -8],
    [30.8, 1.6, 27, -8],
    [0, -28.5, 0, -18],
    [-22, -31, -30, -31],
    [24, -31, 30, -31],
    [-9.6, 21.2, -20, 22],
    [9.6, 21.2, 20, 22],
  ]);
}
