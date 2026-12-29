// Everything a player can change, with safe loading: unknown or broken values fall back to defaults, never crash.
import { defaultGfx, PRESETS, type Gfx, type Preset } from '../render/quality.ts';
import { defaultVolumes, type Volumes } from '../audio/audio.ts';

export type Action =
  | 'fwd'
  | 'back'
  | 'left'
  | 'right'
  | 'jump'
  | 'crouch'
  | 'sprint'
  | 'fire'
  | 'ads'
  | 'reload'
  | 'use'
  | 'ab1'
  | 'ab2'
  | 'w1'
  | 'w2'
  | 'w3'
  | 'next'
  | 'prev'
  | 'last'
  | 'inspect'
  | 'buy'
  | 'score'
  | 'call'
  | 'ready';
export const ACTIONS: [Action, string, string, string[]][] = [
  ['fwd', 'Move forward', 'Movement', ['KeyW', 'ArrowUp']],
  ['back', 'Move back', 'Movement', ['KeyS', 'ArrowDown']],
  ['left', 'Move left', 'Movement', ['KeyA', 'ArrowLeft']],
  ['right', 'Move right', 'Movement', ['KeyD', 'ArrowRight']],
  ['sprint', 'Sprint', 'Movement', ['ShiftLeft']],
  ['jump', 'Jump', 'Movement', ['Space']],
  ['crouch', 'Crouch and slide', 'Movement', ['KeyC', 'ControlLeft']],
  ['fire', 'Fire', 'Combat', ['Mouse0']],
  ['ads', 'Aim down sights', 'Combat', ['Mouse2']],
  ['reload', 'Reload', 'Combat', ['KeyR']],
  ['inspect', 'Inspect weapon', 'Combat', ['KeyY']],
  ['w1', 'Primary weapon', 'Combat', ['Digit1']],
  ['w2', 'Sidearm', 'Combat', ['Digit2']],
  ['w3', 'Blade', 'Combat', ['Digit3']],
  ['last', 'Last weapon', 'Combat', ['KeyX']],
  ['next', 'Next weapon', 'Combat', ['WheelDown']],
  ['prev', 'Previous weapon', 'Combat', ['WheelUp']],
  ['ab1', 'First ability', 'Combat', ['KeyQ', 'Digit4']],
  ['ab2', 'Second ability', 'Combat', ['KeyF']],
  ['use', 'Interact, plant, defuse', 'Combat', ['KeyE']],
  ['buy', 'Buy menu', 'Match', ['KeyB']],
  ['score', 'Scoreboard', 'Match', ['Tab']],
  ['call', 'Callouts', 'Match', ['KeyZ']],
  ['ready', 'Ready up', 'Match', ['KeyG']],
];
export interface Crosshair {
  color: string;
  alpha: number;
  length: number;
  gap: number;
  width: number;
  dot: number;
  outline: boolean;
  dynamic: boolean;
  tee: boolean;
}
export interface Controls {
  sens: number;
  ads: number;
  scope: number;
  dpi: number;
  invert: boolean;
  raw: boolean;
  adsToggle: boolean;
  crouchToggle: boolean;
  autoSprint: boolean;
  binds: Record<Action, string[]>;
}
export type EnemyColour = 'orange' | 'red' | 'yellow' | 'magenta';
export interface GameOpts {
  enemy: EnemyColour;
  outline: boolean;
  hud: number;
  map: boolean;
  mapSize: number;
  mapTurn: boolean;
  bob: number;
  shake: number;
  fps: boolean;
  net: boolean;
  numbers: boolean;
  tips: boolean;
  softFlash: boolean;
  autoBuy: boolean;
}
export interface Settings {
  v: number;
  preset: Preset | 'custom';
  gfx: Gfx;
  volume: Volumes;
  hrtf: boolean;
  blurMute: boolean;
  ctl: Controls;
  cross: Crosshair;
  game: GameOpts;
  name: string;
  agent: number;
  level: number;
  benched: boolean;
}
export const ENEMY: Record<EnemyColour, { css: string; rgb: [number, number, number]; name: string }> = {
  orange: { css: '#ff7a45', rgb: [1.5, 0.42, 0.18], name: 'Orange' },
  red: { css: '#ff5252', rgb: [1.6, 0.16, 0.14], name: 'Red' },
  yellow: { css: '#ffe14a', rgb: [1.4, 1.1, 0.1], name: 'Yellow' },
  magenta: { css: '#ff63e6', rgb: [1.5, 0.2, 1.2], name: 'Magenta' },
};
export const ALLY: [number, number, number] = [0.22, 0.85, 1.05];

export const defaults = (p: Preset = 'medium'): Settings => ({
  v: 1,
  preset: p,
  gfx: defaultGfx(p),
  volume: defaultVolumes(),
  hrtf: true,
  blurMute: true,
  benched: false,
  ctl: {
    sens: 0.5,
    ads: 1,
    scope: 1,
    dpi: 800,
    invert: false,
    raw: true,
    adsToggle: false,
    crouchToggle: false,
    autoSprint: false,
    binds: Object.fromEntries(ACTIONS.map((a) => [a[0], [...a[3]]])) as Record<Action, string[]>,
  },
  cross: { color: '#7dffd8', alpha: 1, length: 6, gap: 3, width: 2, dot: 0, outline: true, dynamic: true, tee: false },
  game: {
    enemy: 'orange',
    outline: true,
    hud: 1,
    map: true,
    mapSize: 1,
    mapTurn: true,
    bob: 0.6,
    shake: 0.7,
    fps: false,
    net: false,
    numbers: false,
    tips: true,
    softFlash: false,
    autoBuy: true,
  },
  name: 'Rookie',
  agent: 0,
  level: 1,
});

const memory = new Map<string, string>();
/** Browser storage can be missing or blocked; the game then simply forgets when the page closes. */
export const store = {
  get<T>(k: string): T | null {
    try {
      const s = localStorage.getItem('titan.' + k) ?? memory.get(k);
      return s ? (JSON.parse(s) as T) : null;
    } catch {
      const s = memory.get(k);
      return s ? (JSON.parse(s) as T) : null;
    }
  },
  set(k: string, v: unknown) {
    const s = JSON.stringify(v);
    memory.set(k, s);
    try {
      localStorage.setItem('titan.' + k, s);
    } catch {
      /* kept in memory */
    }
  },
};
/** Copy only fields that exist in the default and have the same type. Numbers must be finite. */
export function merge<T>(base: T, got: unknown): T {
  if (Array.isArray(base)) return (Array.isArray(got) && got.every((x) => typeof x === 'string') ? got.slice(0, 4) : base) as T;
  if (base && typeof base === 'object') {
    const o = { ...base } as Record<string, unknown>;
    if (got && typeof got === 'object')
      for (const k of Object.keys(o)) if (k in (got as object)) o[k] = merge(o[k], (got as Record<string, unknown>)[k]);
    return o as T;
  }
  if (typeof got !== typeof base || (typeof got === 'number' && !Number.isFinite(got))) return base;
  return got as T;
}
const lim = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
export function sane(s: Settings): Settings {
  const g = s.gfx;
  g.scale = lim(g.scale, 0.5, 1.5);
  g.fov = lim(g.fov, 70, 120);
  g.fps = lim(g.fps, 0, 500);
  g.tex = [256, 512, 1024].includes(g.tex) ? g.tex : 512;
  g.aa = [0, 1, 2, 4].includes(g.aa) ? g.aa : 1;
  g.height = [0, 540, 720, 900, 1080, 1440, 2160].includes(g.height) ? g.height : 0;
  for (const [k, m] of [
    ['shadows', 2],
    ['ao', 2],
    ['fx', 2],
    ['detail', 2],
    ['view', 2],
    ['post', 2],
  ] as const)
    g[k] = lim(Math.round(g[k]), 0, m);
  g.aniso = lim(g.aniso, 1, 16);
  if (s.preset !== 'custom' && !(s.preset in PRESETS)) s.preset = 'custom';
  if (!(s.game.enemy in ENEMY)) s.game.enemy = 'orange';
  s.ctl.sens = lim(s.ctl.sens, 0.01, 10);
  s.ctl.ads = lim(s.ctl.ads, 0.1, 3);
  s.ctl.scope = lim(s.ctl.scope, 0.1, 3);
  s.ctl.dpi = lim(s.ctl.dpi, 50, 32000);
  s.agent = lim(Math.round(s.agent), 0, 2);
  s.level = lim(Math.round(s.level), 0, 3);
  for (const k of Object.keys(s.volume) as (keyof Volumes)[]) s.volume[k] = lim(s.volume[k], 0, 1);
  s.game.hud = lim(s.game.hud, 0.7, 1.4);
  s.game.mapSize = lim(s.game.mapSize, 0.7, 1.5);
  s.game.bob = lim(s.game.bob, 0, 1);
  s.game.shake = lim(s.game.shake, 0, 1);
  if (!/^#[0-9a-f]{6}$/i.test(s.cross.color)) s.cross.color = '#7dffd8';
  s.cross.alpha = lim(s.cross.alpha, 0.1, 1);
  for (const [k, a, b] of [
    ['length', 0, 20],
    ['gap', -4, 16],
    ['width', 1, 8],
    ['dot', 0, 8],
  ] as const)
    s.cross[k] = lim(s.cross[k], a, b);
  return s;
}
export function loadSettings(guess: Preset): { s: Settings; fresh: boolean } {
  const got = store.get<Settings>('settings');
  return { s: sane(merge(defaults(guess), got)), fresh: !got };
}
export const saveSettings = (s: Settings) => store.set('settings', s);

const NAMES: Record<string, string> = {
  Mouse0: 'Left mouse',
  Mouse1: 'Middle mouse',
  Mouse2: 'Right mouse',
  Mouse3: 'Mouse 4',
  Mouse4: 'Mouse 5',
  WheelUp: 'Wheel up',
  WheelDown: 'Wheel down',
  Space: 'Space',
  ShiftLeft: 'Left Shift',
  ShiftRight: 'Right Shift',
  ControlLeft: 'Left Ctrl',
  ControlRight: 'Right Ctrl',
  AltLeft: 'Left Alt',
  AltRight: 'Right Alt',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  Backquote: '`',
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Slash: '/',
  Backslash: '\\',
  CapsLock: 'Caps Lock',
};
export const keyName = (c: string | undefined) =>
  !c ? 'Not set' : (NAMES[c] ?? c.replace(/^Key|^Digit/, '').replace(/^Numpad/, 'Num '));
export const SHORT = (c: string | undefined) =>
  !c
    ? '–'
    : (({ Mouse0: 'LMB', Mouse1: 'MMB', Mouse2: 'RMB', ShiftLeft: 'Shift', ControlLeft: 'Ctrl' } as Record<string, string>)[c] ??
      keyName(c));
/** Degrees turned per mouse count at sensitivity 1. The same constant other tactical shooters use, so numbers carry over. */
export const DEG_PER_COUNT = 0.07;
export const cm360 = (sens: number, dpi: number) => (360 / (sens * DEG_PER_COUNT) / dpi) * 2.54;
