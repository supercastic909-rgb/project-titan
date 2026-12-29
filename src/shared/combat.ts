// Weapon state machine: equip, fire, recoil, reload, aim. Pure and shared, so the client can predict its own shots
// instantly while the server runs exactly the same code to decide what really happened.
import { WEAPONS, kick, PELLETS, W, type Weapon } from './weapons.ts';
import { B, type MoveState } from './movement.ts';
import { DEG, clamp, clamp01, hash01, smoothstep } from './math.ts';

export interface Combat {
  prim: number;
  side: number; // weapon ids, 0 = empty slot
  a1: number;
  r1: number; // primary: loaded, reserve
  a2: number;
  r2: number; // sidearm
  slot: number;
  last: number; // current and previous slot
  equip: number; // seconds until usable
  cool: number; // seconds until the next shot is allowed (may go slightly negative to keep exact fire rate)
  reload: number; // seconds left, 0 = not reloading
  inserted: boolean; // ammo already counted for this reload
  heat: number; // position in the recoil pattern
  since: number; // seconds since last shot
  px: number;
  py: number; // view punch in radians (pitch, yaw)
  ads: number; // 0..1
  shots: number; // lifetime shot counter: seeds spread
  held: boolean; // trigger state last tick
}

export const newCombat = (): Combat => ({
  prim: 0,
  side: W.RIVET,
  a1: 0,
  r1: 0,
  a2: 12,
  r2: 36,
  slot: 2,
  last: 3,
  equip: 0,
  cool: 0,
  reload: 0,
  inserted: false,
  heat: 0,
  since: 9,
  px: 0,
  py: 0,
  ads: 0,
  shots: 0,
  held: false,
});
export function copyCombat(a: Combat, b: Combat): Combat {
  return Object.assign(a, b);
}

export const weaponOf = (c: Combat): Weapon => WEAPONS[c.slot === 1 ? c.prim : c.slot === 2 ? c.side : W.TINE]!;
export const ammoOf = (c: Combat) => (c.slot === 1 ? c.a1 : c.slot === 2 ? c.a2 : 0);
export const reserveOf = (c: Combat) => (c.slot === 1 ? c.r1 : c.slot === 2 ? c.r2 : 0);

export function giveWeapon(c: Combat, id: number, equip = true) {
  const w = WEAPONS[id]!;
  if (w.slot === 1) {
    c.prim = id;
    c.a1 = w.mag;
    c.r1 = w.reserve;
  } else {
    c.side = id;
    c.a2 = w.mag;
    c.r2 = w.reserve;
  }
  if (equip) selectSlot(c, w.slot, true);
}
export function refill(c: Combat) {
  if (c.prim) {
    c.a1 = WEAPONS[c.prim]!.mag;
    c.r1 = WEAPONS[c.prim]!.reserve;
  }
  if (c.side) {
    c.a2 = WEAPONS[c.side]!.mag;
    c.r2 = WEAPONS[c.side]!.reserve;
  }
}
export function selectSlot(c: Combat, slot: number, force = false): boolean {
  if (slot === c.slot && !force) return false;
  if ((slot === 1 && !c.prim) || (slot === 2 && !c.side)) return false;
  if (slot !== c.slot) c.last = c.slot;
  c.slot = slot;
  c.equip = weaponOf(c).equip;
  c.reload = 0;
  c.inserted = false;
  c.heat = 0;
  c.ads = 0;
  c.cool = 0;
  return true;
}

/** Current accuracy cone (degrees, half angle). Everything the player can do about it is in here. */
export function coneOf(c: Combat, m: MoveState): number {
  const s = weaponOf(c).spread;
  const v = Math.hypot(m.vx, m.vz);
  let base = s.stand + (s.crouch - s.stand) * m.crouch;
  if (s.settle) base = Math.max(base + s.bloom * Math.min(c.heat, 12), s.stand * (1 - s.bloomMax));
  else base += Math.min(s.bloomMax, s.bloom * c.heat);
  base *= 1 + (s.ads - 1) * smoothstep(0.6, 1, c.ads);
  // Below ~1.3 m/s you are fully accurate: that is the counter-strafe window.
  const moving = smoothstep(1.3, 4.6, v) * s.run * (1 - 0.35 * c.ads);
  const air = m.ground ? smoothstep(0, 0.2, m.land) * s.run * 0.8 : s.air;
  return base + Math.max(moving, air) + (m.slide > 0 ? s.run * 0.4 : 0);
}

export interface Shot {
  weapon: Weapon;
  index: number;
  pitch: number;
  yaw: number;
}
export interface CombatHooks {
  /** One call per bullet or pellet, with final angles. */
  shot?(w: Weapon, yaw: number, pitch: number, pellet: number): void;
  fired?(w: Weapon): void;
  melee?(): void;
  dry?(): void;
  reload?(w: Weapon, empty: boolean, time: number): void;
  equip?(w: Weapon): void;
}
export interface CombatMods {
  frozen: boolean;
  canFire: boolean;
  fireRate?: number;
}

export function stepCombat(
  c: Combat,
  m: MoveState,
  buttons: number,
  slot: number,
  yaw: number,
  pitch: number,
  dt: number,
  mods: CombatMods,
  h: CombatHooks,
): void {
  if (slot >= 1 && slot <= 3 && !mods.frozen) {
    if (selectSlot(c, slot)) h.equip?.(weaponOf(c));
  } else if (slot === 5 && !mods.frozen) {
    if (selectSlot(c, c.last)) h.equip?.(weaponOf(c));
  } // quick swap
  let w = weaponOf(c);

  c.equip = Math.max(0, c.equip - dt);
  c.cool -= dt;
  c.since += dt;
  const fire = (buttons & B.FIRE) !== 0 && mods.canFire && !mods.frozen;

  // --- Aim ---
  const wantAds =
    (buttons & B.ADS) !== 0 &&
    !mods.frozen &&
    c.equip <= 0 &&
    c.reload <= 0 &&
    m.sprint < 0.5 &&
    w.mode !== 'melee' &&
    m.dash <= 0 &&
    !(w.mode === 'bolt' && c.cool > 0.12);
  c.ads = clamp01(c.ads + ((wantAds ? 1 : -1.25) * dt) / w.ads);

  // --- Reload ---
  const mag = ammoOf(c),
    res = reserveOf(c);
  if (c.reload > 0) {
    const total = mag === 0 || c.inserted ? w.reloadEmpty : w.reload;
    c.reload -= dt;
    if (!c.inserted && c.reload <= total * (1 - w.insert)) {
      c.inserted = true;
      const take = w.shells ? Math.min(1, res) : Math.min(w.mag - mag, res);
      if (c.slot === 1) {
        c.a1 += take;
        c.r1 -= take;
      } else {
        c.a2 += take;
        c.r2 -= take;
      }
    }
    if (c.reload <= 0) {
      c.reload = 0;
      c.inserted = false;
      if (w.shells && ammoOf(c) < w.mag && reserveOf(c) > 0) {
        c.reload = w.reload;
        h.reload?.(w, false, w.reload);
      }
    }
    if (w.shells && fire && !c.held && ammoOf(c) > 0) {
      c.reload = 0;
      c.inserted = false;
      c.cool = Math.max(c.cool, 0.12);
    } // shell-by-shell reloads can be interrupted
  } else if (
    w.mode !== 'melee' &&
    !mods.frozen &&
    c.equip <= 0 &&
    mag < w.mag &&
    res > 0 &&
    ((buttons & B.RELOAD) !== 0 || (mag === 0 && c.since > 0.25 && !fire))
  ) {
    c.reload = mag === 0 ? w.reloadEmpty : w.reload;
    c.inserted = false;
    c.ads = 0;
    h.reload?.(w, mag === 0, c.reload);
  }

  // --- Fire ---
  w = weaponOf(c);
  const pressed = fire && !c.held;
  const ready = c.equip <= 0 && c.reload <= 0 && m.sprint < 0.25 && m.dash <= 0;
  if (fire && ready && c.cool <= 0 && (w.mode !== 'semi' || pressed)) {
    const gap = 60 / w.rpm / (mods.fireRate ?? 1);
    if (w.mode === 'melee') {
      c.cool = gap;
      c.since = 0;
      c.shots++;
      h.melee?.();
    } else if (ammoOf(c) > 0) {
      c.cool = (c.cool > -dt ? c.cool : 0) + gap; // carry the sub-tick remainder so 640 rpm means 640 rpm at any tick rate
      if (c.slot === 1) c.a1--;
      else c.a2--;
      const cone = coneOf(c, m) * DEG,
        vy = yaw + c.py,
        vp = pitch + c.px;
      const n = Math.max(1, w.pellets);
      // Spread is seeded by the shot counter: client and server draw the same bullet.
      const u = Math.sqrt(hash01(c.shots, w.id, 1)) * cone,
        a = hash01(c.shots, w.id, 2) * Math.PI * 2;
      const ox = Math.cos(a) * u,
        oy = Math.sin(a) * u,
        turn = hash01(c.shots, w.id, 3) * 0.5;
      for (let i = 0; i < n; i++) {
        let sx = ox,
          sy = oy;
        if (n > 1) {
          const p = PELLETS[i % PELLETS.length]!,
            ch = w.choke * DEG * (1 - 0.18 * c.ads),
            cs = Math.cos(turn),
            sn = Math.sin(turn);
          sx += (p[0] * cs - p[1] * sn) * ch;
          sy += (p[0] * sn + p[1] * cs) * ch;
        }
        h.shot?.(w, vy + sx / Math.max(0.2, Math.cos(vp)), vp + sy, i);
      }
      h.fired?.(w);
      const k = kick(w, Math.floor(c.heat)),
        stance = 1 - 0.12 * m.crouch - 0.08 * c.ads;
      c.px += k[0] * DEG * stance;
      c.py += k[1] * DEG * stance;
      c.heat += 1;
      c.since = 0;
      c.shots = (c.shots + 1) & 0xffff;
    } else if (pressed) {
      c.cool = 0.18;
      h.dry?.();
    }
  }
  if (c.cool < -1) c.cool = -1;
  c.held = fire;

  // --- Recovery: starts once the weapon has had time to cycle ---
  if (c.since > (60 / w.rpm) * 1.15 + 0.02) {
    c.heat = Math.max(0, c.heat - dt * 16);
    const f = Math.exp(-w.recover * dt),
      lin = 2.2 * DEG * dt;
    c.px = settle(c.px * f, lin);
    c.py = settle(c.py * f, lin);
  }
  c.px = clamp(c.px, -0.6, 0.6);
}
const settle = (v: number, d: number) => (Math.abs(v) <= d ? 0 : v - Math.sign(v) * d);

/** How much slower the current weapon and aim state make you. */
export const moveModsOf = (c: Combat, extra = 1) => {
  const w = weaponOf(c);
  return {
    speed: w.move * extra,
    ads: c.ads,
    adsSpeed: w.adsMove,
    canSprint: (c.since > 0.12 && c.reload <= 0) || w.mode === 'melee',
  };
};
