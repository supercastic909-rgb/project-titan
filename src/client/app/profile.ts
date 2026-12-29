// Local progression: XP, levels, mastery, achievements, daily challenges and weapon finishes. Finishes are looks only.
// It lives in this browser. A public release needs accounts and server-side records, because anything stored here can be edited.
import { store, merge } from './settings.ts';
import { WEAPONS } from '../../shared/weapons.ts';

export interface Totals {
  matches: number;
  wins: number;
  rounds: number;
  roundWins: number;
  kills: number;
  deaths: number;
  assists: number;
  heads: number;
  shots: number;
  hits: number;
  damage: number;
  plants: number;
  defuses: number;
  seconds: number;
}
export const zero = (): Totals => ({
  matches: 0,
  wins: 0,
  rounds: 0,
  roundWins: 0,
  kills: 0,
  deaths: 0,
  assists: 0,
  heads: 0,
  shots: 0,
  hits: 0,
  damage: 0,
  plants: 0,
  defuses: 0,
  seconds: 0,
});
export interface MatchLine {
  mode: string;
  won: boolean;
  draw: boolean;
  mine: number;
  theirs: number;
  k: number;
  d: number;
  a: number;
  xp: number;
  at: number;
  online: boolean;
}
export interface ProfileData {
  xp: number;
  t: Totals;
  guns: Record<string, { kills: number; heads: number }>;
  agents: number[];
  done: Record<string, number>;
  day: string;
  daily: { id: string; n: number; paid: boolean }[];
  finish: string;
  history: MatchLine[];
}
const fresh = (): ProfileData => ({
  xp: 0,
  t: zero(),
  guns: {},
  agents: [0, 0, 0],
  done: {},
  day: '',
  daily: [],
  finish: 'bone',
  history: [],
});

/** What one match produced. Filled in by the game from server events. */
export interface Tally extends Totals {
  guns: Record<string, { kills: number; heads: number }>;
  bestRound: number;
  wall: number;
  clutch: number;
  flawless: boolean;
  lateDefuse: boolean;
  blade: number;
  flawlessRounds: number;
}
export const newTally = (): Tally => ({
  ...zero(),
  guns: {},
  bestRound: 0,
  wall: 0,
  clutch: 0,
  flawless: false,
  lateDefuse: false,
  blade: 0,
  flawlessRounds: 0,
});

export const FINISHES: { id: string; name: string; level: number; rgb: [number, number, number] }[] = [
  { id: 'bone', name: 'Bone enamel', level: 1, rgb: [0.91, 0.88, 0.81] },
  { id: 'verdigris', name: 'Verdigris', level: 3, rgb: [0.24, 0.56, 0.5] },
  { id: 'oxide', name: 'Oxide', level: 5, rgb: [0.6, 0.22, 0.15] },
  { id: 'hazard', name: 'Hazard', level: 8, rgb: [0.9, 0.66, 0.16] },
  { id: 'cobalt', name: 'Cobalt', level: 11, rgb: [0.2, 0.33, 0.62] },
  { id: 'graphite', name: 'Graphite', level: 15, rgb: [0.16, 0.17, 0.18] },
  { id: 'bronze', name: 'Cast bronze', level: 20, rgb: [0.66, 0.47, 0.24] },
];
export const ACHIEVEMENTS: {
  id: string;
  name: string;
  text: string;
  xp: number;
  test: (t: Tally, p: ProfileData, won: boolean) => boolean;
}[] = [
  { id: 'first', name: 'First pour', text: 'Finish a match.', xp: 200, test: () => true },
  { id: 'win', name: 'Launched', text: 'Win a match.', xp: 200, test: (_t, _p, w) => w },
  { id: 'ace', name: 'Whole crew', text: 'Get five kills in one round.', xp: 500, test: (t) => t.bestRound >= 5 },
  { id: 'triple', name: 'Hot streak', text: 'Get three kills in one round.', xp: 150, test: (t) => t.bestRound >= 3 },
  {
    id: 'clutch',
    name: 'Last one standing',
    text: 'Win a round as the last of your team alive.',
    xp: 300,
    test: (t) => t.clutch > 0,
  },
  { id: 'wall', name: 'Soft wall', text: 'Kill someone through a wall.', xp: 200, test: (t) => t.wall > 0 },
  { id: 'heads', name: 'Precision work', text: 'Land ten headshot kills in one match.', xp: 300, test: (t) => t.heads >= 10 },
  { id: 'late', name: 'Cold hands', text: 'Defuse with under five seconds left.', xp: 300, test: (t) => t.lateDefuse },
  { id: 'clean', name: 'No scrap', text: 'Win a match without losing a round.', xp: 500, test: (t) => t.flawless },
  { id: 'blade', name: 'Hand tool', text: 'Get a kill with the TINE.', xp: 150, test: (t) => t.blade > 0 },
  { id: 'k100', name: 'Journeyman', text: 'Reach 100 kills.', xp: 400, test: (_t, p) => p.t.kills >= 100 },
  { id: 'k500', name: 'Foreman', text: 'Reach 500 kills.', xp: 1000, test: (_t, p) => p.t.kills >= 500 },
  {
    id: 'arsenal',
    name: 'Full rack',
    text: 'Get a kill with every weapon.',
    xp: 600,
    test: (_t, p) => WEAPONS.every((w) => !w || (p.guns[w.key]?.kills ?? 0) > 0),
  },
  {
    id: 'crew',
    name: 'Know the crew',
    text: 'Finish a match with every agent.',
    xp: 300,
    test: (_t, p) => p.agents.every((n) => n > 0),
  },
];
export const DAILY: { id: string; text: string; goal: number; xp: number; count: (t: Tally, won: boolean) => number }[] = [
  { id: 'rounds', text: 'Win 6 rounds', goal: 6, xp: 400, count: (t) => t.roundWins },
  { id: 'kills', text: 'Get 20 kills', goal: 20, xp: 400, count: (t) => t.kills },
  { id: 'heads', text: 'Get 8 headshot kills', goal: 8, xp: 450, count: (t) => t.heads },
  { id: 'site', text: 'Plant or defuse 3 times', goal: 3, xp: 450, count: (t) => t.plants + t.defuses },
  { id: 'damage', text: 'Deal 2,500 damage', goal: 2500, xp: 400, count: (t) => t.damage },
  { id: 'matches', text: 'Finish 2 matches', goal: 2, xp: 350, count: (t) => t.matches },
  { id: 'assists', text: 'Get 6 assists', goal: 6, xp: 400, count: (t) => t.assists },
  {
    id: 'rivet',
    text: 'Get 5 kills with a sidearm',
    goal: 5,
    xp: 450,
    count: (t) => (t.guns.rivet?.kills ?? 0) + (t.guns.anvil?.kills ?? 0),
  },
  {
    id: 'close',
    text: 'Get 5 kills with SLAG or SINTER',
    goal: 5,
    xp: 450,
    count: (t) => (t.guns.slag?.kills ?? 0) + (t.guns.sinter?.kills ?? 0),
  },
];
export const needFor = (level: number) => 600 + (level - 1) * 150;
export function levelOf(xp: number): { level: number; into: number; need: number } {
  let l = 1;
  while (l < 100 && xp >= needFor(l)) {
    xp -= needFor(l);
    l++;
  }
  return { level: l, into: xp, need: needFor(l) };
}
export const masteryOf = (kills: number) => {
  const S = [0, 10, 25, 50, 100, 200, 350, 550, 800, 1100, 1500];
  let i = 0;
  while (i < S.length - 1 && kills >= S[i + 1]!) i++;
  return { rank: i, from: S[i]!, to: S[i + 1] ?? S[i]! };
};
export interface Reward {
  lines: [string, number][];
  total: number;
  before: ReturnType<typeof levelOf>;
  after: ReturnType<typeof levelOf>;
  unlocked: string[];
  achieved: string[];
}

export class Profile {
  d: ProfileData;
  constructor() {
    const raw = store.get<ProfileData>('profile'),
      f = fresh();
    this.d = merge(f, raw);
    if (raw) {
      this.d.guns = clean(raw.guns);
      this.d.done = nums(raw.done);
      this.d.agents = Array.isArray(raw.agents) ? [0, 1, 2].map((i) => num(raw.agents[i])) : f.agents;
      this.d.history = Array.isArray(raw.history) ? raw.history.filter((h) => h && typeof h === 'object').slice(0, 20) : [];
      this.d.daily = Array.isArray(raw.daily)
        ? raw.daily.filter((q) => q && DAILY.some((x) => x.id === q.id)).map((q) => ({ id: q.id, n: num(q.n), paid: !!q.paid }))
        : [];
    }
    this.today();
  }
  save() {
    store.set('profile', this.d);
  }
  get level() {
    return levelOf(this.d.xp);
  }
  owns(id: string) {
    const f = FINISHES.find((x) => x.id === id);
    return !!f && this.level.level >= f.level;
  }
  get finish() {
    return FINISHES.find((f) => f.id === this.d.finish && this.owns(f.id)) ?? FINISHES[0]!;
  }
  /** Same three challenges for everyone on the same date. */
  today(now = new Date()) {
    const day = `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`;
    if (this.d.day === day && this.d.daily.length === 3) return;
    let s = [...day].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
    const pool = [...DAILY],
      pick: string[] = [];
    while (pick.length < 3) {
      s = (s * 1103515245 + 12345) >>> 0;
      pick.push(pool.splice((s >>> 8) % pool.length, 1)[0]!.id);
    }
    this.d.day = day;
    this.d.daily = pick.map((id) => ({ id, n: 0, paid: false }));
    this.save();
  }
  finishMatch(
    t: Tally,
    o: { mode: string; won: boolean; draw: boolean; mine: number; theirs: number; agent: number; online: boolean },
  ): Reward {
    this.today();
    const d = this.d,
      before = this.level,
      had = FINISHES.filter((f) => this.owns(f.id)).map((f) => f.id),
      lines: [string, number][] = [
        ['Match finished', 120],
        ['Kills', t.kills * 15],
        ['Assists', t.assists * 8],
        ['Rounds won', t.roundWins * 20],
        ['Plants and defuses', (t.plants + t.defuses) * 30],
      ];
    if (o.won) lines.push(['Victory', 200]);
    for (const k of Object.keys(d.t) as (keyof Totals)[]) d.t[k] += t[k];
    for (const [k, g] of Object.entries(t.guns)) {
      const q = (d.guns[k] ??= { kills: 0, heads: 0 });
      q.kills += g.kills;
      q.heads += g.heads;
    }
    d.agents[o.agent] = (d.agents[o.agent] ?? 0) + 1;
    for (const q of d.daily) {
      const c = DAILY.find((x) => x.id === q.id)!;
      if (q.paid) continue;
      q.n = Math.min(c.goal, q.n + Math.round(c.count(t, o.won)));
      if (q.n >= c.goal) {
        q.paid = true;
        lines.push([`Daily: ${c.text}`, c.xp]);
      }
    }
    const achieved: string[] = [];
    for (const a of ACHIEVEMENTS)
      if (!d.done[a.id] && a.test(t, d, o.won)) {
        d.done[a.id] = Date.now();
        achieved.push(a.name);
        lines.push([a.name, a.xp]);
      }
    const used = lines.filter((l) => l[1] > 0),
      total = used.reduce((s, l) => s + l[1], 0);
    d.xp += total;
    d.history.unshift({
      mode: o.mode,
      won: o.won,
      draw: o.draw,
      mine: o.mine,
      theirs: o.theirs,
      k: t.kills,
      d: t.deaths,
      a: t.assists,
      xp: total,
      at: Date.now(),
      online: o.online,
    });
    d.history.length = Math.min(20, d.history.length);
    this.save();
    return {
      lines: used,
      total,
      before,
      after: this.level,
      unlocked: FINISHES.filter((f) => this.owns(f.id) && !had.includes(f.id)).map((f) => f.name),
      achieved,
    };
  }
  reset() {
    this.d = fresh();
    this.today();
    this.save();
  }
}
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0),
  nums = (o: unknown) => Object.fromEntries(Object.entries((o ?? {}) as Record<string, unknown>).map(([k, v]) => [k, num(v)])),
  clean = (o: unknown) =>
    Object.fromEntries(
      Object.entries((o ?? {}) as Record<string, { kills: number; heads: number }>)
        .filter(([k]) => WEAPONS.some((w) => w?.key === k))
        .map(([k, v]) => [k, { kills: num(v?.kills), heads: num(v?.heads) }]),
    );
