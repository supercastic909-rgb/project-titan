// The arsenal, as data. Names come from the foundry floor, the world the game is set in.
// Rules of the gunplay model:
//  1. The crosshair never lies: recoil moves the real view, and bullets go exactly where the view points.
//  2. Recoil is a fixed pattern per weapon. Same trigger pull, same pattern, every time. It can be learned.
//  3. Randomness exists only as a small cone that you control through stance, movement and trigger discipline.
import { DEG } from './math.ts';

export type FireMode = 'auto' | 'semi' | 'pump' | 'bolt' | 'melee';
export interface Weapon {
  id: number;
  key: string;
  name: string;
  cls: string;
  blurb: string;
  slot: 1 | 2 | 3;
  price: number;
  mode: FireMode;
  rpm: number;
  dmg: number;
  head: number;
  leg: number; // body damage and multipliers
  range: [number, number][]; // [metres, damage multiplier], linear in between
  pellets: number;
  choke: number; // shotgun pattern radius, degrees
  mag: number;
  reserve: number;
  reload: number;
  reloadEmpty: number;
  insert: number;
  shells?: boolean; // insert = fraction of the animation when ammo counts
  equip: number;
  ads: number;
  zoom: number;
  adsMove: number;
  move: number;
  spread: {
    stand: number;
    crouch: number;
    run: number;
    air: number;
    bloom: number;
    bloomMax: number;
    ads: number;
    settle?: number;
  };
  recoil: [number, number][]; // per-shot kick [pitch, yaw] in degrees
  loop: number; // pattern index to loop from once the list ends
  recover: number; // how fast the view returns, 1/s
  pen: number; // penetration power
  kick: number; // viewmodel kick strength (visual)
  loud: number; // audible range in metres
}

/** Expand [shots, totalPitch, totalYaw] strokes into per-shot kicks. Strokes are how players actually learn sprays. */
function strokes(...s: [number, number, number][]): [number, number][] {
  const out: [number, number][] = [];
  for (const [n, p, y] of s)
    for (let i = 0; i < n; i++) {
      const w = 1 + 0.35 * Math.cos(((i + 0.5) / n) * Math.PI * 2 + Math.PI); // ease each stroke in and out
      out.push([(p / n) * w, (y / n) * w]);
    }
  return out;
}

export const W = { NONE: 0, RIVET: 1, ANVIL: 2, SINTER: 3, SLAG: 4, TEMPER: 5, INGOT: 6, AWL: 7, TINE: 8 } as const;

export const WEAPONS: Weapon[] = [
  null as unknown as Weapon,
  {
    id: 1,
    key: 'rivet',
    name: 'RIVET',
    cls: 'Pistol',
    blurb: 'Free sidearm. Crisp, quiet, honest.',
    slot: 2,
    price: 0,
    mode: 'semi',
    rpm: 390,
    dmg: 27,
    head: 3.0,
    leg: 0.85,
    range: [
      [0, 1],
      [18, 1],
      [34, 0.78],
    ],
    pellets: 1,
    choke: 0,
    mag: 12,
    reserve: 36,
    reload: 1.45,
    reloadEmpty: 1.75,
    insert: 0.62,
    equip: 0.42,
    ads: 0.12,
    zoom: 1.12,
    adsMove: 0.85,
    move: 1.0,
    spread: { stand: 0.28, crouch: 0.2, run: 1.9, air: 4.5, bloom: 0.34, bloomMax: 1.6, ads: 0.7 },
    recoil: [
      [0.75, 0.04],
      [0.82, -0.12],
      [0.86, 0.14],
      [0.9, -0.1],
      [0.9, 0.12],
    ],
    loop: 1,
    recover: 11,
    pen: 0.4,
    kick: 0.9,
    loud: 46,
  },
  {
    id: 2,
    key: 'anvil',
    name: 'ANVIL',
    cls: 'Revolver',
    blurb: 'Six heavy rounds. One to the head ends it.',
    slot: 2,
    price: 700,
    mode: 'semi',
    rpm: 165,
    dmg: 56,
    head: 2.8,
    leg: 0.85,
    range: [
      [0, 1],
      [26, 1],
      [45, 0.85],
    ],
    pellets: 1,
    choke: 0,
    mag: 6,
    reserve: 18,
    reload: 2.2,
    reloadEmpty: 2.2,
    insert: 0.7,
    equip: 0.55,
    ads: 0.15,
    zoom: 1.15,
    adsMove: 0.8,
    move: 0.98,
    spread: { stand: 0.2, crouch: 0.14, run: 2.8, air: 6, bloom: 1.2, bloomMax: 2.6, ads: 0.6 },
    recoil: [
      [2.5, 0.2],
      [2.6, -0.3],
      [2.6, 0.25],
    ],
    loop: 1,
    recover: 7.5,
    pen: 0.9,
    kick: 1.9,
    loud: 62,
  },
  {
    id: 3,
    key: 'sinter',
    name: 'SINTER',
    cls: 'SMG',
    blurb: 'Built to fire on the move. Dies past twenty metres.',
    slot: 1,
    price: 1600,
    mode: 'auto',
    rpm: 880,
    dmg: 25,
    head: 2.6,
    leg: 0.85,
    range: [
      [0, 1],
      [11, 1],
      [24, 0.68],
      [40, 0.55],
    ],
    pellets: 1,
    choke: 0,
    mag: 30,
    reserve: 90,
    reload: 1.85,
    reloadEmpty: 2.25,
    insert: 0.6,
    equip: 0.5,
    ads: 0.13,
    zoom: 1.15,
    adsMove: 0.88,
    move: 0.98,
    spread: { stand: 0.42, crouch: 0.32, run: 1.35, air: 3.6, bloom: 0.055, bloomMax: 0.7, ads: 0.68 },
    recoil: strokes([6, 1.9, 0.15], [6, 1.5, 1.0], [8, 0.9, -2.1], [6, 0.6, 1.5]),
    loop: 6,
    recover: 10,
    pen: 0.45,
    kick: 0.55,
    loud: 48,
  },
  {
    id: 4,
    key: 'slag',
    name: 'SLAG',
    cls: 'Shotgun',
    blurb: 'Fixed nine-pellet pattern. Owns a doorway.',
    slot: 1,
    price: 1400,
    mode: 'pump',
    rpm: 74,
    dmg: 16,
    head: 1.7,
    leg: 0.9,
    range: [
      [0, 1],
      [6.5, 1],
      [13, 0.52],
      [24, 0.2],
    ],
    pellets: 9,
    choke: 2.9,
    mag: 6,
    reserve: 18,
    reload: 0.52,
    reloadEmpty: 0.52,
    insert: 0.55,
    shells: true,
    equip: 0.6,
    ads: 0.16,
    zoom: 1.1,
    adsMove: 0.85,
    move: 0.95,
    spread: { stand: 0.3, crouch: 0.2, run: 1.0, air: 2.5, bloom: 0, bloomMax: 0, ads: 0.7 },
    recoil: [
      [3.4, 0.35],
      [3.4, -0.3],
    ],
    loop: 0,
    recover: 6,
    pen: 0.2,
    kick: 2.3,
    loud: 58,
  },
  {
    id: 5,
    key: 'temper',
    name: 'TEMPER',
    cls: 'Rifle',
    blurb: 'The standard. A headshot kills through any plate.',
    slot: 1,
    price: 2800,
    mode: 'auto',
    rpm: 640,
    dmg: 35,
    head: 4.4,
    leg: 0.85,
    range: [
      [0, 1],
      [30, 1],
      [55, 0.86],
    ],
    pellets: 1,
    choke: 0,
    mag: 30,
    reserve: 90,
    reload: 2.15,
    reloadEmpty: 2.65,
    insert: 0.6,
    equip: 0.62,
    ads: 0.17,
    zoom: 1.28,
    adsMove: 0.76,
    move: 0.93,
    spread: { stand: 0.16, crouch: 0.11, run: 3.4, air: 7.5, bloom: 0.035, bloomMax: 0.5, ads: 0.6 },
    recoil: strokes([9, 5.0, 0.25], [6, 1.1, -2.3], [8, 0.6, 4.2], [7, 0.5, -3.4]),
    loop: 15,
    recover: 8.5,
    pen: 1,
    kick: 1.0,
    loud: 66,
  },
  {
    id: 6,
    key: 'ingot',
    name: 'INGOT',
    cls: 'LMG',
    blurb: 'Opposite of a rifle: holds tighter the longer it fires.',
    slot: 1,
    price: 3000,
    mode: 'auto',
    rpm: 590,
    dmg: 37,
    head: 2.7,
    leg: 0.88,
    range: [
      [0, 1],
      [32, 1],
      [60, 0.85],
    ],
    pellets: 1,
    choke: 0,
    mag: 80,
    reserve: 80,
    reload: 4.1,
    reloadEmpty: 4.7,
    insert: 0.7,
    equip: 0.95,
    ads: 0.28,
    zoom: 1.3,
    adsMove: 0.6,
    move: 0.83,
    spread: { stand: 1.0, crouch: 0.6, run: 4.2, air: 9, bloom: -0.07, bloomMax: 0.72, ads: 0.62, settle: 1 },
    recoil: strokes([8, 3.2, 0.5], [10, 1.4, -1.8], [12, 1.0, 2.6], [12, 0.8, -2.4]),
    loop: 18,
    recover: 7,
    pen: 1.3,
    kick: 1.05,
    loud: 70,
  },
  {
    id: 7,
    key: 'awl',
    name: 'AWL',
    cls: 'Sniper',
    blurb: 'One hole, one body. Miss, and everyone knows where you are.',
    slot: 1,
    price: 4500,
    mode: 'bolt',
    rpm: 41,
    dmg: 155,
    head: 2,
    leg: 0.8,
    range: [
      [0, 1],
      [100, 1],
    ],
    pellets: 1,
    choke: 0,
    mag: 5,
    reserve: 15,
    reload: 2.7,
    reloadEmpty: 3.2,
    insert: 0.62,
    equip: 0.95,
    ads: 0.26,
    zoom: 4.0,
    adsMove: 0.45,
    move: 0.86,
    spread: { stand: 4.0, crouch: 3.2, run: 7, air: 12, bloom: 0, bloomMax: 0, ads: 0.004 },
    recoil: [
      [4.6, 0.5],
      [4.6, -0.5],
    ],
    loop: 0,
    recover: 5,
    pen: 2.4,
    kick: 2.8,
    loud: 90,
  },
  {
    id: 8,
    key: 'tine',
    name: 'TINE',
    cls: 'Blade',
    blurb: 'Moves fastest. From behind, once is enough.',
    slot: 3,
    price: 0,
    mode: 'melee',
    rpm: 105,
    dmg: 55,
    head: 1,
    leg: 1,
    range: [[0, 1]],
    pellets: 0,
    choke: 0,
    mag: 0,
    reserve: 0,
    reload: 0,
    reloadEmpty: 0,
    insert: 0,
    equip: 0.32,
    ads: 0.1,
    zoom: 1,
    adsMove: 1,
    move: 1.08,
    spread: { stand: 0, crouch: 0, run: 0, air: 0, bloom: 0, bloomMax: 0, ads: 1 },
    recoil: [[0, 0]],
    loop: 0,
    recover: 10,
    pen: 0,
    kick: 0,
    loud: 8,
  },
];
export const MELEE_RANGE = 1.95;

export function rangeMul(w: Weapon, d: number): number {
  const r = w.range;
  for (let i = 1; i < r.length; i++)
    if (d < r[i]![0]) {
      const a = r[i - 1]!,
        b = r[i]!;
      return a[1] + (b[1] - a[1]) * Math.max(0, (d - a[0]) / (b[0] - a[0]));
    }
  return r[r.length - 1]![1];
}

export function kick(w: Weapon, shot: number): [number, number] {
  const n = w.recoil.length,
    i = shot < n ? shot : w.loop + ((shot - w.loop) % Math.max(1, n - w.loop));
  return w.recoil[i]!;
}

/** Shotgun pellets land in a fixed rosette: 1 centre, 3 inner, 5 outer. */
export const PELLETS: [number, number][] = [
  [0, 0],
  ...[0, 1, 2].map((i): [number, number] => [Math.cos(i * 2.094 + 1.57) * 0.45, Math.sin(i * 2.094 + 1.57) * 0.45]),
  ...[0, 1, 2, 3, 4].map((i): [number, number] => [Math.cos(i * 1.2566 + 0.4), Math.sin(i * 1.2566 + 0.4)]),
];

export const PLATE = [
  { name: 'None', price: 0, hp: 0 },
  { name: 'Light plate', price: 400, hp: 25 },
  { name: 'Heavy plate', price: 1000, hp: 50 },
];
/** Plate soaks two thirds of each hit until it breaks. */
export function applyPlate(dmg: number, plate: number): { hp: number; plate: number } {
  const soak = Math.min(plate, dmg * 0.66);
  return { hp: dmg - soak, plate: soak };
}
export const spreadRad = (deg: number) => deg * DEG;
