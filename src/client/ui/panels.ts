// Panels used while playing: gate choice, buy menu, callouts, scoreboard. They have their own pointer because the real one stays captured.
import { art, clock, face, fill, flag, h, icon, money, text } from './dom.ts';
import { SHORT, type Settings } from '../app/settings.ts';
import type { Controls, Sink } from '../app/input.ts';
import type { Game } from '../app/game.ts';
import type { Mixer } from '../audio/audio.ts';
import type { Session } from '../net/session.ts';
import type { RosterRow, ToServer } from '../../shared/net/protocol.ts';
import { AGENTS } from '../../shared/agents.ts';
import { applyPlate, PLATE, rangeMul, WEAPONS, type Weapon } from '../../shared/weapons.ts';
import { CALLS, title } from './hud.ts';

const BUYS: [string, string][] = [
  ['Digit1', 'rivet'],
  ['Digit2', 'anvil'],
  ['Digit3', 'sinter'],
  ['Digit4', 'slag'],
  ['Digit5', 'temper'],
  ['Digit6', 'ingot'],
  ['Digit7', 'awl'],
  ['Digit8', 'plate1'],
  ['Digit9', 'plate2'],
];
const ICON: Record<string, string> = { flare: 'flare', sounding: 'dart', mimic: 'mimic', shroud: 'shroud', bulkhead: 'bulkhead' };
export const abArt = (id: string) => (id === 'dash' ? h('span.art.dash') : art(ICON[id]!));
/** How many hits it takes, with the same arithmetic the server uses. */
export function hitsToKill(w: Weapon, part: 'head' | 'body' | 'leg', dist: number, plate: number): number {
  const one = Math.max(1, Math.round(w.dmg * rangeMul(w, dist) * (part === 'head' ? w.head : part === 'leg' ? w.leg : 1)));
  let hp = 100,
    pl = plate,
    n = 0;
  while (hp > 0 && n < 99) {
    const d = applyPlate(one, pl);
    hp -= Math.ceil(d.hp);
    pl = Math.max(0, pl - Math.floor(d.plate));
    n++;
  }
  return n;
}
const GATE: Record<string, [string, string]> = {
  ELBOW: ['Closes the passage from the Spine to the Hand.', 'A is slower to reach from the middle.'],
  THROAT: ['Closes the passage from the Spine to the Crown.', 'Defenders must rotate the long way round.'],
  ARTERY: ['Closes the passage from the Spine to the Heart.', 'B is slower to reach from the middle.'],
};

/** What an experienced player would buy with this much money. Empty means: save. */
export function advise(cash: number, prim: number, plate: number, c: [number, number], agent: number, round: number): string[] {
  const out: string[] = [],
    A = AGENTS[agent]!,
    take = (id: string, p: number) => {
      if (cash >= p) {
        cash -= p;
        out.push(id);
        return true;
      }
      return false;
    },
    first = round === 1 || round === 7;
  if (!prim) {
    if (cash >= 3800) take('temper', 2800);
    else if (cash >= 3200) take('temper', 2800);
    else if (!first && cash >= 2600) take('sinter', 1600);
    else if (!first && cash >= 2000 && cash < 2400) take('sinter', 1600);
    else if (!first) return [];
  }
  if (plate < 50) {
    if (!take('plate2', PLATE[2]!.price) && plate < 25) take('plate1', PLATE[1]!.price);
  }
  for (const i of [1, 0] as const) {
    let n = c[i];
    while (n < A.a[i].max && A.a[i].price && take(i ? 'ab2' : 'ab1', A.a[i].price)) n++;
  }
  return out;
}

export class Panels implements Sink {
  root: HTMLElement;
  s: Settings;
  private ctl: Controls;
  private mix: Mixer;
  private game: () => Game;
  open: '' | 'buy' | 'gate' | 'call' = '';
  private cur: HTMLElement;
  private x = 0;
  private y = 0;
  private hot: HTMLElement | null = null;
  private box: Record<'buy' | 'gate' | 'call' | 'score', HTMLElement>;
  private refresh = 0;
  private sig = '';
  private info!: HTMLElement;
  private cash!: HTMLElement;
  private left!: HTMLElement;
  private gateLeft!: HTMLElement;
  private autoed = -1;
  scoreOn = false;
  constructor(o: { s: Settings; ctl: Controls; mix: Mixer; game: () => Game }) {
    this.s = o.s;
    this.ctl = o.ctl;
    this.mix = o.mix;
    this.game = o.game;
    this.cur = h('i.cursor');
    this.box = {
      buy: h('.panel.buy', { role: 'dialog', 'aria-label': 'Buy menu' }),
      gate: h('.panel.gate', { role: 'dialog', 'aria-label': 'Choose a gate' }),
      call: h('.panel.call'),
      score: h('.panel.scores'),
    };
    this.root = h('.panels', null, Object.values(this.box), this.cur);
    for (const b of Object.values(this.box)) b.hidden = true;
    this.cur.hidden = true;
  }
  private get ses(): Session | null {
    return this.game().ses;
  }
  private tell(m: ToServer) {
    this.ses?.tell(m);
  }

  // ---- Pointer --------------------------------------------------------------------------------------
  move(dx: number, dy: number) {
    const k = 0.9 + this.s.ctl.sens * 0.2;
    this.x = Math.max(0, Math.min(innerWidth - 1, this.x + dx * k));
    this.y = Math.max(0, Math.min(innerHeight - 1, this.y + dy * k));
    this.cur.style.transform = `translate(${this.x}px,${this.y}px)`;
    this.hit();
  }
  private hit() {
    const e = (document.elementFromPoint(this.x, this.y) as HTMLElement | null)?.closest<HTMLElement>('[data-hit]') ?? null;
    if (e === this.hot) return;
    if (this.hot) this.hot.classList.remove('hot');
    this.hot = e;
    if (e) {
      e.classList.add('hot');
      this.mix.play('ui_hover', 'interface', 0.5);
      if (e.dataset.id) this.describe(e.dataset.id);
    }
  }
  press(b: number) {
    if (!this.hot) return;
    if (b === 2) this.hot.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    else if (b === 0) this.hot.click();
  }
  wheel() {
    /* nothing scrolls here */
  }
  private show(k: 'buy' | 'gate' | 'call') {
    if (this.open && this.open !== k) this.hide();
    this.open = k;
    this.box[k].hidden = false;
    this.ctl.ui = this;
    this.ctl.release();
    const point = k !== 'call';
    this.cur.hidden = !point || !this.ctl.locked;
    if (point) {
      this.x = innerWidth / 2;
      this.y = innerHeight * 0.5;
      this.move(0, 0);
    }
  }
  hide() {
    if (!this.open) return;
    this.box[this.open].hidden = true;
    this.open = '';
    this.ctl.ui = null;
    this.cur.hidden = true;
    this.hot?.classList.remove('hot');
    this.hot = null;
    this.sig = '';
  }
  key(code: string): boolean {
    const on = (a: 'buy' | 'call' | 'ready') => this.s.ctl.binds[a].includes(code);
    if (this.open === 'call') {
      const n = code.startsWith('Digit') ? +code[5]! - 1 : -1;
      if (n >= 0 && n < 8) {
        this.tell({ t: 'say', id: n });
        this.hide();
        return true;
      }
      if (on('call')) {
        this.hide();
        return true;
      }
      if (code.startsWith('Mouse')) {
        this.hide();
        return true;
      }
      return false;
    }
    if (this.open === 'gate') {
      const n = code.startsWith('Digit') ? +code[5]! - 1 : -1;
      if (n >= 0 && n < 3) {
        this.pickGate(n);
        return true;
      }
      if (on('buy')) {
        this.hide();
        this.buy();
        return true;
      }
      return false;
    }
    if (this.open === 'buy') {
      const b = BUYS.find((q) => q[0] === code);
      if (b) {
        this.purchase(b[1]);
        return true;
      }
      for (const a of ['ab1', 'ab2'] as const)
        if (this.s.ctl.binds[a].includes(code)) {
          this.purchase(a);
          return true;
        }
      if (this.s.ctl.binds.reload.includes(code)) {
        this.recommended();
        return true;
      }
      if (on('buy')) {
        this.hide();
        this.mix.play('ui_back', 'interface', 0.7);
        return true;
      }
      if (on('ready')) {
        this.ready();
        return true;
      }
    }
    return false;
  }

  // ---- Actions --------------------------------------------------------------------------------------
  get canBuy() {
    const s = this.ses;
    return !!s?.head && (s.mode !== 'ignition' ? s.head.phase !== 4 : s.head.phase === 0 && s.me.alive);
  }
  buy() {
    if (!this.canBuy) {
      this.mix.play('ui_deny', 'interface', 0.7);
      this.game().hud.banner('The shop is closed', 'You can buy at the start of each round.', 1.6);
      return;
    }
    this.buildBuy();
    this.show('buy');
    this.mix.play('ui_click', 'interface', 0.8);
  }
  toggle(k: 'buy' | 'call') {
    if (this.open === k) this.hide();
    else if (k === 'buy') this.buy();
    else if (this.ses?.me.alive && this.ses.mode !== 'range') {
      this.buildCall();
      this.show('call');
    }
  }
  ready() {
    const g = this.game(),
      on = !g.my?.ready;
    if (this.ses?.head?.phase !== 0 || this.ses.mode !== 'ignition') return;
    this.tell({ t: 'ready', on });
    this.mix.play('ui_confirm', 'interface', 0.8);
    if (on) this.hide();
  }
  private pickGate(i: number) {
    this.tell({ t: 'gate', id: i });
    this.mix.play('ui_gatePick', 'interface', 1);
    this.hide();
    if (this.s.game.autoBuy) this.buy();
  }
  private price(id: string): number {
    const s = this.ses!,
      a = AGENTS[s.me.agent]!;
    return id === 'plate1'
      ? PLATE[1]!.price
      : id === 'plate2'
        ? PLATE[2]!.price
        : id === 'ab1'
          ? a.a[0].price
          : id === 'ab2'
            ? a.a[1].price
            : WEAPONS.find((w) => w?.key === id)!.price;
  }
  private state(id: string): 'own' | 'poor' | 'max' | '' {
    const s = this.ses!,
      me = s.me,
      free = s.mode !== 'ignition',
      a = AGENTS[me.agent]!.a,
      w = WEAPONS.find((q) => q?.key === id);
    if (w) {
      if ((w.slot === 1 ? me.c.prim : me.c.side) === w.id) return 'own';
      const old = WEAPONS[w.slot === 1 ? me.c.prim : me.c.side],
        back = old && s.spent.includes(old.key) ? old.price : 0;
      return !free && me.money + back < w.price ? 'poor' : '';
    }
    if (id.startsWith('plate')) {
      const n = id === 'plate1' ? 25 : 50;
      if (me.plate >= n) return 'own';
    } else {
      const i = id === 'ab1' ? 0 : 1;
      if ((i ? me.k.c2 : me.k.c1) >= a[i].max) return 'max';
    }
    return !free && me.money < this.price(id) ? 'poor' : '';
  }
  private purchase(id: string) {
    const st = this.state(id);
    if (st) {
      this.mix.play('ui_deny', 'interface', 0.7);
      this.describe(id, st === 'poor' ? 'Not enough money.' : st === 'own' ? 'You already have this.' : 'You carry the maximum.');
      return;
    }
    this.tell({ t: 'buy', id });
    this.describe(id);
  }
  private refund(id: string) {
    if (this.ses!.spent.includes(id)) {
      this.tell({ t: 'sell', id });
      this.mix.play('ui_back', 'interface', 0.9);
    } else this.mix.play('ui_deny', 'interface', 0.6);
  }
  private recommended() {
    const s = this.ses!,
      m = s.me,
      l = advise(m.money, m.c.prim, m.plate, [m.k.c1, m.k.c2], m.agent, s.head!.round);
    if (s.mode !== 'ignition') {
      this.purchase('temper');
      return;
    }
    for (const id of l) this.tell({ t: 'buy', id });
    if (!l.length) {
      this.mix.play('ui_deny', 'interface', 0.5);
      this.info.replaceChildren(
        h(
          'p',
          null,
          m.c.prim && m.plate >= 50
            ? 'You have everything you need.'
            : 'Save this round. With what you keep you can afford a rifle next time.',
        ),
      );
    }
  }

  private describe(id: string, warn = '') {
    const s = this.ses,
      w = WEAPONS.find((q) => q?.key === id);
    if (!s || !this.info) return;
    let body: (Node | null)[];
    if (w) {
      const all = w.pellets > 1,
        near = all ? `${w.dmg * w.pellets} up close if every pellet lands` : `${w.dmg} body, ${Math.round(w.dmg * w.head)} head`;
      const t = (p: number) =>
        all ? '' : `${hitsToKill(w, 'head', 20, p)} to the head or ${hitsToKill(w, 'body', 20, p)} to the body`;
      body = [
        h('h4', null, w.name, h('small', null, w.cls)),
        h('p', null, w.blurb),
        h(
          'dl',
          null,
          h('dt', null, 'Damage'),
          h('dd', null, near),
          !all && h('dt', null, 'Hits to kill at 20 m'),
          !all && h('dd', null, `${t(0)}; against heavy plate, ${t(50)}`),
          h('dt', null, 'Magazine'),
          h('dd', null, `${w.mag}, ${w.rpm} a minute`),
        ),
      ];
    } else if (id.startsWith('plate')) {
      const p = PLATE[id === 'plate1' ? 1 : 2]!;
      body = [
        h('h4', null, p.name),
        h(
          'p',
          null,
          `Takes two thirds of each hit until ${p.hp} points are used up. What is left carries over if you survive the round.`,
        ),
      ];
    } else {
      const a = AGENTS[s.me.agent]!.a[id === 'ab1' ? 0 : 1];
      body = [
        h('h4', null, a.name, h('small', null, a.free ? `${a.free} free each round` : 'Bought')),
        h('p', null, a.blurb),
        h('p.dim', null, `How it is beaten: ${a.counter}`),
      ];
    }
    fill(this.info, warn ? h('p.warn', null, warn) : null, body);
  }
  private buildBuy() {
    const s = this.ses!,
      free = s.mode !== 'ignition',
      a = AGENTS[s.me.agent]!,
      item = (id: string, name: string, sub: string, pic: HTMLElement, key: string) =>
        h(
          'button.item',
          {
            'data-hit': '1',
            'data-id': id,
            type: 'button',
            onclick: () => this.purchase(id),
            oncontextmenu: (e: Event) => {
              e.preventDefault();
              this.refund(id);
            },
          },
          h('kbd', null, key),
          pic,
          h('b', null, name),
          h('small', null, sub),
          h('span.price', null, free || !this.price(id) ? 'Free' : money(this.price(id))),
        ),
      gun = (k: string) => {
        const w = WEAPONS.find((q) => q?.key === k)!;
        return item(k, w.name, w.cls, art(k), BUYS.find((q) => q[1] === k)![0].slice(5));
      };
    this.info = h('.info', null, h('p', null, 'Point at something to see what it does.'));
    this.cash = h('b.money');
    this.left = h('span');
    const B = this.s.ctl.binds;
    const H = s.head!;
    fill(
      this.box.buy,
      h(
        'header',
        null,
        h('h3', null, free ? 'Loadout' : 'Buy'),
        free
          ? null
          : h(
              'span.role',
              null,
              H.attack === s.team
                ? H.bombPid === s.pid
                  ? 'You attack and carry the Igniter'
                  : 'You attack this round'
                : 'You defend this round',
            ),
        this.left,
        free ? null : this.cash,
      ),
      h(
        '.cols',
        null,
        h(
          'section',
          null,
          h('h5', null, 'Sidearms'),
          h('.grid', null, gun('rivet'), gun('anvil')),
          h('h5', null, 'Primary weapons'),
          h('.grid', null, ['sinter', 'slag', 'temper', 'ingot', 'awl'].map(gun)),
        ),
        h(
          'section.side',
          null,
          h('h5', null, 'Protection'),
          h(
            '.grid.one',
            null,
            item('plate1', PLATE[1]!.name, '25 points', icon('plate'), '8'),
            item('plate2', PLATE[2]!.name, '50 points', icon('plate'), '9'),
          ),
          h('h5', null, a.name + '’s abilities'),
          h(
            '.grid.one',
            null,
            [0, 1].map((i) => {
              const b = a.a[i]!;
              return b.price
                ? item(
                    i ? 'ab2' : 'ab1',
                    b.name,
                    b.free ? `${b.free} free, up to ${b.max}` : `Up to ${b.max}`,
                    abArt(b.id),
                    SHORT(B[i ? 'ab2' : 'ab1'][0]),
                  )
                : h(
                    '.item.fixed',
                    { 'data-hit': '1', 'data-id': i ? 'ab2' : 'ab1' },
                    abArt(b.id),
                    h('b', null, b.name),
                    h('small', null, 'Free every round'),
                  );
            }),
          ),
        ),
        this.info,
      ),
      s.mode === 'range'
        ? h(
            'footer',
            null,
            h(
              'button.btn',
              {
                'data-hit': '1',
                type: 'button',
                onclick: () => {
                  this.rangeMove = !this.rangeMove;
                  this.tell({ t: 'range', move: this.rangeMove });
                },
              },
              'Moving targets on or off',
            ),
            [0, 25, 50].map((p) =>
              h(
                'button.btn',
                { 'data-hit': '1', type: 'button', onclick: () => this.tell({ t: 'range', plate: p }) },
                p ? `Targets with ${p} plate` : 'Targets without plate',
              ),
            ),
            h(
              'button.btn',
              {
                'data-hit': '1',
                type: 'button',
                onclick: () => {
                  this.tell({ t: 'range', reset: true });
                  this.game().accuracy = { shots: 0, hits: 0, heads: 0 };
                },
              },
              'Reset accuracy',
            ),
            h(
              'button.btn',
              { 'data-hit': '1', type: 'button', onclick: () => this.hide() },
              h('kbd', null, SHORT(B.buy[0])),
              ' Close',
            ),
          )
        : h(
            'footer',
            null,
            h(
              'button.btn.main',
              { 'data-hit': '1', type: 'button', onclick: () => this.recommended() },
              h('kbd', null, SHORT(B.reload[0])),
              free ? ' Rifle' : ' Buy what I can afford',
            ),
            !free &&
              h(
                'button.btn',
                { 'data-hit': '1', type: 'button', onclick: () => this.ready() },
                h('kbd', null, SHORT(B.ready[0])),
                ' Ready',
              ),
            h(
              'button.btn',
              { 'data-hit': '1', type: 'button', onclick: () => this.hide() },
              h('kbd', null, SHORT(B.buy[0])),
              ' Close',
            ),
            !free && h('span.dim', null, 'Right-click something you bought this round to refund it.'),
          ),
      h('.mates'),
    );
    this.sig = '';
    this.refresh = 0;
  }
  private rangeMove = true;
  private buildCall() {
    fill(
      this.box.call,
      h('h5', null, 'Tell your team'),
      h(
        'ol',
        null,
        CALLS.map((c, i) => h('li', null, h('kbd', null, i + 1), ' ', c)),
      ),
      h('p.dim', null, 'Bots on your team listen too.'),
    );
  }
  private buildGate() {
    const s = this.ses!,
      b = s.def.bounds,
      at = (v: number, a: number, c: number) => `${(((v - a) / (c - a)) * 100).toFixed(1)}%`;
    this.gateLeft = h('b');
    const marks: HTMLElement[] = [];
    const pick = (i: number, name: string) => {
      const [what, so] = GATE[name] ?? ['', ''];
      return h(
        'button.item',
        {
          'data-hit': '1',
          type: 'button',
          onclick: () => this.pickGate(i),
          onpointerenter: () => marks.forEach((m, k) => flag(m, 'on', k === i)),
        },
        h('kbd', null, i + 1),
        h('b', null, title(name)),
        h('small', null, what),
        h('small.dim', null, so),
      );
    };
    s.def.gates.forEach((g, i) => {
      const [x0, , z0, x1, , z1] = g.box;
      marks.push(
        h(
          'i.gm' + (x1 - x0 > z1 - z0 ? '' : '.v'),
          { style: { left: at((x0 + x1) / 2, b.x0, b.x1), top: at((z0 + z1) / 2, b.z0, b.z1) } },
          h('span', null, i + 1),
        ),
      );
    });
    fill(
      this.box.gate,
      h(
        'header',
        null,
        h('h3', null, 'Seal a gate'),
        h('span', null, 'Your team lost the last round, so you shape this one. '),
        this.gateLeft,
      ),
      h(
        '.pick',
        null,
        h('.plan', null, h('img', { src: `assets/ui/map_${s.mapId}.png`, alt: '' }), marks),
        h(
          '.grid.one',
          null,
          s.def.gates.map((g, i) => pick(i, g.name)),
        ),
      ),
    );
  }

  // ---- Every frame -------------------------------------------------------------------------------------
  frame(dt: number) {
    const s = this.ses,
      H = s?.head;
    if (!s || !H) {
      if (this.open) this.hide();
      return;
    }
    if (this.open === 'buy' && !this.canBuy) this.hide();
    if (this.open === 'gate' && (H.phase !== 0 || H.gate >= 0 || H.chooser !== s.team)) {
      this.hide();
      if (this.s.game.autoBuy && H.phase === 0) this.buy();
    }
    if (this.open === 'call' && !s.me.alive) this.hide();
    if (s.mode === 'ignition' && H.phase === 0 && s.me.alive && this.autoed !== H.round && this.ctl.locked && !this.open) {
      this.autoed = H.round;
      if (H.chooser === s.team && H.gate < 0) {
        this.buildGate();
        this.show('gate');
      } else if (this.s.game.autoBuy) this.buy();
    }
    if (H.phase !== 0) this.autoed = -1;
    if ((this.refresh -= dt) > 0) return;
    this.refresh = 0.1;
    if (this.open === 'gate') text(this.gateLeft, `${Math.ceil(H.gateTimer)} s`);
    if (this.open === 'buy') {
      const m = s.me;
      if (s.mode === 'ignition') {
        text(this.cash, money(m.money));
        text(this.left, `${Math.ceil(H.clock)} s left`);
      }
      const sig = `${m.money}|${m.c.prim}|${m.c.side}|${m.plate}|${m.k.c1}|${m.k.c2}|${s.spent.join()}|${s.roster.map((r) => r.money + ':' + r.w + r.ready).join()}`;
      if (sig !== this.sig) {
        this.sig = sig;
        for (const e of this.box.buy.querySelectorAll<HTMLElement>('button.item')) {
          const id = e.dataset.id!,
            st = this.state(id);
          flag(e, 'own', st === 'own' || st === 'max');
          flag(e, 'poor', st === 'poor');
          flag(e, 'spent', s.spent.includes(id));
        }
        const mates = this.box.buy.querySelector('.mates')!;
        fill(
          mates,
          s.mode === 'ignition'
            ? s.roster
                .filter((r) => r.team === s.team && r.id !== s.pid)
                .map((r) =>
                  h(
                    '.mate' + (r.ready ? '.ready' : ''),
                    null,
                    face(r.agent),
                    h('b', null, r.name),
                    h('small', null, money(r.money)),
                    WEAPONS[r.w] ? art(WEAPONS[r.w]!.key) : null,
                  ),
                )
            : null,
        );
      }
    }
    if (this.scoreOn) this.score(true);
  }
  score(on: boolean) {
    const s = this.ses;
    this.scoreOn = on && !!s?.head;
    this.box.score.hidden = !this.scoreOn;
    if (this.scoreOn) fill(this.box.score, scoreTable(this.game()));
  }
  end() {
    this.hide();
    this.score(false);
    this.autoed = -1;
  }
}

const MODE: Record<string, string> = { ignition: 'Ignition', tdm: 'Team deathmatch', range: 'Proving hall' };
export function scoreTable(g: Game, final = false): HTMLElement {
  const s = g.ses!,
    H = s.head!,
    rounds = Math.max(1, H.round - (H.phase <= 2 ? 1 : 0)),
    ign = s.mode === 'ignition',
    side = (t: number) => {
      const mine = t === s.team,
        l = s.roster.filter((r) => r.team === t).sort((a, b) => b.k * 2 + b.a - (a.k * 2 + a.a) || b.dmg - a.dmg);
      return h(
        'section' + (mine ? '.ally' : '.foe'),
        null,
        h(
          'h4',
          null,
          h('span', null, mine ? 'Your team' : 'Opponents'),
          ign && h('small', null, H.attack === t ? 'Attacking' : 'Defending'),
          h('b', null, H.score[t]!),
        ),
        h(
          'table',
          null,
          h(
            'thead',
            null,
            h(
              'tr',
              null,
              h('th', null, 'Player'),
              mine && !final ? h('th.wide', null, 'Weapon') : null,
              h('th', null, 'Kills'),
              h('th', null, 'Deaths'),
              h('th', null, 'Assists'),
              h('th', null, ign ? 'Damage a round' : 'Damage'),
              ign && mine && !final ? h('th', null, 'Money') : null,
              g.online ? h('th', null, 'Ping') : null,
            ),
          ),
          h(
            'tbody',
            null,
            l.map((r) => row(r, mine)),
          ),
        ),
      );
    },
    row = (r: RosterRow, mine: boolean) => {
      const alive = r.id === s.pid ? s.me.alive : r.alive;
      return h(
        'tr' + (r.id === s.pid ? '.me' : '') + (alive || !ign || final ? '' : '.out'),
        null,
        h(
          'td',
          null,
          h(
            '.who',
            null,
            face(r.agent),
            h('b', null, r.name),
            r.bot ? h('em', null, 'Bot') : !r.on ? h('em', null, 'Reconnecting') : null,
          ),
        ),
        mine && !final ? h('td.wide', null, WEAPONS[r.w] && alive ? art(WEAPONS[r.w]!.key) : '') : null,
        h('td', null, r.k),
        h('td', null, r.d),
        h('td', null, r.a),
        h('td', null, ign ? Math.round(r.dmg / rounds) : r.dmg),
        ign && mine && !final ? h('td', null, money(r.money)) : null,
        g.online ? h('td', null, r.bot ? '' : r.ping) : null,
      );
    };
  return h(
    '.table',
    null,
    h(
      'header',
      null,
      h('h3', null, MODE[s.mode]),
      h(
        'span',
        null,
        s.mode === 'range'
          ? ''
          : `Cradle${ign ? `, round ${H.round}` : ''}${H.phase === 1 || s.mode === 'tdm' ? `, ${clock(H.clock)} left` : ''}`,
      ),
    ),
    s.mode === 'range' ? side(s.team) : [side(s.team), side(1 - s.team)],
  );
}
