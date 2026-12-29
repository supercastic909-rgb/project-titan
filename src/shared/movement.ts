// Player movement. One pure function used by the server (authority), the client (prediction), and bots.
// Tuning goals: reach top speed in ~85 ms, stop in ~140 ms, stop in ~80 ms with a counter-strafe,
// so precise "stop and shoot" is a learnable skill rather than a waiting period.
import { World, newHit, F_BODY } from './collision.ts';
import { clamp, clamp01 } from './math.ts';

export const TICK_RATE = 64;
export const DT = 1 / TICK_RATE;

export const B = {
  FWD: 1,
  BACK: 2,
  LEFT: 4,
  RIGHT: 8,
  JUMP: 16,
  CROUCH: 32,
  SPRINT: 64,
  FIRE: 128,
  ADS: 256,
  RELOAD: 512,
  USE: 1024,
  AB1: 2048,
  AB2: 4096,
  INSPECT: 8192,
  DROP: 16384,
} as const;

export interface Cmd {
  seq: number;
  buttons: number;
  yaw: number;
  pitch: number;
  slot: number; // 0 = no change, 1 primary, 2 sidearm, 3 melee, 4 charge/utility
  view: number; // server tick (fractional) the client was *seeing* others at: used for lag compensation
}

export const MOVE = {
  halfWidth: 0.32,
  standHeight: 1.8,
  crouchHeight: 1.22,
  eyeStand: 1.64,
  eyeCrouch: 1.08,
  run: 5.0,
  sprint: 6.7,
  crouch: 2.45,
  accel: 60,
  stop: 36,
  airAccel: 13,
  gravity: 20,
  jump: 6.35, // apex ~1.0 m
  step: 0.46,
  slideTime: 0.62,
  slideSpeed: 7.9,
  slideEnd: 3.0,
  slideCooldown: 0.9,
  crouchRate: 8.5, // full crouch in ~118 ms
  coyote: 0.08,
  sprintIn: 6.5, // weapon-lower rate (1/s)
  sprintOut: 5.6, // ~180 ms from full sprint until the weapon is ready: sprinting is a commitment
  landSlow: 0.22,
  dashSpeed: 14.5,
  dashTime: 0.24,
} as const;

export interface MoveState {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  ground: boolean;
  crouch: number; // 0..1
  sprint: number; // 0..1 how far the weapon is lowered
  slide: number; // seconds left
  slideCd: number;
  dash: number; // seconds left
  ddx: number;
  ddz: number; // locked direction for slide or dash
  air: number; // seconds since last on ground
  land: number; // landing slow-down left
  jumpHeld: boolean;
  floor: number; // material underfoot, for footsteps
  fell: number; // downward speed at the last landing (consumed by feedback)
}

export const newMove = (x = 0, y = 0, z = 0): MoveState => ({
  x,
  y,
  z,
  vx: 0,
  vy: 0,
  vz: 0,
  ground: false,
  crouch: 0,
  sprint: 0,
  slide: 0,
  slideCd: 0,
  dash: 0,
  ddx: 0,
  ddz: 0,
  air: 0,
  land: 0,
  jumpHeld: false,
  floor: 0,
  fell: 0,
});
export function copyMove(a: MoveState, b: MoveState): MoveState {
  a.x = b.x;
  a.y = b.y;
  a.z = b.z;
  a.vx = b.vx;
  a.vy = b.vy;
  a.vz = b.vz;
  a.ground = b.ground;
  a.crouch = b.crouch;
  a.sprint = b.sprint;
  a.slide = b.slide;
  a.slideCd = b.slideCd;
  a.dash = b.dash;
  a.ddx = b.ddx;
  a.ddz = b.ddz;
  a.air = b.air;
  a.land = b.land;
  a.jumpHeld = b.jumpHeld;
  a.floor = b.floor;
  a.fell = b.fell;
  return a;
}

export const hullHeight = (crouch: number) => MOVE.standHeight + (MOVE.crouchHeight - MOVE.standHeight) * crouch;
export const eyeHeight = (crouch: number) => MOVE.eyeStand + (MOVE.eyeCrouch - MOVE.eyeStand) * crouch;

const hit = newHit(),
  hit2 = newHit();
const W = MOVE.halfWidth;

/** Sweep the player's hull from feet position. */
function sweep(w: World, m: MoveState, h: number, dx: number, dy: number, dz: number, out = hit) {
  return w.trace(m.x, m.y + h / 2, m.z, dx, dy, dz, W, h / 2, W, F_BODY, out);
}

/** Move along velocity, sliding on up to four surfaces. Returns true if anything was hit. */
function slideMove(w: World, m: MoveState, h: number, dt: number): boolean {
  let left = dt,
    bumped = false;
  let n = 0;
  const pnx = [0, 0, 0, 0, 0],
    pny = [0, 0, 0, 0, 0],
    pnz = [0, 0, 0, 0, 0];
  for (let bump = 0; bump < 4 && left > 0; bump++) {
    const dx = m.vx * left,
      dy = m.vy * left,
      dz = m.vz * left;
    if (dx === 0 && dy === 0 && dz === 0) break;
    sweep(w, m, h, dx, dy, dz);
    if (hit.t > 0) {
      m.x += dx * hit.t;
      m.y += dy * hit.t;
      m.z += dz * hit.t;
    }
    if (hit.t >= 1) break;
    bumped = true;
    left -= left * hit.t;
    pnx[n] = hit.nx;
    pny[n] = hit.ny;
    pnz[n] = hit.nz;
    n++;
    // Remove velocity into every plane touched so far; if two planes conflict, run along their crease.
    let ok = false;
    for (let i = 0; i < n && !ok; i++) {
      const d = m.vx * pnx[i]! + m.vy * pny[i]! + m.vz * pnz[i]!;
      const vx = m.vx - pnx[i]! * d * 1.0001,
        vy = m.vy - pny[i]! * d * 1.0001,
        vz = m.vz - pnz[i]! * d * 1.0001;
      ok = true;
      for (let j = 0; j < n; j++)
        if (j !== i && vx * pnx[j]! + vy * pny[j]! + vz * pnz[j]! < 0) {
          ok = false;
          break;
        }
      if (ok) {
        m.vx = vx;
        m.vy = vy;
        m.vz = vz;
      }
    }
    if (!ok) {
      if (n !== 2) {
        m.vx = m.vy = m.vz = 0;
        break;
      }
      const cx = pny[0]! * pnz[1]! - pnz[0]! * pny[1]!,
        cy = pnz[0]! * pnx[1]! - pnx[0]! * pnz[1]!,
        cz = pnx[0]! * pny[1]! - pny[0]! * pnx[1]!;
      const l = Math.hypot(cx, cy, cz) || 1,
        d = (cx * m.vx + cy * m.vy + cz * m.vz) / (l * l);
      m.vx = cx * d;
      m.vy = cy * d;
      m.vz = cz * d;
    }
  }
  return bumped;
}

function stepSlide(w: World, m: MoveState, h: number, dt: number) {
  const x = m.x,
    y = m.y,
    z = m.z,
    vx = m.vx,
    vy = m.vy,
    vz = m.vz;
  if (!slideMove(w, m, h, dt)) return;
  const ax = m.x,
    ay = m.y,
    az = m.z,
    avx = m.vx,
    avy = m.vy,
    avz = m.vz;
  // Try again from one step higher and keep whichever got further.
  m.x = x;
  m.y = y;
  m.z = z;
  m.vx = vx;
  m.vy = vy;
  m.vz = vz;
  sweep(w, m, h, 0, MOVE.step, 0);
  const up = MOVE.step * hit.t;
  if (up < 0.02) {
    m.x = ax;
    m.y = ay;
    m.z = az;
    m.vx = avx;
    m.vy = avy;
    m.vz = avz;
    return;
  }
  m.y += up;
  slideMove(w, m, h, dt);
  sweep(w, m, h, 0, -up, 0);
  m.y -= up * hit.t;
  const d1 = (ax - x) ** 2 + (az - z) ** 2,
    d2 = (m.x - x) ** 2 + (m.z - z) ** 2;
  if (d2 <= d1 + 1e-8 || (hit.t < 1 && hit.ny < 0.7)) {
    m.x = ax;
    m.y = ay;
    m.z = az;
    m.vx = avx;
    m.vy = avy;
    m.vz = avz;
  } else {
    m.vy = avy;
  }
}

/** Metres per footstep: short when creeping, long at a sprint. */
export const stepLen = (v: number) => (v > 5.4 ? 2.05 : Math.max(0.55, Math.min(1.75, 0.47 + 0.256 * v)));
export interface MoveMods {
  speed: number;
  frozen: boolean;
  canSprint: boolean;
  ads: number;
  adsSpeed: number;
}

export function simulateMove(w: World, m: MoveState, buttons: number, yaw: number, dt: number, mods: MoveMods): void {
  // --- Intent ---
  let fx = 0,
    fz = 0;
  if (!mods.frozen) {
    if (buttons & B.FWD) fz += 1;
    if (buttons & B.BACK) fz -= 1;
    if (buttons & B.RIGHT) fx += 1;
    if (buttons & B.LEFT) fx -= 1;
  }
  const s = Math.sin(yaw),
    c = Math.cos(yaw);
  let wx = fx * c - fz * s,
    wz = -fx * s - fz * c;
  const wl = Math.hypot(wx, wz);
  if (wl > 0) {
    wx /= wl;
    wz /= wl;
  }

  const wasH = hullHeight(m.crouch);
  const speedNow = Math.hypot(m.vx, m.vz);
  m.slideCd = Math.max(0, m.slideCd - dt);
  m.land = Math.max(0, m.land - dt);
  m.air = m.ground ? 0 : m.air + dt;

  // --- Crouch and slide ---
  const wantCrouch = !mods.frozen && (buttons & B.CROUCH) !== 0;
  if (wantCrouch && m.slide <= 0 && m.slideCd <= 0 && m.ground && m.sprint > 0.45 && speedNow > MOVE.run * 0.98 && fz > 0) {
    m.slide = MOVE.slideTime;
    m.ddx = m.vx / speedNow;
    m.ddz = m.vz / speedNow;
  }
  if (m.slide > 0) {
    m.slide = Math.max(0, m.slide - dt);
    if (!wantCrouch || (!m.ground && m.air > 0.12) || speedNow < 2) m.slide = 0;
    if (m.slide === 0) m.slideCd = MOVE.slideCooldown;
  }
  const crouchTo = wantCrouch || m.slide > 0 ? 1 : 0;
  let nc = clamp01(m.crouch + clamp(crouchTo - m.crouch, -MOVE.crouchRate * dt, MOVE.crouchRate * dt));
  if (nc < m.crouch) {
    // Only stand up into free space.
    const h = hullHeight(nc),
      grow = h - wasH;
    sweep(w, m, wasH, 0, grow, 0);
    if (hit.t < 1) nc = m.crouch;
  }
  m.crouch = nc;
  const h = hullHeight(nc);

  // --- Sprint: forward only, lowers the weapon ---
  const sprinting =
    mods.canSprint && !mods.frozen && (buttons & B.SPRINT) !== 0 && fz > 0 && !wantCrouch && m.slide <= 0 && mods.ads < 0.05;
  m.sprint = clamp01(m.sprint + (sprinting && m.ground ? MOVE.sprintIn : sprinting ? 0 : -MOVE.sprintOut) * dt);

  // --- Speed ---
  let top = sprinting ? MOVE.sprint : MOVE.run;
  if (m.crouch > 0) top += (MOVE.crouch - top) * m.crouch;
  if (mods.ads > 0) top *= 1 + (mods.adsSpeed - 1) * mods.ads;
  top *= mods.speed;
  if (m.land > 0) top *= 0.72;

  // --- Dash (Okoro's Kickstart) overrides everything horizontal ---
  if (m.dash > 0) {
    m.dash = Math.max(0, m.dash - dt);
    m.vx = m.ddx * MOVE.dashSpeed;
    m.vz = m.ddz * MOVE.dashSpeed;
    if (m.vy < 0) m.vy = 0;
    if (m.dash === 0) {
      m.vx = m.ddx * MOVE.run;
      m.vz = m.ddz * MOVE.run;
    }
  } else if (m.ground) {
    if (m.slide > 0) {
      const k = m.slide / MOVE.slideTime;
      const v = (MOVE.slideEnd + (MOVE.slideSpeed - MOVE.slideEnd) * Math.sqrt(k)) * mods.speed;
      // Slight steering so slides feel guided, not scripted.
      m.ddx += wx * dt * 1.1;
      m.ddz += wz * dt * 1.1;
      const l = Math.hypot(m.ddx, m.ddz) || 1;
      m.ddx /= l;
      m.ddz /= l;
      m.vx = m.ddx * v;
      m.vz = m.ddz * v;
    } else {
      const tx = wx * top,
        tz = wz * top;
      const ex = tx - m.vx,
        ez = tz - m.vz,
        el = Math.hypot(ex, ez);
      const over = speedNow > top * 1.02 && wl > 0;
      const rate = (wl > 0 && !over ? MOVE.accel : MOVE.stop) * dt;
      if (el <= rate) {
        m.vx = tx;
        m.vz = tz;
      } else {
        m.vx += (ex / el) * rate;
        m.vz += (ez / el) * rate;
      }
    }
  } else if (wl > 0) {
    // Air control: steer, but never gain speed beyond what you jumped with (no bunny-hop exploit).
    const cap = Math.max(speedNow, Math.min(top, MOVE.run * 0.8));
    m.vx += wx * MOVE.airAccel * dt;
    m.vz += wz * MOVE.airAccel * dt;
    const v = Math.hypot(m.vx, m.vz);
    if (v > cap) {
      m.vx *= cap / v;
      m.vz *= cap / v;
    }
  }

  // --- Jump ---
  const jump = !mods.frozen && (buttons & B.JUMP) !== 0;
  if (jump && !m.jumpHeld && (m.ground || m.air < MOVE.coyote) && m.vy < 1 && m.dash <= 0) {
    m.vy = MOVE.jump;
    m.ground = false;
    m.air = MOVE.coyote;
    m.slide = 0;
    const v = Math.hypot(m.vx, m.vz),
      cap = MOVE.sprint * mods.speed;
    if (v > cap) {
      m.vx *= cap / v;
      m.vz *= cap / v;
    }
  }
  m.jumpHeld = jump;

  // --- Integrate ---
  if (!m.ground && m.dash <= 0) m.vy -= MOVE.gravity * dt * 0.5;
  else if (m.ground) {
    // Follow the slope underfoot so ramps neither launch nor slow the player.
    sweep(w, m, h, 0, -0.06, 0, hit2);
    m.vy = hit2.t < 1 && hit2.ny > 0.7 && hit2.ny < 0.9999 ? -(hit2.nx * m.vx + hit2.nz * m.vz) / hit2.ny : 0;
  }
  const wasGround = m.ground;
  if (wasGround) {
    stepSlide(w, m, h, dt);
    m.vy = 0;
  } else {
    const vy = m.vy;
    slideMove(w, m, h, dt);
    if (vy > 0 && m.vy < 0) m.vy = 0;
  }
  if (!m.ground && m.dash <= 0) m.vy -= MOVE.gravity * dt * 0.5;
  if (m.vy < -40) m.vy = -40;

  // --- Ground check: stick to stairs and ramps when walking down ---
  if (m.vy > 0.5) {
    m.ground = false;
    return;
  }
  const probe = wasGround ? MOVE.step : 0.03;
  sweep(w, m, h, 0, -probe, 0, hit2);
  if (hit2.t < 1 && hit2.ny > 0.7) {
    m.y -= probe * hit2.t;
    if (!wasGround) {
      m.fell = -m.vy;
      m.land = clamp((-m.vy - 3) / 9, 0, 1) * MOVE.landSlow;
    }
    m.ground = true;
    m.vy = 0;
    m.floor = hit2.mat;
  } else m.ground = false;
}
