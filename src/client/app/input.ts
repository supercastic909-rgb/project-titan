// Keyboard and mouse. Raw mouse input when the browser offers it, no smoothing, no acceleration, and no lost taps:
// a press that starts and ends between two simulation ticks still counts.
import { B } from '../../shared/movement.ts';
import type { Input as NetInput } from '../net/session.ts';
import type { Action, Settings } from './settings.ts';

/** In-match panels keep the mouse captured and move their own pointer, so opening the buy menu never fights the browser. */
export interface Sink {
  move(dx: number, dy: number): void;
  press(button: number): void;
  wheel(dir: number): void;
  key(code: string): boolean;
}
const BIT: Partial<Record<Action, number>> = {
  fwd: B.FWD,
  back: B.BACK,
  left: B.LEFT,
  right: B.RIGHT,
  jump: B.JUMP,
  crouch: B.CROUCH,
  sprint: B.SPRINT,
  fire: B.FIRE,
  ads: B.ADS,
  reload: B.RELOAD,
  use: B.USE,
  ab1: B.AB1,
  ab2: B.AB2,
  inspect: B.INSPECT,
};
export class Controls {
  yaw = 0;
  pitch = 0;
  locked = false;
  enabled = false;
  private down = new Set<string>();
  private map = new Map<string, Action[]>();
  private held = 0;
  private latch = 0;
  private slot = 0;
  private shot: { yaw: number; pitch: number } | null = null;
  private s: Settings;
  private el: HTMLElement;
  zoom = 1;
  scoped = false;
  adsOn = false;
  crouchOn = false;
  moved = 0;
  rebinding: ((code: string) => void) | null = null;
  rawOk = false;
  ui: Sink | null = null;
  onAction: (a: Action, on: boolean) => void = () => {};
  onLock: (on: boolean) => void = () => {};
  onEscape: () => void = () => {};
  weapon = 1;
  constructor(el: HTMLElement, s: Settings) {
    this.el = el;
    this.s = s;
    this.rebind();
    const press = (c: string, on: boolean, e: Event) => this.key(c, on, e);
    const on = window;
    on.addEventListener(
      'keydown',
      (e) => {
        if (e.repeat && this.locked) {
          e.preventDefault();
          return;
        }
        if (e.code === 'Escape') {
          if (this.rebinding) {
            e.preventDefault();
            this.rebinding('');
            return;
          }
          this.onEscape();
          return;
        }
        if (typing(e) && !this.rebinding) return;
        press(e.code, true, e);
      },
      { capture: true },
    );
    on.addEventListener(
      'keyup',
      (e) => {
        if (e.code !== 'Escape') press(e.code, false, e);
      },
      { capture: true },
    );
    on.addEventListener(
      'mousedown',
      (e) => {
        if (this.locked || this.rebinding) press('Mouse' + e.button, true, e);
      },
      { capture: true },
    );
    on.addEventListener('mouseup', (e) => press('Mouse' + e.button, false, e), { capture: true });
    on.addEventListener(
      'wheel',
      (e) => {
        if (!this.locked && !this.rebinding) return;
        e.preventDefault();
        if (Math.abs(e.deltaY) < 1) return;
        const c = e.deltaY > 0 ? 'WheelDown' : 'WheelUp';
        press(c, true, e);
        press(c, false, e);
      },
      { passive: false, capture: true },
    );
    on.addEventListener('contextmenu', (e) => {
      if (this.enabled) e.preventDefault();
    });
    on.addEventListener('blur', () => this.release());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.release();
    });
    on.addEventListener('mousemove', (e) => {
      if (this.locked) this.look(e.movementX, e.movementY);
    });
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === el;
      if (!this.locked) this.release();
      this.onLock(this.locked);
    });
    document.addEventListener('pointerlockerror', () => this.onLock(false));
  }
  use(s: Settings) {
    this.s = s;
    this.rebind();
  }
  rebind() {
    this.map.clear();
    for (const [a, codes] of Object.entries(this.s.ctl.binds) as [Action, string[]][])
      for (const c of codes) if (c) this.map.set(c, [...(this.map.get(c) ?? []), a]);
    this.release();
  }
  async lock() {
    if (this.locked) return;
    try {
      if (this.s.ctl.raw) {
        try {
          await (this.el.requestPointerLock as (o?: object) => Promise<void> | undefined)({ unadjustedMovement: true });
          this.rawOk = true;
          return;
        } catch (e) {
          if ((e as Error).name !== 'NotSupportedError') throw e;
        }
      }
      this.rawOk = false;
      await this.el.requestPointerLock();
    } catch {
      this.onLock(false);
    }
  }
  /** The browser's own answer, true a moment before `locked` is. */
  get captured() {
    return document.pointerLockElement === this.el;
  }
  unlock() {
    if (document.pointerLockElement) document.exitPointerLock();
  }
  release() {
    this.down.clear();
    this.held = 0;
    this.adsOn = this.crouchOn = false;
    this.shot = null;
  }
  private key(code: string, on: boolean, e: Event) {
    if (this.rebinding) {
      if (on) {
        e.preventDefault();
        e.stopPropagation();
        this.rebinding(code);
      }
      return;
    }
    if (!this.enabled) return;
    if (this.ui && this.locked && on) {
      if (code.startsWith('Mouse')) {
        e.preventDefault();
        this.ui.press(+code[5]!);
        return;
      }
      if (code.startsWith('Wheel')) {
        this.ui.wheel(code === 'WheelDown' ? 1 : -1);
        return;
      }
    }
    if (this.ui && on && this.ui.key(code)) {
      e.preventDefault();
      return;
    }
    const acts = this.map.get(code);
    if (!acts) return;
    if (this.locked || code === 'Tab') e.preventDefault();
    if (on ? this.down.has(code) : !this.down.has(code)) return;
    if (on) this.down.add(code);
    else this.down.delete(code);
    for (const a of acts) {
      const bit = BIT[a] ?? 0;
      if (on && this.locked) {
        this.latch |= bit;
        if (a === 'fire') this.shot ??= { yaw: this.yaw, pitch: this.pitch };
        if (a === 'ads' && this.s.ctl.adsToggle) this.adsOn = !this.adsOn;
        if (a === 'crouch' && this.s.ctl.crouchToggle) this.crouchOn = !this.crouchOn;
        if (a === 'w1' || a === 'w2' || a === 'w3') this.slot = +a[1]!;
        if (a === 'last') this.slot = 5;
        if (a === 'next') this.slot = (this.weapon % 3) + 1;
        if (a === 'prev') this.slot = ((this.weapon + 1) % 3) + 1;
      }
      this.onAction(a, on);
    }
    this.held = 0;
    for (const c of this.down) for (const a of this.map.get(c) ?? []) this.held |= BIT[a] ?? 0;
  }
  look(mx: number, my: number) {
    if (Math.abs(mx) > 700 || Math.abs(my) > 700) return;
    if (this.ui) {
      this.ui.move(mx, my);
      return;
    }
    const c = this.s.ctl,
      k = ((c.sens * 0.07 * Math.PI) / 180) * this.zoom;
    this.moved += Math.abs(mx) + Math.abs(my);
    this.yaw -= mx * k;
    this.pitch -= my * k * (c.invert ? -1 : 1);
    this.pitch = Math.max(-1.553, Math.min(1.553, this.pitch));
    if (this.yaw > Math.PI) this.yaw -= Math.PI * 2;
    else if (this.yaw < -Math.PI) this.yaw += Math.PI * 2;
  }
  get buttons() {
    const c = this.s.ctl;
    let b = this.locked ? this.held : 0;
    if (this.locked) {
      if (c.adsToggle) b = this.adsOn ? b | B.ADS : b & ~B.ADS;
      if (c.crouchToggle) b = this.crouchOn ? b | B.CROUCH : b & ~B.CROUCH;
      if (c.autoSprint && b & B.FWD && !(b & (B.ADS | B.FIRE | B.CROUCH))) b |= B.SPRINT;
      if (c.crouchToggle && b & B.JUMP) this.crouchOn = false;
    }
    return b;
  }
  /** For drawing between ticks: does not consume taps. */
  peek(): NetInput {
    return { buttons: this.buttons | this.latch, yaw: this.yaw, pitch: this.pitch, slot: 0 };
  }
  /** Once per simulation tick. */
  take(): NetInput {
    const c = this.s.ctl;
    let latch = this.latch;
    if (c.adsToggle) latch &= ~B.ADS;
    if (c.crouchToggle) latch &= ~B.CROUCH;
    const i: NetInput = { buttons: this.buttons | latch, yaw: this.yaw, pitch: this.pitch, slot: this.slot };
    if (this.shot) {
      i.shotYaw = this.shot.yaw;
      i.shotPitch = this.shot.pitch;
      this.shot = null;
    }
    this.latch = 0;
    this.slot = 0;
    return i;
  }
}
const typing = (e: Event) => {
  const t = e.target as HTMLElement | null;
  return (
    !!t &&
    ((t.tagName === 'INPUT' && !['range', 'checkbox', 'button'].includes((t as HTMLInputElement).type)) ||
      t.tagName === 'TEXTAREA' ||
      t.tagName === 'SELECT')
  );
};
