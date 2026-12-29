// The settings screens, shared by the main menu and the pause menu.
import { fill, flag, h, icon, text } from './dom.ts';
import {
  ACTIONS,
  cm360,
  defaults,
  ENEMY,
  keyName,
  saveSettings,
  type Action,
  type EnemyColour,
  type Settings,
} from '../app/settings.ts';
import type { Controls } from '../app/input.ts';
import type { Mixer, Bus } from '../audio/audio.ts';
import { PRESETS, type Gfx, type Preset } from '../render/quality.ts';
import type { BenchResult } from '../app/game.ts';

export interface SettingsHost {
  s: Settings;
  ctl: Controls;
  mix: Mixer;
  gpu: string;
  gfx(): void;
  live(): void;
  test: (() => Promise<BenchResult>) | null;
  last: BenchResult | null;
  bench(r: BenchResult): void;
  size(): string;
}
type Opt<T> = [T, string];
export const TABS = ['Video', 'Audio', 'Controls', 'Crosshair', 'Game'] as const;
export type Tab = (typeof TABS)[number];
let uid = 0;

const row = (label: string, hint: string, ctl: Node, id = '') =>
  h(
    '.set',
    null,
    h('div', null, id ? h('label', { htmlFor: id }, label) : h('b', null, label), hint ? h('small', null, hint) : null),
    h('.ctl', null, ctl),
  );
function choice<T>(label: string, hint: string, opts: Opt<T>[], get: () => T, set: (v: T) => void): HTMLElement {
  const box = h('.seg', { role: 'radiogroup', 'aria-label': label }),
    paint = () => {
      [...box.children].forEach((b, i) => {
        const on = opts[i]![0] === get();
        flag(b, 'on', on);
        b.setAttribute('aria-checked', String(on));
      });
    };
  for (const [v, n] of opts)
    box.appendChild(
      h(
        'button',
        {
          type: 'button',
          role: 'radio',
          onclick: () => {
            set(v);
            paint();
          },
        },
        n,
      ),
    );
  paint();
  (box as HTMLElement & { paint?: () => void }).paint = paint;
  return row(label, hint, box);
}
function slide(
  label: string,
  hint: string,
  min: number,
  max: number,
  step: number,
  get: () => number,
  set: (v: number) => void,
  show: (v: number) => string,
  done?: () => void,
): HTMLElement {
  const id = 'f' + ++uid,
    out = h('output', { htmlFor: id }),
    i = h('input', { type: 'range', id, min, max, step }) as HTMLInputElement,
    paint = () => {
      i.value = String(get());
      text(out, show(get()));
      i.style.setProperty('--p', `${((get() - min) / (max - min)) * 100}%`);
    };
  i.addEventListener('input', () => {
    set(+i.value);
    paint();
  });
  if (done) i.addEventListener('change', done);
  paint();
  const r = row(label, hint, h('.sl', null, i, out), id);
  (r as HTMLElement & { paint?: () => void }).paint = paint;
  return r;
}
function toggle(label: string, hint: string, get: () => boolean, set: (v: boolean) => void): HTMLElement {
  const id = 'f' + ++uid,
    i = h('input', { type: 'checkbox', id, role: 'switch', checked: get() }) as HTMLInputElement;
  i.addEventListener('change', () => set(i.checked));
  return row(label, hint, h('span.sw', null, i, h('i')), id);
}
const pct = (v: number) => `${Math.round(v * 100)}%`;

export function settingsView(H: SettingsHost, start: Tab = 'Video'): HTMLElement {
  const body = h('.setbody'),
    tabs = h('.tabs', { role: 'tablist' }),
    S = H.s;
  let gfxT = 0;
  const save = () => saveSettings(S),
    live = () => {
      save();
      H.live();
    },
    gfx = () => {
      save();
      clearTimeout(gfxT);
      gfxT = window.setTimeout(() => H.gfx(), 180);
    };
  const show = (t: Tab) => {
    [...tabs.children].forEach((b) => {
      const on = b.textContent === t;
      flag(b, 'on', on);
      b.setAttribute('aria-selected', String(on));
    });
    H.ctl.rebinding = null;
    fill(body, PAGES[t]());
    body.scrollTop = 0;
  };
  for (const t of TABS) tabs.appendChild(h('button', { type: 'button', role: 'tab', onclick: () => show(t) }, t));

  const video = () => {
    const g = S.gfx,
      one = <K extends keyof Gfx>(label: string, hint: string, k: K, o: Opt<Gfx[K]>[]) =>
        choice(
          label,
          hint,
          o,
          () => g[k],
          (v) => {
            g[k] = v;
            if (k in PRESETS.low && k !== 'scale') S.preset = 'custom';
            gfx();
            mark();
          },
        );
    const mark = () => (presets.querySelector('.seg') as HTMLElement & { paint(): void }).paint();
    const info = h('p.note');
    const presets = choice<Preset | 'custom'>(
      'Quality',
      'Sets everything below in one step.',
      [
        ['low', 'Low'],
        ['medium', 'Medium'],
        ['high', 'High'],
        ['ultra', 'Ultra'],
        ['custom', 'Custom'],
      ],
      () => S.preset,
      (v) => {
        S.preset = v;
        if (v !== 'custom') Object.assign(g, PRESETS[v]);
        gfx();
        show('Video');
      },
    );
    const result = () => {
      const r = H.last;
      if (!r) return `Graphics card: ${H.gpu || 'unknown'}. Drawing ${H.size()} now.`;
      return `Last test: ${r.avg.toFixed(0)} FPS on average, ${r.low1.toFixed(0)} in the slowest 1%, at ${r.w}×${r.h}. ${advice(r, S.preset)}`;
    };
    text(info, result());
    const run = H.test
      ? h(
          'button.btn',
          {
            type: 'button',
            onclick: async () => {
              const r = await H.test!();
              H.bench(r);
            },
          },
          'Test this computer',
        )
      : null;
    return [
      presets,
      h('.set.wide', null, info, run),
      h('h5', null, 'Display'),
      one('Resolution', 'The most lines drawn. Native matches your screen.', 'height', [
        [0, 'Native'],
        [2160, '2160p'],
        [1440, '1440p'],
        [1080, '1080p'],
        [900, '900p'],
        [720, '720p'],
        [540, '540p'],
      ]),
      slide(
        'Render scale',
        'Lower is faster and softer. Above 100% is sharper and slower.',
        0.5,
        1.5,
        0.05,
        () => g.scale,
        (v) => {
          g.scale = v;
        },
        pct,
        gfx,
      ),
      toggle(
        'Protect the frame rate',
        'Lowers the render scale on its own while frames run late, and raises it again after.',
        () => g.auto,
        (v) => {
          g.auto = v;
          gfx();
        },
      ),
      one('Frame-rate limit', '', 'fps', [
        [0, 'Display'],
        [30, '30'],
        [60, '60'],
        [120, '120'],
        [144, '144'],
        [165, '165'],
        [240, '240'],
      ]),
      toggle(
        'Low-latency canvas',
        'Shows frames sooner and may tear, like turning V-Sync off. Browsers do not offer any other V-Sync control. Works after a reload.',
        () => g.lowLatency,
        (v) => {
          g.lowLatency = v;
          save();
        },
      ),
      slide(
        'Field of view',
        'Horizontal, at 16:9.',
        70,
        120,
        1,
        () => g.fov,
        (v) => {
          g.fov = v;
          live();
        },
        (v) => `${v}°`,
      ),
      row(
        'Fullscreen',
        'Also stops Ctrl and Tab shortcuts from leaving the game.',
        h('button.btn', { type: 'button', onclick: () => void fullscreen() }, icon('full'), ' Switch'),
      ),
      h('h5', null, 'Detail'),
      one('Textures', '', 'tex', [
        [256, 'Low'],
        [512, 'Medium'],
        [1024, 'High'],
      ]),
      one('Texture filtering', 'Keeps floors sharp at a distance.', 'aniso', [
        [1, 'Off'],
        [2, '2×'],
        [4, '4×'],
        [8, '8×'],
        [16, '16×'],
      ]),
      one('Surfaces', '', 'detail', [
        [0, 'Flat'],
        [1, 'Bumps'],
        [2, 'Bumps and reflections'],
      ]),
      one('Shadows', 'Characters keep a contact shadow on Low.', 'shadows', [
        [0, 'Low'],
        [1, 'Medium'],
        [2, 'High'],
      ]),
      one('Ambient occlusion', 'Soft shading in corners.', 'ao', [
        [0, 'Off'],
        [1, 'On'],
        [2, 'High'],
      ]),
      one('Edge smoothing', '', 'aa', [
        [0, 'Off'],
        [1, 'FXAA'],
        [2, 'MSAA 2×'],
        [4, 'MSAA 4×'],
      ]),
      one('Effects', 'Sparks, dust and debris. Smoke always hides the same amount.', 'fx', [
        [0, 'Low'],
        [1, 'Medium'],
        [2, 'High'],
      ]),
      one('View distance', 'Scenery outside the arena.', 'view', [
        [0, 'Arena'],
        [1, 'Near skyline'],
        [2, 'Full skyline'],
      ]),
      one('Finishing', '', 'post', [
        [0, 'Off'],
        [1, 'Color'],
        [2, 'Color and glow'],
      ]),
    ];
  };
  const audio = () => {
    const v = S.volume,
      one = (b: Bus, label: string, hint: string, test: () => void) =>
        slide(
          label,
          hint,
          0,
          1,
          0.01,
          () => v[b],
          (x) => {
            v[b] = x;
            H.live();
          },
          pct,
          () => {
            save();
            test();
          },
        ),
      m = H.mix;
    return [
      one('master', 'Master', '', () => m.play('ui_confirm')),
      one('weapons', 'Weapons', '', () => m.shotOwn('temper', 'M')),
      one('footsteps', 'Footsteps', 'The most useful sound in the game.', () =>
        [0, 1, 2].forEach((i) => m.play(m.pick('step_metal', 4), 'footsteps', 0.8, 1, i * 0.32)),
      ),
      one('environment', 'Environment', 'Abilities, gates, the Igniter and the air.', () => m.play('gate', 'environment', 0.9)),
      one('music', 'Music', '', () => {}),
      one('interface', 'Interface', '', () => m.play('ui_hitHead')),
      h(
        '.set.off',
        null,
        h('div', null, h('b', null, 'Voice chat'), h('small', null, 'Not built yet. Callouts work in every match.')),
        h('.ctl', null, h('small', null, 'Unavailable')),
      ),
      toggle(
        '3D audio for headphones',
        'Places sounds above, below and behind you. Turn it off for speakers.',
        () => S.hrtf,
        (x) => {
          S.hrtf = x;
          live();
        },
      ),
      toggle(
        'Silence when in the background',
        '',
        () => S.blurMute,
        (x) => {
          S.blurMute = x;
          save();
        },
      ),
    ];
  };
  const controls = () => {
    const c = S.ctl,
      cm = h('small'),
      paint = () => {
        text(cm, `${cm360(c.sens, c.dpi).toFixed(1)} cm for a full turn`);
        fillSl();
      },
      num = (get: () => number, set: (v: number) => void, min: number, max: number, step: number, label: string) => {
        const i = h('input', { type: 'number', min, max, step, value: get(), 'aria-label': label }) as HTMLInputElement;
        i.addEventListener('change', () => {
          const v = Math.max(min, Math.min(max, +i.value || get()));
          i.value = String(v);
          set(v);
          paint();
          live();
        });
        return i;
      };
    const fillSl = () => sl.style.setProperty('--p', `${Math.max(0, Math.min(1, (c.sens - 0.05) / 2.95)) * 100}%`);
    const sens = num(
        () => c.sens,
        (v) => {
          c.sens = v;
          sl.value = String(v);
        },
        0.01,
        10,
        0.01,
        'Sensitivity value',
      ),
      sl = h('input', {
        type: 'range',
        min: 0.05,
        max: 3,
        step: 0.01,
        value: c.sens,
        'aria-label': 'Sensitivity',
      }) as HTMLInputElement;
    sl.addEventListener('input', () => {
      c.sens = +sl.value;
      sens.value = sl.value;
      paint();
      live();
    });
    paint();
    const table = h('.binds');
    const draw = () => {
      let g = '';
      fill(
        table,
        ACTIONS.map(([a, n, grp]) => {
          const top = grp !== g ? h('h5', null, grp) : null;
          g = grp;
          return [
            top,
            h(
              '.bind',
              null,
              h('span', null, n),
              [0, 1].map((i) => bindKey(a, i, n)),
            ),
          ];
        }),
      );
    };
    const bindKey = (a: Action, i: number, n: string) => {
      const b = h(
        'button.key',
        { type: 'button', 'aria-label': `${n}, ${i ? 'second' : 'first'} key: ${keyName(c.binds[a][i])}` },
        keyName(c.binds[a][i]),
      );
      b.addEventListener('click', () => {
        flag(b, 'wait', true);
        text(b, 'Press a key');
        setTimeout(() => {
          H.ctl.rebinding = (code) => {
            H.ctl.rebinding = null;
            const l = c.binds[a];
            if (code === 'Delete' || code === 'Backspace') l[i] = '';
            else if (code) {
              for (const [o, k] of Object.entries(c.binds) as [Action, string[]][])
                c.binds[o] = k.map((q) => (q === code ? '' : q));
              c.binds[a][i] = code;
            }
            for (const k of Object.keys(c.binds) as Action[]) c.binds[k] = c.binds[k].filter((q, j) => q || j === 0);
            live();
            draw();
          };
        }, 0);
      });
      return b;
    };
    draw();
    return [
      row('Mouse sensitivity', 'Same scale as other tactical shooters.', h('.sl', null, sl, sens)),
      row(
        'Mouse DPI',
        'Only used to work out the distance.',
        h(
          '.sl',
          null,
          num(
            () => c.dpi,
            (v) => {
              c.dpi = v;
            },
            50,
            32000,
            50,
            'Mouse DPI',
          ),
          cm,
        ),
      ),
      slide(
        'When aiming',
        'Multiplies sensitivity while looking down the sights.',
        0.2,
        2,
        0.05,
        () => c.ads,
        (v) => {
          c.ads = v;
        },
        (v) => `${v.toFixed(2)}×`,
        live,
      ),
      slide(
        'Through the scope',
        '',
        0.2,
        2,
        0.05,
        () => c.scope,
        (v) => {
          c.scope = v;
        },
        (v) => `${v.toFixed(2)}×`,
        live,
      ),
      toggle(
        'Raw mouse input',
        'Skips the system’s mouse acceleration when the browser allows it.',
        () => c.raw,
        (v) => {
          c.raw = v;
          live();
        },
      ),
      toggle(
        'Invert vertical',
        '',
        () => c.invert,
        (v) => {
          c.invert = v;
          live();
        },
      ),
      toggle(
        'Press once to aim',
        'Instead of holding.',
        () => c.adsToggle,
        (v) => {
          c.adsToggle = v;
          live();
        },
      ),
      toggle(
        'Press once to crouch',
        'Instead of holding.',
        () => c.crouchToggle,
        (v) => {
          c.crouchToggle = v;
          live();
        },
      ),
      toggle(
        'Always sprint',
        'Runs whenever you move forward and are not aiming or firing.',
        () => c.autoSprint,
        (v) => {
          c.autoSprint = v;
          live();
        },
      ),
      h(
        'p.note',
        null,
        'Click a key, then press the new one. Delete clears it, Esc cancels. Browsers close the tab on Ctrl+W, so Ctrl is safest in fullscreen.',
      ),
      table,
      h(
        'button.btn',
        {
          type: 'button',
          onclick: () => {
            c.binds = defaults().ctl.binds;
            live();
            draw();
          },
        },
        'Reset all keys',
      ),
    ];
  };
  const cross = () => {
    const c = S.cross,
      pv = h('.preview', null, h('.cross', null, h('i.u'), h('i.d'), h('i.l'), h('i.r'), h('i.o'))),
      paint = () => {
        const q = pv.firstElementChild as HTMLElement,
          st = q.style;
        for (const [k, v] of [
          ['--cc', c.color],
          ['--ca', c.alpha],
          ['--cl', c.length + 'px'],
          ['--cw', c.width + 'px'],
          ['--cd', c.dot + 'px'],
          ['--g', c.gap + 'px'],
        ] as const)
          st.setProperty(k, String(v));
        flag(q, 'edge', c.outline);
        flag(q, 'tee', c.tee);
        live();
      },
      sw = h(
        '.swatches',
        null,
        ['#7dffd8', '#ffffff', '#5cff4a', '#ffe14a', '#ff63e6', '#ff5a4a', '#4ad8ff'].map((x) =>
          h('button', {
            type: 'button',
            'aria-label': x,
            style: { background: x },
            onclick: () => {
              c.color = x;
              pick.value = x;
              paint();
            },
          }),
        ),
      ),
      pick = h('input', { type: 'color', value: c.color, 'aria-label': 'Any color' }) as HTMLInputElement;
    pick.addEventListener('input', () => {
      c.color = pick.value;
      paint();
    });
    sw.appendChild(pick);
    const px = (v: number) => `${v} px`;
    paint();
    return [
      pv,
      row('Color', '', sw),
      slide(
        'Length',
        '',
        0,
        20,
        1,
        () => c.length,
        (v) => {
          c.length = v;
          paint();
        },
        px,
      ),
      slide(
        'Thickness',
        '',
        1,
        8,
        1,
        () => c.width,
        (v) => {
          c.width = v;
          paint();
        },
        px,
      ),
      slide(
        'Gap',
        '',
        -4,
        16,
        1,
        () => c.gap,
        (v) => {
          c.gap = v;
          paint();
        },
        px,
      ),
      slide(
        'Center dot',
        '',
        0,
        8,
        1,
        () => c.dot,
        (v) => {
          c.dot = v;
          paint();
        },
        (v) => (v ? px(v) : 'Off'),
      ),
      slide(
        'Opacity',
        '',
        0.1,
        1,
        0.05,
        () => c.alpha,
        (v) => {
          c.alpha = v;
          paint();
        },
        pct,
      ),
      toggle(
        'Dark outline',
        'Keeps it visible on bright walls.',
        () => c.outline,
        (v) => {
          c.outline = v;
          paint();
        },
      ),
      toggle(
        'T shape',
        'Leaves out the top line.',
        () => c.tee,
        (v) => {
          c.tee = v;
          paint();
        },
      ),
      toggle(
        'Show accuracy',
        'Opens up by exactly as much as your shots can stray.',
        () => c.dynamic,
        (v) => {
          c.dynamic = v;
          paint();
        },
      ),
    ];
  };
  const game = () => {
    const g = S.game,
      t = (
        label: string,
        hint: string,
        k: 'outline' | 'map' | 'mapTurn' | 'fps' | 'net' | 'numbers' | 'softFlash' | 'autoBuy' | 'tips',
      ) =>
        toggle(
          label,
          hint,
          () => g[k],
          (v) => {
            g[k] = v;
            live();
          },
        );
    return [
      choice<EnemyColour>(
        'Enemy color',
        'Pick the one that stands out most to your eyes.',
        (Object.keys(ENEMY) as EnemyColour[]).map((k) => [k, ENEMY[k].name]),
        () => g.enemy,
        (v) => {
          g.enemy = v;
          live();
        },
      ),
      t('Enemy outlines', 'A thin edge on opponents you can already see. Never through walls.', 'outline'),
      slide(
        'Interface size',
        '',
        0.7,
        1.4,
        0.05,
        () => g.hud,
        (v) => {
          g.hud = v;
        },
        pct,
        live,
      ),
      t('Minimap', '', 'map'),
      slide(
        'Minimap size',
        '',
        0.7,
        1.5,
        0.05,
        () => g.mapSize,
        (v) => {
          g.mapSize = v;
        },
        pct,
        live,
      ),
      t('Minimap turns with you', 'Off keeps north at the top.', 'mapTurn'),
      t('Open the shop each round', '', 'autoBuy'),
      t('Damage numbers', '', 'numbers'),
      t('Hints', 'Explains a key when it would help you. Turning this on starts over.', 'tips'),
      slide(
        'Weapon and view sway',
        '',
        0,
        1,
        0.05,
        () => g.bob,
        (v) => {
          g.bob = v;
        },
        pct,
        live,
      ),
      slide(
        'Camera shake',
        'Never moves your aim, only tilts the picture.',
        0,
        1,
        0.05,
        () => g.shake,
        (v) => {
          g.shake = v;
        },
        pct,
        live,
      ),
      t('Softer flashes', 'Flares turn the screen dark gray instead of white. They blind just as long.', 'softFlash'),
      t('Show frame rate', '', 'fps'),
      t('Show connection', 'Only in online matches.', 'net'),
      legal(),
    ];
  };
  const PAGES: Record<Tab, () => (Node | null)[]> = {
    Video: video,
    Audio: audio,
    Controls: controls,
    Crosshair: cross,
    Game: game,
  };
  show(start);
  return h('.settings', null, tabs, body);
}
/** Notices of the open-source work inside the game, fetched only when somebody opens them. */
function legal() {
  const pre = h('pre', { tabIndex: 0 }),
    box = h('details.legal', null, h('summary', null, 'Open-source licenses'), pre);
  let asked = false;
  box.addEventListener('toggle', () => {
    if (asked) return;
    asked = true;
    text(pre, 'Loading');
    fetch('licenses.txt')
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error(String(r.status)))))
      .then((s) => text(pre, s))
      .catch(() => {
        asked = false;
        text(pre, 'Could not load the text. It is in the file licenses.txt next to the game.');
      });
  });
  return box;
}
export function advice(r: BenchResult, p: string): string {
  const up = { low: 'Medium', medium: 'High', high: 'Ultra' } as Record<string, string>;
  if (r.low1 >= 90 && up[p]) return `There is room for ${up[p]}.`;
  if (r.low1 >= 55) return 'This suits your computer.';
  return p === 'low' ? 'Lower the render scale to 60% for a smoother game.' : 'Choose a lower quality for a smoother game.';
}
/** What the player asked for. The browser may end fullscreen on its own, on Esc for example. */
export const full = { can: document.fullscreenEnabled, want: false };
export async function fullscreen(on = !document.fullscreenElement) {
  full.want = on;
  try {
    if (!on) {
      if (document.fullscreenElement) await document.exitFullscreen();
      return;
    }
    if (!document.fullscreenElement) await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
    const k = (navigator as unknown as { keyboard?: { lock?(k?: string[]): Promise<void> } }).keyboard;
    await k?.lock?.(['Escape', 'ControlLeft', 'ControlRight', 'KeyW', 'KeyS', 'KeyD', 'KeyR', 'KeyQ', 'Tab', 'AltLeft']);
  } catch {
    /* the browser said no; the game works in a window too */
  }
}
/** Where Esc ends fullscreen, the click that goes on with the match brings it back. */
export const refill = () => {
  if (full.want && !document.fullscreenElement) void fullscreen(true);
};
