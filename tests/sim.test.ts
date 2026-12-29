import test from 'node:test';
import assert from 'node:assert/strict';
import { Match, RULES, WHY, type Player, type Ev } from '../src/shared/sim.ts';
import { B, DT, eyeHeight, type Cmd } from '../src/shared/movement.ts';
import { WEAPONS, W } from '../src/shared/weapons.ts';
import { giveWeapon, stepCombat, newCombat, coneOf } from '../src/shared/combat.ts';
import { newMove } from '../src/shared/movement.ts';
import { yawTo, pitchTo, DEG } from '../src/shared/math.ts';

const cmd = (p: Player, buttons = 0, ex: Partial<Cmd> = {}): Cmd => ({
  seq: 0,
  buttons,
  yaw: p.yaw,
  pitch: p.pitch,
  slot: 0,
  view: 1e9,
  ...ex,
});
const run = (m: Match, n: number, f?: (p: Player) => Cmd | null) => {
  const ev: Ev[] = [];
  for (let i = 0; i < n; i++) {
    const q = new Map<number, Cmd[]>();
    for (const p of m.players) {
      const c = f?.(p) ?? cmd(p);
      q.set(p.id, [c]);
    }
    m.step(q);
    ev.push(...m.events);
  }
  return ev;
};
const aim = (a: Player, x: number, y: number, z: number) => {
  a.yaw = yawTo(a.m.x, a.m.z, x, z);
  a.pitch = pitchTo(a.m.x, a.m.y + eyeHeight(a.m.crouch), a.m.z, x, y, z);
};
const put = (p: Player, x: number, z: number) => {
  p.m = newMove(x, 0.01, z);
};
function duel(weapon: number, dist: number) {
  const m = new Match({ mode: 'ignition', seed: 5 });
  const a = m.addPlayer('A', 0, 0),
    b = m.addPlayer('B', 1, 1);
  m.start();
  run(m, Math.ceil(RULES.buyFirst / DT) + 2);
  assert.equal(m.phase, 'live');
  put(a, -29.6, 35);
  put(b, -29.599, 35 - dist);
  giveWeapon(a.c, weapon);
  a.c.equip = 0;
  run(m, 30);
  return { m, a, b };
}

test('fire rate is exact over sustained fire (sub-tick remainder is carried)', () => {
  for (const id of [W.SINTER, W.TEMPER, W.INGOT]) {
    const w = WEAPONS[id]!,
      c = newCombat(),
      mv = newMove();
    mv.ground = true;
    giveWeapon(c, id);
    c.equip = 0;
    let n = 0,
      t = 0,
      last = 0;
    for (let i = 0; i < 64 * 60 && n < w.mag; i++) {
      stepCombat(
        c,
        mv,
        B.FIRE,
        0,
        0,
        0,
        DT,
        { frozen: false, canFire: true },
        {
          shot: () => {
            n++;
            last = t;
          },
        },
      );
      t += DT;
    }
    const rpm = ((n - 1) / last) * 60;
    assert.ok(Math.abs(rpm - w.rpm) / w.rpm < 0.02, `${w.name} ${rpm.toFixed(0)} vs ${w.rpm}`);
  }
});

test('recoil is identical every time: same trigger pull, same pattern', () => {
  const spray = () => {
    const c = newCombat(),
      mv = newMove();
    mv.ground = true;
    giveWeapon(c, W.TEMPER);
    c.equip = 0;
    const out: string[] = [];
    for (let i = 0; i < 200; i++)
      stepCombat(
        c,
        mv,
        B.FIRE,
        0,
        0,
        0,
        DT,
        { frozen: false, canFire: true },
        { fired: () => out.push(`${c.px.toFixed(6)},${c.py.toFixed(6)}`) },
      );
    return out;
  };
  assert.deepEqual(spray(), spray());
  assert.equal(spray().length, 30);
});

test('recoil recovers to zero and accuracy rewards standing still', () => {
  const c = newCombat(),
    mv = newMove();
  mv.ground = true;
  giveWeapon(c, W.TEMPER);
  c.equip = 0;
  for (let i = 0; i < 60; i++) stepCombat(c, mv, B.FIRE, 0, 0, 0, DT, { frozen: false, canFire: true }, {});
  assert.ok(c.px > 4 * DEG);
  for (let i = 0; i < 64; i++) stepCombat(c, mv, 0, 0, 0, 0, DT, { frozen: false, canFire: true }, {});
  assert.equal(c.px, 0);
  assert.equal(c.py, 0);
  const still = coneOf(c, mv);
  mv.vx = 5;
  const run1 = coneOf(c, mv);
  mv.vx = 1.2;
  const slow = coneOf(c, mv);
  assert.ok(run1 > still * 8 && Math.abs(slow - still) < 1e-9, `still ${still} run ${run1} slow ${slow}`);
});

test('TEMPER: one headshot kills through heavy plate; body needs five', () => {
  const h = duel(W.TEMPER, 14);
  h.b.plate = h.b.plateMax = 50;
  aim(h.a, h.b.m.x, h.b.m.y + 1.66, h.b.m.z);
  const ev = run(h.m, 2, (p) => cmd(p, p === h.a ? B.FIRE : 0));
  assert.ok(
    ev.some((e) => e.t === 'kill' && e.head),
    'headshot kill',
  );
  const d = duel(W.TEMPER, 14);
  d.b.plate = d.b.plateMax = 50;
  let shots = 0;
  for (let i = 0; i < 200 && d.b.alive; i++) {
    aim(d.a, d.b.m.x, d.b.m.y + 1.25, d.b.m.z);
    d.a.pitch -= d.a.c.px;
    d.a.yaw -= d.a.c.py;
    const e = run(d.m, 1, (p) => cmd(p, p === d.a ? B.FIRE : 0));
    shots += e.filter((x) => x.t === 'shot').length;
  }
  assert.equal(shots, 5);
});

test('AWL kills with one body shot at 14 m; SLAG kills close and tickles far', () => {
  const s = duel(W.AWL, 14);
  aim(s.a, s.b.m.x, s.b.m.y + 1.3, s.b.m.z);
  s.b.plate = 50;
  run(s.m, 60, (p) => cmd(p, p === s.a ? B.ADS : 0));
  run(s.m, 2, (p) => cmd(p, p === s.a ? B.ADS | B.FIRE : 0));
  assert.equal(s.b.alive, false);
  const near = duel(W.SLAG, 3);
  aim(near.a, near.b.m.x, near.b.m.y + 1.3, near.b.m.z);
  run(near.m, 2, (p) => cmd(p, p === near.a ? B.FIRE : 0));
  assert.equal(near.b.alive, false);
  const far = duel(W.SLAG, 14.4);
  aim(far.a, far.b.m.x, far.b.m.y + 1.3, far.b.m.z);
  run(far.m, 2, (p) => cmd(p, p === far.a ? B.FIRE : 0));
  assert.ok(far.b.hp > 45, `hp ${far.b.hp}`);
});

test('lag compensation: a shot hits where the shooter saw the target, but never beyond the cap', () => {
  const { m, a, b } = duel(W.TEMPER, 12);
  a.c.equip = 0;
  const strafe = (p: Player) => (p === b ? cmd(p, B.RIGHT) : null);
  b.yaw = Math.PI;
  run(m, 40, strafe);
  const seenTick = m.tick - 8,
    i = seenTick % 64,
    sx = b.hx[i]!,
    sz = b.hz[i]!; // what a 125 ms client was looking at
  assert.ok(Math.hypot(sx - b.m.x, sz - b.m.z) > 0.45, 'target moved on');
  aim(a, sx, b.m.y + 1.25, sz);
  const e1 = run(m, 1, (p) => (p === a ? cmd(p, B.FIRE, { view: seenTick }) : strafe(p)));
  assert.ok(
    e1.some((e) => e.t === 'hit' && e.v === b.id),
    'rewound shot hits',
  );
  run(m, 40);
  run(m, 60, strafe);
  const old = m.tick - 40,
    j = old % 64;
  aim(a, b.hx[j]!, b.m.y + 1.25, b.hz[j]!);
  if (Math.hypot(b.hx[j]! - b.m.x, b.hz[j]! - b.m.z) > 1.6) {
    const e2 = run(m, 1, (p) => (p === a ? cmd(p, B.FIRE, { view: old }) : strafe(p)));
    assert.ok(!e2.some((e) => e.t === 'hit'), 'a 600 ms rewind is refused');
  }
});

test('walls stop bullets; thin wood does not, and costs damage', () => {
  const { m, a, b } = duel(W.TEMPER, 10);
  put(a, -26.2, 24.0);
  put(b, -26.2, 19.0);
  run(m, 10); // crate between them
  aim(a, b.m.x, b.m.y + 1.2, b.m.z);
  const e = run(m, 2, (p) => cmd(p, p === a ? B.FIRE : 0));
  const hit = e.find((x) => x.t === 'hit');
  assert.ok(!hit || (hit.t === 'hit' && hit.dmg < 30), 'crate reduces or stops the round');
  put(a, -14, 10 + 12);
  put(b, -4, 21);
  run(m, 5);
  aim(a, b.m.x, 1.3, b.m.z); // through metres of concrete
  put(a, -20, 20);
  put(b, 0, 8);
  run(m, 5);
  a.c.equip = 0;
  aim(a, b.m.x, 1.3, b.m.z);
  assert.ok(!run(m, 2, (p) => cmd(p, p === a ? B.FIRE : 0)).some((x) => x.t === 'hit'));
});

test('ignition: plant, detonation, defuse, elimination and timeout all resolve correctly', () => {
  const mk = () => {
    const m = new Match({ mode: 'ignition', seed: 9 });
    const a = m.addPlayer('A', 0, 0),
      b = m.addPlayer('B', 1, 1);
    m.start();
    run(m, Math.ceil(RULES.buyFirst / DT) + 2);
    return { m, a, b };
  };
  const palm = (p: Player) => {
    p.m = newMove(-28, 0.92, -6);
  };
  {
    const { m, a, b } = mk();
    palm(a);
    put(b, 30, 30);
    const e = run(m, Math.ceil(RULES.plant / DT) + 8, (p) => cmd(p, p === a ? B.USE : 0));
    assert.equal(m.phase, 'planted');
    assert.ok(e.some((x) => x.t === 'bomb' && x.what === 0));
    run(m, Math.ceil(RULES.fuse / DT) + 2);
    assert.deepEqual(m.score, [1, 0]);
  }
  {
    const { m, a, b } = mk();
    palm(a);
    put(b, 30, 30);
    run(m, Math.ceil(RULES.plant / DT) + 8, (p) => cmd(p, p === a ? B.USE : 0));
    put(a, 30, 30);
    b.m = newMove(m.bomb.x + 0.5, 0.92, m.bomb.z);
    const e = run(m, Math.ceil(RULES.defuse / DT) + 8, (p) => cmd(p, p === b ? B.USE : 0));
    assert.ok(e.some((x) => x.t === 'round' && x.why === WHY.defused && x.winner === 1));
  }
  {
    const { m, a, b } = mk();
    m.damage(b, a, 500, W.TEMPER, 1, false, 0, 0, 0);
    run(m, 2);
    assert.deepEqual(m.score, [1, 0]);
    assert.equal(a.st.k, 1);
  }
  {
    const { m } = mk();
    const e = run(m, Math.ceil(RULES.live / DT) + 2);
    assert.ok(e.some((x) => x.t === 'round' && x.why === WHY.time && x.winner === 1));
  }
});

test('economy: win, loss streak, kill money, buying, refunds and caps', () => {
  const m = new Match({ mode: 'ignition', seed: 3 });
  const a = m.addPlayer('A', 0, 0),
    b = m.addPlayer('B', 1, 1);
  m.start();
  assert.equal(a.money, 900);
  assert.equal(m.buy(a, 'temper'), false);
  assert.ok(m.buy(a, 'anvil'));
  assert.equal(a.money, 200);
  assert.ok(m.sell(a, 'anvil'));
  assert.equal(a.money, 900);
  assert.equal(a.c.side, W.RIVET);
  assert.ok(m.buy(a, 'plate1'));
  assert.equal(a.plate, 25);
  assert.equal(m.buy(a, 'plate2'), false);
  const next = () => {
    run(m, Math.ceil(RULES.buyFirst / DT) + 2);
    m.damage(b, a, 500, W.TEMPER, 1, false, 0, 0, 0);
    run(m, Math.ceil(RULES.end / DT) + 4);
  };
  next();
  assert.equal(a.money, 500 + 200 + 3000);
  assert.equal(b.money, 900 + 1900);
  next();
  assert.equal(b.money, 900 + 1900 + 2400);
  a.money = 8900;
  run(m, Math.ceil(RULES.buyFirst / DT) + 2);
  m.damage(b, a, 500, W.TEMPER, 1, false, 0, 0, 0);
  assert.equal(a.money, 9000);
});

test('SHIFT: exactly one gate is sealed per round, chosen by the losing team, and nobody else may choose', () => {
  const m = new Match({ mode: 'ignition', seed: 21 });
  const a = m.addPlayer('A', 0, 0),
    b = m.addPlayer('B', 1, 1);
  m.start();
  run(m, Math.ceil(RULES.gatePick / DT) + 2);
  assert.ok(m.gate >= 0);
  run(m, Math.ceil(RULES.buyFirst / DT));
  m.damage(b, a, 500, W.TEMPER, 1, false, 0, 0, 0);
  run(m, Math.ceil(RULES.end / DT) + 4);
  assert.equal(m.phase, 'buy');
  assert.equal(m.gateChooser, 1);
  m.pickGate(a, 2);
  assert.equal(m.gate, -1, 'winner cannot choose');
  m.pickGate(b, 2);
  assert.equal(m.gate, 2);
  assert.equal(m.world.dynamic.filter((d) => d.on && m.gateIds.includes(d.id)).length, 1);
  m.pickGate(b, 1);
  assert.equal(m.gate, 2, 'locked once chosen');
});

test('match ends at seven rounds with sides swapped at half', () => {
  const m = new Match({ mode: 'ignition', seed: 2, rules: { buy: 0.2, buyFirst: 0.2, end: 0.1, gatePick: 0.1 } });
  const a = m.addPlayer('A', 0, 0),
    b = m.addPlayer('B', 1, 1);
  m.start();
  const first = m.attack;
  let swapped = false;
  for (let r = 0; r < 14 && (m.phase as string) !== 'over'; r++) {
    for (let i = 0; i < 200 && m.phase !== 'live'; i++) run(m, 1);
    const v = r % 2 ? a : b;
    m.damage(v, v === a ? b : a, 500, W.TEMPER, 1, false, 0, 0, 0);
    for (let i = 0; i < 200 && m.phase !== 'buy' && (m.phase as string) !== 'over'; i++) run(m, 1);
    if (m.attack !== first) swapped = true;
  }
  assert.equal(m.phase, 'over');
  assert.equal(Math.max(...m.score), 7);
  assert.ok(swapped);
});

test('abilities: smoke blocks sight, flash needs line of sight and facing, wall blocks and breaks', () => {
  const m = new Match({ mode: 'ignition', seed: 4 });
  const a = m.addPlayer('A', 0, 2),
    b = m.addPlayer('B', 1, 0);
  m.start();
  run(m, Math.ceil(RULES.buyFirst / DT) + 2);
  put(a, -22, 34);
  put(b, -22, 19);
  a.yaw = 0;
  b.yaw = Math.PI;
  a.k.c1 = 1;
  a.k.c2 = 1;
  run(m, 2);
  a.pitch = -0.35;
  run(m, 1, (p) => cmd(p, p === a ? B.AB1 : 0));
  run(m, 160);
  const smoke = m.ents.find((e) => e.kind === 'smoke');
  assert.ok(smoke, 'smoke deployed');
  assert.ok(!m.sees(smoke.x, 1.6, smoke.z + 6, smoke.x, 1.6, smoke.z - 6), 'smoke blocks vision');
  put(a, -29, 24);
  a.yaw = 0;
  a.pitch = 0;
  run(m, 3);
  run(m, 1, (p) => cmd(p, p === a ? B.AB2 : 0));
  run(m, 40);
  const wall = m.ents.find((e) => e.kind === 'wall');
  assert.ok(wall, 'wall raised');
  assert.ok(m.world.blocked(-29, 1.4, 24, -29, 1.4, 20.6, 2));
  giveWeapon(a.c, W.INGOT);
  a.c.equip = 0;
  run(m, 400, (p) => cmd(p, p === a ? B.FIRE : 0));
  assert.ok(!m.ents.some((e) => e.kind === 'wall'), 'wall broken by gunfire');
  put(b, 20.5, 34);
  b.k.c2 = 2;
  b.yaw = 0;
  b.pitch = 0;
  put(a, 20.5, 17.8);
  a.yaw = Math.PI;
  a.pitch = 0;
  run(m, 3);
  run(m, 1, (p) => cmd(p, p === b ? B.AB2 : 0));
  run(m, 100);
  const facing = a.blindMax;
  assert.ok(facing > 0, 'looking at the flash blinds');
  a.blind = a.blindMax = 0;
  a.yaw = 0;
  b.pitch = 0;
  run(m, 40);
  run(m, 1, (p) => cmd(p, p === b ? B.AB2 : 0));
  run(m, 100);
  assert.ok(a.blindMax < facing * 0.5, `turned away ${a.blindMax} vs ${facing}`);
});
