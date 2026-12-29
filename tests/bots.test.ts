import test from 'node:test';
import assert from 'node:assert/strict';
import { Match } from '../src/shared/sim.ts';
import { Bot, SKILLS } from '../src/shared/bot.ts';
import { DT, eyeHeight, MOVE } from '../src/shared/movement.ts';
import { F_MOVE } from '../src/shared/collision.ts';

function play(seed: number, a: number, b: number, mode: 'ignition' | 'tdm' = 'ignition', each?: (m: Match) => void) {
  const M = new Match({ mode, seed });
  for (let i = 0; i < 10; i++) M.addPlayer('b' + i, i % 2, (i >> 1) % 3, new Bot(i % 2 ? b : a, seed * 31 + i));
  M.start();
  let n = 0;
  while (M.phase !== 'over' && n++ < 64 * 60 * 40) {
    M.step(new Map());
    each?.(M);
  }
  return M;
}

test('bots finish a full Ignition match: rounds end, the Igniter is planted, nobody leaves the map', () => {
  let plants = 0,
    defuseOrBlow = 0,
    out = 0,
    maxSpeed = 0;
  const M = play(4, 2, 2, 'ignition', (m) => {
    for (const e of m.events) {
      if (e.t === 'bomb' && e.what === 0) plants++;
      if (e.t === 'round' && (e.why === 1 || e.why === 2)) defuseOrBlow++;
    }
    if (m.tick % 16 === 0)
      for (const p of m.players)
        if (p.alive) {
          const h = p.m.crouch > 0.5 ? 1.22 : 1.8;
          if (
            m.world.overlaps(
              p.m.x,
              p.m.y + h / 2 + 0.03,
              p.m.z,
              MOVE.halfWidth - 0.02,
              h / 2 - 0.03,
              MOVE.halfWidth - 0.02,
              F_MOVE,
            ) ||
            p.m.y < -1
          )
            out++;
          if (p.k.cast <= 0) maxSpeed = Math.max(maxSpeed, Math.hypot(p.m.vx, p.m.vz));
        }
  });
  assert.equal(M.phase, 'over');
  assert.ok(Math.max(...M.score) === 7, `score ${M.score}`);
  assert.ok(plants >= 1, `plants ${plants}`);
  assert.equal(out, 0, 'a bot was inside a wall or out of the world');
  assert.ok(maxSpeed < 15, `speed ${maxSpeed}`);
});

test('bots never acquire a target they cannot see', () => {
  let acquired = 0,
    blind = 0;
  const had = new Map<number, number>();
  play(9, 3, 3, 'ignition', (m) => {
    for (const p of m.players) {
      const t = (p.brain as unknown as { target: number }).target;
      if (p.alive && t && had.get(p.id) !== t) {
        const q = m.get(t);
        if (q) {
          acquired++;
          const e = p.m.y + eyeHeight(p.m.crouch),
            qe = q.m.y + eyeHeight(q.m.crouch);
          // Both moved up to one tick since the look; allow a small margin around the target.
          const ok = [
            [0, 0],
            [0.35, 0],
            [-0.35, 0],
            [0, 0.35],
            [0, -0.35],
          ].some(
            ([dx, dz]) =>
              m.sees(p.m.x, e, p.m.z, q.m.x + dx!, qe, q.m.z + dz!) ||
              m.sees(p.m.x, e, p.m.z, q.m.x + dx!, q.m.y + 0.75, q.m.z + dz!),
          );
          if (!ok) blind++;
        }
      }
      had.set(p.id, p.alive ? t : 0);
    }
  });
  assert.ok(acquired > 100, `only ${acquired} acquisitions`);
  assert.ok(blind / acquired < 0.01, `${blind} of ${acquired} without line of sight`);
});

test('difficulty levels are ordered and reaction times stay human', () => {
  for (let i = 1; i < 4; i++) {
    assert.ok(SKILLS[i]!.react[0] < SKILLS[i - 1]!.react[0]);
    assert.ok(SKILLS[i]!.err < SKILLS[i - 1]!.err);
  }
  assert.ok(SKILLS[3]!.react[0] >= 0.15);
  let hi = 0,
    lo = 0;
  for (const s of [21, 22]) {
    const M = play(s, 0, 2);
    hi += M.score[1]!;
    lo += M.score[0]!;
  }
  assert.ok(hi > lo, `Veteran ${hi} rounds, Recruit ${lo}`);
});

test('team deathmatch with ten bots stays inside the CPU budget', () => {
  const t0 = performance.now();
  let n = 0;
  const M = play(3, 1, 1, 'tdm', () => {
    n++;
  });
  const ms = (performance.now() - t0) / n;
  assert.equal(M.phase, 'over');
  assert.ok(ms < 1.5, `${ms.toFixed(3)} ms per tick of a ${(DT * 1000).toFixed(1)} ms budget`);
});

test('bots go where a teammate asks, and only talk when somebody can hear them', () => {
  const go = (seed: number, id: number) => {
    // one person (standing still) and four bots attack
    const M = new Match({ mode: 'ignition', seed });
    M.addPlayer('Person', 0, 0);
    for (let i = 0; i < 4; i++) M.addPlayer('a' + i, 0, i % 3, new Bot(2, seed * 7 + i));
    for (let i = 0; i < 5; i++) M.addPlayer('d' + i, 1, i % 3, new Bot(0, seed * 13 + i));
    M.start();
    let said = 0,
      last = -9,
      gap = 99,
      foes = 0;
    const near = [0, 0];
    while (M.phase === 'buy' || (M.phase === 'live' && M.clock > 55)) {
      if (M.phase === 'live' && !M.orders[0]) M.orders[0] = { id, t: M.time, x: 0, z: 30, pid: 1 };
      M.step(new Map());
      for (const e of M.events)
        if (e.t === 'say') {
          said++;
          gap = Math.min(gap, M.time - last);
          last = M.time;
          if (M.get(e.pid)!.team === 1) foes++;
        }
      if (M.tick % 16 === 0)
        M.map.def.sites.forEach((s, i) => {
          for (const p of M.players)
            if (p.alive && p.brain && p.team === 0 && Math.hypot(p.m.x - (s.x0 + s.x1) / 2, p.m.z - (s.z0 + s.z1) / 2) < 17)
              near[i]!++;
        });
    }
    return { near, said, gap, foes };
  };
  let right = 0,
    said = 0;
  for (const seed of [1, 2, 3, 4])
    for (const id of [2, 3]) {
      const r = go(seed, id);
      if (r.near[id - 2]! > r.near[3 - id]! * 1.5) right++;
      said += r.said;
      assert.equal(r.foes, 0, 'an all-bot team stays silent');
      assert.ok(r.gap >= 4.4, `callouts ${r.gap.toFixed(1)} s apart`);
    }
  assert.ok(right >= 7, `${right} of 8 rounds went to the site that was called`);
  assert.ok(said >= 8, `${said} callouts in 8 rounds`);
});
