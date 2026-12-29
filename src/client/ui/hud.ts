// The heads-up display. Reads the session every frame and writes to the page only what changed.
import { art, clock, css, face, fill, flag, h, icon, money, text } from './dom.ts';
import { ENEMY, SHORT, store, type Action, type Settings } from '../app/settings.ts';
import { Coach } from './coach.ts';
import type { Game } from '../app/game.ts';
import type { Session } from '../net/session.ts';
import { AGENTS, WALL_HP } from '../../shared/agents.ts';
import { WEAPONS } from '../../shared/weapons.ts';
import { ammoOf, reserveOf, weaponOf } from '../../shared/combat.ts';
import { BOMB, ENT_KINDS, RULES, WHY, type Ev } from '../../shared/sim.ts';
import { GF } from '../../shared/net/protocol.ts';
import { F_SIGHT } from '../../shared/collision.ts';
import { wrapAngle } from '../../shared/math.ts';
import { TICK_RATE } from '../../shared/movement.ts';

export const CALLS = ['Enemy here', 'Need help here', 'Go A', 'Go B', 'Hold here', 'Go now', 'Nice work', 'Sorry'];
type Of<K extends Ev['t']> = Extract<Ev, { t: K }>;
interface Blip {
  x: number;
  z: number;
  t: number;
  loud: boolean;
}

export class Hud {
  root: HTMLElement;
  s: Settings;
  private ses: Session | null = null;
  private t = 0;
  map2d: HTMLImageElement | null = null;
  private maps = new Map<string, HTMLImageElement>();
  private el: Record<string, HTMLElement> = {};
  private cv: HTMLCanvasElement;
  private cx: CanvasRenderingContext2D;
  private blips = new Map<number, Blip>();
  private feedN: { e: HTMLElement; t: number }[] = [];
  private arcs: { e: HTMLElement; x: number; z: number; t: number }[] = [];
  private nums: { e: HTMLElement; x: number; y: number; z: number; t: number }[] = [];
  private markT = 0;
  private bannerT = 0;
  private pips: [HTMLElement[], HTMLElement[]] = [[], []];
  private mapT = 0;
  private slowT = 0;
  private said: { e: HTMLElement; t: number }[] = [];
  private calm = { x: 0, z: 0, t: 0 };
  private gap = -1;
  private lastHp = 100;
  hideAll = false;
  constructor(s: Settings) {
    this.s = s;
    const E = this.el,
      d = (k: string, spec: string, ...kids: Parameters<typeof h>[2][]) => (E[k] = h(spec, null, ...kids));
    this.cv = h('canvas.map') as HTMLCanvasElement;
    this.cx = this.cv.getContext('2d')!;
    this.root = h(
      'div.hud',
      { 'aria-hidden': 'true' },
      d('flash', '.flash'),
      d('scope', '.scope', h('i.v'), h('i.h'), h('b')),
      d('tags', '.tags'), // names in the world stay behind every panel
      h('.tl', null, d('mapBox', '.mapbox', this.cv, d('zone', '.zone')), d('comms', '.comms'), d('hint', '.hint')),
      h(
        '.tc',
        null,
        h(
          '.score',
          null,
          d('pipA', '.pips.ally'),
          h('.side.ally', null, d('sA', 'b')),
          h('.mid', null, d('clock', '.clock'), d('round', '.rnd')),
          h('.side.foe', null, d('sB', 'b')),
          d('pipB', '.pips.foe'),
        ),
        d('seal', '.seal'),
        d('banner', '.banner', d('bTitle', 'strong'), d('bText', 'span')),
      ),
      h('.tr', null, d('feed', '.feed'), d('stat', '.stat')),
      d('cross', '.cross', h('i.u'), h('i.d'), h('i.l'), h('i.r'), h('i.o')),
      d('mark', '.mark', h('i'), h('i'), h('i'), h('i')),
      d('arcs', '.arcs'),
      d('nums', '.nums'),
      h(
        '.low',
        null,
        d('seen', '.seen', 'They can see you'),
        d('prog', '.prog', d('progText', 'span'), h('.bar', null, d('progBar', 'i'))),
        d('prompt', '.prompt'),
        d('dead', '.dead'),
        d('spec', '.spec'),
      ),
      h(
        '.bl',
        null,
        d('cash', '.cash'),
        h(
          '.vit',
          null,
          h('.hp', null, d('hp', 'b'), h('.bar', null, d('hpBar', 'i'))),
          d('plate', '.pl', d('pl', 'b'), h('.bar', null, d('plBar', 'i'))),
        ),
      ),
      h('.bc', null, d('ab1', '.ab'), d('ab2', '.ab')),
      h('.br', null, d('ammo', '.ammo', d('mag', 'b'), d('res', 'span')), d('gun', '.gunname'), d('slots', '.slots')),
    );
    this.root.hidden = true;
    this.settings(s);
  }
  settings(s: Settings) {
    if (s.game.tips && !this.tipsOn) {
      this.coach.reset();
      store.set('coach', []);
    }
    this.tipsOn = s.game.tips;
    this.coach.onLearn = () => store.set('coach', [...this.coach.seen]);
    this.s = s;
    const c = s.cross,
      r = this.root.style,
      set = (k: string, v: string) => r.setProperty(k, v);
    set('--hud', String(s.game.hud));
    set('--foe', ENEMY[s.game.enemy].css);
    set('--cc', c.color);
    set('--ca', String(c.alpha));
    set('--cl', c.length + 'px');
    set('--cw', c.width + 'px');
    set('--cd', c.dot + 'px');
    flag(this.el.cross!, 'edge', c.outline);
    flag(this.el.cross!, 'tee', c.tee);
    this.gap = -1;
    this.el.mapBox!.hidden = !s.game.map;
    flag(this.root, 'soft', s.game.softFlash);
    this.sizeMap();
  }
  private sizeMap() {
    const n = Math.round(208 * this.s.game.mapSize * this.s.game.hud),
      k = Math.min(2, devicePixelRatio || 1);
    this.cv.width = this.cv.height = Math.round(n * k);
    this.cv.style.width = this.cv.style.height = n + 'px';
    this.root.style.setProperty('--mapw', (this.s.game.map ? n : 0) + 'px');
  }
  begin(s: Session) {
    this.ses = s;
    this.root.hidden = false;
    this.blips.clear();
    for (const l of [this.feedN, this.arcs, this.nums, this.said]) {
      for (const q of l) q.e.remove();
      l.length = 0;
    }
    this.bannerT = 0;
    flag(this.el.banner!, 'on', false);
    this.el.dead!.hidden = true;
    this.pips = [[], []];
    fill(this.el.pipA!);
    fill(this.el.pipB!);
    this.lastHp = 100;
    this.slots = '';
    this.kit = '';
    this.shotsWas = this.wild = this.walked = 0;
    let m = this.maps.get(s.mapId);
    if (!m) {
      m = new Image();
      m.src = `assets/ui/map_${s.mapId}.png`;
      this.maps.set(s.mapId, m);
    }
    this.map2d = m;
    flag(this.root, 'range', s.mode === 'range');
    flag(this.root, 'tdm', s.mode === 'tdm');
    this.sizeMap();
  }
  end() {
    this.ses = null;
    this.root.hidden = true;
  }
  zoneAt(x: number, y: number, z: number) {
    const l = this.ses?.def.zones ?? [];
    let best = '',
      a = 1e9;
    for (const q of l)
      if (x >= q.x0 && x <= q.x1 && z >= q.z0 && z <= q.z1 && y >= (q.y0 ?? -9) - 0.1 && y <= (q.y1 ?? 99)) {
        const s = (q.x1 - q.x0) * (q.z1 - q.z0);
        if (s < a) {
          a = s;
          best = q.name;
        }
      }
    return best;
  }
  banner(title: string, sub = '', secs = 3.2, tone = '') {
    text(this.el.bTitle!, title);
    text(this.el.bText!, sub);
    this.el.banner!.dataset.tone = tone;
    flag(this.el.banner!, 'on', true);
    this.bannerT = secs;
  }

  // ---- Moments ------------------------------------------------------------------------------------
  mark(kind: 'head' | 'plate' | 'body', dead: boolean, dmg: number, x: number, y: number, z: number) {
    const e = this.el.mark!;
    e.className = 'mark on ' + kind + (dead ? ' dead' : '');
    e.style.animation = 'none';
    void e.offsetWidth;
    e.style.animation = '';
    this.markT = dead ? 0.5 : 0.22;
    if (this.s.game.numbers) {
      const n = h('span', { class: kind }, dmg);
      this.el.nums!.appendChild(n);
      this.nums.push({ e: n, x: x + (Math.random() - 0.5) * 0.3, y: y + 0.25, z, t: 0.9 });
      if (this.nums.length > 10) this.nums.shift()!.e.remove();
    }
  }
  hurt(x: number, z: number, dmg: number) {
    let a = this.arcs.find((q) => Math.hypot(q.x - x, q.z - z) < 1.5);
    if (!a) {
      const e = h('i');
      this.el.arcs!.appendChild(e);
      this.arcs.push((a = { e, x, z, t: 0 }));
      if (this.arcs.length > 5) this.arcs.shift()!.e.remove();
    }
    a.x = x;
    a.z = z;
    a.t = 1.5;
    a.e.style.setProperty('--w', String(Math.min(1.6, 0.8 + dmg / 80)));
  }
  noise(pid: number, x: number, z: number) {
    this.blips.set(pid, { x, z, t: 1.6, loud: true });
  }
  kill(e: Of<'kill'>, g: Game) {
    const s = this.ses!,
      w = WEAPONS[e.w],
      side = (id: number) => (g.teamOf(id) === s.team ? 'ally' : 'foe'),
      mine = e.a === s.pid || e.v === s.pid || e.as === s.pid,
      self = e.a === e.v || !e.a,
      row = h(
        '.row' + (mine ? '.me' : ''),
        null,
        !self && h('span', { class: side(e.a) }, g.name(e.a), e.as ? h('em', null, ' + ' + g.name(e.as)) : null),
        w ? art(w.key) : icon('igniter'),
        e.wall ? icon('wall') : null,
        e.head ? icon('head') : null,
        h('span', { class: side(e.v) }, g.name(e.v)),
      );
    this.el.feed!.prepend(row);
    this.feedN.unshift({ e: row, t: mine ? 8 : 6 });
    while (this.feedN.length > 6) this.feedN.pop()!.e.remove();
    if (e.a === s.pid && !self) {
      const n = g.tally.bestRound;
      void n;
      this.toast(e.head ? 'Headshot' : e.wall ? 'Through the wall' : 'Eliminated', g.name(e.v));
    }
  }
  private toastE: HTMLElement | null = null;
  private toastT = 0;
  private toast(a: string, b: string) {
    if (!this.toastE) {
      this.toastE = h('.toast', null, h('b'), h('span'));
      this.el.prog!.parentElement!.prepend(this.toastE);
    }
    text(this.toastE.children[0] as HTMLElement, a);
    text(this.toastE.children[1] as HTMLElement, b);
    this.toastE.style.animation = 'none';
    void this.toastE.offsetWidth;
    this.toastE.style.animation = '';
    flag(this.toastE, 'on', true);
    this.toastT = 1.7;
  }
  death(e: Of<'kill'>, g: Game, took: { by: number; n: number; dmg: number }, dealt?: { dmg: number; n: number }) {
    const s = this.ses!,
      w = WEAPONS[e.w],
      a = e.a && e.a !== s.pid ? s.roster.find((r) => r.id === e.a) : null,
      hits = (n: number) => `${n} hit${n === 1 ? '' : 's'}`;
    fill(
      this.el.dead!,
      a ? face(a.agent) : icon('igniter'),
      h(
        'div',
        null,
        h('strong', null, a ? `${a.name} got you` : e.w ? 'You eliminated yourself' : 'Caught in the blast'),
        h(
          'span',
          null,
          a
            ? `${w?.name ?? 'Igniter'}${e.head ? ', headshot' : ''}${e.wall ? ', through a wall' : ''}. ${took.n && took.by === e.a ? `They hit you ${took.n === 1 ? 'once' : took.n + ' times'} for ${took.dmg}.` : ''} ${dealt ? `You dealt ${dealt.dmg} in ${hits(dealt.n)}.` : 'You did not hit them.'}`
            : '',
        ),
      ),
    );
    this.el.dead!.hidden = false;
    for (const q of this.arcs) q.t = Math.min(q.t, 0.35);
    this.deadT = s.mode === 'ignition' ? 5 : 2.6;
  }
  private deadT = 0;
  round(winner: number, why: number, mvp: number, g: Game) {
    const s = this.ses!;
    if (s.mode !== 'ignition') return;
    const won = winner === s.team,
      attacked = s.head!.attack === s.team,
      W = ['elim', 'blown', 'defused', 'time'][why]!;
    const how = (
      {
        elim: won ? 'The other team is down.' : 'Your team is down.',
        blown: attacked ? 'The Igniter went off.' : 'The Igniter went off before you could stop it.',
        defused: attacked ? 'They defused the Igniter.' : 'Igniter defused.',
        time: attacked ? 'Time ran out.' : 'You held until time ran out.',
      } as Record<string, string>
    )[W]!;
    const best = g.name(mvp);
    this.banner(
      won ? 'Round won' : 'Round lost',
      `${how} ${mvp === s.pid ? 'You were the best player.' : best !== '—' ? `Best player: ${best}.` : ''}`,
      5,
      won ? 'win' : 'lose',
    );
    void WHY;
  }
  gate(gate: number, by: number, g: Game) {
    const s = this.ses!,
      n = title(s.def.gates[gate]!.name);
    this.banner(
      `${n} is sealed`,
      by === s.pid ? 'Your choice.' : by >= 0 ? `Chosen by ${g.name(by)}.` : 'Chosen by the Titan.',
      3,
    );
  }
  say(e: Of<'say'>, g: Game) {
    const s = this.ses!,
      z = this.zoneAt(e.x, e.y - 1, e.z),
      at = e.id === 0 || e.id === 1 || e.id === 4 ? CALLS[e.id]!.replace(' here', '') + (z ? `: ${z}` : '') : (CALLS[e.id] ?? '');
    this.line(e.pid === s.pid ? 'You' : g.name(e.pid), at);
  }
  private line(who: string, what: string) {
    const row = h('.row', null, h('b', null, who), ' ', what);
    this.el.comms!.appendChild(row);
    this.said.push({ e: row, t: 5.5 });
    while (this.said.length > 4) this.said.shift()!.e.remove();
  }
  bomb(e: Of<'bomb'>, g: Game) {
    const s = this.ses!,
      us = s.head!.attack === s.team,
      who = e.pid === s.pid ? 'You' : g.name(e.pid);
    if (e.what === BOMB.plant)
      this.banner('Igniter armed', us ? 'Hold it until it goes off.' : 'Get to it and defuse.', 3.5, us ? 'win' : 'lose');
    else if (e.what === BOMB.drop && us) this.banner('Igniter dropped', `${who} went down with it. It is on your map.`, 3);
    else if (e.what === BOMB.pick && us && e.pid !== s.pid && s.phase === 'live') this.line(who, 'has the Igniter');
  }
  phase(p: number, round: number, _g: Game) {
    const s = this.ses!,
      atk = s.head!.attack === s.team;
    if (p === 0) {
      this.el.dead!.hidden = true;
      this.blips.clear();
      const last = round === RULES.half || round === RULES.toWin * 2 - 1;
      this.banner(
        round === RULES.half + 1 ? 'Sides swapped' : `Round ${round}`,
        atk ? 'Attack. Plant the Igniter at the Hand or the Heart.' : 'Defend the Hand and the Heart.',
        5,
        last ? 'last' : '',
      );
    }
    if (p === 1 && s.mode === 'ignition')
      this.banner(
        atk ? 'Go' : 'Hold',
        atk ? (s.head!.bombPid === s.pid ? 'You carry the Igniter.' : 'Protect the carrier.') : 'They are coming.',
        1.8,
      );
    if (p === 1 && s.mode === 'tdm')
      this.banner('Team deathmatch', `First team to ${RULES.tdmKills}. A gate moves every ${RULES.tdmGate} seconds.`, 4);
    if (p === 4) {
      flag(this.el.banner!, 'on', false);
    }
  }

  // ---- Every frame -----------------------------------------------------------------------------------
  private slots = '';
  private kit = '';
  frame(g: Game, dt: number) {
    const s = this.ses;
    if (!s?.head) return;
    const E = this.el,
      H = s.head,
      me = s.me,
      alive = me.alive && !s.watching,
      eyes = me.alive || !!s.watching,
      w = weaponOf(me.c);
    this.t += dt;
    const foe = 1 - s.team,
      ign = s.mode === 'ignition';
    text(E.sA!, H.score[s.team]!);
    text(E.sB!, H.score[foe]!);
    const planted = H.phase === 2;
    text(E.clock!, planted ? '' : s.mode === 'range' ? '' : clock(H.clock));
    flag(E.clock!, 'armed', planted);
    flag(E.clock!, 'low', !planted && H.phase === 1 && H.clock <= 15 && s.mode !== 'range');
    if (planted) css(E.clock!, '--beat', `${Math.max(0.16, H.clock / 40)}s`);
    text(E.round!, ign ? (H.phase === 0 ? 'Buy time' : `Round ${H.round}`) : s.mode === 'tdm' ? `To ${RULES.tdmKills}` : '');
    text(
      E.seal!,
      H.gate >= 0
        ? `${title(s.def.gates[H.gate]?.name ?? '')} sealed${s.mode === 'tdm' ? `, moves in ${clock(H.gateTimer)}` : ''}`
        : ign && H.phase === 0
          ? H.chooser === s.team
            ? 'Your team seals a gate'
            : H.chooser >= 0
              ? 'They are sealing a gate'
              : 'The Titan is choosing a gate'
          : '',
    );
    flag(E.seal!, 'shut', H.gate >= 0);
    this.teach(g, s, dt);
    if ((this.slowT -= dt) < 0) {
      this.slowT = 0.2;
      this.slow(g, s);
    }
    // Vitals and weapon
    const hp = Math.round(me.hp);
    text(E.hp!, eyes ? hp : 0);
    css(E.hpBar!, 'transform', `scaleX(${eyes ? me.hp / 100 : 0})`);
    flag(E.hp!.parentElement!, 'low', hp <= 35);
    if (hp < this.lastHp) {
      E.hp!.parentElement!.style.animation = 'none';
      void E.hp!.offsetWidth;
      E.hp!.parentElement!.style.animation = '';
    }
    this.lastHp = hp;
    flag(E.plate!, 'none', me.plate <= 0);
    text(E.pl!, Math.round(me.plate));
    css(E.plBar!, 'transform', `scaleX(${me.plate / 50})`);
    const melee = w.mode === 'melee',
      mag = ammoOf(me.c),
      res = reserveOf(me.c);
    text(E.mag!, melee ? '' : mag);
    text(E.res!, melee ? '' : s.mode === 'range' ? '∞' : res);
    flag(E.ammo!, 'low', !melee && mag <= w.mag * 0.25);
    flag(E.ammo!, 'dry', !melee && mag === 0);
    flag(E.ammo!, 'busy', me.c.reload > 0);
    text(E.gun!, w.name);
    text(E.cash!, ign ? `${money(me.money)}` : '');
    flag(E.cash!, 'big', H.phase === 0);
    const sl = `${me.c.prim}|${me.c.side}|${me.c.slot}|${H.bombPid === g.first}`;
    if (sl !== this.slots) {
      this.slots = sl;
      fill(
        E.slots!,
        [me.c.prim, me.c.side, 8].map((id, i) =>
          id
            ? h(
                '.slot' + (me.c.slot === i + 1 ? '.on' : ''),
                null,
                art(WEAPONS[id]!.key),
                h('kbd', null, SHORT(this.s.ctl.binds[(['w1', 'w2', 'w3'] as const)[i]!][0])),
              )
            : null,
        ),
        H.bombPid === g.first && H.bomb === 1 ? h('.slot.ign', null, art('igniter'), h('kbd', null, 'Igniter')) : null,
      );
    }
    const A = AGENTS[me.agent]!,
      k = me.k,
      kt = `${me.agent}|${k.c1}|${k.c2}|${k.cast > 0 ? k.which : 9}|${this.s.ctl.binds.ab1[0]}${this.s.ctl.binds.ab2[0]}`;
    if (kt !== this.kit) {
      this.kit = kt;
      const I: Record<string, string> = {
        dash: 'dash',
        flare: 'flare',
        sounding: 'dart',
        mimic: 'mimic',
        shroud: 'shroud',
        bulkhead: 'bulkhead',
      };
      for (const i of [0, 1] as const) {
        const ab = A.a[i]!,
          n = i ? k.c2 : k.c1;
        const e = E[i ? 'ab2' : 'ab1']!;
        fill(
          e,
          I[ab.id] === 'dash' ? h('span.art.dash') : art(I[ab.id]!),
          h(
            '.pipz',
            null,
            Array.from({ length: ab.max }, (_, q) => h('i' + (q < n ? '.on' : ''))),
          ),
          h('kbd', null, SHORT(this.s.ctl.binds[i ? 'ab2' : 'ab1'][0])),
        );
        flag(e, 'none', n === 0);
        flag(e, 'cast', k.cast > 0 && k.which === i);
      }
    }
    // Centre
    const scoped = g.vm.scoped && eyes;
    flag(E.scope!, 'on', scoped);
    const hide = !eyes || scoped || (me.c.ads > 0.5 && !melee) || H.phase === 4;
    flag(E.cross!, 'off', hide || this.hideAll);
    if (!hide) {
      const c = this.s.cross,
        H2 = innerHeight / 2,
        f = Math.tan((g.e.cam.fov * Math.PI) / 360),
        px =
          c.dynamic && !melee
            ? Math.max(0, (Math.tan((g.cone * Math.PI) / 180) / f) * H2 - (Math.tan((w.spread.stand * Math.PI) / 180) / f) * H2)
            : 0,
        gp = Math.round(c.gap + Math.min(140, px));
      if (gp !== this.gap) {
        this.gap = gp;
        E.cross!.style.setProperty('--g', gp + 'px');
      }
    }
    css(E.scope!, '--blur', scoped ? `${Math.min(60, Math.max(0, g.cone - 0.02) * 26)}px` : '0px');
    if (this.markT > 0 && (this.markT -= dt) <= 0) E.mark!.className = 'mark';
    if (this.toastT > 0 && (this.toastT -= dt) <= 0 && this.toastE) flag(this.toastE, 'on', false);
    if (this.bannerT > 0 && (this.bannerT -= dt) <= 0) flag(E.banner!, 'on', false);
    if (this.deadT > 0 && (this.deadT -= dt) <= 0) this.el.dead!.hidden = true;
    for (let i = this.arcs.length - 1; i >= 0; i--) {
      const a = this.arcs[i]!;
      a.t -= dt;
      if (a.t <= 0) {
        a.e.remove();
        this.arcs.splice(i, 1);
        continue;
      }
      const p = g.e.cam.position,
        r = wrapAngle(Math.atan2(-(a.x - p.x), -(a.z - p.z)) - g.camYaw);
      a.e.style.transform = `rotate(${((-r * 180) / Math.PI).toFixed(1)}deg)`;
      a.e.style.opacity = String(Math.min(1, a.t / 0.7));
    }
    this.project(g, dt);
    const fl = g.flashAmount();
    css(E.flash!, 'opacity', fl.toFixed(3));
    this.lines(g, s, alive);
    if (this.s.game.map && (this.mapT -= dt) <= 0) {
      this.mapT = 1 / 62;
      this.draw(g, s, dt);
    }
    for (let i = this.feedN.length - 1; i >= 0; i--) {
      const f = this.feedN[i]!;
      f.t -= dt;
      if (f.t < 0.5) flag(f.e, 'out', true);
      if (f.t <= 0) {
        f.e.remove();
        this.feedN.splice(i, 1);
      }
    }
    for (let i = this.said.length - 1; i >= 0; i--) {
      const f = this.said[i]!;
      f.t -= dt;
      if (f.t < 0.4) flag(f.e, 'out', true);
      if (f.t <= 0) {
        f.e.remove();
        this.said.splice(i, 1);
      }
    }
  }
  private V = { x: 0, y: 0 };
  /** World point to screen pixels, or null behind the camera. */
  private at(g: Game, x: number, y: number, z: number) {
    const c = g.e.cam,
      e = c.matrixWorldInverse.elements,
      px = e[0]! * x + e[4]! * y + e[8]! * z + e[12]!,
      py = e[1]! * x + e[5]! * y + e[9]! * z + e[13]!,
      pz = e[2]! * x + e[6]! * y + e[10]! * z + e[14]!;
    if (pz > -0.1) return null;
    const f = 1 / Math.tan((c.fov * Math.PI) / 360);
    this.V.x = (0.5 + (0.5 * px * f) / c.aspect / -pz) * innerWidth;
    this.V.y = (0.5 - (0.5 * py * f) / -pz) * innerHeight;
    return this.V;
  }
  private tags = new Map<number, HTMLElement>();
  private project(g: Game, dt: number) {
    for (let i = this.nums.length - 1; i >= 0; i--) {
      const n = this.nums[i]!;
      n.t -= dt;
      n.y += dt * 0.55;
      const p = this.at(g, n.x, n.y, n.z);
      if (n.t <= 0) {
        n.e.remove();
        this.nums.splice(i, 1);
        continue;
      }
      if (p) n.e.style.transform = `translate(${p.x.toFixed(0)}px,${p.y.toFixed(0)}px) translate(-50%,-50%)`;
      n.e.style.opacity = p ? String(Math.min(1, n.t * 3)) : '0';
    }
    // Teammate names: always readable, never over the crosshair
    const s = this.ses!,
      seen = new Set<number>();
    for (const q of s.shown.values()) {
      if (g.teamOf(q.id) !== s.team || q.id === s.watching) continue;
      const d = Math.hypot(q.x - s.view.x, q.z - s.view.z),
        p = this.at(g, q.x, q.y + 1.98 - 0.55 * q.crouch, q.z);
      if (!p || d > 70 || p.x < 0 || p.x > innerWidth || p.y < 0) continue;
      const off = Math.hypot(p.x - innerWidth / 2, p.y - innerHeight / 2);
      let e = this.tags.get(q.id);
      if (!e) {
        e = h('.tag', null, h('span'), h('i'));
        this.tags.set(q.id, e);
        this.el.tags!.appendChild(e);
      }
      seen.add(q.id);
      text(e.children[0] as HTMLElement, d < 26 ? g.name(q.id) : '');
      e.style.transform = `translate(${p.x.toFixed(1)}px,${p.y.toFixed(1)}px) translate(-50%,-100%)`;
      css(e, 'opacity', String(off < 70 ? 0.15 : 0.9));
      flag(e, 'hurt', q.hp < 40);
    }
    for (const [id, e] of this.tags)
      if (!seen.has(id)) {
        e.remove();
        this.tags.delete(id);
      }
  }
  /** Prompts, plant and defuse progress, spectating. */
  private lines(g: Game, s: Session, alive: boolean) {
    const E = this.el,
      H = s.head!,
      me = s.me,
      m = me.m,
      B = this.s.ctl.binds,
      now = H.tick / TICK_RATE;
    let p = '';
    E.seen!.hidden = !(alive && me.reveal > now);
    const key = (a: 'use' | 'buy' | 'ready' | 'reload') => `[${SHORT(B[a][0])}]`;
    if (me.use) {
      const T = me.use === 1 ? RULES.plant : RULES.defuse;
      E.prog!.hidden = false;
      text(E.progText!, me.use === 1 ? 'Planting' : 'Defusing');
      css(E.progBar!, 'transform', `scaleX(${Math.min(1, me.useT / T).toFixed(3)})`);
    } else if (H.bomb === 3 && H.prog > 0.02 && H.attack !== s.team) {
      E.prog!.hidden = false;
      text(E.progText!, H.prog >= 0.5 ? 'Defuse is past halfway: progress is kept' : 'Defuse in progress');
      css(E.progBar!, 'transform', `scaleX(${H.prog.toFixed(3)})`);
    } else E.prog!.hidden = true;
    if (alive && !me.use) {
      const site = s.def.sites.findIndex(
        (q) => m.x > q.x0 && m.x < q.x1 && m.z > q.z0 && m.z < q.z1 && Math.abs(m.y - q.y) < 0.5,
      );
      let drop: string | null = null,
        bd = 1.7;
      for (const v of s.ents.values())
        if (ENT_KINDS[v.e.kind] === 'drop') {
          const d = Math.hypot(v.x - m.x, v.y - m.y - 0.5, v.z - m.z);
          if (d < bd) {
            bd = d;
            drop = WEAPONS[v.e.w]?.name ?? null;
          }
        }
      if (H.bomb === 1 && H.bombPid === s.pid && H.phase === 1 && site >= 0) p = `Hold ${key('use')} to plant the Igniter`;
      else if (H.phase === 2 && H.attack !== s.team && Math.hypot(m.x - H.bx, m.z - H.bz) < 1.7)
        p = `Hold ${key('use')} to defuse`;
      else if (drop) p = `${key('use')} Take the ${drop}`;
      else if (H.phase === 0 && s.mode === 'ignition')
        p = `${key('buy')} Buy   ${key('ready')} ${g.my?.ready ? 'Waiting for the others' : 'Ready'}`;
      else if (weaponOf(me.c).mode !== 'melee' && ammoOf(me.c) === 0 && me.c.reload <= 0)
        p = reserveOf(me.c) || s.mode === 'range' ? `${key('reload')} Reload` : 'Out of ammo';
      else if (s.mode === 'range' && m.z > -1 && me.c.since > 4) p = `${key('buy')} Weapons and targets`;
      else if (s.mode === 'tdm' && now < me.protect + 5)
        p = `${now < me.protect ? 'Protected. ' : ''}${key('buy')} Change weapon`;
    }
    if (p !== this.promptT) {
      this.promptT = p;
      fill(
        E.prompt!,
        p.split(/(\[[^\]]+\])/).map((q) => (q.startsWith('[') && q.length > 2 ? h('kbd', null, q.slice(1, -1)) : q)),
      );
      E.prompt!.hidden = !p;
    }
    const wt = s.watching
      ? `Watching ${g.name(s.watching)}`
      : !me.alive && s.mode === 'tdm' && H.phase !== 4
        ? `Back in ${Math.max(0, me.respawn - now).toFixed(1)}`
        : '';
    text(E.spec!, wt);
    E.spec!.hidden = !wt;
  }
  private promptT = '\0';
  // ---- Hints for new players ---------------------------------------------------------------------------
  private coach = new Coach(store.get<string[]>('coach') ?? []);
  private hintT = '';
  private teachT = 0;
  private walked = 0;
  private atX = 0;
  private atZ = 0;
  private wild = 0;
  private still = 0;
  private shotsWas = 0;
  private shopSeen = false;
  private tipsOn = true;
  private teach(g: Game, s: Session, dt: number) {
    const me = s.me,
      m = me.m,
      H = s.head!,
      open = !!g.ctl.ui,
      step = Math.hypot(m.x - this.atX, m.z - this.atZ),
      speed = Math.hypot(m.vx, m.vz);
    if (me.alive && step < 3) this.walked += step;
    this.atX = m.x;
    this.atZ = m.z;
    if (open) this.shopSeen = true;
    const w = weaponOf(me.c),
      gun = w.mode !== 'melee',
      shot = g.accuracy.shots - this.shotsWas;
    this.shotsWas = g.accuracy.shots;
    this.still = speed < 1 ? this.still + dt : 0;
    if (shot > 0 && speed > 2.6 && gun && w.pellets < 2) this.wild += shot;
    if (this.still > 1) this.wild = 0;
    if ((this.teachT += dt) < 0.1) return;
    const B = this.s.ctl.binds,
      A = AGENTS[me.agent]!.a,
      say =
        !this.s.game.tips || g.paused || s.watching
          ? ''
          : this.coach.step(
              this.teachT,
              {
                mode: s.mode,
                phase: H.phase,
                alive: me.alive,
                attacking: H.attack === s.team,
                carrying: H.bomb === 1 && H.bombPid === s.pid,
                nearSite: s.def.sites.some((q) => m.x > q.x0 && m.x < q.x1 && m.z > q.z0 && m.z < q.z1),
                nearBomb: Math.hypot(m.x - H.bx, m.z - H.bz) < 1.7,
                moved: this.walked,
                speed,
                sprint: m.sprint > 0.5,
                crouch: m.crouch > 0.5,
                ads: me.c.ads,
                use: me.use > 0,
                slide: m.slide > 0,
                shots: g.accuracy.shots,
                hits: g.accuracy.hits,
                ammo: ammoOf(me.c),
                mag: w.mag,
                reloading: me.c.reload > 0,
                gun,
                wild: this.wild,
                casting: me.k.cast > 0 || m.dash > 0,
                ab: [me.k.c1, me.k.c2],
                names: [A[0].name, A[1].name],
                shop: open,
                shopSeen: this.shopSeen,
                money: me.money,
                gate: H.gate >= 0 ? title(s.def.gates[H.gate]!.name) : '',
              },
              (a) => `[${SHORT(B[a as Action][0])}]`,
            );
    this.teachT = 0;
    if (say !== this.hintT) {
      this.hintT = say;
      const e = this.el.hint!;
      fill(
        e,
        say.split(/(\[[^\]]+\])/).map((q) => (q.startsWith('[') && q.length > 2 ? h('kbd', null, q.slice(1, -1)) : q)),
      );
      flag(e, 'on', !!say);
    }
  }
  private slow(g: Game, s: Session) {
    const E = this.el,
      H = s.head!;
    text(E.zone!, this.zoneAt(s.view.x, s.view.y + 0.1, s.view.z));
    if (s.mode !== 'range')
      for (const [i, box] of [
        [0, E.pipA!],
        [1, E.pipB!],
      ] as const) {
        const t = i ? 1 - s.team : s.team,
          l = s.roster.filter((r) => r.team === t).sort((a, b) => a.id - b.id),
          P = this.pips[i];
        if (P.length !== l.length || l.some((r, q) => P[q]!.dataset.a !== String(r.agent))) {
          this.pips[i] = l.map((r) => {
            const e = h('span.pip', null, face(r.agent));
            e.dataset.a = String(r.agent);
            return e;
          });
          fill(box, this.pips[i]);
        }
        l.forEach((r, q) => {
          flag(this.pips[i][q]!, 'dead', !(r.id === s.pid ? s.me.alive : r.alive));
          flag(this.pips[i][q]!, 'me', r.id === s.pid);
          flag(this.pips[i][q]!, 'ready', r.ready && H.phase === 0);
        });
      }
    const f = this.s.game.fps,
      n = this.s.game.net && g.online;
    E.stat!.hidden = !(f || n || s.mode === 'range');
    if (f || n || s.mode === 'range') {
      const p = g.perf.stats(180),
        a = g.accuracy;
      fill(
        E.stat!,
        f ? h('div', null, `${p.avg.toFixed(0)} FPS, slowest 1% ${p.low1.toFixed(0)}, ${g.e.pw}×${g.e.ph}`) : null,
        n
          ? h(
              'div',
              { class: s.netStall ? 'bad' : '' },
              s.netStall
                ? 'Connection stalled'
                : `Ping ${s.rtt.toFixed(0)} ms, jitter ${s.jitterMs.toFixed(0)} ms, view delay ${s.delayMs.toFixed(0)} ms, corrections ${s.corrections}`,
            )
          : null,
        s.mode === 'range'
          ? h(
              'div.acc',
              null,
              `${a.shots} shots, ${a.shots ? Math.round((a.hits / a.shots) * 100) : 0}% hit, ${a.hits ? Math.round((a.heads / a.hits) * 100) : 0}% to the head`,
            )
          : null,
      );
    }
  }

  // ---- Minimap ---------------------------------------------------------------------------------------
  private draw(g: Game, s: Session, dt: number) {
    const c = this.cx,
      N = this.cv.width,
      k = N / 2 / 25,
      b = s.def.bounds,
      v = s.view,
      turn = this.s.game.mapTurn ? g.camYaw : 0,
      H = s.head!,
      foe = ENEMY[this.s.game.enemy].css,
      u = N / 208;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, N, N);
    c.save();
    c.beginPath();
    c.arc(N / 2, N / 2, N / 2 - u, 0, 7);
    c.clip();
    c.fillStyle = 'rgba(20,32,30,.62)';
    c.fillRect(0, 0, N, N);
    c.translate(N / 2, N / 2);
    c.rotate(turn);
    c.scale(k, k);
    c.translate(-v.x, -v.z);
    const I = this.map2d;
    if (I?.complete && I.naturalWidth) {
      c.imageSmoothingEnabled = true;
      c.globalAlpha = 0.86;
      c.drawImage(I, b.x0, b.z0, b.x1 - b.x0, b.z1 - b.z0);
      c.globalAlpha = 1;
    }
    const label = (t: string, x: number, z: number, col: string, size: number) => {
      c.save();
      c.translate(x, z);
      c.rotate(-turn);
      c.scale(1 / k, 1 / k);
      c.font = `700 ${size * u}px Shoulders, sans-serif`;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.lineWidth = 4 * u;
      c.strokeStyle = 'rgba(20,32,30,.85)';
      c.strokeText(t, 0, 0);
      c.fillStyle = col;
      c.fillText(t, 0, 0);
      c.restore();
    };
    s.def.gates.forEach((q, i) => {
      const [x0, , z0, x1, , z1] = q.box,
        shut = H.gate === i;
      c.lineWidth = ((shut ? 3.4 : 1.2) / k) * u;
      c.strokeStyle = shut ? '#ffb454' : 'rgba(236,231,218,.55)';
      c.beginPath();
      if (x1 - x0 > z1 - z0) {
        c.moveTo(x0, (z0 + z1) / 2);
        c.lineTo(x1, (z0 + z1) / 2);
      } else {
        c.moveTo((x0 + x1) / 2, z0);
        c.lineTo((x0 + x1) / 2, z1);
      }
      c.stroke();
    });
    if (H.phase === 0 && s.mode === 'ignition') {
      c.strokeStyle = 'rgba(87,209,190,.9)';
      c.lineWidth = (1.6 / k) * u;
      for (const q of s.def.barriers) {
        const [x0, , z0, x1, , z1] = q.box;
        c.beginPath();
        if (x1 - x0 > z1 - z0) {
          c.moveTo(x0, (z0 + z1) / 2);
          c.lineTo(x1, (z0 + z1) / 2);
        } else {
          c.moveTo((x0 + x1) / 2, z0);
          c.lineTo((x0 + x1) / 2, z1);
        }
        c.stroke();
      }
    }
    for (const e of s.ents.values()) {
      const K = ENT_KINDS[e.e.kind];
      if (K === 'smoke') {
        c.fillStyle = 'rgba(206,212,226,.55)';
        c.beginPath();
        c.arc(e.x, e.z, 3.7, 0, 7);
        c.fill();
      } else if (K === 'wall' && e.e.team === s.team) {
        c.save();
        c.translate(e.x, e.z);
        c.rotate(-e.e.yaw);
        c.fillStyle = '#c9d2d0';
        c.globalAlpha = 0.5 + (0.5 * e.e.hp) / WALL_HP;
        c.fillRect(-e.e.vx, -0.25, e.e.vx * 2, 0.5);
        c.restore();
      }
    }
    if (s.mode === 'ignition') s.def.sites.forEach((q) => label(q.id, (q.x0 + q.x1) / 2, (q.z0 + q.z1) / 2, '#ece7da', 21));
    const arrow = (x: number, z: number, yaw: number, col: string, r: number) => {
      c.save();
      c.translate(x, z);
      c.rotate(-yaw);
      c.scale((1 / k) * u, (1 / k) * u);
      c.beginPath();
      c.moveTo(0, -r * 1.25);
      c.lineTo(r * 0.85, r * 0.85);
      c.lineTo(0, r * 0.35);
      c.lineTo(-r * 0.85, r * 0.85);
      c.closePath();
      c.fillStyle = col;
      c.strokeStyle = 'rgba(16,26,25,.9)';
      c.lineWidth = 2;
      c.stroke();
      c.fill();
      c.restore();
    };
    // Enemies: only what your own eyes or your own ability can see. The server sends a little more so nobody pops in; this must not leak it.
    this.calm.t -= dt;
    const look = this.calm.t <= 0;
    if (look) this.calm.t = 0.1;
    for (const q of s.shown.values()) {
      const ally = g.teamOf(q.id) === s.team;
      if (ally) {
        arrow(q.x, q.z, q.yaw, '#5fd9f0', 6.2);
        continue;
      }
      if (look) {
        const dx = q.x - v.x,
          dz = q.z - v.z,
          d = Math.hypot(dx, dz) || 1,
          f = (-Math.sin(g.camYaw) * dx - Math.cos(g.camYaw) * dz) / d;
        if (
          q.flags & GF.outline ||
          (f > 0.5 && !s.world.blocked(v.x, s.eyeY, v.z, q.x, q.y + 1.5 - 0.5 * q.crouch, q.z, F_SIGHT))
        )
          this.blips.set(q.id, { x: q.x, z: q.z, t: 1.4, loud: false });
      }
    }
    for (const [id, q] of this.blips) {
      q.t -= dt;
      if (q.t <= 0) {
        this.blips.delete(id);
        continue;
      }
      c.globalAlpha = Math.min(1, q.t);
      c.beginPath();
      c.arc(q.x, q.z, ((q.loud ? 5 + (1.6 - q.t) * 5 : 4.6) / k) * u, 0, 7);
      if (q.loud) {
        c.strokeStyle = foe;
        c.lineWidth = (2 / k) * u;
        c.stroke();
      } else {
        c.fillStyle = foe;
        c.fill();
        c.strokeStyle = 'rgba(16,26,25,.9)';
        c.lineWidth = (1.5 / k) * u;
        c.stroke();
      }
      c.globalAlpha = 1;
    }
    if (H.bomb === 2 || H.bomb === 3) {
      c.save();
      c.translate(H.bx, H.bz);
      c.rotate(-turn);
      c.scale((1 / k) * u, (1 / k) * u);
      const a = H.bomb === 3 ? 1 + 0.25 * Math.sin(this.t * 9) : 1;
      c.fillStyle = '#ffb454';
      c.strokeStyle = 'rgba(16,26,25,.9)';
      c.lineWidth = 2.5;
      c.beginPath();
      c.moveTo(0, -8 * a);
      c.lineTo(7 * a, 0);
      c.lineTo(0, 8 * a);
      c.lineTo(-7 * a, 0);
      c.closePath();
      c.stroke();
      c.fill();
      c.restore();
    }
    c.restore();
    c.save();
    c.translate(N / 2, N / 2);
    if (!this.s.game.mapTurn) c.rotate(-g.camYaw);
    const cone = c.createRadialGradient(0, 0, 0, 0, 0, N * 0.4);
    cone.addColorStop(0, 'rgba(236,231,218,.34)');
    cone.addColorStop(1, 'rgba(236,231,218,0)');
    c.fillStyle = cone;
    const hf = Math.atan(Math.tan((g.e.cam.fov * Math.PI) / 360) * g.e.cam.aspect);
    c.beginPath();
    c.moveTo(0, 0);
    c.arc(0, 0, N * 0.4, -Math.PI / 2 - hf, -Math.PI / 2 + hf);
    c.closePath();
    c.fill();
    c.fillStyle = '#fff';
    c.strokeStyle = 'rgba(16,26,25,.9)';
    c.lineWidth = 2 * u;
    c.beginPath();
    c.moveTo(0, -8 * u);
    c.lineTo(5.4 * u, 5.4 * u);
    c.lineTo(0, 2.4 * u);
    c.lineTo(-5.4 * u, 5.4 * u);
    c.closePath();
    c.stroke();
    c.fill();
    c.restore();
  }
}
export const title = (s: string) => s.charAt(0) + s.slice(1).toLowerCase();
