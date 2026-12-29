// The part of a player that both sides run: movement, abilities and weapon handling for one input command.
// The server calls it to decide; the client calls it to predict. One function means there is nothing to drift apart.
import { simulateMove, stepLen, DT, type MoveState } from './movement.ts';
import { stepCombat, moveModsOf, type Combat, type CombatHooks } from './combat.ts';
import { stepKit, AGENTS, type Kit, type KitHooks } from './agents.ts';
import { WEAPONS } from './weapons.ts';
import type { World } from './collision.ts';

export interface Core {
  m: MoveState;
  c: Combat;
  k: Kit;
  yaw: number;
  pitch: number;
  agent: number;
  stride: number;
  gait: number;
} // stride: loud metres since the last footstep. gait: phase of the legs, a foot lands at 0 and at pi
/** Feet: loud 0 run, 1 sprint, 2 landing. Crouching is silent. */
export interface FeetHooks {
  step?(loud: number): void;
  jump?(): void;
  slide?(): void;
}
export interface CoreCtx {
  busy: boolean;
  over: boolean;
  buy: boolean;
  range: boolean;
} // busy: planting or defusing

export function stepCore(
  world: World,
  p: Core,
  buttons: number,
  slot: number,
  x: CoreCtx,
  kh: KitHooks,
  ch: CombatHooks,
  fh: FeetHooks,
): void {
  const { m, c, k } = p,
    frozen = x.busy || x.over,
    wasGround = m.ground,
    wasSlide = m.slide > 0;
  simulateMove(world, m, buttons, p.yaw, DT, { ...moveModsOf(c), frozen });
  stepKit(k, AGENTS[p.agent]!, m, c, buttons, p.yaw, DT, !frozen && !x.buy, kh);
  stepCombat(c, m, buttons, slot, p.yaw, p.pitch, DT, { frozen, canFire: !frozen && k.cast <= 0 }, ch);
  if (x.range) {
    // the practice hall never runs dry
    if (c.prim) c.r1 = Math.max(c.r1, WEAPONS[c.prim]!.reserve);
    if (c.side) c.r2 = Math.max(c.r2, WEAPONS[c.side]!.reserve);
    k.c1 = Math.max(k.c1, 3);
    k.c2 = Math.max(k.c2, 3);
  }
  const v = Math.hypot(m.vx, m.vz);
  const len = stepLen(v);
  let landed = false;
  if (m.ground && m.slide <= 0 && v > 0.4) {
    const g = (p.gait + (Math.PI * v * DT) / len) % (2 * Math.PI);
    landed = p.gait < Math.PI !== g < Math.PI;
    p.gait = g;
  }
  if (m.ground && !wasGround && m.fell > 3.4) {
    fh.step?.(2);
    p.stride = 0;
  }
  if (wasGround && !m.ground && m.vy > 3) fh.jump?.();
  if (m.slide > 0 && !wasSlide) fh.slide?.();
  if (m.ground && m.slide <= 0 && v > 2.9 && m.crouch < 0.6) {
    p.stride += v * DT; // heard when a foot lands; nobody stays silent by timing short pauses, because loud metres add up
    if ((landed && p.stride > len * 0.4) || p.stride > len * 1.25) {
      p.stride = 0;
      fh.step?.(v > 5.4 ? 1 : 0);
    }
  }
}
