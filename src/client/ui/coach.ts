// Teaches by watching. A hint appears when it would help, goes away the moment you do it, and never comes back.
// No pictures or DOM here: it only decides what to say, so tests can play through it.
export interface Scene {
  mode: 'ignition' | 'tdm' | 'range';
  phase: number; // 0 buying, 1 live, 2 planted
  alive: boolean;
  attacking: boolean;
  carrying: boolean;
  nearSite: boolean;
  nearBomb: boolean;
  moved: number;
  speed: number;
  sprint: boolean;
  crouch: boolean;
  ads: number;
  use: boolean;
  slide: boolean;
  shots: number;
  hits: number;
  ammo: number;
  mag: number;
  reloading: boolean;
  gun: boolean;
  wild: number; // wild: shots fired while running
  casting: boolean;
  ab: [number, number];
  names: [string, string];
  shop: boolean;
  shopSeen: boolean;
  money: number;
  gate: string;
}
type Keys = (action: string) => string;
interface Lesson {
  id: string;
  when(s: Scene): boolean;
  done(s: Scene): boolean;
  say(k: Keys, s: Scene): string;
  hold?: number;
  first?: boolean;
}
const live = (s: Scene) => s.alive && (s.phase === 1 || s.phase === 2) && !s.shop;
export const LESSONS: Lesson[] = [
  {
    id: 'defuse',
    first: true,
    when: (s) => live(s) && s.phase === 2 && !s.attacking,
    done: (s) => s.use && s.nearBomb,
    say: (k) => `The Igniter is burning. Stand next to it and hold ${k('use')} to put it out.`,
    hold: 14,
  },
  {
    id: 'plant',
    first: true,
    when: (s) => live(s) && s.carrying && s.phase === 1,
    done: (s) => s.use && s.nearSite,
    say: (k, s) =>
      s.nearSite
        ? `You are on the site. Hold ${k('use')} to plant.`
        : `You carry the Igniter. Take it to A or B on the map and hold ${k('use')}.`,
    hold: 14,
  },
  {
    id: 'reload',
    first: true,
    when: (s) => live(s) && s.gun && s.ammo <= Math.max(2, s.mag * 0.25) && !s.reloading,
    done: (s) => s.reloading,
    say: (k) => `${k('reload')} to reload.`,
  },
  {
    id: 'still',
    first: true,
    when: (s) => live(s) && s.wild >= 6 && s.hits < s.shots * 0.25,
    done: (s) => s.wild === 0 && s.speed < 1.5 && s.shots > 0,
    say: () => 'Shots go wide while you run. Stop first, then shoot.',
    hold: 8,
  },
  {
    id: 'shop',
    when: (s) => s.alive && s.phase === 0 && !s.shop && !s.shopSeen && s.mode !== 'range',
    done: (s) => s.shop,
    say: (k) => `${k('buy')} opens the shop.`,
  },
  {
    id: 'move',
    when: (s) => s.alive && !s.shop,
    done: (s) => s.moved > 6 && s.sprint,
    say: (k) => `${k('fwd')} ${k('left')} ${k('back')} ${k('right')} to move, hold ${k('sprint')} to sprint.`,
  },
  {
    id: 'aim',
    when: (s) => live(s) && s.gun && s.moved > 3,
    done: (s) => s.ads > 0.9,
    say: (k) => `Hold ${k('ads')} to aim down the sights.`,
  },
  {
    id: 'gate',
    when: (s) => live(s) && s.mode === 'ignition' && !!s.gate,
    done: () => false,
    say: (_, s) => `${s.gate} is sealed this round. The map shows it in yellow.`,
    hold: 6,
  },
  {
    id: 'ability',
    when: (s) => live(s) && s.ab[0] + s.ab[1] > 0,
    done: (s) => s.casting,
    say: (k, s) =>
      [s.ab[0] ? `${k('ab1')} for ${s.names[0]}` : '', s.ab[1] ? `${k('ab2')} for ${s.names[1]}` : '']
        .filter(Boolean)
        .join(', ') + '.',
  },
  {
    id: 'crouch',
    when: (s) => live(s) && s.moved > 25,
    done: (s) => s.slide,
    say: (k) => `${k('crouch')} to crouch. While sprinting, it slides.`,
  },
];
/** Decides which hint to show. `seen` is what this player has already learned and is saved between visits. */
export class Coach {
  seen: Set<string>;
  private cur: Lesson | null = null;
  private t = 0;
  private rest = 0;
  onLearn: () => void = () => {};
  constructor(seen: string[] = []) {
    this.seen = new Set(seen);
  }
  reset() {
    this.seen.clear();
    this.cur = null;
    this.rest = 0;
  }
  step(dt: number, s: Scene, k: Keys): string {
    for (const l of LESSONS)
      if (!this.seen.has(l.id) && l.done(s)) {
        this.learn(l);
      } // did it without being told
    if (this.cur) {
      this.t += dt;
      const urgent = !this.cur.first && LESSONS.some((l) => l.first && !this.seen.has(l.id) && l.when(s));
      if (this.t > (this.cur.hold ?? 9)) this.learn(this.cur);
      else if (urgent || !this.cur.when(s)) {
        this.cur = null;
      }
    }
    this.rest -= dt;
    if (!this.cur) {
      const n = LESSONS.find((l) => !this.seen.has(l.id) && l.when(s) && (l.first || this.rest <= 0));
      if (n) {
        this.cur = n;
        this.t = 0;
      }
    }
    return this.cur ? this.cur.say(k, s) : '';
  }
  private learn(l: Lesson) {
    this.seen.add(l.id);
    if (this.cur === l) {
      this.cur = null;
      this.rest = 2.5;
    }
    this.onLearn();
  }
}
