import test from 'node:test';
import assert from 'node:assert/strict';
import { FakeNet } from './fakenet.ts';
import type { Input } from '../src/client/net/session.ts';
import { B, MOVE, eyeHeight } from '../src/shared/movement.ts';
import { F_SIGHT } from '../src/shared/collision.ts';
import { Rng, yawTo, pitchTo, wrapAngle } from '../src/shared/math.ts';
import { Reader, Writer } from '../src/shared/net/bytes.ts';
import { readEvent, readInput, writeInput, MSG } from '../src/shared/net/protocol.ts';
import { cleanName } from '../src/shared/net/room.ts';

const idle = (): Input => ({ buttons: 0, yaw: 0, pitch: 0, slot: 0 });
/** Human-ish random input: holds keys for a while, looks around, jumps, crouches, shoots, reloads, swaps. */
function wander(seed: number): () => Input {
  const r = new Rng(seed);
  let n = 0,
    i = idle(),
    vy = 0;
  return () => {
    if (--n <= 0) {
      n = 8 + r.int(50);
      let b = 0;
      if (r.chance(0.75)) b |= B.FWD;
      if (r.chance(0.12)) b |= B.BACK;
      if (r.chance(0.3)) b |= r.chance(0.5) ? B.LEFT : B.RIGHT;
      if (r.chance(0.35)) b |= B.SPRINT;
      if (r.chance(0.2)) b |= B.CROUCH;
      if (r.chance(0.25)) b |= B.JUMP;
      if (r.chance(0.3)) b |= B.FIRE;
      if (r.chance(0.1)) b |= B.RELOAD;
      if (r.chance(0.1)) b |= B.ADS;
      if (r.chance(0.08)) b |= B.AB1;
      i = { buttons: b, yaw: i.yaw, pitch: r.range(-0.3, 0.3), slot: r.chance(0.12) ? 1 + r.int(3) : 0 };
      vy = r.gauss() * 0.03;
    } else i = { ...i, slot: 0 };
    i.yaw += vy;
    return i;
  };
}
const CONDS = {
  good: { rtt: 30, jitter: 1, loss: 0 },
  typical: { rtt: 60, jitter: 4, loss: 0.002 },
  poor: { rtt: 110, jitter: 10, loss: 0.005 },
  awful: { rtt: 220, jitter: 25, loss: 0.02 },
};

for (const [name, cond] of Object.entries(CONDS))
  test(`prediction matches the server on a ${name} connection (${cond.rtt} ms)`, () => {
    const net = new FakeNet(7),
      { s, peer } = net.connect(cond, wander(3));
    s.hello('Tester', 0);
    s.tell({ t: 'create', opts: { mode: 'range', bots: 0, level: 0, size: 1 }, solo: true });
    net.run(1500);
    assert.ok(s.inMatch && s.me.alive, 'in match');
    const M = peer.room!.host!.match,
      p = M.get(s.pid)!,
      c0 = s.corrections,
      path = { d: 0, x: p.m.x, z: p.m.z };
    let worst = 0;
    for (let i = 0; i < 40; i++) {
      net.run(1000);
      path.d += Math.hypot(p.m.x - path.x, p.m.z - path.z);
      path.x = p.m.x;
      path.z = p.m.z;
      worst = Math.max(worst, Math.hypot(s.errX, s.errY, s.errZ));
    }
    const fixes = s.corrections - c0;
    net.clients[0]!.input = idle;
    net.run(1500);
    assert.ok(path.d > 40, `moved ${path.d.toFixed(0)} m`);
    assert.ok(Math.hypot(s.me.m.x - p.m.x, s.me.m.y - p.m.y, s.me.m.z - p.m.z) < 0.02, 'ends in the same place');
    assert.equal(s.me.c.a1, p.c.a1);
    assert.equal(s.me.c.shots, p.c.shots);
    assert.ok(fixes <= 12, `${fixes} corrections in 40 s`);
    assert.ok(s.checks > 1000, `only ${s.checks} comparisons were made`);
    const x0 = s.view.x;
    p.m.x += 0.6;
    net.run(400);
    assert.ok(s.corrections > c0 + fixes, 'a server-side push is noticed');
    assert.ok(Math.abs(s.view.x - p.m.x) < 0.05 && Math.abs(s.view.x - x0) > 0.4, 'and corrected');
    console.log(
      `    ${name}: ${fixes} corrections in 40 s, worst visible ${(worst * 100).toFixed(1)} cm, others shown ${s.delayMs.toFixed(0)} ms behind, rtt ${s.rtt.toFixed(0)} ms, down ${(s.bytesIn / 42.5 / 1024).toFixed(1)} KB/s, up ${(s.bytesOut / 42.5 / 1024).toFixed(1)} KB/s`,
    );
  });

test('lag compensation end to end: shots aimed at the picture on screen hit moving targets', () => {
  for (const [name, cond] of Object.entries(CONDS)) {
    const net = new FakeNet(5);
    let press = false,
      shots = 0;
    let inp = idle();
    const { s, peer, client } = net.connect(cond, () => {
      const i = { ...inp, buttons: press ? B.FIRE : 0 };
      if (press) shots++;
      press = false;
      return i;
    });
    s.hello('Shooter', 0);
    s.tell({ t: 'create', opts: { mode: 'range', bots: 0, level: 0, size: 1 }, solo: true });
    net.run(1500);
    const M = peer.room!.host!.match,
      p = M.get(s.pid)!;
    let n = 0;
    client.onFrame = () => {
      // aim at the drawn head of a strafing target every frame
      const g = [...s.shown.values()].filter((q) => Math.hypot(q.vx, q.vz) > 2 && q.x < 7).sort((a, b) => b.z - a.z)[0];
      if (!g) return;
      const v = s.view;
      inp = {
        buttons: 0,
        yaw: yawTo(v.x, v.z, g.x, g.z),
        pitch: pitchTo(v.x, s.eyeY, v.z, g.x, g.y + eyeHeight(g.crouch) - 0.35, g.z),
        slot: 0,
      };
      if (++n % 45 === 0 && s.me.c.px === 0 && s.me.c.reload <= 0) press = true;
    };
    net.run(30000);
    const rate = p.st.hits / Math.max(1, p.st.shots);
    console.log(`    ${name}: ${p.st.hits}/${p.st.shots} hits on strafing targets`);
    assert.ok(p.st.shots > 15, `${p.st.shots} shots`); // Past ~200 ms of total delay the server stops rewinding on purpose: victims should not die behind cover to someone's lag.
    assert.ok(rate > { good: 0.9, typical: 0.9, poor: 0.6, awful: 0 }[name]!, `${name} hit rate ${rate.toFixed(2)}`);
  }
});

test('speed hack: sending commands three times too fast gains nothing', () => {
  const dist = (mult: number) => {
    const net = new FakeNet(3),
      { s, peer } = net.connect(CONDS.good, () => ({ buttons: B.BACK, yaw: 0, pitch: 0, slot: 3 }));
    s.hello('Hacker', 0);
    s.tell({ t: 'create', opts: { mode: 'range', bots: 0, level: 0, size: 1 }, solo: true });
    net.run(1200);
    const M = peer.room!.host!.match,
      p = M.get(s.pid)!;
    M.world.dynamic.length;
    p.m.z = -40;
    p.m.x = 0;
    let seq = 100000;
    const w = new Writer();
    net.clients.length = 0;
    const z0 = p.m.z;
    const end = net.t + 4000;
    let carry = 0;
    while (net.t < end) {
      net.run(10);
      carry += 0.64 * mult;
      const n = Math.floor(carry);
      carry -= n;
      if (n)
        peer.room!.host!.binary(
          peer.hc!,
          writeInput(
            w,
            Array.from({ length: n }, () => ({ seq: ++seq, buttons: B.BACK, yaw: 0, pitch: 0, slot: 0, view: 0 })),
            0,
          ),
        );
    }
    return p.m.z - z0;
  };
  const fair = dist(1),
    cheat = dist(3);
  assert.ok(fair > 15, `fair ${fair}`);
  assert.ok(cheat < fair * 1.06, `fair ${fair.toFixed(1)} m, tripled ${cheat.toFixed(1)} m`);
});

test('fog of war: enemies without line of sight are not in the packets', () => {
  const net = new FakeNet(11),
    { s, peer } = net.connect(CONDS.good, wander(9));
  s.hello('Watcher', 1);
  s.tell({ t: 'create', opts: { mode: 'tdm', bots: 1, level: 1, size: 5 }, solo: true });
  net.run(1500);
  const M = peer.room!.host!.match;
  let sent = 0,
    hidden = 0,
    leaked = 0,
    alive = 0;
  const spots = M.map.def.spawns.dm;
  for (let i = 0; i < 900; i++) {
    net.run(100);
    const me = M.get(s.pid)!;
    if (!me.alive) continue;
    if (i % 25 === 0) {
      // Somewhere else every 2.5 seconds, so that the watcher keeps meeting and losing people.
      const at = spots[(i / 25) % spots.length]!;
      Object.assign(me.m, { x: at.x, y: at.y + 0.01, z: at.z, vx: 0, vy: 0, vz: 0 });
      me.hp = 100;
      continue;
    }
    const e = me.m.y + eyeHeight(me.m.crouch),
      hc = peer.hc!;
    for (const q of M.players)
      if (q.team !== me.team && q.alive) {
        alive++;
        const told = (hc.seen.get(q.id) ?? 0) > M.time;
        if (told) sent++;
        const near = Math.hypot(q.m.x - me.m.x, q.m.z - me.m.z) < 6;
        const visible = !M.world.blocked(me.m.x, e, me.m.z, q.m.x, q.m.y + eyeHeight(q.m.crouch), q.m.z, F_SIGHT);
        if (!visible && !near) {
          hidden++;
          if (told) leaked++;
        }
      }
  }
  console.log(
    `    enemy states sent ${((100 * sent) / alive).toFixed(0)}% of the time; hidden enemies known early or late (margin) ${((100 * leaked) / hidden).toFixed(1)}%`,
  );
  assert.ok(hidden > 200);
  assert.ok(sent > 100, `the watcher met somebody only ${sent} times`);
  assert.ok(leaked / hidden < 0.25, `${leaked}/${hidden}`);
});

test('a visible enemy is never missing from the picture', () => {
  const net = new FakeNet(13),
    { s, peer } = net.connect(CONDS.typical, wander(4));
  s.hello('Watcher', 1);
  s.tell({ t: 'create', opts: { mode: 'tdm', bots: 1, level: 1, size: 5 }, solo: true });
  net.run(1500);
  const M = peer.room!.host!.match;
  let vis = 0,
    miss = 0;
  for (let i = 0; i < 2600; i++) {
    net.run(66);
    const me = M.get(s.pid)!;
    if (!me.alive || !s.me.alive) continue;
    for (const q of M.players)
      if (q.team !== me.team && q.alive && M.time > q.protect) {
        const e = me.m.y + eyeHeight(me.m.crouch);
        if (
          !M.world.blocked(me.m.x, e, me.m.z, q.m.x, q.m.y + eyeHeight(q.m.crouch), q.m.z, F_SIGHT) &&
          M.smokeBetween(me.m.x, e, me.m.z, q.m.x, q.m.y + 1.5, q.m.z) < 2
        ) {
          vis++;
          if (!peer.hc!.seen.has(q.id) || peer.hc!.seen.get(q.id)! < M.time) miss++;
        }
      }
  }
  console.log(`    ${miss} of ${vis} visible samples not yet sent`);
  assert.ok(vis > 150, `${vis}`);
  assert.ok(miss / vis < 0.02, `${miss}/${vis}`);
});

test('disconnect: a bot holds the seat, and the same player gets it back', () => {
  const net = new FakeNet(17),
    a = net.connect(CONDS.good, idle);
  a.s.hello('Ada', 2);
  a.s.tell({ t: 'quick', mode: 'ignition' });
  net.run(1500);
  const room = a.peer.room!,
    M = room.host!.match,
    pid = a.s.pid,
    token = a.s.token;
  M.get(pid)!.st.k = 5;
  assert.equal(M.get(pid)!.brain, null);
  const b = net.connect(CONDS.good, idle);
  b.s.hello('Ben', 0);
  b.s.tell({ t: 'quick', mode: 'ignition' });
  net.run(1000);
  assert.equal(b.peer.room, room, 'quick play fills an existing match');
  assert.notEqual(b.s.team, a.s.team, 'people are split between teams');
  a.drop();
  net.run(500);
  assert.ok(M.get(pid)!.brain && !M.get(pid)!.connected);
  const c = net.connect(CONDS.good, idle);
  c.s.hello('Ada', 2, token);
  net.run(800);
  assert.ok(c.s.inMatch);
  assert.equal(c.s.pid, pid);
  assert.equal(M.get(pid)!.st.k, 5);
  assert.equal(M.get(pid)!.brain, null);
  c.drop();
  net.run(7000);
  const d = net.connect(CONDS.good, idle);
  d.s.hello('Ada', 2, token);
  net.run(800);
  assert.ok(!d.s.inMatch, 'the seat is released after the reservation');
});

test('private lobby: code, teams, host-only controls', () => {
  const net = new FakeNet(19),
    a = net.connect(CONDS.good, idle),
    b = net.connect(CONDS.good, idle);
  a.s.hello('Ada', 0);
  b.s.hello('Ben', 1);
  net.run(200);
  a.s.tell({ t: 'create', opts: { mode: 'ignition', bots: 1, level: 2, size: 2 } });
  net.run(200);
  const code = a.s.lobby!.code;
  assert.match(code, /^[A-Z]{5}$/);
  b.s.tell({ t: 'join', code: 'QQQQQ' });
  net.run(200);
  assert.equal(b.s.lobby, null);
  b.s.tell({ t: 'join', code: code.toLowerCase() });
  net.run(200);
  assert.equal(b.s.lobby!.members.length, 2);
  b.s.tell({ t: 'start' });
  b.s.tell({ t: 'opts', opts: { size: 5 } });
  net.run(200);
  assert.ok(!b.s.inMatch, 'guests cannot start');
  assert.equal(a.s.lobby!.opts.size, 2);
  b.s.tell({ t: 'team', team: 0 });
  net.run(200);
  a.s.tell({ t: 'start' });
  net.run(300);
  assert.ok(a.s.inMatch && b.s.inMatch);
  assert.equal(a.s.team, b.s.team);
  assert.equal(a.peer.room!.host!.match.players.length, 4);
});

test('garbage input never throws and gets the sender removed', () => {
  const r = new Rng(5),
    net = new FakeNet(23),
    { s, peer } = net.connect(CONDS.good, idle);
  s.hello('Noise', 0);
  s.tell({ t: 'quick', mode: 'tdm' });
  net.run(500);
  let closed = false;
  peer.close = () => {
    closed = true;
  };
  for (let i = 0; i < 3000; i++) {
    const n = r.int(80),
      b = new Uint8Array(n);
    for (let k = 0; k < n; k++) b[k] = r.int(256);
    if (r.chance(0.5) && n) b[0] = MSG.input;
    net.lobby.binary(peer, b);
    const e = new Reader(b);
    readEvent(e);
    readInput(new Reader(b));
  }
  for (const t of [
    '',
    '{',
    '[]',
    'null',
    '{"t":5}',
    '{"t":"buy"}',
    '{"t":"buy","id":{"a":1}}',
    '{"t":"gate","id":1e99}',
    '{"t":"create","opts":{"size":-4,"mode":"__proto__"}}',
    '{"t":"watch"}',
    '{"t":"range","plate":1e9}',
    'x'.repeat(5000),
  ])
    net.lobby.text(peer, t);
  assert.ok(closed);
  net.run(500);
  const nan = new Writer();
  nan.u8(1);
  nan.u32(1);
  nan.u32(0);
  nan.u16(0);
  nan.f32(NaN);
  nan.f32(0);
  nan.u8(0);
  nan.f32(0);
  assert.equal(readInput(new Reader(nan.done())), null, 'NaN angles are rejected');
  assert.equal(cleanName('  <b>\u202Eevil\u0000   name that is far too long '), 'bevil name that');
  assert.equal(cleanName(null), 'Player');
});
void MOVE;
void wrapAngle;

test('lobby updates are rate limited: fast clicking cannot flood the others', () => {
  const net = new FakeNet(5),
    a = net.connect({ rtt: 20, jitter: 2, loss: 0 }, idle),
    b = net.connect({ rtt: 20, jitter: 2, loss: 0 }, idle);
  a.s.hello('Ada', 0);
  b.s.hello('Bram', 2);
  net.run(100);
  a.s.tell({ t: 'create', opts: { mode: 'ignition', bots: 1, level: 1, size: 5 } });
  net.run(200);
  b.s.tell({ t: 'join', code: a.s.lobby!.code });
  net.run(300);
  let got = 0;
  const old = b.s.hooks.message;
  b.s.hooks.message = (m) => {
    if (m.t === 'lobby') got++;
    old?.(m);
  };
  for (let i = 0; i < 100; i++) {
    a.s.tell({ t: 'agent', id: (i + 1) % 3 });
    net.run(10);
  }
  net.run(300);
  assert.ok(got >= 5 && got <= 14, `100 changes in a second arrived as ${got} updates`);
  assert.equal(b.s.lobby!.members.find((m) => !m.you)!.agent, 100 % 3, 'the last change always arrives');
  got = 0;
  for (let i = 0; i < 50; i++) {
    a.s.tell({ t: 'agent', id: 100 % 3 });
    net.run(10);
  }
  net.run(300);
  assert.equal(got, 0, 'no change, no update');
});

test('what each side may know about the Igniter, and the gate countdown', () => {
  const net = new FakeNet(9),
    c = { rtt: 20, jitter: 1, loss: 0 },
    a = net.connect(c, idle),
    b = net.connect(c, idle);
  a.s.hello('Ada', 0);
  b.s.hello('Bram', 0);
  net.run(100);
  a.s.tell({ t: 'create', opts: { mode: 'ignition', bots: 0, level: 1, size: 1 } });
  net.run(200);
  b.s.tell({ t: 'join', code: a.s.lobby!.code });
  net.run(200);
  a.s.tell({ t: 'start' });
  net.run(300);
  const M = a.peer.room!.host!.match,
    A = M.get(a.s.pid)!,
    D = M.get(b.s.pid)!;
  assert.equal(A.team, M.attack);
  M.clock = 0.01;
  net.run(200);
  assert.equal(M.phase, 'live');
  M.bomb.state = 2;
  M.bomb.pid = -1;
  M.bomb.x = -24;
  M.bomb.y = 1;
  M.bomb.z = -6;
  net.run(200);
  assert.equal(a.s.head!.bomb, 2, 'attackers see it on the map');
  assert.equal(b.s.head!.bomb, 1, 'a defender elsewhere is not told it was dropped');
  assert.deepEqual([b.s.head!.bx, b.s.head!.bz], [0, 0], 'nor where');
  D.m.x = -24;
  D.m.y = 1.02;
  D.m.z = -3.5;
  D.yaw = 0;
  net.run(200);
  assert.equal(b.s.head!.bomb, 2, 'a defender looking at it knows');
  assert.ok(Math.abs(b.s.head!.bz + 6) < 0.05);
  const t = new FakeNet(10),
    q = t.connect(c, idle);
  q.s.hello('Cleo', 1);
  t.run(100);
  q.s.tell({ t: 'create', opts: { mode: 'tdm', bots: 1, level: 0, size: 2 }, solo: true });
  t.run(1500);
  const T = q.peer.room!.host!.match;
  assert.ok(
    Math.abs(q.s.head!.gateTimer - T.gateTimer) < 0.6 && T.gateTimer > 60,
    `countdown ${q.s.head!.gateTimer.toFixed(1)} of ${T.gateTimer.toFixed(1)}`,
  );
});
