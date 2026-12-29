// The weapon in your hands. Every motion is driven by the simulation's own timers (equip, reload, cooldown),
// so what you see finishing is what has actually finished.
import * as T from 'three';
import { Actor, type ActorKit, type Model } from './actors.ts';
import {
  apply,
  blend,
  mixGrip,
  move,
  mul,
  place,
  poseHand,
  rotAxis,
  type Grip,
  type HandRig,
  type M34,
  type V3,
} from './hand.ts';
import {
  BOLT_CUES,
  BOLT_HAND,
  BOLT_LIFT,
  BOLT_PULL,
  clamp01,
  CUES,
  ease,
  key,
  PUMP,
  PUMP_CUE,
  Spring,
  type Track,
} from './anim.ts';
import type { Engine } from './engine.ts';
import type { Weapon } from '../../shared/weapons.ts';
import { ammoOf, weaponOf, type Combat } from '../../shared/combat.ts';
import type { MoveState } from '../../shared/movement.ts';

interface GunMeta {
  muzzle: V3;
  eject: V3;
  sight: [number, number];
  hands?: Record<string, Grip>;
  parts: Record<string, V3>;
  len: number;
}
interface Hold {
  hip: V3;
  rot: V3;
  adsZ: number;
  el: [V3, V3];
  sway: number;
}
const HOLD: Record<string, Hold> = {
  rivet: {
    hip: [0.088, -0.108, -0.4],
    rot: [0.02, 0.045, 0],
    adsZ: -0.4,
    el: [
      [0.27, -0.4, -0.1],
      [-0.2, -0.42, -0.1],
    ],
    sway: 0.8,
  },
  anvil: {
    hip: [0.09, -0.11, -0.39],
    rot: [0.02, 0.045, 0],
    adsZ: -0.4,
    el: [
      [0.27, -0.4, -0.1],
      [-0.2, -0.42, -0.1],
    ],
    sway: 1.0,
  },
  sinter: {
    hip: [0.112, -0.15, -0.4],
    rot: [0.015, 0.05, -0.02],
    adsZ: -0.31,
    el: [
      [0.3, -0.42, -0.06],
      [-0.24, -0.42, -0.22],
    ],
    sway: 0.85,
  },
  slag: {
    hip: [0.115, -0.14, -0.37],
    rot: [0.01, 0.045, -0.01],
    adsZ: -0.29,
    el: [
      [0.3, -0.42, -0.04],
      [-0.24, -0.42, -0.3],
    ],
    sway: 1.1,
  },
  temper: {
    hip: [0.115, -0.158, -0.38],
    rot: [0.012, 0.045, -0.015],
    adsZ: -0.215,
    el: [
      [0.3, -0.42, -0.04],
      [-0.24, -0.42, -0.28],
    ],
    sway: 1.0,
  },
  ingot: {
    hip: [0.128, -0.176, -0.36],
    rot: [0.01, 0.04, -0.01],
    adsZ: -0.25,
    el: [
      [0.32, -0.44, -0.02],
      [-0.24, -0.44, -0.3],
    ],
    sway: 1.35,
  },
  awl: {
    hip: [0.122, -0.174, -0.36],
    rot: [0.012, 0.045, -0.015],
    adsZ: -0.22,
    el: [
      [0.3, -0.44, -0.04],
      [-0.26, -0.44, -0.24],
    ],
    sway: 1.25,
  },
  tine: {
    hip: [0.15, -0.15, -0.36],
    rot: [0.5, 0.42, -0.3],
    adsZ: -0.36,
    el: [
      [0.34, -0.44, -0.06],
      [-0.24, -0.5, -0.1],
    ],
    sway: 0.7,
  },
};
const MAG: Record<string, { dir: V3; tilt: V3; shift: V3; C?: { m: M34; part: string; pull: number } }> = {
  temper: {
    dir: [0, -1, 0.18],
    tilt: [0.34, 0.02, -0.62],
    shift: [-0.055, 0.082, -0.01],
    C: { m: place(-0.092, 0.03, -0.05, 0.1, -0.22, 1.35), part: 'charge', pull: 0.066 },
  },
  sinter: { dir: [0, -1, 0], tilt: [0.32, 0.02, -0.58], shift: [-0.055, 0.088, -0.02] },
  ingot: { dir: [-0.12, -1, 0], tilt: [0.26, 0.02, -0.44], shift: [-0.05, 0.08, -0.03] },
  awl: { dir: [0, -1, 0], tilt: [0.3, 0.02, -0.55], shift: [-0.055, 0.08, -0.01] },
  rivet: { dir: [0, -1, 0.27], tilt: [0.42, 0.08, -0.48], shift: [-0.035, 0.075, 0.0] },
};
const IDLE: Grip = {
  m: place(-0.22, -0.46, -0.12, -0.3, 0, 1.2),
  f: [0.3, 0.4, 0.3, 0.4, 0.5, 0.3, 0.5, 0.6, 0.3, 0.5, 0.7, 0.4, 0.1, 0.2, 0.2],
  opp: 0.4,
};

export interface HandsState {
  c: Combat;
  m: MoveState;
  dt: number;
  yaw: number;
  pitch: number;
  cast: string;
  castT: number;
  use: number;
  useT: number;
  inspect: number;
  paint: number;
  hide: boolean;
  still?: boolean;
}
export class ViewModel {
  gun: Actor;
  right: Actor;
  left: Actor;
  item: Actor;
  light = 0;
  muzzle = new T.Vector3();
  ejectPos = new T.Vector3();
  ejectDir = new T.Vector3();
  scoped = false;
  fovK = 1;
  onCue: (name: string, w: Weapon) => void = () => {};
  onCasing: (w: Weapon, n: number) => void = () => {};
  private e: Engine;
  private guns: Map<string, Model>;
  private rigR: HandRig;
  private rigL: HandRig;
  private proj = new T.PerspectiveCamera(50, 1, 0.012, 6);
  private cur = '';
  private V = new T.Matrix4();
  private tmp = new T.Matrix4();
  private sx = new Spring(170, 19);
  private sy = new Spring(170, 19);
  private kz = new Spring(330, 24);
  private kp = new Spring(260, 21);
  private kr = new Spring(240, 17);
  private dip = new Spring(150, 15);
  private tug = new Spring(260, 20);
  private lean = new Spring(90, 16);
  private ly = 0;
  private lp = 0;
  private phase = 0;
  private lastShots = -1;
  private wasGround = true;
  private lastVy = 0;
  private relK = 0;
  private cuesAt = 0;
  private action = '';
  private lastReload = 0;
  private cyl = 0;
  private swing = 0;
  private swingT = 9;
  private since = 9;
  private camM: M34 = place();
  constructor(e: Engine, kit: ActorKit, guns: Map<string, Model>, bodies: Map<string, Model>) {
    this.e = e;
    this.guns = guns;
    const R = bodies.get('armR')!,
      L = bodies.get('armL')!;
    this.gun = new Actor(kit, guns.get('temper')!, { vm: true }).add(e.scene);
    this.item = new Actor(kit, guns.get('flare')!, { vm: true }).add(e.scene);
    this.right = new Actor(kit, R, { vm: true }).add(e.scene);
    this.left = new Actor(kit, L, { vm: true }).add(e.scene);
    this.rigR = R.meta as unknown as HandRig;
    this.rigL = L.meta as unknown as HandRig;
    this.item.visible = false;
    this.gun.dot = true;
  }
  /** One impulse per shot, sized by the weapon and softened when aiming so the sight stays honest. */
  private shot(w: Weapon, ads: number) {
    const k = w.kick,
      s = 1 - 0.62 * ads;
    this.kz.v += 0.52 * Math.min(k, 2.2) * (1 - 0.35 * ads);
    this.kp.v += 1.35 * Math.min(k, 2.4) * s * s;
    this.kr.v += Math.sin(this.lastShots * 2.4) * 0.9 * Math.min(k, 1.8) * s;
    this.since = 0;
    if (w.key === 'anvil') this.cyl++;
  }
  update(s: HandsState) {
    const { c, m, dt } = s,
      w = weaponOf(c),
      H = HOLD[w.key]!,
      gm = this.guns.get(w.key)!,
      meta = gm.meta as unknown as GunMeta,
      vis = !s.hide;
    this.e.ambientAt(this.e.cam.position.x, this.e.cam.position.y - 0.2, this.e.cam.position.z, this.gun.amb);
    for (const a of [this.right, this.left, this.item]) {
      a.amb = this.gun.amb;
      a.sunFeet = a.sunHead = this.gun.sunHead;
      a.footY = this.gun.footY;
      a.paint = s.paint;
    }
    this.gun.sunFeet = this.gun.sunHead;
    if (this.cur !== w.key) {
      this.cur = w.key;
      this.gun.setModel(gm);
      this.lastShots = c.shots;
      this.action = '';
      this.since = 9;
    }
    if (c.shots !== this.lastShots) {
      const n = (c.shots - this.lastShots) & 0xffff;
      this.lastShots = c.shots;
      if (n < 8) {
        if (w.mode === 'melee') {
          this.swing ^= 1;
          this.swingT = 0;
        } else this.shot(w, c.ads);
      }
    }
    this.since += dt;
    this.swingT += dt;
    // ---- Body motion ----
    const sp = Math.hypot(m.vx, m.vz),
      a = ease(c.ads),
      still = 1 - a * 0.88;
    let dy = s.yaw - this.ly,
      dp = s.pitch - this.lp;
    this.ly = s.yaw;
    this.lp = s.pitch;
    if (Math.abs(dy) > 0.6) dy = 0;
    if (Math.abs(dp) > 0.6) dp = 0;
    const inv = dt > 0 ? 1 / Math.max(dt, 0.004) : 0;
    this.sx.step(dt, Math.max(-1, Math.min(1, dy * inv * 0.085)) * 0.03 * H.sway * still);
    this.sy.step(dt, Math.max(-1, Math.min(1, dp * inv * 0.085)) * 0.026 * H.sway * still);
    if (m.ground && !this.wasGround) this.dip.v -= Math.min(1.1, Math.abs(this.lastVy) * 0.13);
    if (!m.ground && this.wasGround && m.vy > 1) this.dip.v += 0.22;
    this.wasGround = m.ground;
    this.lastVy = m.vy;
    this.dip.step(dt);
    this.kz.step(dt);
    this.kp.step(dt);
    this.kr.step(dt);
    this.tug.step(dt);
    const side = (m.vx * Math.cos(s.yaw) - m.vz * Math.sin(s.yaw)) / 5.4;
    this.lean.step(dt, side * 0.055 * still);
    const run = m.ground && !m.slide ? clamp01(sp / 5.4) : 0;
    this.phase += dt * (4.2 + sp * 1.55);
    const b = run * still * (1 - 0.35 * m.crouch),
      ph = this.phase,
      sprint = ease(m.sprint),
      idle = (1 - run) * still,
      now = this.e.U.uTime.value;
    const P: V3 = [H.hip[0], H.hip[1], H.hip[2]],
      Q: V3 = [H.rot[0], H.rot[1], H.rot[2]],
      ads: V3 = [0, -meta.sight[0], H.adsZ];
    for (let i = 0; i < 3; i++) {
      P[i] = P[i]! + (ads[i]! - P[i]!) * a;
      Q[i] = Q[i]! * (1 - a);
    }
    const add = (p: V3, q: V3, k: number) => {
      for (let i = 0; i < 3; i++) {
        P[i] = P[i]! + p[i]! * k;
        Q[i] = Q[i]! + q[i]! * k;
      }
    };
    add(
      [Math.sin(ph) * 0.0085, -Math.abs(Math.cos(ph)) * 0.0085, 0],
      [Math.cos(ph * 2) * 0.006, Math.sin(ph) * 0.01, Math.sin(ph) * 0.014],
      b * (1 + sprint * 1.3),
    );
    add([Math.sin(now * 0.9) * 0.0011, Math.sin(now * 1.7) * 0.0017, 0], [Math.sin(now * 1.7) * 0.002, 0, 0], idle);
    add([this.sx.x, -this.sy.x * 0.8, 0], [this.sy.x * 1.5, this.sx.x * 1.9, this.sx.x * 1.3], 1);
    add([0, this.dip.x * 0.16, 0], [this.dip.x * 0.32, 0, 0], still * 0.9 + 0.1);
    add([-this.lean.x * 0.1, 0, 0], [0, 0, -this.lean.x], 1);
    add([-0.012, 0.01, 0.012], [0, 0, 0.06], m.crouch * (1 - a));
    if (m.slide > 0) add([-0.02, 0.012, 0.02], [0.05, 0, 0.2], still);
    const pistol = w.slot === 2;
    if (w.mode === 'melee') add([0, -0.02, 0], [0.25, 0, 0.1], sprint);
    else add(pistol ? [-0.02, -0.03, 0.05] : [-0.02, -0.012, 0.03], pistol ? [0.62, 0.1, 0.1] : [-0.16, 0.62, 0.3], sprint);
    add([0, this.kp.x * 0.01, this.kz.x], [this.kp.x, 0, this.kr.x * 0.6], 1);
    add([0, this.tug.x, 0], [this.tug.x * 1.6, 0, 0], 1);
    // ---- Actions ----
    const eq = c.equip > 0 ? c.equip / w.equip : 0;
    const draw = eq > 1 ? 1 : ease(eq);
    add([0.02, -0.26, 0.06], pistol || w.mode === 'melee' ? [-0.9, 0, 0.1] : [-0.75, 0.25, -0.25], draw * draw);
    const mag = ammoOf(c),
      R = meta.hands?.R ?? IDLE,
      L = meta.hands?.L,
      M = meta.hands?.M;
    let hr: Grip = R,
      hl: Grip = L ?? IDLE,
      showItem = '',
      itemM: M34 | null = null;
    const parts: Record<string, M34> = {};
    let shellOn = false,
      loaderOn = false;
    const Pp = (n: string) => meta.parts[n]!,
      cycle = 60 / w.rpm,
      pull = this.since < 0.09 ? 1 : 0;
    if (c.reload > 0) this.relK = Math.min(1, this.relK + dt * 6);
    else this.relK = Math.max(0, this.relK - dt * 4.5);
    const empty = (mag === 0 && !c.inserted) || this.action === 'empty',
      total = c.reload > 0 && (this.action === 'empty' || (mag === 0 && !c.inserted)) ? w.reloadEmpty : w.reload,
      t = c.reload > 0 ? clamp01(1 - c.reload / total) : 0,
      act =
        c.reload > 0
          ? this.action === 'reload' || this.action === 'empty'
            ? this.action
            : empty
              ? 'empty'
              : 'reload'
          : c.equip > 0
            ? 'equip'
            : '';
    if (act !== this.action || (act && act !== 'equip' && c.reload > this.lastReload + 0.05)) {
      this.action = act;
      this.cuesAt = 0;
    }
    this.lastReload = c.reload;
    if (act) {
      const list = CUES[w.key]![act as 'reload'],
        q = act === 'equip' ? 1 - c.equip / w.equip : t;
      while (this.cuesAt < list.length && list[this.cuesAt]![0] <= q) {
        const cu = list[this.cuesAt++]![1];
        if (vis) this.onCue(cu, w);
        if (cu.startsWith('magIn') || cu === 'boxIn' || cu === 'shellIn') this.tug.v += 0.34;
        if (cu.startsWith('magOut') || cu === 'boxOut') this.tug.v -= 0.22;
        if (cu === 'slide' || cu === 'bolt' || cu === 'cylShut') this.kz.v += 0.18;
        if (cu === 'shellsOut' && vis) this.onCasing(w, 6);
      }
    }
    const ins = w.insert,
      E = act === 'empty',
      mg = MAG[w.key];
    if ((act === 'reload' || act === 'empty') && mg && M && L) {
      const k = key(
        [
          [0, 0],
          [0.12, 1],
          [ins + 0.08, 1],
          [Math.min(0.97, ins + (E ? 0.36 : 0.3)), 0],
        ],
        t,
      );
      add(mg.shift, mg.tilt, k);
      const out = E ? 0.12 : 0.15,
        big = w.key === 'ingot',
        o2 = big ? out + 0.1 : out,
        off: Track = [
          [o2, 0],
          [o2 + 0.05, 0.035],
          [o2 + 0.17, 0.34],
        ],
        back: Track = [
          [o2 + 0.18, 0.34],
          [ins - 0.1, 0.06],
          [ins - 0.04, 0.03],
          [ins, 0],
        ],
        d = t < o2 + 0.175 ? key(off, t) : key(back, t),
        sw =
          t < o2 + 0.175
            ? key(
                [
                  [o2 + 0.04, 0],
                  [o2 + 0.17, 1],
                ],
                t,
              )
            : key(
                [
                  [o2 + 0.18, 1],
                  [ins - 0.08, 0],
                ],
                t,
              );
      const D = mul(
        move(mg.dir[0] * d - 0.05 * sw, mg.dir[1] * d, mg.dir[2] * d + 0.04 * sw),
        mul(move(...Pp('mag')), mul(rotAxis(1, 0, 0, sw * 0.5), move(-Pp('mag')[0], -Pp('mag')[1], -Pp('mag')[2]))),
      );
      parts.mag = D;
      const held: Grip = { m: mul(D, M.m), f: M.f, opp: M.opp },
        grab = o2 - 0.02;
      if (t < grab)
        hl = big
          ? t < 0.1
            ? mixGrip(L, { m: place(-0.05, 0.09, 0.05, -0.2, -0.2, 2.6), f: M.f, opp: 0.6 }, ease(t / 0.07))
            : mixGrip({ m: place(-0.05, 0.125, 0.03, -0.2, -0.2, 2.6), f: M.f, opp: 0.6 }, held, ease((t - 0.13) / (grab - 0.13)))
          : mixGrip(L, held, ease(t / grab));
      else if (t < ins + 0.03) hl = held;
      else if (E && mg.C) {
        const C = mg.C,
          pl =
            key(
              [
                [ins + 0.16, 0],
                [ins + 0.225, 1],
                [ins + 0.24, 1],
                [ins + 0.255, 0],
              ],
              t,
            ) * C.pull,
          cg: Grip = {
            m: mul(
              move(
                0,
                0,
                pl +
                  key(
                    [
                      [ins + 0.24, 0],
                      [ins + 0.3, 0.03],
                    ],
                    t,
                  ),
              ),
              C.m,
            ),
            f: [0.5, 0.9, 0.5, 0.5, 0.9, 0.5, 0.6, 1, 0.6, 0.7, 1, 0.6, 0.2, 0.4, 0.3],
            opp: 1.0,
          };
        parts[C.part] = move(0, 0, pl);
        parts.bolt = move(0, 0, t < ins + 0.24 ? Pp('bolt')[2] : 0);
        hl = t < ins + 0.15 ? mixGrip(held, cg, ease((t - ins - 0.03) / 0.11)) : mixGrip(cg, L, ease((t - ins - 0.27) / 0.12));
      } else hl = mixGrip(held, L, ease((t - ins - 0.04) / 0.2));
      if (big)
        parts.cover = mul(
          move(...Pp('cover')),
          mul(
            rotAxis(
              1,
              0,
              0,
              key(
                [
                  [0.05, 0],
                  [0.13, 0.85],
                  [ins + 0.07, 0.85],
                  [ins + 0.13, 0],
                ],
                t,
              ),
            ),
            move(-Pp('cover')[0], -Pp('cover')[1], -Pp('cover')[2]),
          ),
        );
      if (E && !mg.C) {
        const rel = w.key === 'rivet' ? 0.8 : w.key === 'ingot' ? 0.91 : 0.8;
        if (w.key !== 'awl')
          parts[w.key === 'rivet' ? 'slide' : 'bolt'] = move(0, 0, t < rel ? Pp(w.key === 'rivet' ? 'slide' : 'bolt')[2] : 0);
      }
      if (w.key === 'awl' && E)
        hr = this.bolt(
          parts,
          meta,
          key(
            [
              [0.7, 0],
              [0.76, 1],
              [0.86, 1],
              [0.9, 0],
            ],
            t,
          ),
          key(
            [
              [0.76, 0],
              [0.8, 1],
              [0.86, 0],
            ],
            t,
          ),
          key(
            [
              [0.64, 0],
              [0.72, 1],
              [0.91, 1],
              [0.99, 0],
            ],
            t,
          ),
          R,
        );
    } else if ((act === 'reload' || act === 'empty') && w.key === 'slag') {
      const k = this.relK;
      add([-0.03, 0.045, 0.02], [0.3, -0.02, -0.55], k);
      const u = key(
          [
            [0, 0],
            [0.44, 1],
            [0.55, 1],
            [0.95, 0],
          ],
          t,
        ),
        S: V3 = [
          -0.02 * (1 - u),
          -0.2 +
            0.172 * u +
            key(
              [
                [0.4, 0],
                [0.55, 0.014],
              ],
              t,
            ),
          0.02 - 0.075 * u,
        ];
      shellOn = t < 0.56;
      parts.shell = mul(move(...S), rotAxis(1, 0, 0, 0.5 * (1 - u)));
      hl = mixGrip(
        L!,
        {
          m: mul(move(S[0] - 0.04, S[1] - 0.045, S[2] + 0.12), rotAxis(1, 0, 0, 0.42)),
          f: [0.7, 0.8, 0.5, 0.7, 0.9, 0.5, 0.9, 1.1, 0.6, 1, 1.2, 0.6, 0.3, 0.6, 0.4],
          opp: 1.1,
        },
        k,
      );
      hl.m = blend(L!.m, mul(move(S[0] - 0.028, S[1] - 0.012, S[2] + 0.108), place(0, 0, 0, 0.35, -0.25, Math.PI + 0.35)), k);
    } else if ((act === 'reload' || act === 'empty') && w.key === 'anvil') {
      const k = key(
          [
            [0, 0],
            [0.12, 1],
            [0.84, 1],
            [1, 0],
          ],
          t,
        ),
        tip = key(
          [
            [0.18, 0],
            [0.27, 1],
            [0.36, 1],
            [0.46, 0],
          ],
          t,
        );
      add([-0.045, 0.04, 0.02], [0.25 + tip * 0.75, 0.05, -0.35], k);
      const o = key(
          [
            [0.06, 0],
            [0.14, 1],
            [0.76, 1],
            [0.84, 0],
          ],
          t,
        ),
        pv = Pp('cyl'),
        C = mul(move(pv[0], pv[1], 0), mul(rotAxis(0, 0, 1, o * 1.45), move(-pv[0], -pv[1], 0)));
      parts.cyl = C;
      loaderOn = t > 0.42 && t < 0.72;
      const u = key(
          [
            [0.42, 0],
            [0.64, 1],
          ],
          t,
        ),
        z =
          0.04 *
          (1 -
            key(
              [
                [0.6, 0],
                [0.68, 1],
              ],
              t,
            ));
      parts.loader = mul(C, move(-0.1 * (1 - u), 0.0335 - 0.16 * (1 - u), z + 0.02));
      const hold: Grip = {
        m: mul(parts.loader, place(-0.03, -0.02, 0.105, 0.0, -0.28, 1.9)),
        f: [0.6, 0.9, 0.5, 0.6, 0.9, 0.5, 0.7, 1.1, 0.6, 0.8, 1.2, 0.6, 0.2, 0.5, 0.3],
        opp: 1.2,
      };
      hl =
        t < 0.16
          ? mixGrip(L!, { ...hold, m: mul(C, place(-0.055, 0.0, 0.085, 0, -0.3, 1.8)) }, ease(t / 0.13))
          : t < 0.42
            ? mixGrip({ ...hold, m: mul(C, place(-0.055, 0.0, 0.085, 0, -0.3, 1.8)) }, hold, ease((t - 0.3) / 0.12))
            : t < 0.74
              ? hold
              : mixGrip(hold, L!, ease((t - 0.74) / 0.2));
    }
    if (w.key === 'slag' && !act) {
      const p = key(PUMP, this.since);
      if (this.since < 0.6) {
        const d = Pp('pump')[2] * p;
        parts.pump = move(0, 0, d);
        parts.bolt = move(0, 0, Pp('bolt')[2] * p);
        hl = { ...L!, m: mul(move(0, 0, d), L!.m) };
        add([0, -0.006, 0.012], [0.05, 0, -0.05], p);
        if (this.since - dt < PUMP_CUE && this.since >= PUMP_CUE) {
          this.onCue('pump', w);
          this.onCasing(w, 1);
          this.kz.v += 0.15;
        }
      }
    } else if (w.key === 'slag' && act === 'equip') {
      const q = key(
          [
            [0.4, 0],
            [0.55, 1],
            [0.6, 1],
            [0.76, 0],
          ],
          1 - eq,
        ),
        d = Pp('pump')[2] * q;
      parts.pump = move(0, 0, d);
      hl = { ...L!, m: mul(move(0, 0, d), L!.m) };
    }
    if (w.key === 'awl' && !act && this.since < 1.25) {
      const h = key(BOLT_HAND, this.since);
      hr = this.bolt(parts, meta, key(BOLT_LIFT, this.since), key(BOLT_PULL, this.since), h, R);
      add([-0.055, 0.018, 0.02], [0.12, 0.12, -0.42], h * (1 - a));
      for (const [q, n] of BOLT_CUES)
        if (this.since - dt < q && this.since >= q) {
          this.onCue(n, w);
          if (n === 'boltUp') this.onCasing(w, 1);
        }
    }
    // Self-loading actions cycle within one shot; a pistol that runs dry stays open.
    if (w.mode === 'auto' || w.key === 'rivet') {
      const n = w.key === 'rivet' ? 'slide' : 'bolt';
      if (!parts[n]) {
        const u = this.since / Math.min(cycle * 0.92, 0.1),
          q = u < 1 ? (u < 0.32 ? u / 0.32 : 1 - (u - 0.32) / 0.68) : 0,
          lock = mag === 0 && c.reload <= 0 && w.key !== 'ingot' ? 1 : 0;
        parts[n] = move(0, 0, Pp(n)[2] * Math.max(q, lock));
      }
      if (this.since === 0 || (this.since - dt < 0.016 && this.since >= 0.016)) this.onCasing(w, 1);
    }
    if (w.key === 'anvil') {
      const q = clamp01(this.since / 0.12),
        ang = (-(this.cyl - 1 + ease(q)) * Math.PI) / 3;
      parts.cyl = mul(parts.cyl ?? place(), mul(move(0, 0.0335, 0), mul(rotAxis(0, 0, 1, ang), move(0, -0.0335, 0))));
      const hp = Pp('hammer');
      parts.hammer = mul(
        move(...hp),
        mul(
          rotAxis(
            1,
            0,
            0,
            key(
              [
                [0.05, 0],
                [0.16, -0.75],
                [0.3, 0],
              ],
              this.since,
            ),
          ),
          move(-hp[0], -hp[1], -hp[2]),
        ),
      );
    }
    if (meta.parts.trigger) {
      const tp = Pp('trigger');
      parts.trigger = mul(move(...tp), mul(rotAxis(1, 0, 0, pull * 0.3), move(-tp[0], -tp[1], -tp[2])));
      if (pull && hr === R) {
        hr = { ...R, f: [...R.f] };
        hr.f[1]! += 0.1;
      }
    }
    if (w.mode === 'melee' && this.swingT < 0.42) {
      const q = this.swingT,
        d = this.swing ? 1 : -1,
        f = key(
          [
            [0, 0],
            [0.05, -0.35],
            [0.15, 1],
            [0.24, 1],
            [0.42, 0],
          ],
          q,
        );
      add([-0.16 * f * (d > 0 ? 1 : 0.5), 0.05 * f * d, -0.13 * Math.max(0, f)], [-0.5 * f * d, 0.55 * f, 0.9 * f * d], 1);
    }
    if (s.inspect > 0 && !act && this.since > 0.6) {
      const q = s.inspect,
        u = key(
          [
            [0, 0],
            [0.14, 1],
            [0.44, 1],
            [0.56, 2],
            [0.84, 2],
            [1, 0],
          ],
          q,
        ),
        i1 = u <= 1 ? u : 2 - u,
        i2 = Math.max(0, u - 1);
      add([-0.075, 0.055, 0.015], [0.3, -0.95, 0.35], i1);
      add([-0.1, 0.04, 0.01], [0.16, 0.85, -0.55], i2);
      if (w.mode === 'melee') add([0, 0, 0], [0, 0, 6.28 * ease((q - 0.2) / 0.2)], 1);
    }
    // Casting and planting take the weapon away and bring something else up.
    const busy = s.cast
      ? key(
          [
            [0, 0],
            [0.22, 1],
            [0.8, 1],
            [1, 0],
          ],
          s.castT,
        )
      : s.use
        ? ease(s.useT * 6)
        : 0;
    if (busy > 0) add([0.05, -0.2, 0.06], [-0.5, 0.2, 0.2], busy);
    // ---- Resolve ----
    const cam = this.e.cam;
    cam.updateMatrixWorld();
    const cm = cam.matrixWorld.elements;
    this.camM = [cm[0]!, cm[4]!, cm[8]!, cm[12]!, cm[1]!, cm[5]!, cm[9]!, cm[13]!, cm[2]!, cm[6]!, cm[10]!, cm[14]!];
    const G = mul(this.camM, place(P[0], P[1], P[2], Q[0], Q[1], Q[2]));
    if (s.cast && s.cast !== 'dash') {
      const u = s.castT,
        th = key(
          [
            [0.18, 0],
            [0.42, 0.35],
            [0.55, 1],
            [0.8, 0],
          ],
          u,
        ),
        up = key(
          [
            [0, 0],
            [0.28, 1],
            [0.66, 1],
            [1, 0],
          ],
          u,
        ),
        I = mul(this.camM, place(-0.15 + th * 0.06, -0.34 + 0.2 * up + th * 0.05, -0.36 - th * 0.16, 0.25 - th * 0.7, 0.2, 0.35)),
        im = this.guns.get(s.cast === 'sounding' ? 'dart' : s.cast === 'bulkhead' ? 'mimic' : s.cast)!,
        ig = (im.meta as unknown as GunMeta).hands!.L!;
      hl = { ...ig, m: mul(I, ig.m) };
      if (u < 0.55) {
        showItem = im.name;
        itemM = I;
      }
      this.item.setModel(im);
      this.pose(this.left, this.rigL, -1, hl, null, H.el[1], true);
    } else if (s.use) {
      const u = ease(s.useT * 5),
        I = mul(this.camM, place(0, -0.62 + 0.2 * u, -0.52, 0.42, 0, 0)),
        im = this.guns.get('igniter')!,
        ih = (im.meta as unknown as GunMeta).hands!;
      const work = Math.sin(now * 9) * 0.006,
        tap = Math.sin(now * 13) > 0.2 ? 0.012 : 0;
      this.pose(this.left, this.rigL, -1, { ...ih.L!, m: mul(I, mul(move(work, 0, 0), ih.L!.m)) }, null, H.el[1], true);
      this.pose(this.right, this.rigR, 1, { ...ih.R!, m: mul(I, mul(move(-tap, 0, 0), ih.R!.m)) }, null, H.el[0], true);
      this.item.setModel(im);
      showItem = s.use === 1 ? 'igniter' : '';
      itemM = I;
    } else this.pose(this.left, this.rigL, -1, L ? hl : IDLE, L ? G : this.camM, H.el[1], false);
    if (!s.use) this.pose(this.right, this.rigR, 1, hr, G, H.el[0], false);
    gm.bones.forEach((n, i) => {
      const g = this.gun.bones;
      const M4 = parts[n] ? mul(G, parts[n]!) : G;
      if ((n === 'shell' && !shellOn) || (n === 'loader' && !loaderOn)) put(g, i, HIDE);
      else put(g, i, M4);
    });
    this.item.visible = vis && !!showItem;
    if (itemM) for (let i = 0; i < Math.max(1, this.item.model.bones.length); i++) put(this.item.bones, i, itemM);
    this.scoped = w.key === 'awl' && c.ads > 0.92;
    const on = vis && !this.scoped;
    this.gun.visible = on;
    this.right.visible = on;
    this.left.visible = on && (w.mode !== 'melee' || !!s.cast || !!s.use);
    // ---- Projection: a fixed field of view so the gun never stretches, whatever the player chose for the world ----
    const p = this.proj,
      z = 1 - 0.1 * a;
    p.aspect = cam.aspect;
    p.fov = (2 * Math.atan(((Math.tan((39 * Math.PI) / 180) * 9) / 16) * z) * 180) / Math.PI;
    p.updateProjectionMatrix();
    this.V.copy(cam.matrixWorldInverse);
    this.e.U.uVm.value.multiplyMatrices(p.projectionMatrix, this.V);
    const rx = p.projectionMatrix.elements[0]! / cam.projectionMatrix.elements[0]!,
      ry = p.projectionMatrix.elements[5]! / cam.projectionMatrix.elements[5]!,
      view = (q: V3, o: T.Vector3) => {
        const g = apply(G, q);
        o.set(g[0], g[1], g[2]).applyMatrix4(this.V);
        o.x *= rx;
        o.y *= ry;
        o.applyMatrix4(cam.matrixWorld);
      };
    view(meta.muzzle, this.muzzle);
    view(meta.eject, this.ejectPos);
    this.ejectDir.set(
      cm[0]! * 0.9 + cm[4]! * 0.55 + cm[8]! * 0.25,
      cm[1]! * 0.9 + cm[5]! * 0.55 + cm[9]! * 0.25,
      cm[2]! * 0.9 + cm[6]! * 0.55 + cm[10]! * 0.25,
    );
    void this.tmp;
  }
  private bolt(parts: Record<string, M34>, meta: GunMeta, lift: number, pull: number, hand: number, R: Grip): Grip {
    const b = meta.parts.bolt!,
      d = b[2] * pull,
      B = mul(move(0, b[1], d), mul(rotAxis(0, 0, 1, lift * 1.0), move(0, -b[1], 0)));
    parts.bolt = B;
    return mixGrip(
      R,
      {
        m: mul(move(0, lift * 0.028, d), place(0.092, -0.012 + 0.01 * lift, 0.15, 0.1, 0.42, -1.05)),
        f: [0.35, 0.95, 0.5, 0.55, 1.05, 0.6, 0.8, 1.15, 0.7, 1.0, 1.2, 0.7, 0.2, 0.4, 0.3],
        opp: 0.9,
      },
      hand,
    );
  }
  private pose(a: Actor, rig: HandRig, side: number, g: Grip, G: M34 | null, elbow: V3, world: boolean) {
    const w: Grip = G ? { m: mul(G, g.m), f: g.f, opp: g.opp } : g;
    void world;
    const M = poseHand(rig, side, w, apply(this.camM, elbow));
    for (let i = 0; i < 17; i++) {
      const j = i === 0 ? ([0, 0, 0] as V3) : rig.joints[i]!;
      put(a.bones, i, i < 2 ? M[i]! : mul(M[i]!, move(-j[0], -j[1], -j[2])));
    }
  }
}
const HIDE: M34 = [0, 0, 0, 0, 0, 0, 0, -999, 0, 0, 0, 0];
/** Row-major 3x4 into a column-major 4x4 palette slot. */
export function put(o: Float32Array, i: number, m: M34) {
  const k = i * 16;
  o[k] = m[0]!;
  o[k + 1] = m[4]!;
  o[k + 2] = m[8]!;
  o[k + 3] = 0;
  o[k + 4] = m[1]!;
  o[k + 5] = m[5]!;
  o[k + 6] = m[9]!;
  o[k + 7] = 0;
  o[k + 8] = m[2]!;
  o[k + 9] = m[6]!;
  o[k + 10] = m[10]!;
  o[k + 11] = 0;
  o[k + 12] = m[3]!;
  o[k + 13] = m[7]!;
  o[k + 14] = m[11]!;
  o[k + 15] = 1;
}
