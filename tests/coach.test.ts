// Hints for new players: shown when useful, gone once done, never repeated.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Coach, LESSONS, type Scene } from '../src/client/ui/coach.ts';
const k = (a: string) => `[${a}]`,
  base: Scene = {
    mode: 'ignition',
    phase: 1,
    alive: true,
    attacking: true,
    carrying: false,
    nearSite: false,
    nearBomb: false,
    moved: 0,
    speed: 0,
    sprint: false,
    crouch: false,
    ads: 0,
    use: false,
    slide: false,
    shots: 0,
    hits: 0,
    ammo: 30,
    mag: 30,
    reloading: false,
    gun: true,
    wild: 0,
    casting: false,
    ab: [1, 0],
    names: ['Kickstart', 'Flare'],
    shop: false,
    shopSeen: true,
    money: 900,
    gate: '',
  };
const run = (c: Coach, s: Partial<Scene>, secs: number) => {
  let out = '';
  const all = new Set<string>();
  for (let t = 0; t < secs; t += 0.1) {
    out = c.step(0.1, { ...base, ...s }, k);
    if (out) all.add(out);
  }
  return { out, all };
};
test('teaches moving first, and stops as soon as you do it', () => {
  const c = new Coach();
  assert.match(run(c, {}, 1).out, /to move/);
  assert.equal(run(c, { moved: 7, sprint: true, speed: 6 }, 0.2).out, '');
  assert.ok(c.seen.has('move'));
  assert.doesNotMatch([...run(c, { moved: 7 }, 60).all].join(), /to move/);
});
test('something urgent replaces a general hint', () => {
  const c = new Coach();
  run(c, {}, 1);
  assert.match(run(c, { ammo: 2 }, 0.3).out, /reload/);
  assert.equal(run(c, { ammo: 2, reloading: true }, 0.2).all.has('[reload] to reload.'), false);
});
test('says how to plant and defuse at the right moment', () => {
  const c = new Coach();
  assert.match(run(c, { carrying: true }, 0.5).out, /A or B/);
  assert.match(run(c, { carrying: true, nearSite: true }, 0.5).out, /Hold \[use\] to plant/);
  run(c, { carrying: true, nearSite: true, use: true }, 0.2);
  assert.ok(c.seen.has('plant'));
  assert.match(run(c, { phase: 2, attacking: false }, 0.3).out, /burning/);
});
test('explains running and gunning only to someone who misses because of it', () => {
  const c = new Coach(['move', 'aim', 'ability', 'crouch']);
  assert.equal(run(c, { shots: 10, hits: 8, wild: 7 }, 1).out, '');
  assert.match(run(c, { shots: 10, hits: 0, wild: 7 }, 1).out, /Stop first/);
});
test('stays quiet while the shop is open, when dead, and for someone who knows it all', () => {
  assert.equal(run(new Coach(), { shop: true, phase: 0 }, 5).out, '');
  assert.equal(run(new Coach(), { alive: false }, 5).out, '');
  assert.equal(run(new Coach(LESSONS.map((l) => l.id)), { ammo: 0, carrying: true, phase: 2, attacking: false }, 20).out, '');
});
test('nothing is said twice and everything ends', () => {
  const c = new Coach();
  run(c, { moved: 30, carrying: true, ammo: 1, gate: 'Elbow', wild: 9, shots: 20 }, 200);
  const left = LESSONS.filter((l) => !c.seen.has(l.id)).map((l) => l.id);
  assert.deepEqual(left.sort(), ['defuse', 'shop']);
});
