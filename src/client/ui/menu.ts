// The main menu: play, agents, armory, profile, settings and the online lobby. The 3D scene behind it shows the current choice.
import { art, face, fill, flag, h, icon, money, text } from './dom.ts';
import { abArt, hitsToKill } from './panels.ts';
import { full, fullscreen, settingsView, type SettingsHost, type Tab } from './settings.ts';
import { saveSettings } from '../app/settings.ts';
import { ACHIEVEMENTS, DAILY, FINISHES, masteryOf, type Profile } from '../app/profile.ts';
import type { RoomOpts, ToClient } from '../../shared/net/protocol.ts';
import { AGENTS } from '../../shared/agents.ts';
import { kick, rangeMul, W, WEAPONS, type Weapon } from '../../shared/weapons.ts';
import { RULES } from '../../shared/sim.ts';

export type Page = 'Play' | 'Agents' | 'Armory' | 'Profile' | 'Settings';
export interface Net {
  state: 'checking' | 'up' | 'none';
  players: number;
}
export interface MenuHost extends SettingsHost {
  profile: Profile;
  net: Net;
  solo(o: RoomOpts): void;
  quick(m: 'ignition' | 'tdm'): void;
  host(o: RoomOpts): void;
  join(code: string): void;
  lobby: Extract<ToClient, { t: 'lobby' }> | null;
  lobbyDo(what: 'start' | 'leave' | 'team' | 'opts', v?: unknown): void;
  scene(agent: number, gun: number): void;
  mobile: boolean;
}
export const LEVELS: [string, string][] = [
  ['Recruit', 'Slow to react, sprays wide. For learning the map.'],
  ['Regular', 'Fair aim, plays as a team. A good first match.'],
  ['Veteran', 'Fast, controls recoil, uses abilities well.'],
  ['Elite', 'Very fast and precise. Still sees and hears only what a player could.'],
];
const PAGES: Page[] = ['Play', 'Agents', 'Armory', 'Profile', 'Settings'];

export class Menu {
  root: HTMLElement;
  page: Page = 'Play';
  private H: MenuHost;
  private main = h('main.page');
  private nav = h('nav', { 'aria-label': 'Main' });
  private tag = h('button.tagp', { type: 'button' });
  private mode: 'ignition' | 'tdm' | 'range' | 'private' = 'ignition';
  private size = 5;
  gun: number = W.TEMPER;
  private tab: Tab = 'Video';
  constructor(H: MenuHost) {
    this.H = H;
    for (const p of PAGES) this.nav.appendChild(h('button', { type: 'button', onclick: () => this.show(p) }, p));
    this.tag.addEventListener('click', () => this.show('Profile'));
    const fill = full.can
      ? h(
          'button.fillb',
          { type: 'button', title: 'Fullscreen', 'aria-label': 'Fullscreen', onclick: () => void fullscreen() },
          icon('full'),
        )
      : null;
    this.root = h('.menu', null, h('header.top', null, h('.logo', null, 'Project Titan'), this.nav, fill, this.tag), this.main);
  }
  show(p: Page, tab?: Tab) {
    if (this.H.lobby && p !== 'Play') {
      /* a lobby stays open behind other pages */
    }
    this.page = p;
    if (tab) this.tab = tab;
    this.H.ctl.rebinding = null;
    for (const b of this.nav.children) {
      flag(b, 'on', b.textContent === p);
      if (b.textContent === p) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    }
    this.render();
    this.main.scrollTop = 0;
  }
  render() {
    const l = this.H.profile.level,
      s = this.H.s;
    fill(
      this.tag,
      face(s.agent),
      h('span', null, h('b', null, s.name), h('small', null, `Level ${l.level}`)),
      h('i.xp', null, h('i', { style: { transform: `scaleX(${l.into / l.need})` } })),
    );
    this.root.dataset.page = this.page;
    if (this.page === 'Play' && this.H.lobby) this.root.dataset.lobby = '1';
    else delete this.root.dataset.lobby;
    this.H.scene(s.agent, this.page === 'Armory' ? this.gun : W.TEMPER);
    const V = {
      Play: () => (this.H.lobby ? this.lobby(this.H.lobby) : this.play()),
      Agents: () => this.agents(),
      Armory: () => this.armory(),
      Profile: () => this.profile(),
      Settings: () => h('section.wide', null, h('h1', null, 'Settings'), settingsView(this.H, this.tab)),
    }[this.page];
    fill(this.main, V());
  }

  // ---- Play --------------------------------------------------------------------------------------------
  private level() {
    const s = this.H.s,
      note = h('small.note'),
      box = h('.seg', { role: 'radiogroup', 'aria-label': 'Bot difficulty' }),
      paint = () => {
        [...box.children].forEach((b, i) => {
          flag(b, 'on', i === s.level);
          b.setAttribute('aria-checked', String(i === s.level));
        });
        text(note, LEVELS[s.level]![1]);
      };
    LEVELS.forEach(([n], i) =>
      box.appendChild(
        h(
          'button',
          {
            type: 'button',
            role: 'radio',
            onclick: () => {
              s.level = i;
              saveSettings(s);
              paint();
            },
          },
          n,
        ),
      ),
    );
    paint();
    return h('.opt', null, h('b', null, 'Bots'), box, note);
  }
  private sizes(max = 5) {
    const box = h('.seg', { role: 'radiogroup', 'aria-label': 'Team size' }),
      paint = () =>
        [...box.children].forEach((b, i) => {
          flag(b, 'on', i + 1 === this.size);
          b.setAttribute('aria-checked', String(i + 1 === this.size));
        });
    for (let i = 1; i <= max; i++)
      box.appendChild(
        h(
          'button',
          {
            type: 'button',
            role: 'radio',
            onclick: () => {
              this.size = i;
              paint();
            },
          },
          `${i} v ${i}`,
        ),
      );
    paint();
    return h('.opt', null, h('b', null, 'Teams'), box);
  }
  private play(): HTMLElement {
    const H = this.H,
      up = H.net.state === 'up',
      s = H.s,
      solo = (mode: RoomOpts['mode']) => H.solo({ mode, bots: 1, level: s.level, size: this.size }),
      code = h('input.code', {
        type: 'text',
        maxLength: 5,
        placeholder: 'Code',
        'aria-label': 'Lobby code',
        autocomplete: 'off',
        spellcheck: false,
      }) as HTMLInputElement,
      join = () => {
        if (code.value.trim().length === 5) H.join(code.value.trim().toUpperCase());
        else code.focus();
      };
    code.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') join();
    });
    const M: {
      id: 'ignition' | 'tdm' | 'range' | 'private';
      name: string;
      meta: string;
      text: string;
      body: () => (Node | null)[];
    }[] = [
      {
        id: 'ignition',
        name: 'Ignition',
        meta: `First to ${RULES.toWin} rounds`,
        text: 'Attackers carry the Igniter to the Hand or the Heart and guard it until it burns. Defenders stop them. The team that loses a round seals one of three gates for the next one.',
        body: () => [
          this.level(),
          this.sizes(),
          h(
            '.go',
            null,
            h('button.btn.main', { type: 'button', onclick: () => solo('ignition') }, 'Play with bots'),
            up ? h('button.btn', { type: 'button', onclick: () => H.quick('ignition') }, 'Find people online') : null,
          ),
        ],
      },
      {
        id: 'tdm',
        name: 'Team deathmatch',
        meta: `First to ${RULES.tdmKills}`,
        text: `Any weapon, back in under three seconds, and a gate that moves every ${RULES.tdmGate} seconds. The quickest way to warm up.`,
        body: () => [
          this.level(),
          this.sizes(),
          h(
            '.go',
            null,
            h('button.btn.main', { type: 'button', onclick: () => solo('tdm') }, 'Play with bots'),
            up ? h('button.btn', { type: 'button', onclick: () => H.quick('tdm') }, 'Find people online') : null,
          ),
        ],
      },
      {
        id: 'range',
        name: 'Proving hall',
        meta: 'Practice',
        text: 'Every weapon for free, still and moving targets at 10 to 40 meters, a wall to learn recoil on and a movement course.',
        body: () => [h('.go', null, h('button.btn.main', { type: 'button', onclick: () => solo('range') }, 'Start practice'))],
      },
      {
        id: 'private',
        name: 'Private match',
        meta: up ? 'With friends' : 'Needs a server',
        text: up
          ? 'Open a lobby, share its code, choose the rules together.'
          : H.net.state === 'checking'
            ? 'Looking for a game server…'
            : 'This page runs on its own, without a game server, so every match here is against bots. The same game goes online when it is started with its server. The README shows how.',
        body: () =>
          up
            ? [
                h(
                  '.go',
                  null,
                  h(
                    'button.btn.main',
                    { type: 'button', onclick: () => H.host({ mode: 'ignition', bots: 1, level: s.level, size: 5 }) },
                    'Open a lobby',
                  ),
                  h('.joinbox', null, code, h('button.btn', { type: 'button', onclick: join }, 'Join')),
                ),
              ]
            : [],
      },
    ];
    return h(
      'section',
      null,
      H.mobile
        ? h(
            'p.warnbox',
            null,
            'Titan is played with a mouse and keyboard. You can look around here, then open it on a computer to play.',
          )
        : null,
      h(
        '.modes',
        null,
        M.map((m) => {
          const on = m.id === this.mode;
          return h(
            'article.mode' + (on ? '.on' : ''),
            null,
            h(
              'button.head',
              {
                type: 'button',
                'aria-expanded': on,
                onclick: () => {
                  this.mode = m.id;
                  this.render();
                },
              },
              h('h2', null, m.name),
              h('span', null, m.meta),
            ),
            on ? h('.body', null, h('p', null, m.text), m.body()) : null,
          );
        }),
      ),
      h(
        'p.foot',
        null,
        up ? `Server online, ${H.net.players} connected. ` : '',
        `Graphics: ${s.preset === 'custom' ? 'Custom' : s.preset[0]!.toUpperCase() + s.preset.slice(1)}. `,
        h(
          'button.link',
          { type: 'button', onclick: () => this.show('Settings', 'Video') },
          H.last ? 'Change' : 'Test this computer',
        ),
      ),
    );
  }
  private lobby(L: Extract<ToClient, { t: 'lobby' }>): HTMLElement {
    const H = this.H,
      o = L.opts,
      me = L.members.find((m) => m.you),
      seg = <T>(label: string, all: [T, string][], v: T, k: keyof RoomOpts) =>
        h(
          '.opt',
          null,
          h('b', null, label),
          h(
            '.seg' + (L.host ? '' : '.off'),
            null,
            all.map(([x, n]) =>
              h(
                'button' + (x === v ? '.on' : ''),
                { type: 'button', disabled: !L.host, onclick: () => H.lobbyDo('opts', { [k]: x }) },
                n,
              ),
            ),
          ),
        ),
      team = (t: number) =>
        h(
          '.team' + (me?.team === t ? '.ally' : ''),
          null,
          h('h4', null, t ? 'Starts defending' : 'Starts attacking'),
          h(
            'ul',
            null,
            L.members
              .filter((m) => m.team === t)
              .map((m) =>
                h(
                  'li',
                  null,
                  face(m.agent),
                  h('b', null, m.name),
                  m.host ? h('em', null, 'Host') : null,
                  m.you ? h('em', null, 'You') : null,
                ),
              ),
            Array.from(
              { length: Math.max(0, (o.mode === 'range' ? 1 : o.size) - L.members.filter((m) => m.team === t).length) },
              () => h('li.empty', null, o.bots ? 'Bot' : 'Open seat'),
            ),
          ),
          me?.team !== t ? h('button.btn', { type: 'button', onclick: () => H.lobbyDo('team', t) }, 'Move here') : null,
        );
    return h(
      'section.wide',
      null,
      h('.lobbyhead', null, h('h1', null, 'Lobby'), h('.bigcode', { title: 'Share this code' }, L.code)),
      h('p', null, 'Friends open the game from the same address, choose Private match and type this code.'),
      h('.teams', null, team(0), team(1)),
      seg(
        'Mode',
        [
          ['ignition', 'Ignition'],
          ['tdm', 'Team deathmatch'],
        ] as [RoomOpts['mode'], string][],
        o.mode,
        'mode',
      ),
      seg(
        'Teams',
        [1, 2, 3, 4, 5].map((n) => [n, `${n} v ${n}`]),
        o.size,
        'size',
      ),
      seg(
        'Empty seats',
        [
          [1, 'Bots'],
          [0, 'Stay empty'],
        ],
        o.bots,
        'bots',
      ),
      o.bots
        ? seg(
            'Bots',
            LEVELS.map((l, i) => [i, l[0]]),
            o.level,
            'level',
          )
        : null,
      h(
        '.go',
        null,
        L.host
          ? h('button.btn.main', { type: 'button', onclick: () => H.lobbyDo('start') }, 'Start the match')
          : h('p.note', null, 'The host starts the match.'),
        h('button.btn', { type: 'button', onclick: () => H.lobbyDo('leave') }, 'Leave'),
      ),
    );
  }

  // ---- Agents ------------------------------------------------------------------------------------------
  private agents(): HTMLElement {
    const s = this.H.s,
      a = AGENTS[s.agent]!;
    return h(
      'section',
      null,
      h('h1', null, 'Agents'),
      h(
        '.who3',
        { role: 'radiogroup', 'aria-label': 'Agent' },
        AGENTS.map((q) =>
          h(
            'button' + (q.id === s.agent ? '.on' : ''),
            {
              type: 'button',
              role: 'radio',
              'aria-checked': String(q.id === s.agent),
              onclick: () => {
                s.agent = q.id;
                saveSettings(s);
                this.H.live();
                this.render();
                this.H.mix.play('ui_confirm', 'interface', 0.7);
              },
            },
            face(q.id),
            h('b', null, q.name),
            h('small', null, q.role),
          ),
        ),
      ),
      h(
        'article.sheet',
        null,
        h('h2', null, a.name, h('small', null, a.role)),
        h('p', null, a.bio),
        a.a.map((b) =>
          h(
            '.abl',
            null,
            abArt(b.id),
            h(
              'div',
              null,
              h('b', null, b.name),
              h(
                'small',
                null,
                b.price
                  ? `${b.free ? `${b.free} free each round, then ${money(b.price)}` : `${money(b.price)} each`}, up to ${b.max}`
                  : 'Free every round',
              ),
              h('p', null, b.blurb),
              h('p.dim', null, `How it is beaten: ${b.counter}`),
            ),
          ),
        ),
        h('p.note', null, 'Abilities open space. They never do damage: kills come from aim and position.'),
      ),
    );
  }

  // ---- Armory ------------------------------------------------------------------------------------------
  private armory(): HTMLElement {
    const w = WEAPONS[this.gun]!,
      P = this.H.profile,
      m = P.d.guns[w.key] ?? { kills: 0, heads: 0 },
      r = masteryOf(m.kills),
      melee = w.mode === 'melee',
      bar = (n: string, v: number, t: string) =>
        h(
          '.stat',
          null,
          h('span', null, n),
          h('.bar', null, h('i', { style: { transform: `scaleX(${Math.max(0.03, Math.min(1, v))})` } })),
          h('b', null, t),
        );
    const cell = (part: 'head' | 'body' | 'leg', d: number, p: number) =>
        h(
          'td',
          null,
          w.pellets > 1
            ? Math.round(w.dmg * (part === 'head' ? w.head : part === 'leg' ? w.leg : 1) * rangeMul(w, d))
            : hitsToKill(w, part, d, p),
        ),
      D = w.pellets > 1 ? [5, 10, 20] : [10, 25, 45];
    return h(
      'section',
      null,
      h('h1', null, 'Armory'),
      h(
        '.rack',
        { role: 'radiogroup', 'aria-label': 'Weapon' },
        WEAPONS.filter(Boolean).map((q) =>
          h(
            'button' + (q.id === this.gun ? '.on' : ''),
            {
              type: 'button',
              role: 'radio',
              'aria-checked': String(q.id === this.gun),
              onclick: () => {
                this.gun = q.id;
                this.render();
                this.H.mix.play('ui_click', 'interface', 0.5);
              },
            },
            art(q.key),
            h('b', null, q.name),
          ),
        ),
      ),
      h(
        'article.sheet',
        null,
        h('h2', null, w.name, h('small', null, `${w.cls}${w.price ? `, ${money(w.price)}` : ', free'}`)),
        h('p', null, w.blurb),
        melee
          ? null
          : h(
              '.split',
              null,
              h(
                'div',
                null,
                bar('Body damage', (w.dmg * w.pellets) / 155, w.pellets > 1 ? `${w.dmg} × ${w.pellets}` : String(w.dmg)),
                bar('Fire rate', w.rpm / 900, `${w.rpm} a minute`),
                bar('Accuracy standing', 1 - Math.sqrt(w.spread.stand) / 2.2, `${w.spread.stand.toFixed(2)}°`),
                bar('Accuracy moving', 1 - Math.sqrt(w.spread.run) / 3, `${w.spread.run.toFixed(1)}°`),
                bar('Speed carrying it', (w.move - 0.7) / 0.4, `${Math.round(w.move * 100)}%`),
                bar(
                  'Reload',
                  1 - w.reloadEmpty / 5.4,
                  w.shells ? `${w.reload.toFixed(2)} s a shell` : `${w.reload.toFixed(2)} s`,
                ),
              ),
              w.mode === 'auto'
                ? h(
                    'figure',
                    null,
                    spray(w),
                    h('figcaption', null, `${Math.min(30, w.mag)} shots at 10 m with no correction. The same every time.`),
                  )
                : null,
            ),
        melee
          ? h('p', null, `${w.dmg} damage. From behind, one hit kills.`)
          : h(
              'table.dmg',
              null,
              h('caption', null, w.pellets > 1 ? 'Damage of one pellet' : 'Hits to kill, without plate and against heavy plate'),
              h(
                'tr',
                null,
                h('th', null, ''),
                D.map((d) => h('th', { colSpan: w.pellets > 1 ? 1 : 2 }, `${d} m`)),
              ),
              (['head', 'body', 'leg'] as const).map((p) =>
                h(
                  'tr',
                  null,
                  h('th', null, { head: 'Head', body: 'Body', leg: 'Arms and legs' }[p]),
                  D.map((d) => (w.pellets > 1 ? cell(p, d, 0) : [cell(p, d, 0), cell(p, d, 50)])),
                ),
              ),
            ),
        h(
          '.mastery',
          null,
          h('b', null, `Mastery ${r.rank}`),
          h(
            '.bar',
            null,
            h('i', { style: { transform: `scaleX(${r.to > r.from ? (m.kills - r.from) / (r.to - r.from) : 1})` } }),
          ),
          h('small', null, `${m.kills} kills, ${m.heads} to the head`),
        ),
        h('h5', null, 'Finish'),
        h(
          '.finishes',
          null,
          FINISHES.map((f) => {
            const own = P.owns(f.id);
            return h(
              'button' + (P.finish.id === f.id ? '.on' : ''),
              {
                type: 'button',
                disabled: !own,
                title: own ? f.name : `Level ${f.level}`,
                onclick: () => {
                  P.d.finish = f.id;
                  P.save();
                  this.H.live();
                  this.render();
                },
              },
              h('i', { style: { background: `rgb(${f.rgb.map((v) => Math.round(v * 255)).join()})` } }),
              h('span', null, own ? f.name : `Level ${f.level}`),
            );
          }),
        ),
        h('p.note', null, 'Finishes change color only, are earned by playing and show on your own screen.'),
      ),
    );
  }

  // ---- Profile -----------------------------------------------------------------------------------------
  private profile(): HTMLElement {
    const H = this.H,
      P = H.profile,
      d = P.d,
      t = d.t,
      l = P.level,
      s = H.s;
    P.today();
    const name = h('input', {
      type: 'text',
      maxLength: 16,
      value: s.name,
      id: 'pname',
      autocomplete: 'off',
      spellcheck: false,
    }) as HTMLInputElement;
    name.addEventListener('change', () => {
      s.name = name.value.trim().slice(0, 16) || 'Rookie';
      saveSettings(s);
      this.render();
    });
    const per = (a: number, b: number) => (b ? (a / b).toFixed(2) : '0.00'),
      S: [string, string][] = [
        ['Matches', String(t.matches)],
        ['Won', `${t.matches ? Math.round((t.wins / t.matches) * 100) : 0}%`],
        ['Kills', money(t.kills)],
        ['Kills per death', per(t.kills, Math.max(1, t.deaths))],
        ['To the head', `${t.kills ? Math.round((t.heads / t.kills) * 100) : 0}%`],
        ['Accuracy', `${t.shots ? Math.round((t.hits / t.shots) * 100) : 0}%`],
        ['Rounds won', `${t.roundWins} of ${t.rounds}`],
        ['Plants, defuses', `${t.plants}, ${t.defuses}`],
      ];
    const got = ACHIEVEMENTS.filter((a) => d.done[a.id]).length;
    let sure = 0;
    const reset = h(
      'button.link',
      {
        type: 'button',
        onclick: () => {
          if (!sure++) {
            text(reset, 'Really erase everything? Click again');
            setTimeout(() => {
              sure = 0;
              text(reset, 'Erase this profile');
            }, 4000);
            return;
          }
          P.reset();
          H.live();
          this.render();
        },
      },
      'Erase this profile',
    );
    return h(
      'section.wide',
      null,
      h('h1', null, 'Profile'),
      h(
        '.idcard',
        null,
        face(s.agent),
        h(
          'div',
          null,
          h('label', { htmlFor: 'pname' }, 'Name'),
          name,
          h(
            '.lv',
            null,
            h('b', null, `Level ${l.level}`),
            h('.bar', null, h('i', { style: { transform: `scaleX(${l.into / l.need})` } })),
            h('small', null, `${money(l.into)} of ${money(l.need)} XP`),
          ),
        ),
      ),
      h(
        'dl.nums',
        null,
        S.map(([k, v]) => h('div', null, h('dt', null, k), h('dd', null, v))),
      ),
      h(
        '.split',
        null,
        h(
          'div',
          null,
          h('h5', null, 'Today'),
          h(
            'ul.goals',
            null,
            d.daily.map((q) => {
              const c = DAILY.find((x) => x.id === q.id)!;
              return h(
                'li' + (q.paid ? '.done' : ''),
                null,
                h('span', null, c.text),
                h('.bar', null, h('i', { style: { transform: `scaleX(${q.n / c.goal})` } })),
                h('small', null, q.paid ? 'Done' : `${money(q.n)} of ${money(c.goal)}, ${c.xp} XP`),
              );
            }),
          ),
          h('h5', null, 'Last matches'),
          d.history.length
            ? h(
                'ul.hist',
                null,
                d.history
                  .slice(0, 8)
                  .map((m) =>
                    h(
                      'li' + (m.draw ? '' : m.won ? '.won' : '.lost'),
                      null,
                      h('b', null, m.draw ? 'Draw' : m.won ? 'Won' : 'Lost'),
                      h(
                        'span',
                        null,
                        `${m.mode === 'tdm' ? 'Team deathmatch' : 'Ignition'} ${m.mine}–${m.theirs}${m.online ? ', online' : ''}`,
                      ),
                      h('span', null, `${m.k} / ${m.d} / ${m.a}`),
                      h('small', null, `+${money(m.xp)} XP`),
                    ),
                  ),
              )
            : h('p.note', null, 'Your matches will appear here.'),
        ),
        h(
          'div',
          null,
          h('h5', null, `Achievements, ${got} of ${ACHIEVEMENTS.length}`),
          h(
            'ul.ach',
            null,
            ACHIEVEMENTS.map((a) =>
              h(
                'li' + (d.done[a.id] ? '.done' : ''),
                null,
                icon(d.done[a.id] ? 'check' : 'right'),
                h('div', null, h('b', null, a.name), h('small', null, a.text)),
                h('small', null, `${a.xp} XP`),
              ),
            ),
          ),
        ),
      ),
      h('p.note', null, 'Saved in this browser only. ', reset),
    );
  }
}
/** The true recoil path, drawn from the numbers the server uses. */
function spray(w: Weapon): SVGElement {
  const n = Math.min(30, w.mag),
    P: [number, number][] = [[0, 0]];
  let x = 0,
    y = 0;
  for (let i = 0; i < n - 1; i++) {
    const k = kick(w, i);
    y += k[0];
    x += k[1];
    P.push([-x, y]);
  }
  const X = P.map((p) => p[0]),
    Y = P.map((p) => p[1]),
    x0 = Math.min(...X),
    x1 = Math.max(...X),
    y1 = Math.max(...Y),
    S = 170 / Math.max(y1, (x1 - x0) * 1.1, 4),
    px = (p: [number, number]) => `${(100 + (p[0] - (x0 + x1) / 2) * S).toFixed(1)},${(188 - p[1] * S).toFixed(1)}`,
    m = (((0.5 / 10) * 180) / Math.PI) * S;
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 200 200');
  s.setAttribute('class', 'spray');
  s.setAttribute('role', 'img');
  s.setAttribute('aria-label', `Recoil pattern of the ${w.name}`);
  s.innerHTML = `<polyline points="${P.map(px).join(' ')}" fill="none" stroke="currentColor" stroke-opacity=".35" stroke-width="1.5"/>${P.map((p, i) => `<circle cx="${px(p).split(',')[0]}" cy="${px(p).split(',')[1]}" r="${i ? 3 : 4.6}" fill="${i ? 'currentColor' : 'var(--green)'}"/>`).join('')}<path d="M8 194h${m.toFixed(1)}" stroke="currentColor" stroke-width="2"/><text x="${(12 + m).toFixed(1)}" y="198" font-size="10" fill="currentColor">50 cm</text>`;
  return s;
}
