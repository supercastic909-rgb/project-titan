// Bots. They play through the same Cmd interface as people, so they cannot move, shoot or reload faster than you.
// What they know comes from three places only: their own eyes (field of view + line of sight + smoke), their ears
// (noise events with distance-based error), and delayed callouts from teammates.
import { DT, B, eyeHeight, type Cmd } from './movement.ts';
import { weaponOf, ammoOf, reserveOf } from './combat.ts';
import { WEAPONS, W } from './weapons.ts';
import { AGENTS } from './agents.ts';
import { type Nav } from './nav.ts';
import { type Match, type Player, type Brain, type Noise } from './sim.ts';
import type { Spot } from './map/kit.ts';
import { Rng, wrapAngle, clamp, yawTo, pitchTo, DEG } from './math.ts';

export interface Skill {
  name: string;
  react: [number, number]; // seconds from seeing you to acting on it
  err: number; // first aim error, degrees
  settle: number; // how fast that error shrinks, 1/s
  jitter: number; // tracking wobble, degrees
  gain: number;
  speed: number; // mouse arm: proportional gain and top speed (rad/s)
  comp: number; // share of recoil pulled down
  head: number; // chance to go for the head
  ears: number; // hearing error multiplier
  util: number; // chance to use abilities well
  peek: number; // chance to strafe between bursts
  loose: number; // fires when the crosshair is within this many target-widths: low skill shoots early and misses
}
export const SKILLS: Skill[] = [
  {
    name: 'Recruit',
    react: [0.42, 0.68],
    err: 6.5,
    settle: 1.9,
    jitter: 1.5,
    gain: 6.5,
    speed: 4.2,
    comp: 0.3,
    head: 0.08,
    ears: 1.8,
    util: 0.2,
    peek: 0.2,
    loose: 4.2,
  },
  {
    name: 'Regular',
    react: [0.3, 0.46],
    err: 4.8,
    settle: 2.6,
    jitter: 1.05,
    gain: 9.5,
    speed: 6.5,
    comp: 0.58,
    head: 0.22,
    ears: 1.2,
    util: 0.45,
    peek: 0.45,
    loose: 3.3,
  },
  {
    name: 'Veteran',
    react: [0.22, 0.33],
    err: 3.5,
    settle: 3.6,
    jitter: 0.72,
    gain: 13,
    speed: 9.5,
    comp: 0.78,
    head: 0.42,
    ears: 0.9,
    util: 0.7,
    peek: 0.65,
    loose: 2.6,
  },
  {
    name: 'Elite',
    react: [0.17, 0.24],
    err: 2.3,
    settle: 5.2,
    jitter: 0.45,
    gain: 18,
    speed: 13,
    comp: 0.92,
    head: 0.62,
    ears: 0.6,
    util: 0.9,
    peek: 0.8,
    loose: 2.0,
  },
];

interface Mem {
  id: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  t: number;
  seen: boolean;
  since: number;
  err: number;
}
interface Intel {
  x: number;
  y: number;
  z: number;
  t: number;
  by: number;
}

/** Shared per-team thinking: the plan and what has been called out. */
class Mind {
  team: number;
  rng: Rng;
  intel = new Map<number, Intel>();
  site = 0;
  go = false;
  style: 'rush' | 'default' | 'split' = 'default';
  tGo = 20;
  liveAt = 0;
  next = 0;
  round = -1;
  post = new Map<number, string>();
  taken = new Map<Spot, number>();
  deaths: { x: number; z: number; t: number }[] = [];
  wins = [1, 1];
  rotateAt = 0;
  awp = 0;
  goAt = 0;
  order: number[] = [];
  lost = -1; // lost: site the defence has given up and will retake together
  private heard = 0;
  private told = false;
  private quiet = 0;
  private called = new Map<number, number>();
  constructor(team: number, seed: number) {
    this.team = team;
    this.rng = new Rng(seed);
  }

  update(M: Match) {
    if (M.time < this.next) return;
    this.next = M.time + 0.25;
    for (const [k, v] of this.intel) if (M.time - v.t > 9 || !M.get(k)?.alive) this.intel.delete(k);
    if (M.mode === 'ignition') {
      this.listen(M);
      this.speak(M);
    }
    if (M.mode !== 'ignition' || M.phase !== 'live') return;
    if (!this.liveAt) this.liveAt = M.time;
    const el = M.time - this.liveAt,
      S = M.map.def.sites,
      near = (x: number, z: number, i: number, r: number) =>
        Math.hypot(x - (S[i]!.x0 + S[i]!.x1) / 2, z - (S[i]!.z0 + S[i]!.z1) / 2) < r;
    if (this.team === M.attack) {
      // A human carrying the Igniter leads: bots follow their site choice.
      const h = M.players.find((p) => p.team === this.team && p.alive && !p.brain && M.bomb.pid === p.id);
      if (h) {
        for (const i of [0, 1])
          if (near(h.m.x, h.m.z, i, 21)) {
            this.site = i;
            if (near(h.m.x, h.m.z, i, 14)) this.go = true;
          }
      }
      if (this.go) {
        if (!this.goAt) this.goAt = M.time;
        return;
      }
      const bots = M.players.filter((p) => p.team === this.team && p.alive && p.brain);
      const spots = M.map.def.spots.filter((s) => s.use === (this.site ? 'B_stage' : 'A_stage'));
      const ready = bots.filter((p) => spots.some((s) => Math.hypot(s.x - p.m.x, s.z - p.m.z) < 6)).length;
      const lost = M.players.filter((p) => p.team === this.team && !p.alive).length;
      if ((ready >= Math.ceil(bots.length * 0.6) && el > (this.style === 'rush' ? 3 : 9)) || el > this.tGo || lost >= 2)
        this.go = true;
    } else {
      const seen = [0, 0];
      for (const v of this.intel.values())
        if (M.time - v.t < 7) {
          if (v.x < -11.5 && v.z < 18) seen[0]!++;
          if (v.x > 11.5 && v.z < 18) seen[1]!++;
        }
      for (const i of [0, 1])
        if (seen[i]! >= 2 && seen[1 - i]! === 0 && M.time > this.rotateAt) {
          // Rotate one or two players, never everyone: a fake should cost something but not the round.
          this.rotateAt = M.time + 9;
          const other = [...this.post].filter(([id, s]) => s !== 'AB'[i] && M.get(id)?.alive);
          // Mid is closest, so mid goes first.
          other.sort((a, b) => (a[1] === 'M' ? 0 : 1) - (b[1] === 'M' ? 0 : 1));
          other.slice(0, Math.max(1, other.length - 1)).forEach(([id]) => this.post.set(id, 'AB'[i]!));
        }
      const here = (i: number) => M.players.filter((p) => p.team === this.team && p.alive && near(p.m.x, p.m.z, i, 17)).length;
      this.lost = -1;
      for (const i of [0, 1]) if (seen[i]! >= 2 && here(i) < 2 && seen[i]! > here(i)) this.lost = i;
    }
  }

  /** Callouts from people are orders for the bots on their team. */
  private listen(M: Match) {
    const o = M.orders[this.team];
    if (!o || o.t <= this.heard) return;
    this.heard = o.t;
    const S = M.map.def.sites,
      bots = M.players.filter((p) => p.team === this.team && p.alive && p.brain);
    let to = o.id === 2 ? 0 : o.id === 3 ? 1 : -1;
    if (o.id === 1) to = o.x < (S[0]!.x1 + S[1]!.x0) / 2 ? 0 : 1; // "need help here" means the site on this side
    if (this.team === M.attack) {
      if (to >= 0 && (o.id !== 1 || this.go)) {
        if (to !== this.site) {
          this.go = false;
          this.goAt = 0;
        }
        this.site = to;
        for (const [id, s] of this.post) if (s !== 'M' || o.id === 1) this.post.set(id, 'AB'[to]!);
        this.tGo = (this.liveAt ? M.time - this.liveAt : 0) + 14;
      }
      if (o.id === 4) {
        this.go = false;
        this.goAt = 0;
        this.tGo = (this.liveAt ? M.time - this.liveAt : 0) + 18;
      }
      if (o.id === 5) this.go = true;
    } else if (to >= 0 && M.phase !== 'end') {
      this.rotateAt = M.time + 9;
      bots.sort((a, b) => Math.hypot(a.m.x - o.x, a.m.z - o.z) - Math.hypot(b.m.x - o.x, b.m.z - o.z));
      bots.forEach((p, i) => {
        if (i < Math.max(1, bots.length - 1)) this.post.set(p.id, 'AB'[to]!);
      });
    } // one stays behind: a fake must not empty the map
  }
  /** Bots say their plan and what they see, but only when a person is on the team to hear it, and never in a stream. */
  private speak(M: Match) {
    if (M.time < this.quiet || !M.players.some((p) => p.team === this.team && !p.brain && p.connected)) return;
    const bot = M.players.find((p) => p.team === this.team && p.alive && p.brain);
    if (!bot) return;
    const say = (p: Player, id: number) => {
      M.emit({ t: 'say', pid: p.id, id, x: p.m.x, y: p.m.y + 1, z: p.m.z });
      this.quiet = M.time + 4.5;
    };
    if (M.phase === 'buy') {
      if (!this.told && this.team === M.attack && M.clock < M.rules.buy - 5) {
        this.told = true;
        say(bot, 2 + this.site);
      }
      return;
    }
    if (M.phase !== 'live' && M.phase !== 'planted') return;
    for (const [id, v] of this.intel) {
      const by = M.get(v.by);
      if (!by?.brain || !by.alive || by.team !== this.team || M.time - v.t > 0.5 || M.time - (this.called.get(id) ?? -99) < 14)
        continue;
      this.called.set(id, M.time);
      say(by, 0);
      return;
    }
  }

  plan(M: Match) {
    if (this.round === M.round) return;
    this.round = M.round;
    this.told = false;
    this.called.clear();
    this.intel.clear();
    this.go = false;
    this.liveAt = 0;
    this.taken.clear();
    this.deaths = [];
    this.rotateAt = 0;
    this.post.clear();
    this.awp = 0;
    this.goAt = 0;
    this.lost = -1;
    const r = this.rng;
    this.site = r.next() * (this.wins[0]! + this.wins[1]!) < this.wins[0]! ? 0 : 1;
    this.style = r.chance(0.25) ? 'rush' : r.chance(0.35) ? 'split' : 'default';
    this.tGo = this.style === 'rush' ? 9 : r.range(16, 38);
    const ids = r.shuffle(M.players.filter((p) => p.team === this.team).map((p) => p.id));
    this.order = [...ids].sort((a, b) => (a === M.bomb.pid ? 1 : 0) - (b === M.bomb.pid ? 1 : 0));
    if (this.team === M.attack) {
      const viaMid = ids.length < 4 || this.style === 'rush' ? 0 : this.style === 'split' ? 2 : 1;
      ids.forEach((id, i) => this.post.set(id, i >= ids.length - viaMid && M.bomb.pid !== id ? 'M' : 'AB'[this.site]!));
    } else {
      const pat = r.pick(['ABMAB', 'BAMBA', 'ABABM', 'ABMBA']);
      ids.forEach((id, i) => this.post.set(id, pat[i % 5]!));
    }
  }
}
const minds = new WeakMap<Match, [Mind, Mind]>();
function mindOf(M: Match, team: number): Mind {
  let m = minds.get(M);
  if (!m) {
    const s = M.rng.int(1e9);
    m = [new Mind(0, s), new Mind(1, s + 7)];
    minds.set(M, m);
  }
  return m[team]!;
}

interface Goal {
  kind: string;
  x: number;
  y: number;
  z: number;
  lx: number;
  lz: number;
  until: number;
  crouch: boolean;
  spot?: Spot;
}

export class Bot implements Brain {
  skill: Skill;
  rng: Rng;
  private mem = new Map<number, Mem>();
  private target = 0;
  private tSince = 0;
  private aimHead = false;
  private react = 0.3;
  private ey = 0;
  private ep = 0;
  private jy = 0;
  private jp = 0;
  private goal: Goal | null = null;
  private path: number[] = [];
  private pi = 0;
  private replan = 0;
  private pathGoal = '';
  private pathGate = -1;
  private burst = 0;
  private rest = 0;
  private trig = false;
  private strafe = 0;
  private strafeT = 0;
  private stuckT = 0;
  private lx = 0;
  private lz = 0;
  private stuckN = 0;
  private alert: { x: number; y: number; z: number; t: number } | null = null;
  private hurt = 0;
  private hp = 100;
  private nextDecide = 0;
  private util = 0;
  private look = 0;
  private bought = -1;
  private noFlash = 0;
  private seq = 0;
  private semi = 0;
  private still = 0;
  private yielded = -1;
  constructor(level: number, seed: number) {
    this.skill = SKILLS[clamp(level, 0, 3)]!;
    this.rng = new Rng(seed * 7919 + 13);
  }

  onRound(M: Match, p: Player) {
    this.mem.clear();
    this.target = 0;
    this.goal = null;
    this.path = [];
    this.alert = null;
    this.hp = 100;
    this.nextDecide = 0;
    this.util = 0;
    this.stuckN = 0;
    if (M.mode === 'ignition') {
      mindOf(M, p.team).plan(M);
      this.shop(M, p);
    } else {
      p.loadout.prim = this.rng.pick([W.TEMPER, W.TEMPER, W.TEMPER, W.SINTER, W.SINTER, W.INGOT, W.SLAG, W.AWL]);
    }
  }

  private shop(M: Match, p: Player) {
    if (this.bought === M.round) return;
    this.bought = M.round;
    const mind = mindOf(M, p.team),
      mates = M.players.filter((q) => q.team === p.team),
      avg = mates.reduce((s, q) => s + q.money, 0) / mates.length;
    const last = M.round === M.rules.half || M.score.some((s) => s >= M.rules.toWin - 1),
      r = this.rng;
    const full = avg > 3500 || last || p.money > 4300,
      half = avg > 2300;
    if (!p.c.prim) {
      if (full && p.money >= 5900 && mind.awp < 1 && r.chance(0.3)) {
        if (M.buy(p, 'awl')) mind.awp++;
      } else if (full) {
        if (p.money >= 3400) M.buy(p, r.chance(0.86) ? 'temper' : 'ingot');
        else M.buy(p, p.money >= 2000 ? 'sinter' : 'slag');
      } else if (half) M.buy(p, r.chance(0.7) ? 'sinter' : 'slag');
      else if (M.round % M.rules.half === 1 && r.chance(0.3)) M.buy(p, 'anvil');
    }
    if (!M.buy(p, 'plate2')) M.buy(p, 'plate1');
    if (r.chance(this.skill.util)) {
      M.buy(p, 'ab2');
      M.buy(p, 'ab1');
    }
  }

  onHeard(M: Match, p: Player, n: Noise) {
    const d = Math.hypot(n.x - p.m.x, n.z - p.m.z),
      m = this.mem.get(n.pid);
    if (m?.seen && M.time - m.t < 0.4) return;
    const e = n.r > 98 ? 0.2 : (0.5 + d * 0.09) * this.skill.ears; // sonar pings are exact; ears are not
    const x = n.x + this.rng.gauss() * e,
      z = n.z + this.rng.gauss() * e;
    if (n.kind === 'shot' && d > 42 && this.rng.chance(0.6)) return;
    this.mem.set(n.pid, {
      id: n.pid,
      x,
      y: n.y - (n.kind === 'step' ? 0 : 1.2),
      z,
      vx: 0,
      vz: 0,
      t: M.time,
      seen: false,
      since: 0,
      err: e,
    });
    if (d < 30) this.alert = { x, y: n.y, z, t: M.time };
    if (n.pid < 200) mindOf(M, p.team).intel.set(n.pid, { x, y: n.y, z, t: M.time, by: p.id });
  }

  private perceive(M: Match, p: Player) {
    const e = p.m.y + eyeHeight(p.m.crouch),
      mind = mindOf(M, p.team),
      fov = p.blind > 0.35 ? -1 : 0.62; // ~±52 degrees
    for (const q of M.players) {
      if (q.team === p.team || !q.alive || q.dummy) continue;
      const dx = q.m.x - p.m.x,
        dz = q.m.z - p.m.z,
        d = Math.hypot(dx, dz) || 0.01,
        face = (-Math.sin(p.yaw) * dx - Math.cos(p.yaw) * dz) / d;
      let vis = false;
      if (fov > 0 && (face > fov || d < 2.2) && d < 90) {
        const qe = q.m.y + eyeHeight(q.m.crouch);
        vis = M.sees(p.m.x, e, p.m.z, q.m.x, qe, q.m.z) || M.sees(p.m.x, e, p.m.z, q.m.x, q.m.y + 0.75, q.m.z);
      }
      const m = this.mem.get(q.id);
      if (vis) {
        const fresh = !m || !m.seen || M.time - m.t > 0.7;
        this.mem.set(q.id, {
          id: q.id,
          x: q.m.x,
          y: q.m.y,
          z: q.m.z,
          vx: q.m.vx,
          vz: q.m.vz,
          t: M.time,
          seen: true,
          since: fresh ? M.time : m!.since,
          err: 0,
        });
        mind.intel.set(q.id, { x: q.m.x, y: q.m.y, z: q.m.z, t: M.time, by: p.id });
      }
    }
    for (const [k, m] of this.mem) if (M.time - m.t > 6 || (k < 200 && !M.get(k)?.alive)) this.mem.delete(k);
  }

  private pickTarget(M: Match, p: Player) {
    let best = 0,
      bs = 1e9;
    for (const m of this.mem.values())
      if (m.seen && M.time - m.t < 0.13) {
        const d = Math.hypot(m.x - p.m.x, m.z - p.m.z),
          a = Math.abs(wrapAngle(yawTo(p.m.x, p.m.z, m.x, m.z) - p.yaw));
        const s = d + a * 9 - (m.id === this.target ? 8 : 0);
        if (s < bs) {
          bs = s;
          best = m.id;
        }
      }
    if (best && best !== this.target) {
      const k = this.skill,
        m = this.mem.get(best)!,
        d = Math.hypot(m.x - p.m.x, m.z - p.m.z),
        off = Math.abs(wrapAngle(yawTo(p.m.x, p.m.z, m.x, m.z) - p.yaw));
      this.tSince = M.time;
      this.aimHead = this.rng.chance(k.head);
      // Reacting is slower for targets at the edge of view and far away, faster when already expecting someone there.
      const ready = this.alert && M.time - this.alert.t < 3 && Math.hypot(this.alert.x - m.x, this.alert.z - m.z) < 5 ? 0.78 : 1;
      const held = this.still > 0.8 && off < 0.3 ? 0.68 : 1; // already aiming there and standing still: the reason to hold an angle
      this.react = this.rng.range(k.react[0], k.react[1]) * (1 + off * 0.35 + d * 0.006) * ready * held;
      const e = k.err * DEG * (0.5 + off * 1.1) * (held < 1 ? 0.55 : 1),
        a = this.rng.range(0, 6.28);
      this.ey = Math.cos(a) * e;
      this.ep = Math.sin(a) * e * 0.6;
      this.burst = 0;
      this.rest = 0;
    }
    if (!best && this.target && M.time - (this.mem.get(this.target)?.t ?? 0) > 0.5) this.target = 0;
    if (best) this.target = best;
  }

  // ---- Strategy -------------------------------------------------------------------------------
  private spots(M: Match, use: string) {
    return M.map.def.spots.filter((s) => s.use === use);
  }
  private setGoal(
    kind: string,
    x: number,
    y: number,
    z: number,
    lx: number,
    lz: number,
    until = 1e9,
    crouch = false,
    spot?: Spot,
  ) {
    this.goal = { kind, x, y, z, lx, lz, until, crouch, spot };
  }
  private toSpot(
    M: Match,
    p: Player,
    kind: string,
    use: string,
    filter: (s: Spot) => boolean = () => true,
    until = 1e9,
  ): boolean {
    const mind = mindOf(M, p.team),
      all = this.spots(M, use).filter(filter);
    if (!all.length) return false;
    const free = all.filter((s) => {
      const o = mind.taken.get(s);
      return !o || o === p.id || !M.get(o)?.alive;
    });
    let pool = free.length ? free : all;
    if (use.endsWith('_hold') && p.team !== M.attack) {
      // hold at a distance that suits the gun
      const w = p.c.prim || p.c.side,
        far = w === W.AWL ? 1 : w === W.TEMPER || w === W.INGOT ? 0 : -1,
        L = (q: Spot) => Math.hypot(q.lx - q.x, q.lz - q.z);
      const fit = pool.filter((q) => (far > 0 ? L(q) > 17 : far < 0 ? L(q) < 14.5 : true));
      if (fit.length) pool = fit;
    }
    const s = this.rng.pick(pool);
    for (const [k, v] of mind.taken) if (v === p.id) mind.taken.delete(k);
    mind.taken.set(s, p.id);
    this.setGoal(kind, s.x, s.y ?? 0, s.z, s.lx, s.lz, until, s.crouch, s);
    return true;
  }

  private decide(M: Match, p: Player) {
    const mind = mindOf(M, p.team),
      b = M.bomb,
      g = this.goal,
      t = M.time,
      atk = p.team === M.attack,
      L = 'AB'[mind.site]!;
    const arrived = g && Math.hypot(g.x - p.m.x, g.z - p.m.z) < 0.9;
    if (M.mode === 'tdm') {
      if (!g || t > g.until || (arrived && g.until > 1e8)) {
        const hot = [...mind.intel.values()].filter((i) => t - i.t < 6);
        if (hot.length && this.rng.chance(0.55)) {
          const h = this.rng.pick(hot);
          this.setGoal('hunt', h.x, h.y, h.z, h.x, h.z, t + 7);
        } else
          this.toSpot(
            M,
            p,
            'roam',
            this.rng.chance(0.75) ? 'roam' : this.rng.pick(['A_hold', 'B_hold', 'M_hold']),
            undefined,
            t + 14,
          );
      } else if (arrived && g.until > t + 2.5) g.until = t + this.rng.range(0.6, 2.4);
      return;
    }
    if (M.phase === 'buy') {
      if (!g || g.kind !== 'setup') {
        const post = mind.post.get(p.id) ?? 'A';
        if (atk) this.toSpot(M, p, 'setup', post === 'M' ? 'M_stage' : `${L}_stage`, (s) => s.z > 17.8);
        else this.toSpot(M, p, 'setup', `${post}_hold`, (s) => s.z < 4);
      }
      return;
    }
    if (M.phase !== 'live' && M.phase !== 'planted') return;
    if (atk) {
      if (M.phase === 'planted') {
        if (!g || g.kind !== 'post') this.toSpot(M, p, 'post', `${'AB'[b.site]}_post`);
        return;
      }
      if (b.state === 2) {
        // someone has to pick it up
        const near = M.players
          .filter((q) => q.team === p.team && q.alive)
          .sort((x, y) => Math.hypot(x.m.x - b.x, x.m.z - b.z) - Math.hypot(y.m.x - b.x, y.m.z - b.z));
        if (near[0] === p || (near[0] && !near[0].brain && near[1] === p)) {
          if (g?.kind !== 'fetch') this.setGoal('fetch', b.x, b.y, b.z, b.x, b.z - 4);
          return;
        }
      }
      if (b.pid === p.id && ((mind.go && t > mind.goAt + 1.5) || M.clock < 28)) {
        if (!g || g.kind !== 'plant') this.toSpot(M, p, 'plant', `${L}_plant`);
        return;
      }
      // Entry order: two in front, support behind them, the carrier last. Not five bodies through one door.
      const rank = mind.order.filter((id) => M.get(id)?.alive && mind.post.get(id) === mind.post.get(p.id)).indexOf(p.id),
        wait = Math.max(0, rank - 1) * (mind.style === 'rush' ? 0.5 : 1.15);
      if (!mind.go || t < mind.goAt + wait) {
        if (!g || g.kind !== 'stage') this.toSpot(M, p, 'stage', mind.post.get(p.id) === 'M' ? 'M_stage' : `${L}_stage`);
        return;
      }
      if (!g || !['clear', 'cover'].includes(g.kind)) this.toSpot(M, p, 'clear', `${L}_hold`, (s) => (s.y ?? 0) < 1.5);
      else if (g.kind === 'clear' && arrived && t > g.until - 1e9 + 1e9)
        this.toSpot(M, p, 'cover', `${L}_hold`, (s) => (s.y ?? 0) < 1.5);
      return;
    }
    // Defence
    if (M.phase === 'planted') {
      const left = M.clock,
        foes = M.teamAlive(M.attack),
        mine = M.players.filter((q) => q.team === p.team && q.alive && q.brain);
      const dist = Math.hypot(p.m.x - b.x, p.m.z - b.z);
      if (g?.kind !== 'defuse' && g?.kind !== 'retake' && g?.kind !== 'guard') {
        this.toSpot(M, p, 'retake', `${'AB'[b.site]}_retake`, undefined, t + clamp(left - 19, 0.5, 9));
        return;
      }
      const lead = [...mine].sort((x, y) => Math.hypot(x.m.x - b.x, x.m.z - b.z) - Math.hypot(y.m.x - b.x, y.m.z - b.z))[0];
      const go =
        foes === 0 ||
        t > g.until ||
        (arrived && mine.filter((q) => Math.hypot(q.m.x - b.x, q.m.z - b.z) < 20).length >= Math.min(2, mine.length)) ||
        left < 16;
      if (go && lead === p && g.kind !== 'defuse') this.setGoal('defuse', b.x, b.y, b.z, b.x, b.z + 5);
      else if (go && lead !== p && g.kind !== 'guard') {
        const a = this.rng.range(0, 6.28);
        this.setGoal('guard', b.x + Math.cos(a) * 4, b.y, b.z + Math.sin(a) * 4, b.x + Math.cos(a) * 14, b.z + Math.sin(a) * 14);
      }
      if (g.kind === 'defuse' && lead !== p && dist > 3) this.goal = null;
      return;
    }
    const post = mind.post.get(p.id) ?? 'A';
    // Outnumbered and alone: give ground, stay alive and wait for help instead of dying on the site.
    const foesNear = [...mind.intel.values()].filter((v) => t - v.t < 3 && Math.hypot(v.x - p.m.x, v.z - p.m.z) < 26).length;
    const pals = M.players.filter(
      (q) => q !== p && q.team === p.team && q.alive && Math.hypot(q.m.x - p.m.x, q.m.z - p.m.z) < 15,
    ).length;
    if (
      post !== 'M' &&
      this.yielded !== M.round &&
      ((foesNear >= 2 && pals === 0) || (p.hp < 45 && foesNear > 0)) &&
      this.rng.chance(0.25 + this.skill.util * 0.6)
    ) {
      this.yielded = M.round;
      this.toSpot(M, p, 'yield', `${post}_retake`, undefined, t + this.rng.range(5, 9));
      return;
    }
    if (g?.kind === 'yield' && t < g.until && pals < 2) return;
    // The site is overrun: gather outside it instead of arriving one at a time.
    if (post === 'AB'[mind.lost] && !foesNear) {
      if (g?.kind !== 'gather') this.toSpot(M, p, 'gather', `${post}_retake`, undefined, t + 8);
      return;
    }
    if (g?.kind === 'gather' && t < g.until && pals < 1) return;
    if (!g || !g.spot?.use.startsWith(post) || g.kind === 'gather' || (g.kind === 'hunt' && t > g.until))
      this.toSpot(M, p, 'hold', `${post}_hold`, undefined, t + this.rng.range(14, 40));
    else if (t > g.until && g.kind !== 'hunt') this.toSpot(M, p, 'hold', `${post}_hold`, undefined, t + this.rng.range(14, 40)); // do not sit in one place all round
  }

  // ---- Movement -------------------------------------------------------------------------------
  private route(
    M: Match,
    p: Player,
    x: number,
    y: number,
    z: number,
  ): { x: number; z: number; d: number; jump: boolean; far: number; ax: number; az: number } | null {
    const nav: Nav = M.map.nav,
      key = `${x.toFixed(1)},${z.toFixed(1)},${y.toFixed(0)}`;
    if (key !== this.pathGoal || this.pathGate !== M.gate || M.time > this.replan) {
      if (pathBudget.get(M) === M.tick && key === this.pathGoal && this.path.length) {
        /* another bot is planning this tick; keep the old path */
      } else {
        pathBudget.set(M, M.tick);
        const mind = mindOf(M, p.team),
          a = nav.near(p.m.x, p.m.y, p.m.z, 6),
          g = nav.near(x, y, z, 8);
        const dz = mind.deaths.filter((q) => M.time - q.t < 14);
        const raw = nav.path(
          a,
          g,
          M.sealedMask,
          dz.length
            ? (px, pz) => {
                let c = 0;
                for (const q of dz) {
                  const d = Math.hypot(px - q.x, pz - q.z);
                  if (d < 4) c += (4 - d) * 0.5;
                }
                return c;
              }
            : undefined,
        );
        this.path = raw && raw.length > 1 ? nav.smooth(raw) : (raw ?? []);
        this.pi = Math.min(1, this.path.length - 1);
        this.pathGoal = key;
        this.pathGate = M.gate;
        this.replan = M.time + this.rng.range(3.5, 6);
        if (!this.path.length) return null;
      }
    }
    if (!this.path.length) return null;
    let i = this.pi;
    while (i < this.path.length - 1) {
      const n = this.path[i]!,
        d = Math.hypot(nav.px[n]! - p.m.x, nav.pz[n]! - p.m.z);
      if (d < 0.45 && Math.abs(nav.py[n]! - p.m.y) < 0.7) i++;
      else break;
    }
    this.pi = i;
    const n = this.path[i]!,
      last = i === this.path.length - 1,
      wx = last ? x : nav.px[n]!,
      wz = last ? z : nav.pz[n]!;
    let far = Math.hypot(wx - p.m.x, wz - p.m.z);
    for (let k = i; k < this.path.length - 1; k++)
      far += Math.hypot(nav.px[this.path[k + 1]!]! - nav.px[this.path[k]!]!, nav.pz[this.path[k + 1]!]! - nav.pz[this.path[k]!]!);
    // Look a few metres down the path, at head height: that is where people appear.
    let ax = wx,
      az = wz,
      acc = Math.hypot(wx - p.m.x, wz - p.m.z);
    for (let k = i; k < this.path.length - 1 && acc < 7; k++) {
      const q = this.path[k + 1]!;
      acc += Math.hypot(nav.px[q]! - ax, nav.pz[q]! - az);
      ax = nav.px[q]!;
      az = nav.pz[q]!;
    }
    const jump = nav.py[n]! - p.m.y > 0.47 && Math.hypot(wx - p.m.x, wz - p.m.z) < 1.1;
    return { x: wx, z: wz, d: Math.hypot(wx - p.m.x, wz - p.m.z), jump, far, ax, az };
  }
  private walk(p: Player, x: number, z: number): number {
    const a = wrapAngle(yawTo(p.m.x, p.m.z, x, z) - p.yaw),
      o = Math.round(a / (Math.PI / 4));
    return [B.FWD, B.FWD | B.LEFT, B.LEFT, B.BACK | B.LEFT, B.BACK, B.BACK | B.RIGHT, B.RIGHT, B.FWD | B.RIGHT][(o + 8) % 8]!;
  }

  // ---- One tick of input ----------------------------------------------------------------------
  think(M: Match, p: Player): Cmd {
    const cmd: Cmd = { seq: ++this.seq, buttons: 0, yaw: p.yaw, pitch: p.pitch, slot: 0, view: 1e9 };
    const mind = mindOf(M, p.team),
      k = this.skill,
      t = M.time,
      c = p.c;
    if (!p.alive) {
      if (this.hp > 0) {
        mind.deaths.push({ x: p.m.x, z: p.m.z, t });
        this.hp = 0;
      }
      return cmd;
    }
    if (this.hp <= 0) this.hp = 100;
    mind.update(M);
    if ((M.tick + p.id) % 4 === 0) {
      this.perceive(M, p);
      this.pickTarget(M, p);
    }
    if (t > this.nextDecide) {
      this.nextDecide = t + 0.22 + this.rng.next() * 0.1;
      this.decide(M, p);
    }
    if (p.hp < this.hp) {
      // hurt: turn towards roughly where it came from
      this.hurt = t;
      if (!this.target) {
        let bd = 1e9;
        for (const q of M.players)
          if (q.team !== p.team && q.alive && q.dealt.has(p.id)) {
            const d = Math.hypot(q.m.x - p.m.x, q.m.z - p.m.z);
            if (d < bd) {
              bd = d;
              const e = 1 + d * 0.12;
              this.alert = { x: q.m.x + this.rng.gauss() * e, y: q.m.y + 1.5, z: q.m.z + this.rng.gauss() * e, t };
            }
          }
      }
    }
    this.hp = p.hp;
    this.still = Math.hypot(p.m.vx, p.m.vz) < 0.4 ? this.still + DT : 0;

    const w = weaponOf(c),
      eye = p.m.y + eyeHeight(p.m.crouch),
      tm = this.target ? this.mem.get(this.target) : undefined,
      q = tm ? M.get(tm.id) : undefined;
    let btn = 0,
      wantYaw = p.yaw,
      wantPit = 0,
      gain = k.gain * 0.55,
      fight = false;

    if (tm && q?.alive) {
      fight = true;
      const live = tm.seen && t - tm.t < 0.13,
        lead = live ? 0 : Math.min(0.25, t - tm.t);
      // Between perception ticks extrapolate from the last look, as a person tracking motion does.
      const px = live ? q.m.x : tm.x + tm.vx * lead,
        pz = live ? q.m.z : tm.z + tm.vz * lead,
        d = Math.hypot(px - p.m.x, pz - p.m.z);
      const head = this.aimHead && w.mode !== 'pump' && d < 45,
        ty = (live ? q.m.y : tm.y) + (head ? eyeHeight(q.m.crouch) + 0.01 : eyeHeight(q.m.crouch) - 0.36);
      const on = t - this.tSince;
      this.ey *= Math.exp(-k.settle * DT);
      this.ep *= Math.exp(-k.settle * DT);
      const lateral = Math.hypot(tm.vx, tm.vz) / Math.max(4, d);
      this.jy += (-this.jy * 3 + this.rng.gauss() * 4.2) * DT * 2.2;
      this.jp += (-this.jp * 3 + this.rng.gauss() * 4.2) * DT * 2.2;
      const wob = k.jitter * DEG * (0.7 + lateral * 3.2);
      wantYaw = yawTo(p.m.x, p.m.z, px, pz) + this.ey + this.jy * wob * 2.4 - c.py * k.comp;
      wantPit = pitchTo(p.m.x, eye, p.m.z, px, ty, pz) + this.ep + this.jp * wob * 1.7 - c.px * k.comp;
      gain = k.gain;
      const reacted = on > this.react;
      if (reacted) {
        const off = Math.hypot(
          wrapAngle(yawTo(p.m.x, p.m.z, px, pz) - p.yaw - c.py * 1),
          pitchTo(p.m.x, eye, p.m.z, px, ty, pz) - p.pitch - c.px,
        );
        const size = Math.atan2(head ? 0.17 : 0.3, d) * (w.mode === 'pump' ? 2.2 : w.mode === 'bolt' ? 1.2 : k.loose) + 0.004,
          still = Math.hypot(p.m.vx, p.m.vz) < 1.5;
        const runGun = w.id === W.SINTER || w.id === W.SLAG || d < 5.5;
        if (this.rest > 0) this.rest -= DT;
        let shoot = live && off < size && this.rest <= 0 && (still || runGun) && M.phase !== 'buy' && p.blind < 0.6;
        if (w.mode === 'bolt') {
          if (c.reload <= 0 && c.equip <= 0) btn |= B.ADS;
          shoot = shoot && (c.ads > 0.97 || d < 5);
        } else if (d > 17 && w.mode === 'auto' && w.id !== W.SINTER) btn |= B.ADS;
        if (shoot && w.mode === 'semi') {
          this.semi -= DT;
          if (this.semi > 0 || this.trig) shoot = false;
          else this.semi = this.rng.range(0.17, 0.3) + d * 0.004;
        }
        if (w.mode === 'melee') shoot = d < 1.8;
        if (shoot) {
          btn |= B.FIRE;
        }
        if (c.since < DT * 1.5) {
          this.burst++;
          const max = d < 9 ? 14 : d < 18 ? 7 : d < 28 ? 4 : 2;
          if (w.mode === 'auto' && this.burst >= max + this.rng.int(3)) {
            this.burst = 0;
            this.rest = this.rng.range(0.16, 0.3) + d * 0.004;
            if (this.rng.chance(k.peek)) {
              this.strafe = this.rng.chance(0.5) ? 1 : -1;
              this.strafeT = this.rest * 0.75;
            }
          }
        }
        this.strafeT -= DT;
        if (w.mode === 'melee' || (w.mode === 'pump' && d > 6)) btn |= this.walk(p, px, pz) | (d > 9 && !shoot ? B.SPRINT : 0);
        else if (runGun && d < 11) {
          if (this.strafeT <= 0) {
            this.strafe = -this.strafe || 1;
            this.strafeT = this.rng.range(0.28, 0.6);
          }
          btn |= this.strafe > 0 ? B.RIGHT : B.LEFT;
        } else if (this.strafeT > 0 && this.rest > 0) btn |= this.strafe > 0 ? B.RIGHT : B.LEFT;
        else if (d > 10 && d < 30 && k.head > 0.2 && this.burst > 2 && p.id % 3 === 0) btn |= B.CROUCH;
      }
      // Empty in a fight: the sidearm is faster than a reload.
      if (c.slot === 1 && ammoOf(c) === 0 && c.a2 > 0 && d < 22 && c.equip <= 0) cmd.slot = 2;
    } else {
      this.trig = false;
      this.burst = 0;
      if (c.slot !== 1 && c.prim && c.a1 + c.r1 > 0 && t - this.hurt > 1.5) cmd.slot = 1;
      const g = this.goal,
        quiet = t - this.hurt > 1.2;
      if (c.reload <= 0 && quiet && w.mag && ammoOf(c) < w.mag * 0.55 && reserveOf(c) > 0) btn |= B.RELOAD;
      if (g) {
        const r = this.route(M, p, g.x, g.y, g.z),
          here = Math.hypot(g.x - p.m.x, g.z - p.m.z) < (g.kind === 'defuse' ? 1.1 : 0.55) && Math.abs(p.m.y - g.y) < 1.4;
        const recent = [...this.mem.values()].filter((m) => t - m.t < 3.2).sort((a, b2) => b2.t - a.t)[0];
        if (r && !here) {
          btn |= this.walk(p, r.x, r.z);
          if (r.jump && p.m.ground) btn |= B.JUMP;
          const calm = !recent && !(this.alert && t - this.alert.t < 4);
          wantYaw = yawTo(p.m.x, p.m.z, r.ax, r.az);
          wantPit = -0.02;
          const la = recent ?? (this.alert && t - this.alert.t < 2.6 ? this.alert : null);
          if (la && Math.hypot(la.x - p.m.x, la.z - p.m.z) > 1.5 && g.kind !== 'fetch') {
            const ya = yawTo(p.m.x, p.m.z, la.x, la.z);
            wantYaw = ya;
            wantPit = pitchTo(p.m.x, eye, p.m.z, la.x, la === this.alert ? la.y : la.y + 1.5, la.z) * 0.8;
          }
          const choke = p.team === M.attack && mind.go && g.kind !== 'fetch' && p.m.z > 1 && p.m.z < 15; // walk through the door ready to shoot
          if (calm && !choke && r.far > 9 && Math.abs(wrapAngle(wantYaw - p.yaw)) < 0.5 && M.phase !== 'buy') btn |= B.SPRINT;
          // Stuck handling: hop, then sidestep, then replan.
          this.stuckT += DT;
          if (this.stuckT > 0.55) {
            const mv = Math.hypot(p.m.x - this.lx, p.m.z - this.lz);
            this.lx = p.m.x;
            this.lz = p.m.z;
            this.stuckT = 0;
            if (mv < 0.35) {
              this.stuckN++;
              this.replan = 0;
              if (this.stuckN % 3 === 1) btn |= B.JUMP;
            } else this.stuckN = 0;
          }
          if (this.stuckN > 1)
            btn = (btn & ~15) | (this.stuckN % 4 < 2 ? B.LEFT : B.RIGHT) | (this.stuckN % 5 === 0 ? B.BACK : 0);
        } else {
          // Holding: watch the angle, scan a little, respect fresh information.
          this.look += DT * 0.55;
          const la = recent && Math.hypot(recent.x - p.m.x, recent.z - p.m.z) > 1.5 ? recent : null;
          wantYaw = la ? yawTo(p.m.x, p.m.z, la.x, la.z) : yawTo(p.m.x, p.m.z, g.lx, g.lz) + Math.sin(this.look + p.id) * 0.2;
          wantPit = -0.02;
          if (g.crouch || (g.kind === 'hold' && p.id % 4 === 0)) btn |= B.CROUCH;
          if (g.kind === 'plant' && M.bomb.pid === p.id && M.phase === 'live') btn |= B.USE;
          if (g.kind === 'defuse') btn |= B.USE;
          if (g.kind === 'post' && M.phase === 'planted' && M.bomb.by >= 0) {
            wantYaw = yawTo(p.m.x, p.m.z, M.bomb.x, M.bomb.z);
            if (!M.sees(p.m.x, eye, p.m.z, M.bomb.x, M.bomb.y + 0.8, M.bomb.z))
              this.setGoal('hunt', M.bomb.x, M.bomb.y, M.bomb.z, M.bomb.x, M.bomb.z, t + 6);
          }
          if (w.mode === 'bolt' && (g.kind === 'hold' || g.kind === 'post')) btn |= B.ADS;
        }
        if (p.use && (g.kind === 'plant' || g.kind === 'defuse')) btn = B.USE;
      } else {
        const ny = this.alert && t - this.alert.t < 3 ? yawTo(p.m.x, p.m.z, this.alert.x, this.alert.z) : p.yaw;
        wantYaw = ny;
      }
      this.abilities(
        M,
        p,
        mind,
        (b2) => {
          btn |= b2;
        },
        (y, pi) => {
          wantYaw = y;
          wantPit = pi;
          gain = k.gain;
        },
      );
    }

    // See a live flare coming: turn away if quick enough.
    if (this.noFlash < t)
      for (const e of M.ents)
        if (
          e.kind === 'flare' &&
          e.t > 0.45 &&
          e.t < 0.6 &&
          this.rng.chance(0.02 + k.util * 0.1) &&
          Math.hypot(e.x - p.m.x, e.z - p.m.z) < 25
        ) {
          this.noFlash = t + 0.7;
          this.look = yawTo(p.m.x, p.m.z, e.x, e.z) + Math.PI;
        }
    if (this.noFlash > t && !fight) {
      wantYaw = this.look;
      gain = k.gain;
    }
    if (p.blind > 0.5) {
      wantYaw = p.yaw + Math.sin(t * 5 + p.id) * 0.3;
      btn = (btn & ~(B.FIRE | B.SPRINT)) | B.BACK;
      if (fight && k.util > 0.6 && this.rng.chance(0.5)) btn |= B.FIRE;
    }

    // Mouse arm: proportional pull with a speed limit gives natural flicks that slow near the target.
    const sp = k.speed * DT * (fight ? 1 : 0.6),
      dy = wrapAngle(wantYaw - p.yaw),
      dp = clamp(wantPit, -1.3, 1.3) - p.pitch;
    cmd.yaw = p.yaw + clamp(dy * Math.min(1, gain * DT), -sp, sp);
    cmd.pitch = p.pitch + clamp(dp * Math.min(1, gain * DT), -sp, sp);
    cmd.buttons = btn;
    this.trig = (btn & B.FIRE) !== 0;
    return cmd;
  }

  private abilities(M: Match, p: Player, mind: Mind, press: (b: number) => void, aim: (y: number, p: number) => void) {
    if (M.time < this.util || p.k.cast > 0 || M.phase === 'buy' || M.phase === 'over' || M.phase === 'end') return;
    const ag = AGENTS[p.agent]!,
      atk = p.team === M.attack && M.mode === 'ignition',
      g = this.goal;
    const lob = (x: number, y: number, z: number, v: number) => {
      // low ballistic arc
      const d = Math.hypot(x - p.m.x, z - p.m.z),
        h = y - (p.m.y + 1.6),
        gr = 15,
        s = v * v * v * v - gr * (gr * d * d + 2 * h * v * v);
      if (s < 0 || d < 3) return null;
      return Math.atan2(v * v - Math.sqrt(s), gr * d) - 0.1;
    };
    const use = (i: 0 | 1, x: number, y: number, z: number, v: number) => {
      const pit = lob(x, y, z, v);
      if (pit === null) {
        this.util = M.time + 1;
        return;
      }
      const yw = yawTo(p.m.x, p.m.z, x, z);
      aim(yw, pit);
      if (Math.abs(wrapAngle(yw - p.yaw)) < 0.06 && Math.abs(pit - p.pitch) < 0.06) {
        press(i ? B.AB2 : B.AB1);
        this.util = M.time + this.rng.range(5, 10);
      }
    };
    const has = (i: 0 | 1) => (i ? p.k.c2 : p.k.c1) > 0,
      S = M.map.def.sites[atk ? mind.site : 0]!;
    if (!this.rng.chance(0.25 + this.skill.util * 0.7)) {
      this.util = M.time + 0.8;
      return;
    }
    const cx = (S.x0 + S.x1) / 2,
      cz = (S.z0 + S.z1) / 2,
      dS = Math.hypot(cx - p.m.x, cz - p.m.z);
    const heard = [...mind.intel.values()].filter((i) => M.time - i.t < 2.5 && Math.hypot(i.x - p.m.x, i.z - p.m.z) < 24)[0];
    if (ag.key === 'halden') {
      if (atk && mind.go && has(0) && dS < 27 && dS > 9 && M.phase === 'live') {
        const s = this.rng.pick(
          mind.site
            ? [
                [18.8, -10],
                [32.6, -11],
                [22, -16.5],
              ]
            : [
                [-32.8, -7],
                [-24, -13.6],
                [-19.5, -12],
              ],
        );
        use(0, s[0]!, 0.4, s[1]!, 17);
      } else if (!atk && has(0) && heard) use(0, heard.x, 0.4, heard.z, 17);
      else if (
        has(1) &&
        g &&
        (g.kind === 'hold' || g.kind === 'post') &&
        Math.hypot(g.x - p.m.x, g.z - p.m.z) < 0.8 &&
        this.rng.chance(0.4)
      ) {
        press(B.AB2);
        this.util = M.time + 20;
      } else this.util = M.time + 0.7;
    } else if (ag.key === 'okoro') {
      if (has(1) && ((atk && mind.go && dS < 24 && dS > 7 && M.phase === 'live') || (heard && this.rng.chance(0.5)))) {
        const x = heard?.x ?? cx,
          z = heard?.z ?? cz;
        use(1, x, 1.6, z, 15.5);
      } else this.util = M.time + 0.6;
    } else {
      if (has(0) && ((atk && mind.go && dS < 26) || heard)) use(0, heard?.x ?? cx, 1.4, heard?.z ?? cz, 26);
      else if (has(1) && atk && !mind.go && this.rng.chance(0.3)) {
        const o = M.map.def.sites[1 - mind.site]!;
        use(1, clamp((o.x0 + o.x1) / 2, p.m.x - 13, p.m.x + 13), 0.2, p.m.z - 6, 15.5);
      } else this.util = M.time + 0.9;
    }
  }
}
const pathBudget = new WeakMap<Match, number>();
export const BOT_NAMES = [
  'Anchor',
  'Bellows',
  'Cinder',
  'Dross',
  'Ember',
  'Flux',
  'Gauge',
  'Hammer',
  'Iris',
  'Jig',
  'Kiln',
  'Lathe',
  'Mandrel',
  'Nitride',
  'Ore',
  'Pike',
  'Quarry',
  'Rasp',
  'Swage',
  'Tongs',
];
export const priceOf = (id: number) => WEAPONS[id]?.price ?? 0;
