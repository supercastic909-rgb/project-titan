// Measures the map the way a level designer would: travel times, gate variants, sightlines, reachability.
import { writeFileSync, mkdirSync } from 'node:fs';
import { loadMap } from '../src/shared/map/load.ts';
import { F_SIGHT, F_MOVE } from '../src/shared/collision.ts';
import { MOVE, TICK_RATE } from '../src/shared/movement.ts';

const t0 = performance.now();
const { def, world, nav } = loadMap('cradle');
console.log(
  `brushes ${world.brushes.length}, nav nodes ${nav.n}, built in ${(performance.now() - t0).toFixed(0)} ms (tick ${TICK_RATE} Hz)`,
);
const c = (s: { x0: number; x1: number; z0: number; z1: number; y: number }) =>
  nav.near((s.x0 + s.x1) / 2, s.y, (s.z0 + s.z1) / 2, 12);
const A = c(def.sites[0]!),
  Bs = c(def.sites[1]!),
  att = nav.near(0, 0, 34.5),
  dfn = nav.near(0, 0, -34);
const bars = {
  att: [
    [-28.5, 17.4],
    [0, 18.6],
    [27, 17.4],
  ],
  def: [
    [-27.2, 3.4],
    [0, 3.4],
    [27, 3.4],
  ],
};
const names = ['none sealed', 'ELBOW sealed', 'THROAT sealed', 'ARTERY sealed'];
const len = (a: number, b: number, g: number) => {
  const p = nav.path(a, b, g);
  return p ? nav.length(p) : NaN;
};
const s = (m: number) => `${m.toFixed(0).padStart(3)} m / ${(m / MOVE.run).toFixed(1).padStart(4)} s`;
console.log('\nTravel (run speed)            ' + names.map((n) => n.padEnd(16)).join(''));
const row = (label: string, a: number, b: number) =>
  console.log(label.padEnd(30) + [0, 1, 2, 4].map((g) => s(len(a, b, g)).padEnd(16)).join(''));
row('Attack spawn -> A', att, A);
row('Attack spawn -> B', att, Bs);
row('Defence spawn -> A', dfn, A);
row('Defence spawn -> B', dfn, Bs);
row('Rotate A -> B', A, Bs);
row('Attack spawn -> Upper Spine', att, nav.near(0, 0.9, -13.5));
row('Defence spawn -> Upper Spine', dfn, nav.near(0, 0.9, -13.5));
const aA = nav.near(bars.att[0]![0]!, 0, bars.att[0]![1]!),
  aB = nav.near(bars.att[2]![0]!, 0, bars.att[2]![1]!);
row('Barrier (att) -> A plant', aA, A);
row('Barrier (att) -> B plant', aB, Bs);

// Every AI spot must be on the graph and reachable whatever gate is sealed.
let bad = 0;
for (const p of def.spots) {
  const n = nav.near(p.x, p.y ?? 0, p.z, 3);
  const off = n < 0 ? 99 : Math.hypot(nav.px[n]! - p.x, nav.pz[n]! - p.z, nav.py[n]! - (p.y ?? 0));
  const ok = n >= 0 && [1, 2, 4].every((g) => nav.path(att, n, g) && nav.path(dfn, n, g));
  if (off > 0.6 || !ok) {
    bad++;
    console.log(`  bad spot ${p.use} (${p.x}, ${p.z}) off=${off.toFixed(2)} reachable=${ok}`);
  }
}
for (const [k, list] of Object.entries(def.spawns))
  for (const p of list)
    if (world.overlaps(p.x, p.y + 0.95, p.z, 0.32, 0.9, 0.32, F_MOVE)) {
      bad++;
      console.log(`  spawn ${k} (${p.x}, ${p.z}) is inside geometry`);
    }
console.log(`\nspots checked: ${def.spots.length}, problems: ${bad}`);

// Sightlines: longest and distribution, eye to eye.
const pts: number[] = [];
for (let i = 0; i < nav.n; i += 7) pts.push(i);
const hist = new Array(9).fill(0);
let max = 0,
  mi = 0,
  mj = 0,
  pairs = 0,
  vis = 0;
for (let a = 0; a < pts.length; a++)
  for (let b = a + 1; b < pts.length; b += 3) {
    const i = pts[a]!,
      j = pts[b]!,
      d = Math.hypot(nav.px[i]! - nav.px[j]!, nav.pz[i]! - nav.pz[j]!);
    pairs++;
    if (world.blocked(nav.px[i]!, nav.py[i]! + 1.6, nav.pz[i]!, nav.px[j]!, nav.py[j]! + 1.6, nav.pz[j]!, F_SIGHT)) continue;
    vis++;
    hist[Math.min(8, Math.floor(d / 6))]++;
    if (d > max) {
      max = d;
      mi = i;
      mj = j;
    }
  }
console.log(
  `\nSightlines: ${((vis / pairs) * 100).toFixed(1)}% of point pairs see each other; longest ${max.toFixed(1)} m (${nav.px[mi]!.toFixed(0)},${nav.pz[mi]!.toFixed(0)}) -> (${nav.px[mj]!.toFixed(0)},${nav.pz[mj]!.toFixed(0)})`,
);
hist.forEach((h, i) =>
  console.log(
    `  ${String(i * 6).padStart(2)}-${i === 8 ? '..' : (i + 1) * 6} m ${'#'.repeat(Math.round((h / vis) * 80))} ${((h / vis) * 100).toFixed(0)}%`,
  ),
);

// Exploit check: every elevated place a player can walk, jump or drop to.
const high = new Map<string, { n: number; x: number; z: number }>();
for (let i = 0; i < nav.n; i++)
  if (nav.py[i]! > 1.05) {
    const k = `${nav.py[i]!.toFixed(1)} m @ (${Math.round(nav.px[i]! / 4) * 4}, ${Math.round(nav.pz[i]! / 4) * 4})`;
    const e = high.get(k);
    if (e) e.n++;
    else high.set(k, { n: 1, x: nav.px[i]!, z: nav.pz[i]! });
  }
const maxY = nav.py.reduce((a, b) => Math.max(a, b), 0);
console.log(`\nhighest reachable surface: ${maxY.toFixed(2)} m`);
console.log(
  'elevated surfaces: ' +
    [...high]
      .filter(([k]) => !/^(3\.4|2\.1|0\.9) /.test(k))
      .map(([k, v]) => `${k}x${v.n}`)
      .join(', '),
);

mkdirSync('build', { recursive: true });
writeFileSync(
  'build/map-debug.json',
  JSON.stringify({
    bounds: def.bounds,
    zones: def.zones,
    gates: def.gates,
    spots: def.spots,
    spawns: def.spawns,
    sites: def.sites,
    barriers: def.barriers,
    faces: def.brushes.flatMap((b) => b.faces.filter((f) => f.n[1] > 0.5).map((f) => ({ v: f.v, m: f.mat, t: f.tint }))),
    nav: Array.from({ length: nav.n }, (_, i) => [nav.px[i], nav.py[i], nav.pz[i], nav.clear[i]]),
  }),
);
