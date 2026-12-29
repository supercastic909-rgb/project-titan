import test from 'node:test';
import assert from 'node:assert/strict';
import { World, boxBrush, hullBrush, F_ALL, F_SHOT, newHit } from '../src/shared/collision.ts';
import { simulateMove, newMove, B, DT, MOVE, hullHeight } from '../src/shared/movement.ts';
import { Rng } from '../src/shared/math.ts';

const mods = { speed: 1, frozen: false, canSprint: true, ads: 0, adsSpeed: 1 };
const floor = boxBrush(-50, -1, -50, 50, 0, 50, 1);
const settle = (w: World, m = newMove(0, 0.001, 0)) => {
  for (let i = 0; i < 20; i++) simulateMove(w, m, 0, 0, DT, mods);
  return m;
};

test('accelerates to run speed quickly and stops quickly; counter-strafe stops faster', () => {
  const w = new World([floor]);
  const m = settle(w);
  let t = 0;
  while (Math.hypot(m.vx, m.vz) < MOVE.run * 0.99) {
    simulateMove(w, m, B.FWD, 0, DT, mods);
    t += DT;
    assert.ok(t < 1);
  }
  assert.ok(t < 0.11, `reached run speed in ${(t * 1000).toFixed(0)} ms`);
  const fast = { ...m };
  let coast = 0;
  while (Math.hypot(m.vx, m.vz) > 0.8) {
    simulateMove(w, m, 0, 0, DT, mods);
    coast += DT;
  }
  let counter = 0;
  while (fast.vz < -0.8) {
    simulateMove(w, fast, B.BACK, 0, DT, mods);
    counter += DT;
  }
  assert.ok(coast < 0.16, `coast stop ${coast}`);
  assert.ok(counter < coast, `counter ${counter} < coast ${coast}`);
});

test('jump apex is about one metre and lands back on the floor', () => {
  const w = new World([floor]);
  const m = settle(w);
  let top = 0;
  for (let i = 0; i < 64; i++) {
    simulateMove(w, m, i < 3 ? B.JUMP : 0, 0, DT, mods);
    top = Math.max(top, m.y);
  }
  assert.ok(top > 0.9 && top < 1.1, `apex ${top}`);
  assert.ok(m.ground && Math.abs(m.y) < 0.01);
});

test('holding jump does not bunny-hop and air strafing never gains speed', () => {
  const w = new World([floor]);
  const m = settle(w);
  let max = 0,
    yaw = 0;
  for (let i = 0; i < 600; i++) {
    yaw += 0.02;
    simulateMove(w, m, (i % 2 ? B.JUMP : 0) | B.FWD | B.LEFT | B.SPRINT, yaw, DT, mods);
    max = Math.max(max, Math.hypot(m.vx, m.vz));
  }
  assert.ok(max <= MOVE.sprint + 0.01, `max speed ${max}`);
});

test('walks up steps up to the step height and is blocked by taller ones', () => {
  const w = new World([floor, boxBrush(-5, 0, -4, 5, 0.4, -2, 1), boxBrush(-5, 0, -10, 5, 0.95, -4, 1)]);
  const m = settle(w);
  for (let i = 0; i < 200; i++) simulateMove(w, m, B.FWD, 0, DT, mods);
  assert.ok(Math.abs(m.y - 0.4) < 0.01, `on step y=${m.y}`);
  assert.ok(m.z > -4 + MOVE.halfWidth - 0.01, `blocked at z=${m.z}`);
});

test('walks up and down ramps without leaving the ground', () => {
  const ramp = hullBrush(
    [
      [
        [-3, 0, -2],
        [3, 0, -2],
        [3, 2, -7],
        [-3, 2, -7],
      ].reverse(),
      [
        [-3, 0, -2],
        [-3, 0, -7],
        [3, 0, -7],
        [3, 0, -2],
      ].reverse(),
      [
        [-3, 0, -7],
        [-3, 2, -7],
        [3, 2, -7],
        [3, 0, -7],
      ].reverse(),
      [
        [-3, 0, -2],
        [-3, 2, -7],
        [-3, 0, -7],
      ].reverse(),
      [
        [3, 0, -2],
        [3, 0, -7],
        [3, 2, -7],
      ].reverse(),
    ],
    1,
  );
  const w = new World([floor, ramp, boxBrush(-3, 0, -12, 3, 2, -7, 1)]);
  const m = settle(w);
  let off = 0;
  for (let i = 0; i < 128; i++) {
    simulateMove(w, m, B.FWD, 0, DT, mods);
    if (!m.ground) off++;
  }
  assert.ok(Math.abs(m.y - 2) < 0.02, `top y=${m.y}`);
  assert.equal(off, 0, 'left ground going up');
  for (let i = 0; i < 160; i++) {
    simulateMove(w, m, B.BACK, 0, DT, mods);
    if (!m.ground) off++;
  }
  assert.ok(Math.abs(m.y) < 0.02 && off === 0, `down y=${m.y}, off=${off}`);
});

test('cannot stand up under a low ceiling', () => {
  const w = new World([floor, boxBrush(-5, 1.3, -10, 5, 3, -2, 1)]);
  const m = settle(w);
  for (let i = 0; i < 200; i++) simulateMove(w, m, B.FWD | B.CROUCH, 0, DT, mods);
  assert.ok(m.z < -3);
  for (let i = 0; i < 30; i++) simulateMove(w, m, 0, 0, DT, mods);
  assert.ok(hullHeight(m.crouch) <= 1.3, `height ${hullHeight(m.crouch)}`);
});

test('fuzz: 400k random moves in a sealed cluttered room never escape or embed', () => {
  const rng = new Rng(7);
  const bs = [
    floor,
    boxBrush(-13, 0, -12, -12, 6, 12, 1),
    boxBrush(12, 0, -12, 13, 6, 12, 1),
    boxBrush(-13, 0, -13, 13, 6, -12, 1),
    boxBrush(-13, 0, 12, 13, 6, 13, 1),
    boxBrush(-13, 6, -13, 13, 7, 13, 1),
  ];
  for (let i = 0; i < 60; i++) {
    const x = rng.range(-11, 11),
      z = rng.range(-11, 11),
      a = rng.range(0, 3.14),
      hx = rng.range(0.2, 1.4),
      hz = rng.range(0.2, 1.4),
      y = rng.range(0.2, 2.6);
    if (Math.hypot(x, z) < 2.5) continue;
    const c = Math.cos(a),
      s = Math.sin(a),
      p = (u: number, v: number, yy: number) => [x + u * hx * c - v * hz * s, yy, z + u * hx * s + v * hz * c];
    const lo = [p(-1, -1, 0), p(1, -1, 0), p(1, 1, 0), p(-1, 1, 0)],
      hi = lo.map((q) => [q[0]!, y, q[2]!]);
    const faces = [hi, [...lo].reverse()];
    for (let k = 0; k < 4; k++) {
      const n = (k + 1) % 4;
      faces.push([lo[k]!, lo[n]!, hi[n]!, hi[k]!]);
    }
    bs.push(hullBrush(faces, 1));
  }
  const w = new World(bs);
  let embedded = 0;
  for (let run = 0; run < 40; run++) {
    const m = newMove(0, 0.01, 0);
    let btn = 0,
      yaw = 0;
    for (let i = 0; i < 10000; i++) {
      if (rng.chance(0.06)) {
        btn = rng.int(128);
        yaw = rng.range(-3.2, 3.2);
        if (rng.chance(0.05) && m.dash <= 0) {
          m.dash = MOVE.dashTime;
          m.ddx = -Math.sin(yaw);
          m.ddz = -Math.cos(yaw);
        }
      }
      simulateMove(w, m, btn, yaw, DT, mods);
      assert.ok(Math.abs(m.x) < 12 && Math.abs(m.z) < 12 && m.y > -0.02 && m.y < 6, `escaped at ${m.x},${m.y},${m.z}`);
      const h = hullHeight(m.crouch);
      if (w.overlaps(m.x, m.y + h / 2, m.z, MOVE.halfWidth - 0.002, h / 2 - 0.002, MOVE.halfWidth - 0.002, F_ALL)) embedded++;
    }
  }
  assert.equal(embedded, 0, `${embedded} ticks embedded in geometry`);
});

test('rays report exact entry and exit for wall penetration', () => {
  const w = new World([floor, boxBrush(-1, 0, -5.2, 1, 2, -5, 3)]);
  const h = w.trace(0, 1, 0, 0, 0, -10, 0, 0, 0, F_SHOT, newHit());
  assert.ok(Math.abs(h.t * 10 - 5) < 0.01 && Math.abs(h.exit * 10 - 5.2) < 0.001 && h.nz === 1 && h.mat === 3);
});
