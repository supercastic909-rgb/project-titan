// Agents: three roles, two abilities each. Utility creates openings; guns finish fights. Every ability has a
// tell you can see or hear and a way to play around it.
import { B, MOVE, type MoveState } from './movement.ts';
import type { Combat } from './combat.ts';

export type AbilityId = 'dash' | 'flare' | 'sounding' | 'mimic' | 'shroud' | 'bulkhead';
export interface Ability {
  id: AbilityId;
  name: string;
  blurb: string;
  counter: string;
  free: number; // charges granted every round
  max: number;
  price: number;
  cast: number; // seconds the weapon is down
}
export interface Agent {
  id: number;
  key: string;
  name: string;
  role: string;
  bio: string;
  tint: number;
  a: [Ability, Ability];
}

export const AGENTS: Agent[] = [
  {
    id: 0,
    key: 'okoro',
    name: 'OKORO',
    role: 'Breacher',
    tint: 0xe08a3c,
    bio: 'Ex-salvage diver. Goes through the door first because someone has to.',
    a: [
      {
        id: 'dash',
        name: 'Kickstart',
        blurb: 'Burst 3.5 m in the direction you are moving.',
        counter: 'Loud, straight, and the gun is down for the burst.',
        free: 1,
        max: 2,
        price: 200,
        cast: 0,
      },
      {
        id: 'flare',
        name: 'Flare',
        blurb: 'Thrown charge that blinds anyone looking at it.',
        counter: 'Hear the hiss, turn away, and it does nothing.',
        free: 0,
        max: 2,
        price: 250,
        cast: 0.45,
      },
    ],
  },
  {
    id: 1,
    key: 'vesna',
    name: 'VESNA',
    role: 'Listener',
    tint: 0x59b8a8,
    bio: 'Acoustic surveyor. Heard the Titan breathing before anyone believed her.',
    a: [
      {
        id: 'sounding',
        name: 'Sounding',
        blurb: 'Dart that pings twice, revealing enemies within 13 m through walls.',
        counter: 'It beeps before it wakes. Shoot the dart, or move once it has pinged.',
        free: 1,
        max: 1,
        price: 0,
        cast: 0.45,
      },
      {
        id: 'mimic',
        name: 'Mimic',
        blurb: 'Emitter that fakes footsteps and gunfire for nine seconds.',
        counter: 'Real players make mistakes. The loop does not.',
        free: 0,
        max: 2,
        price: 150,
        cast: 0.45,
      },
    ],
  },
  {
    id: 2,
    key: 'halden',
    name: 'HALDEN',
    role: 'Shaper',
    tint: 0x7f8fd8,
    bio: 'Drydock engineer. Built half of these walls and will build more.',
    a: [
      {
        id: 'shroud',
        name: 'Shroud',
        blurb: 'Smoke that seals a doorway for thirteen seconds.',
        counter: 'Hides both sides equally. Walk it, or wait it out.',
        free: 1,
        max: 2,
        price: 200,
        cast: 0.45,
      },
      {
        id: 'bulkhead',
        name: 'Bulkhead',
        blurb: 'Raise a steel wall. Blocks bullets until it breaks.',
        counter: 'Six hundred hit points. Rifles chew it, flanks ignore it.',
        free: 0,
        max: 1,
        price: 300,
        cast: 0.5,
      },
    ],
  },
];

export const SMOKE_R = 3.9,
  SMOKE_TIME = 13,
  FLARE_FUSE = 0.95,
  FLARE_MAX = 2.1,
  PING_R = 13,
  REVEAL = 1.15,
  WALL_HP = 600,
  WALL_TIME = 26,
  MIMIC_TIME = 9;

/** Predicted ability state, shared by client and server. */
export interface Kit {
  c1: number;
  c2: number;
  cast: number;
  which: number;
  fired: boolean;
  h1: boolean;
  h2: boolean;
}
export interface KitHooks {
  release?(ab: Ability): void;
  start?(ab: Ability): void;
}

/** Ability input and timing. ok = false while frozen, dead or mid-plant. */
export function stepKit(
  k: Kit,
  ag: Agent,
  m: MoveState,
  c: Combat,
  buttons: number,
  yaw: number,
  dt: number,
  ok: boolean,
  h: KitHooks,
): void {
  const b1 = (buttons & B.AB1) !== 0,
    b2 = (buttons & B.AB2) !== 0;
  if (k.cast > 0) {
    k.cast = Math.max(0, k.cast - dt);
    const ab = ag.a[k.which]!;
    if (!k.fired && k.cast <= ab.cast * 0.45) {
      k.fired = true;
      h.release?.(ab);
    }
  } else if (ok) {
    const i = b1 && !k.h1 && k.c1 > 0 ? 0 : b2 && !k.h2 && k.c2 > 0 ? 1 : -1;
    if (i >= 0) {
      const ab = ag.a[i as 0 | 1];
      if (ab.id === 'dash') {
        if (m.dash <= 0) {
          let x = 0,
            z = 0;
          if (buttons & B.FWD) z -= 1;
          if (buttons & B.BACK) z += 1;
          if (buttons & B.RIGHT) x += 1;
          if (buttons & B.LEFT) x -= 1;
          if (!x && !z) z = -1;
          const l = Math.hypot(x, z),
            s = Math.sin(yaw),
            cs = Math.cos(yaw);
          m.ddx = (x * cs + z * s) / l;
          m.ddz = (-x * s + z * cs) / l;
          m.dash = MOVE.dashTime;
          m.slide = 0;
          m.ground = false;
          m.vy = 0.6;
          c.ads = 0;
          if (i === 0) k.c1--;
          else k.c2--;
          h.start?.(ab);
          h.release?.(ab);
        }
      } else {
        k.cast = ab.cast;
        k.which = i;
        k.fired = false;
        if (i === 0) k.c1--;
        else k.c2--;
        c.equip = Math.max(c.equip, ab.cast + 0.18);
        c.reload = 0;
        c.inserted = false;
        c.ads = 0;
        h.start?.(ab);
      }
    }
  }
  k.h1 = b1;
  k.h2 = b2;
}
export const newKit = (): Kit => ({ c1: 0, c2: 0, cast: 0, which: 0, fired: false, h1: false, h2: false });
