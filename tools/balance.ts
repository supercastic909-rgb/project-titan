// Headless bot-vs-bot matches. Usage: node tools/balance.ts [matches=20] [level=2] [levelB]
// Answers: do bots finish rounds, is either side favoured, which weapons win, what does a tick cost?
import { Match } from '../src/shared/sim.ts';
import { Bot, SKILLS } from '../src/shared/bot.ts';
import { WEAPONS } from '../src/shared/weapons.ts';
import { DT } from '../src/shared/movement.ts';
import { writeFileSync, mkdirSync } from 'node:fs';

const N = +(process.argv[2] ?? 20),
  LA = +(process.argv[3] ?? 2),
  LB = +(process.argv[4] ?? LA),
  mode = (process.argv[5] ?? 'ignition') as 'ignition' | 'tdm';
const SEED = +(process.env.SEED ?? 0);
const why = [0, 0, 0, 0],
  side = [0, 0],
  plants = [0, 0],
  teamW = [0, 0];
let rounds = 0,
  ticks = 0,
  ms = 0,
  worst = 0,
  dur = 0,
  stuck = 0,
  moved = 0,
  gates: number[][] = [
    [0, 0],
    [0, 0],
    [0, 0],
  ];
const kills = new Map<number, { k: number; hs: number }>(),
  shots = { n: 0, hit: 0 },
  dist: number[] = [],
  ttk: number[] = [],
  roundLen: number[] = [],
  pistolW = [0, 0],
  tickMs: number[] = [];
for (let m = 0; m < N; m++) {
  const M = new Match({ mode, seed: 1000 + m + SEED });
  for (let i = 0; i < 10; i++) M.addPlayer('b' + i, i % 2, (i >> 1) % 3, new Bot(i % 2 ? LB : LA, (m + SEED) * 100 + i));
  M.start();
  let t0 = 0;
  const firstHit = new Map<string, number>(),
    last = new Map<number, { x: number; z: number; t: number }>();
  let guard = 0;
  while (M.phase !== 'over' && guard++ < 64 * 60 * 45) {
    const a = performance.now();
    M.step(new Map());
    const d = performance.now() - a;
    ms += d;
    ticks++;
    if (ticks > 2000) {
      worst = Math.max(worst, d);
      if (ticks % 7 === 0) tickMs.push(d);
    }
    for (const e of M.events) {
      if (e.t === 'phase' && e.phase === 1) t0 = M.time;
      if (e.t === 'round') {
        why[e.why]!++;
        rounds++;
        const s = e.winner === M.attack ? 0 : 1;
        side[s]!++;
        gates[M.gate]?.[s] !== undefined && gates[M.gate]![s]!++;
        roundLen.push(M.time - t0);
        if (M.round % 6 === 1) pistolW[s]!++;
      }
      if (e.t === 'bomb' && e.what === 0) plants[M.bomb.site]!++;
      if (e.t === 'shot' && e.pid < 200) shots.n += e.p.length;
      if (e.t === 'hit' && e.a) {
        shots.hit++;
        const k = e.a + ':' + e.v;
        if (!firstHit.has(k)) firstHit.set(k, M.time);
        if (e.dead) {
          ttk.push(M.time - firstHit.get(k)!);
          firstHit.delete(k);
          dist.push(Math.hypot(e.x - e.ax, e.z - e.az));
        }
      }
      if (e.t === 'kill') {
        const q = kills.get(e.w) ?? { k: 0, hs: 0 };
        q.k++;
        if (e.head) q.hs++;
        kills.set(e.w, q);
      }
    }
    if (M.tick % 320 === 0)
      for (const p of M.players) {
        const l = last.get(p.id);
        if (p.alive && M.phase === 'live' && l && l.t === M.round) {
          const g = p.brain as unknown as { goal: { x: number; z: number; kind: string } | null; target: number };
          const far = g.goal && Math.hypot(g.goal.x - p.m.x, g.goal.z - p.m.z) > 2.5;
          if (far && !g.target) {
            moved++;
            if (Math.hypot(l.x - p.m.x, l.z - p.m.z) < 0.6) {
              stuck++;
              if (process.env.STUCK)
                console.log(
                  'stuck',
                  M.round,
                  p.id,
                  p.m.x.toFixed(2),
                  p.m.y.toFixed(2),
                  p.m.z.toFixed(2),
                  'goal',
                  g.goal!.kind,
                  g.goal!.x.toFixed(1),
                  g.goal!.z.toFixed(1),
                  'gate',
                  M.gate,
                );
            }
          }
        }
        last.set(p.id, { x: p.m.x, z: p.m.z, t: M.round });
      }
  }
  dur += M.time;
  if (M.winner >= 0 && M.winner < 2) teamW[M.winner]!++;
  if (guard >= 64 * 60 * 45) console.log('match', m, 'did not finish', M.score, M.phase);
}
const med = (a: number[], q = 0.5) => a.sort((x, y) => x - y)[Math.floor(a.length * q)] ?? 0,
  pc = (a: number, b: number) => ((100 * a) / Math.max(1, b)).toFixed(1) + '%';
const out = [
  `${N} ${mode} matches, ${SKILLS[LA]!.name} vs ${SKILLS[LB]!.name}, ${rounds} rounds, ${(dur / N / 60).toFixed(1)} min per match`,
  `team wins ${teamW.join(':')}   attack rounds ${pc(side[0]!, rounds)}  defence ${pc(side[1]!, rounds)}   round-1 attack ${pc(pistolW[0]!, pistolW[0]! + pistolW[1]!)}`,
  `ended by: elimination ${why[0]}, detonation ${why[1]}, defuse ${why[2]}, time ${why[3]}   plants A ${plants[0]} B ${plants[1]}   median round ${med(roundLen).toFixed(0)} s`,
  `attack win by sealed gate: ELBOW ${pc(gates[0]![0]!, gates[0]![0]! + gates[0]![1]!)}, THROAT ${pc(gates[1]![0]!, gates[1]![0]! + gates[1]![1]!)}, ARTERY ${pc(gates[2]![0]!, gates[2]![0]! + gates[2]![1]!)}`,
  `accuracy ${pc(shots.hit, shots.n)}   kill distance median ${med(dist).toFixed(1)} m, 90th ${med(dist, 0.9).toFixed(1)} m   first hit to kill median ${(med(ttk) * 1000).toFixed(0)} ms`,
  'kills: ' +
    [...kills]
      .sort((a, b) => b[1].k - a[1].k)
      .map(([w, v]) => `${w ? WEAPONS[w]!.name : 'Igniter'} ${v.k} (${pc(v.hs, v.k)} head)`)
      .join(', '),
  `stuck samples ${stuck}/${moved}`,
  `simulation ${(ms / ticks).toFixed(3)} ms per tick average, 99th ${med(tickMs, 0.99).toFixed(2)} ms, worst ${worst.toFixed(1)} ms; ${((ms / ticks / (DT * 1000)) * 100).toFixed(2)}% of one core per 10-bot match`,
].join('\n');
console.log(out);
mkdirSync('build', { recursive: true });
writeFileSync(`build/balance-${mode}-${LA}-${LB}.txt`, out + '\n');
