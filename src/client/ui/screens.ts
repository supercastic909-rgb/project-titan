// Full-screen moments: loading, capture prompt, pause, results and problems.
import { face, fill, flag, h, money, text } from './dom.ts';
import { full, fullscreen, settingsView, type SettingsHost } from './settings.ts';
import { scoreTable } from './panels.ts';
import type { Game } from '../app/game.ts';
import type { Reward } from '../app/profile.ts';
import { AGENTS } from '../../shared/agents.ts';

const TIPS = [
  'Stop before you shoot. Rifles are only accurate below walking pace.',
  'Recoil is a fixed path. Pull against it and it goes where you want.',
  'Smoke hides both sides. Listen before you walk through it.',
  'A headshot from the TEMPER kills through any plate.',
  'Whoever loses a round seals a gate. Think about which way you want them to come.',
  'Defusing halfway keeps your progress. Tap it, step back, and see who peeks.',
  'Sprinting is loud and your weapon takes a moment to come up.',
  'Turn away from a flare and it does nothing.',
  'The INGOT gets steadier the longer it fires.',
  'Shoot the dart before it pings and it tells them nothing.',
  'Footsteps change with the floor. Grates ring, gravel crunches.',
  'The bulkhead has six hundred points. Two rifles go through it in seconds.',
];
export class Screens {
  root = h('.screens');
  private load = h('.load');
  private bar = h('i');
  private what = h('span');
  private cap = h('button.capture', { type: 'button' });
  private pauseBox = h('.pause');
  private res = h('.results');
  private note = h('.notice', { role: 'status' });
  private bad = h('.problem', { role: 'alert' });
  private noteT = 0;
  busy = false;
  onCapture: () => void = () => {};
  constructor() {
    this.cap.addEventListener('click', () => this.onCapture());
    for (const e of [this.load, this.cap, this.pauseBox, this.res, this.note, this.bad]) {
      e.hidden = true;
      this.root.appendChild(e);
    }
  }
  loading(name: string | null, sub = '') {
    this.load.hidden = !name;
    this.busy = !!name;
    if (!name) return;
    text(this.what, '');
    this.bar.style.transform = 'scaleX(0)';
    fill(
      this.load,
      h(
        'div',
        null,
        h('h1', null, name),
        sub ? h('p', null, sub) : null,
        h('.bar', null, this.bar),
        this.what,
        h('p.tip', null, TIPS[Math.floor(Math.random() * TIPS.length)]),
      ),
    );
  }
  progress(f: number, what = '') {
    this.bar.style.transform = `scaleX(${Math.min(1, f).toFixed(3)})`;
    if (what) text(this.what, what);
  }
  capture(on: boolean, why = 'Click to play') {
    this.cap.hidden = !on;
    if (on) fill(this.cap, h('strong', null, why), h('span', null, 'The game takes the mouse. Press Esc to get it back.'));
  }
  get paused() {
    return !this.pauseBox.hidden;
  }
  get showing() {
    return !this.res.hidden;
  }
  notice(t: string, secs = 4) {
    text(this.note, t);
    this.note.hidden = false;
    clearTimeout(this.noteT);
    this.noteT = window.setTimeout(() => {
      this.note.hidden = true;
    }, secs * 1000);
  }
  onProblem: () => void = () => {};
  private badKey = '';
  get trouble() {
    return !this.bad.hidden;
  }
  problem(title: string | null, body = '', act?: [string, () => void], also?: [string, () => void]) {
    const key = title ? title + body : '',
      same = key === this.badKey && !this.bad.hidden;
    this.badKey = key;
    this.bad.hidden = !title;
    if (title) this.onProblem();
    if (title && !same)
      fill(
        this.bad,
        h(
          'div',
          null,
          h('h2', null, title),
          h('p', null, body),
          h(
            '.go',
            null,
            act ? h('button.btn.main', { type: 'button', onclick: act[1] }, act[0]) : null,
            also ? h('button.btn', { type: 'button', onclick: also[1] }, also[0]) : null,
          ),
        ),
      );
  }
  pause(
    o:
      | { on: false }
      | {
          on: true;
          g: Game;
          H: SettingsHost;
          resume(): void;
          leave(): void;
          restart: (() => void) | null;
          agent(i: number): void;
        },
  ) {
    this.pauseBox.hidden = !o.on;
    document.body.classList.toggle('covered', o.on);
    if (!o.on) {
      fill(this.pauseBox);
      return;
    }
    const { g } = o,
      s = g.ses!,
      main = () => {
        const next = s.mode === 'ignition' ? 'Changes at the start of the next round.' : 'Changes when you next come back.';
        fill(
          this.pauseBox,
          h(
            '.sheetp',
            null,
            h('h1', null, 'Paused'),
            h('p', null, g.online ? 'The match goes on while you are here.' : 'Everything has stopped.'),
            h(
              '.col',
              null,
              h('button.btn.main', { type: 'button', onclick: o.resume }, 'Back to the match'),
              h('button.btn', { type: 'button', onclick: set }, 'Settings'),
              full.can
                ? h(
                    'button.btn',
                    { type: 'button', onclick: () => void fullscreen(!full.want).then(main) },
                    full.want ? 'Leave fullscreen' : 'Fullscreen',
                  )
                : null,
              o.restart ? h('button.btn', { type: 'button', onclick: o.restart }, 'Start over') : null,
              h('button.btn', { type: 'button', onclick: o.leave }, 'Leave the match'),
            ),
            h('h5', null, 'Agent'),
            h(
              '.who3',
              null,
              AGENTS.map((a) =>
                h(
                  'button' + (a.id === g.s.agent ? '.on' : ''),
                  {
                    type: 'button',
                    onclick: () => {
                      o.agent(a.id);
                      main();
                    },
                  },
                  face(a.id),
                  h('b', null, a.name),
                  h('small', null, a.role),
                ),
              ),
            ),
            h('small.note', null, next),
          ),
        );
      },
      set = () =>
        fill(
          this.pauseBox,
          h(
            '.sheetp.big',
            null,
            h('header', null, h('h1', null, 'Settings'), h('button.btn', { type: 'button', onclick: main }, 'Done')),
            settingsView(o.H),
          ),
        );
    main();
  }
  results(
    o:
      | { on: false }
      | {
          on: true;
          g: Game;
          won: boolean;
          draw: boolean;
          reward: Reward;
          again: [string, () => void];
          leave(): void;
          note?: string;
        },
  ) {
    this.res.hidden = !o.on;
    document.body.classList.toggle('covered', o.on);
    if (!o.on) {
      fill(this.res);
      return;
    }
    const { g, reward: r } = o,
      s = g.ses!,
      sc = s.head!.score,
      up = r.after.level > r.before.level,
      bar = h('i', { style: { transform: `scaleX(${up ? 0 : r.before.into / r.before.need})` } });
    fill(
      this.res,
      h(
        '.inner',
        null,
        h(
          'header',
          null,
          h('h1' + (o.draw ? '' : o.won ? '.won' : '.lost'), null, o.draw ? 'Draw' : o.won ? 'Victory' : 'Defeat'),
          h('p.final', null, `${sc[s.team]} to ${sc[1 - s.team]}`),
        ),
        h(
          '.split',
          null,
          scoreTable(g, true),
          h(
            'aside',
            null,
            h('h4', null, h('span', null, `Level ${r.after.level}`), h('b', null, `+${money(r.total)} XP`)),
            h('.bar', null, bar),
            h('small', null, `${money(r.after.into)} of ${money(r.after.need)}`),
            h(
              'ul.xpl',
              null,
              r.lines.map(([n, v]) => h('li', null, h('span', null, n), h('b', null, money(v)))),
            ),
            up ? h('p.gain', null, `You reached level ${r.after.level}.`) : null,
            r.unlocked.length ? h('p.gain', null, `New finish: ${r.unlocked.join(', ')}.`) : null,
          ),
        ),
        h(
          '.go',
          null,
          h('button.btn.main', { type: 'button', onclick: o.again[1] }, o.again[0]),
          h('button.btn', { type: 'button', onclick: o.leave }, 'Main menu'),
          o.note ? h('span.note', null, o.note) : null,
        ),
      ),
    );
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        bar.style.transform = `scaleX(${r.after.into / r.after.need})`;
      }),
    );
    flag(this.res, 'win', o.won);
  }
}
