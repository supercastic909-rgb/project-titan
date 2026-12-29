// Hit volumes follow the drawn skeleton. tools/hitfit.ts compares them with rendered pictures; these are the rules behind it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BODY, HEAD, LIMB, lastPart, legAt, newCapsules, pose, rayCapsules, RIG, type Pose } from '../src/shared/hitbox.ts';
import { B, eyeHeight, stepLen } from '../src/shared/movement.ts';
import { Match } from '../src/shared/sim.ts';
const caps = newCapsules(),
  base: Pose = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, crouch: 0, flags: 1, vx: 0, vz: 0, gait: 0 };
/** Fires from ahead of the target (it faces -z) towards a point on it. */
const from = (p: Partial<Pose>, ox: number, oy: number, oz: number, tx: number, ty: number, tz: number) => {
  pose({ ...base, ...p }, caps);
  const dx = tx - ox,
    dy = ty - oy,
    dz = tz - oz,
    l = Math.hypot(dx, dy, dz),
    t = rayCapsules(ox, oy, oz, dx / l, dy / l, dz / l, 100, caps);
  return t < 0 ? -1 : lastPart;
};

test('a shot at the eyes is a headshot in every stance, from the front, the side and behind', () => {
  for (const crouch of [0, 0.5, 1])
    for (const pitch of [-0.4, 0, 0.3])
      for (const flags of [0, 1, 3])
        for (const gait of [0, 2, 4]) {
          const y = eyeHeight(crouch) + 0.02,
            z = -RIG.leanCrouch * crouch,
            p = { crouch, pitch, flags, gait, vz: -4 };
          for (const [x, w] of [
            [0, -12],
            [12, 0],
            [-12, 0],
            [0, 12],
          ] as const) {
            if (w === -12 && pitch > 0) continue;
            assert.equal(from(p, x, y, w, 0, y, z), HEAD, JSON.stringify({ ...p, x, w }));
          }
        }
});
test('level arms never shield the face of someone aiming at you', () => {
  for (let x = -0.08; x <= 0.081; x += 0.04)
    for (let y = -0.06; y <= 0.1; y += 0.04)
      for (const crouch of [0, 1])
        assert.equal(
          from({ crouch }, 0, eyeHeight(crouch), -20, x, eyeHeight(crouch) + y, -RIG.leanCrouch * crouch),
          HEAD,
          `${x} ${y} ${crouch}`,
        );
});
test('chest, legs and thin air are what they look like', () => {
  assert.equal(from({}, 0, 1.2, -10, 0, 1.2, 0), BODY);
  assert.equal(from({}, 10, 0.4, 0, 0, 0.4, -0.05), LIMB);
  assert.equal(from({}, 0, 1.95, -10, 0, 1.95, 0), -1);
  assert.equal(from({ crouch: 1 }, 0, 1.45, -10, 0, 1.45, 0), -1);
  assert.equal(from({}, 0, 1.6, -10, 0.2, 1.7, 0), -1);
});
test('a planted foot stands still on the floor while the body passes over it', () => {
  for (const v of [1.5, 3, 5, 6.7]) {
    const len = stepLen(v),
      g = { right: 0, ahead: v, move: 1, crouch: 0, hips: 0, air: 0, slide: 0, side: 0, back: 0.1 };
    let low = 9,
      planted = 0,
      slip = 0,
      was: number | null = null;
    for (let i = 0; i <= 400; i++) {
      const u = i / 400,
        { foot } = legAt(-1, [-0.1, 0.885, 0.1], { ...g, phase: u * 2 * Math.PI }),
        z = foot[2] - u * 2 * len;
      low = Math.min(low, foot[1]);
      if (foot[1] < 0.1 + 1e-9) {
        planted++;
        if (was !== null) slip = Math.max(slip, Math.abs(z - was));
        was = z;
      } else was = null;
    } // z: the foot on the ground, not relative to the body
    assert.ok(low > 0.09, `sinks to ${low} at ${v} m/s`);
    assert.ok(planted > 25, `only ${planted / 4}% planted at ${v} m/s`);
    assert.ok(slip < 0.004, `slides ${slip} per sample at ${v} m/s`);
  }
});
test('footsteps sound when a foot lands, and short pauses do not make running silent', () => {
  const run = (keys: (t: number) => number, ticks: number) => {
    const M = new Match({ mode: 'range', map: 'range', seed: 5 }),
      p = M.addPlayer('a', 0, 0);
    M.start();
    let steps = 0,
      off = 0,
      dist = 0;
    p.m.x = 18;
    p.m.z = 9;
    p.yaw = 0;
    for (let i = 0; i < ticks; i++) {
      const x = p.m.x,
        z = p.m.z;
      M.step(
        new Map([
          [p.id, [{ seq: i, buttons: keys(i), slot: 0, yaw: (Math.PI / 2) * (Math.floor(i / 80) % 4), pitch: 0, view: 1e9 }]],
        ]),
      );
      dist += Math.hypot(p.m.x - x, p.m.z - z);
      for (const e of M.events)
        if (e.t === 'step') {
          steps++;
          const to = Math.min(...[0, Math.PI, 2 * Math.PI].map((q) => Math.abs(p.gait - q)));
          if (to > 0.2) off++;
        }
    }
    return { steps, off, dist };
  };
  const steady = run(() => B.FWD, 800),
    per = steady.dist / steady.steps;
  assert.ok(steady.dist > 40, `${steady.dist} m`);
  assert.ok(per > 1.55 && per < 2.1, `one step every ${per.toFixed(2)} m`);
  assert.ok(steady.off <= 1, `${steady.off} of ${steady.steps} out of time with the feet`);
  const sneaky = run((i) => (i % 22 < 14 ? B.FWD : 0), 800);
  assert.ok(sneaky.dist / sneaky.steps < 3.2, `stop-and-go: a step every ${(sneaky.dist / sneaky.steps).toFixed(2)} m`);
});
