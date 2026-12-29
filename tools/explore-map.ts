// Hunts for places a player can reach but should not: a coverage-guided search with the real movement code.
// It keeps every spot it has ever stood on, and from each tries sprinting, jumping, crouch-jumping, turning in the air,
// Kickstart bursts and climbing on a Bulkhead. Anything it reaches that bots cannot (they only walk, jump one crate and
// drop) is listed, so a person can decide whether it is a nice off-angle or a hole in the map.
//   node tools/explore-map.ts [seconds=40] [map=cradle] [--walls] [--no-dash]
import { loadMap, type MapId } from '../src/shared/map/load.ts';
import { boxBrush, F_ALL, F_BODY, F_SIGHT } from '../src/shared/collision.ts';
import { B, copyMove, DT, hullHeight, MOVE, newMove, simulateMove, type MoveState } from '../src/shared/movement.ts';
import { wallBrush } from '../src/shared/sim.ts';
import { Rng } from '../src/shared/math.ts';

export interface Perch {
  x: number;
  y: number;
  z: number;
  n: number;
  zone: string;
  dash: boolean;
  wall: boolean;
  sees: number;
  route: string;
}
export function explore(id: MapId, o: { secs?: number; tries?: number; dash?: boolean; walls?: boolean; seed?: number }) {
  const { def, world, nav } = loadMap(id),
    rng = new Rng(o.seed ?? 3),
    mods = { speed: 1, frozen: false, canSprint: true, ads: 0, adsSpeed: 1 },
    G = 0.5;
  interface Cell {
    m: MoveState;
    dash: boolean;
    wall: boolean;
    used: number;
    from: Cell | null;
  }
  const cells = new Map<string, Cell>(),
    list: Cell[] = [],
    key = (m: MoveState) => `${Math.floor(m.x / G)},${Math.round(m.y / 0.3)},${Math.floor(m.z / G)}`;
  let src: Cell | null = null;
  const add = (m: MoveState, dash: boolean, wall: boolean) => {
    const k = key(m),
      old = cells.get(k);
    if (old) {
      if ((old.dash && !dash) || (old.wall && !wall)) {
        copyMove(old.m, m);
        old.dash = dash;
        old.wall = wall;
        old.used = 0;
        old.from = src;
      }
      return;
    }
    const c: Cell = { m: newMove(), dash, wall, used: 0, from: src };
    copyMove(c.m, m);
    cells.set(k, c);
    list.push(c);
  };
  for (const s of [...def.spawns.att, ...def.spawns.def]) {
    const m = newMove(s.x, s.y + 0.02, s.z);
    for (let i = 0; i < 10; i++) simulateMove(world, m, 0, 0, DT, mods);
    add(m, false, false);
  }
  const m = newMove(),
    bad: string[] = [];
  let tries = 0,
    ticks = 0;
  const t0 = performance.now(),
    b = def.bounds;
  while (o.tries ? tries < o.tries : performance.now() - t0 < (o.secs ?? 40) * 1000) {
    // Prefer spots tried least, and newer ones: that is where the frontier is.
    let c = list[rng.int(list.length)]!;
    for (let i = 0; i < 4; i++) {
      const q = list[rng.chance(0.5) ? list.length - 1 - rng.int(Math.min(400, list.length)) : rng.int(list.length)]!;
      if (q.used < c.used) c = q;
    }
    c.used++;
    tries++;
    src = c;
    copyMove(m, c.m);
    m.vx = m.vy = m.vz = 0;
    m.dash = m.slide = 0;
    let yaw = rng.range(-Math.PI, Math.PI),
      btn = B.FWD | (rng.chance(0.7) ? B.SPRINT : 0),
      turn = rng.chance(0.4) ? rng.range(-0.12, 0.12) : 0,
      dash = c.dash,
      wall = c.wall,
      id2 = -1;
    const run = rng.int(26),
      jumpAt = rng.chance(0.9) ? run : 999,
      crouchAt = rng.chance(0.55) ? jumpAt + 3 + rng.int(20) : 999,
      dashAt = o.dash !== false && rng.chance(0.35) ? jumpAt + rng.int(30) : 999,
      second = rng.chance(0.4) ? jumpAt + 30 + rng.int(24) : 999,
      len = 60 + rng.int(60);
    if (o.walls && rng.chance(0.25)) {
      const wy = rng.range(-Math.PI, Math.PI),
        d = 1.2 + rng.next() * 1.1;
      id2 = world.addDynamic(wallBrush(m.x - Math.sin(wy) * d, m.y, m.z - Math.cos(wy) * d, wy, 2, 2.3));
      if (world.overlaps(m.x, m.y + 0.95, m.z, 0.31, 0.88, 0.31, F_ALL)) {
        world.removeDynamic(id2);
        id2 = -1;
      } else wall = true;
    }
    for (let i = 0; i < len; i++) {
      let q = btn;
      if ((i >= jumpAt && i < jumpAt + 3) || (i >= second && i < second + 3)) q |= B.JUMP;
      if (i >= crouchAt && i < crouchAt + 34) q = (q | B.CROUCH) & ~B.SPRINT;
      if (i === dashAt) {
        m.dash = MOVE.dashTime;
        m.slide = 0;
        m.ground = false;
        m.vy = 0.6;
        m.ddx = -Math.sin(yaw);
        m.ddz = -Math.cos(yaw);
        dash = true;
      }
      yaw += turn;
      if (i === second) yaw += rng.range(-1.6, 1.6);
      simulateMove(world, m, q, yaw, DT, mods);
      ticks++;
      if (m.x < b.x0 || m.x > b.x1 || m.z < b.z0 || m.z > b.z1 || m.y < -1.5 || m.y > 14 || !Number.isFinite(m.x + m.y + m.z)) {
        if (bad.length < 12) bad.push(`left the map at ${m.x.toFixed(2)}, ${m.y.toFixed(2)}, ${m.z.toFixed(2)}`);
        break;
      }
      if (m.ground) {
        const h = hullHeight(m.crouch);
        if (
          bad.length < 20 &&
          world.overlaps(m.x, m.y + h / 2, m.z, MOVE.halfWidth - 0.004, h / 2 - 0.004, MOVE.halfWidth - 0.004, F_BODY)
        )
          bad.push(`stuck inside geometry at ${m.x.toFixed(2)}, ${m.y.toFixed(2)}, ${m.z.toFixed(2)}`);
        if (id2 < 0 || m.y < 2) add(m, dash, wall);
        else add(m, dash, true);
      }
    }
    if (id2 >= 0) world.removeDynamic(id2);
  }
  // Which of those spots are unknown to the navigation graph?
  const odd = list.filter((c) => {
      const n = nav.near(c.m.x, c.m.y, c.m.z, 1.4);
      return n < 0 || Math.abs(nav.py[n]! - c.m.y) > 0.35 || Math.hypot(nav.px[n]! - c.m.x, nav.pz[n]! - c.m.z) > 0.9;
    }),
    perches: Perch[] = [],
    groups: { c: Cell[] }[] = [];
  for (const c of odd) {
    const g = groups.find((q) =>
      q.c.some((d) => Math.abs(d.m.y - c.m.y) < 0.4 && Math.hypot(d.m.x - c.m.x, d.m.z - c.m.z) < 1.3),
    );
    if (g) g.c.push(c);
    else groups.push({ c: [c] });
  }
  // The climb: the last spots on ordinary floor, then every step up.
  const route = (c: Cell) => {
    const out: string[] = [];
    for (let q: Cell | null = c, n = 0; q && n < 40; q = q.from, n++) {
      out.push(`${q.m.x.toFixed(1)},${q.m.y.toFixed(1)},${q.m.z.toFixed(1)}`);
      if (q.m.y < 0.3) break;
    }
    return out.reverse().join(' > ');
  };
  const eyes: number[] = [];
  for (let i = 0; i < nav.n; i += 23) eyes.push(i);
  for (const g of groups) {
    const q = g.c.reduce((a, c) => (c.m.y > a.m.y ? c : a)),
      z = def.zones.find(
        (w) => q.m.x >= w.x0 && q.m.x <= w.x1 && q.m.z >= w.z0 && q.m.z <= w.z1 && q.m.y >= (w.y0 ?? -9) && q.m.y <= (w.y1 ?? 99),
      );
    let sees = 0;
    for (const i of eyes)
      if (!world.blocked(q.m.x, q.m.y + 1.6, q.m.z, nav.px[i]!, nav.py[i]! + 1.5, nav.pz[i]!, F_SIGHT)) sees++;
    perches.push({
      x: q.m.x,
      y: q.m.y,
      z: q.m.z,
      n: g.c.length,
      zone: z?.name ?? '-',
      dash: g.c.every((c) => c.dash),
      wall: g.c.every((c) => c.wall),
      sees: sees / eyes.length,
      route: route(q),
    });
  }
  return {
    cells: list.length,
    tries,
    ticks,
    bad,
    perches: perches.sort((p, q) => q.y - p.y),
    top: Math.max(...list.map((c) => c.m.y)),
  };
}
if (process.argv[1]?.endsWith('explore-map.ts')) {
  const a = process.argv.slice(2),
    n = a.filter((x) => !x.startsWith('--')),
    r = explore((n[1] ?? 'cradle') as MapId, {
      secs: +(n[0] ?? 40),
      walls: a.includes('--walls'),
      dash: !a.includes('--no-dash'),
    });
  console.log(
    `${r.tries} attempts, ${(r.ticks / 64 / 3600).toFixed(1)} hours of movement, ${r.cells} standing spots, highest ${r.top.toFixed(2)} m`,
  );
  console.log(r.bad.length ? 'PROBLEMS\n  ' + r.bad.join('\n  ') : 'Nobody left the map or got stuck.');
  console.log(`${r.perches.length} places bots do not know:`);
  for (const p of r.perches)
    console.log(
      `  ${p.zone.padEnd(16)} ${p.x.toFixed(1).padStart(6)}, ${p.y.toFixed(2).padStart(5)}, ${p.z.toFixed(1).padStart(6)}  spots ${String(p.n).padStart(3)}  sees ${(p.sees * 100).toFixed(0).padStart(2)}% of the floor${p.dash ? '  needs Kickstart' : ''}${p.wall ? '  needs a Bulkhead' : ''}${a.includes('--routes') ? `\n      ${p.route}` : ''}`,
    );
}
void boxBrush;
