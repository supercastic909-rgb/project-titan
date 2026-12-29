// The conductor: takes input, runs the session, and turns its state and events into pictures, sound and interface.
import * as T from 'three';
import type { Engine } from '../render/engine.ts';
import type { ActorKit, Model } from '../render/actors.ts';
import { People, type PeopleOpts } from '../render/people.ts';
import { Fx } from '../render/fx.ts';
import { Gadgets } from '../render/gadgets.ts';
import { ViewModel } from '../render/viewmodel.ts';
import { CUES, clamp01, ease } from '../render/anim.ts';
import type { Mixer } from '../audio/audio.ts';
import { Session, type Shown } from '../net/session.ts';
import { ALLY, ENEMY, type Settings } from './settings.ts';
import type { Controls } from './input.ts';
import { AutoScale, Perf } from './pace.ts';
import { newTally, type Tally } from './profile.ts';
import type { Hud } from '../ui/hud.ts';
import { MATS } from '../../shared/map/materials.ts';
import { AGENTS, FLARE_MAX, PING_R } from '../../shared/agents.ts';
import { WEAPONS, W } from '../../shared/weapons.ts';
import { ammoOf, coneOf, newCombat, weaponOf } from '../../shared/combat.ts';
import { eyeHeight, newMove } from '../../shared/movement.ts';
import { BOMB, SFX, type Ev } from '../../shared/sim.ts';
import { F_ALL, F_SHOT, F_SIGHT, newHit, World } from '../../shared/collision.ts';
import { dirFromAngles } from '../../shared/math.ts';
import { newCapsules, pose, rayCapsules } from '../../shared/hitbox.ts';
import type { RosterRow, ToClient } from '../../shared/net/protocol.ts';

export const SIZE: Record<string, 'S' | 'M' | 'L'> = {
  rivet: 'S',
  sinter: 'S',
  temper: 'M',
  ingot: 'M',
  anvil: 'L',
  slag: 'L',
  awl: 'L',
};
const FLASH: Record<string, number> = { rivet: 0.7, anvil: 1.25, sinter: 0.75, slag: 1.5, temper: 1, ingot: 1.15, awl: 1.7 };
export interface GameHooks {
  menu(why: string): void;
  message(m: ToClient): void;
  phase(p: number): void;
  over(): void;
  lost(why: string): void;
  started(): void;
}

export class Game {
  e: Engine;
  mix: Mixer;
  s: Settings;
  ctl: Controls;
  people: People;
  fx: Fx;
  gad: Gadgets;
  vm: ViewModel;
  hud: Hud;
  hooks: GameHooks;
  ses: Session | null = null;
  online = false;
  perf = new Perf();
  time = 0;
  paused = false;
  frozen = false;
  tally: Tally = newTally();
  startedAt = 0;
  finish: [number, number, number] | null = null;
  accuracy = { shots: 0, hits: 0, heads: 0 };
  private hit = newHit();
  private caps = newCapsules();
  private last = 0;
  private nextFrame = 0;
  private stepOff = 0;
  private lastY = 0;
  private wasGround = true;
  private fallV = 0;
  private roll = new Spring2();
  private fovK = 1;
  private deadT = -1;
  private killer = -1;
  private died = { x: 0, y: 0, z: 0 };
  private lastHit = new Map<number, { x: number; z: number; part: number; dmg: number }>();
  private sunT = 0;
  private sun = 1;
  private roundKills = 0;
  private hurt = 0;
  private auto = new AutoScale();
  private baseScale = 1;
  private inspect = 0;
  private stepSide = 1;
  private alone = false;
  private idleScene = new Map<number, Shown>();
  private idleRoster: RosterRow[] = [];
  sceneAgent = 0;
  sceneGun: number = W.TEMPER;
  private exploded = 0;
  private seenAlive = true;
  scene: 'menu' | 'bench' = 'menu';
  private benchT = 0;
  private benchDone: ((r: BenchResult) => void) | null = null;
  private dmgTaken = { by: -1, n: 0, dmg: 0 };
  dmgDealt = new Map<number, { dmg: number; n: number }>();
  private emptyWorld = new World([]);
  constructor(o: {
    e: Engine;
    kit: ActorKit;
    guns: Map<string, Model>;
    bodies: Map<string, Model>;
    mix: Mixer;
    s: Settings;
    ctl: Controls;
    hud: Hud;
    hooks: GameHooks;
  }) {
    this.e = o.e;
    this.mix = o.mix;
    this.s = o.s;
    this.ctl = o.ctl;
    this.hud = o.hud;
    this.hooks = o.hooks;
    this.people = new People(o.e, o.kit, o.guns, o.bodies);
    this.fx = new Fx(o.e, o.kit, o.guns);
    this.gad = new Gadgets(o.e, o.kit, o.guns, this.fx);
    this.vm = new ViewModel(o.e, o.kit, o.guns, o.bodies);
    this.baseScale = o.s.gfx.scale;
    this.auto.reset(this.baseScale);
    this.fx.level = o.s.gfx.fx;
    this.vm.update({
      c: newCombat(),
      m: newMove(),
      dt: 0,
      yaw: 0,
      pitch: 0,
      cast: '',
      castT: 0,
      use: 0,
      useT: 0,
      inspect: 0,
      paint: 0,
      hide: true,
    });
    this.vm.onCue = (n) => this.mix.play(n, 'weapons', n === 'cloth' ? 0.7 : 1, 0.97 + Math.random() * 0.06, 0, 0.08, 0.12);
    this.vm.onCasing = (w, n) => {
      for (let i = 0; i < n; i++)
        this.fx.casing(
          this.vm.ejectPos,
          this.vm.ejectDir,
          w.key === 'slag',
          this.ses ? [this.ses.me.m.vx, 0, this.ses.me.m.vz] : [0, 0, 0],
        );
    };
    this.fx.onBounce = (x, y, z, big) =>
      this.mix.at(big ? 'hull0' : this.mix.pick('case', 3), 'weapons', x, y, z, { range: 9, ref: 2, solid: false });
    this.fx.onWhiz = (x, y, z) =>
      this.mix.at('whiz', 'weapons', x, y, z, { range: 6, ref: 2, rate: 0.9 + Math.random() * 0.25, solid: false });
    this.gad.onBeep = () => {
      const h = this.ses?.head;
      if (h) this.mix.at('beep', 'environment', h.bx, h.by + 0.4, h.bz, { range: 48, ref: 9, gain: 1.2 });
    };
  }
  settings(s: Settings) {
    this.s = s;
    if (this.baseScale !== s.gfx.scale || !s.gfx.auto || this.auto.off) {
      this.baseScale = s.gfx.scale;
      this.auto.reset(this.baseScale);
    }
    this.fx.level = s.gfx.fx;
    this.mix.hrtf = s.hrtf;
    this.mix.setVolumes(s.volume);
    this.ctl.use(s);
  }

  // ---- Match life cycle --------------------------------------------------------------------------
  attach(ses: Session, online: boolean) {
    this.ses = ses;
    this.online = online;
    const h = ses.hooks;
    h.started = () => this.begin();
    h.shot = (w, p) => this.ownShot(w, p);
    h.sound = (id) => this.ownSound(id);
    h.step = (loud, mat) => {
      this.stepSide = -this.stepSide;
      this.mix.step(MATS[mat]?.step ?? 'concrete', 0, 0, 0, loud === 1 ? 1.15 : loud === 2 ? 1.3 : 0.85, true);
    };
    h.ability = (ab, st) => {
      if (st === 'start') {
        if (ab.cast > 0) this.mix.play('cloth', 'weapons', 1);
        return;
      }
      if (ab.id === 'dash') {
        const m = ses.me.m,
          d: [number, number, number] = [m.ddx, 0, m.ddz];
        this.mix.play('dash', 'weapons', 0.9, 1, 0, 0, 0.25);
        this.fx.dash(m.x, m.y, m.z, d);
        this.fovK = 1.07;
      } else this.mix.play(ab.id === 'bulkhead' ? 'arm' : 'throw', 'weapons', ab.id === 'bulkhead' ? 0.35 : 0.9);
    };
    h.event = (e) => this.event(e);
    h.message = (m) => this.hooks.message(m);
    h.closed = (why) => {
      if (this.ses === ses) this.hooks.lost(why);
    };
  }
  private begin() {
    const s = this.ses!;
    this.people.reset();
    this.fx.clear();
    this.fx.world = s.world;
    this.mix.world = s.world;
    this.gad.begin(s);
    this.full();
    this.tally = newTally();
    this.accuracy = { shots: 0, hits: 0, heads: 0 };
    this.startedAt = performance.now();
    this.deadT = -1;
    this.killer = -1;
    this.hurt = 0;
    this.roundKills = 0;
    this.exploded = 0;
    this.lastHit.clear();
    this.dmgDealt.clear();
    this.seenAlive = false;
    this.mix.loop('music', null, 'music', 0);
    this.hud.begin(s);
    this.hooks.started();
  }
  leave() {
    this.frozen = this.paused = false;
    const s = this.ses;
    this.ses = null;
    if (s) {
      try {
        s.tell({ t: 'leave' });
      } catch {
        /* already gone */
      }
      s.link.onClose = () => {};
      setTimeout(() => s.link.close(), this.online ? 60 : 0);
    }
    this.gad.end();
    this.fx.clear();
    this.people.reset();
    this.vm.update({
      c: newCombat(),
      m: newMove(),
      dt: 0,
      yaw: 0,
      pitch: 0,
      cast: '',
      castT: 0,
      use: 0,
      useT: 0,
      inspect: 0,
      paint: 0,
      hide: true,
    });
    this.mix.loop('tense', null, 'music', 0);
    this.mix.world = null;
    this.ctl.unlock();
    this.hud.end();
  }
  get my() {
    return this.ses?.roster.find((r) => r.id === this.ses!.pid);
  }
  name(id: number) {
    return this.ses?.roster.find((r) => r.id === id)?.name ?? '—';
  }
  teamOf(id: number) {
    return id === this.ses?.pid ? this.ses.team : (this.ses?.roster.find((r) => r.id === id)?.team ?? -1);
  }
  get first() {
    const s = this.ses!;
    return s.watching || s.pid;
  } // whose eyes we are using

  // ---- What the local player does, shown at once ---------------------------------------------------
  private ownShot(w: number, pellets: { yaw: number; pitch: number }[]) {
    const s = this.ses!,
      wp = WEAPONS[w]!;
    this.tally.shots++;
    this.accuracy.shots++;
    this.mix.shotOwn(wp.key, SIZE[wp.key]!);
    this.kick(wp.kick, s.me.c.ads);
    this.muzzle(wp.key, s.me.c.ads);
    const m = s.me.m;
    pellets.forEach((p, i) => this.bullet(m.x, m.y + eyeHeight(m.crouch), m.z, p.yaw, p.pitch, 0, true, i, pellets.length, 0));
    const low = ammoOf(s.me.c);
    if (low > 0 && low <= wp.mag * 0.2) this.mix.play('dry', 'weapons', 0.45, 1.5); // the last fifth of the magazine sounds hollow
  }
  private kick(k: number, ads: number) {
    this.roll.v += (Math.random() - 0.5) * 0.35 * k * this.s.game.shake * (1 - ads * 0.6);
  }
  private muzzle(key: string, ads: number) {
    const v = this.vm.muzzle,
      d = dirFromAngles(this.camYaw, this.camPitch);
    if (!this.vm.scoped) this.fx.muzzle(v.x, v.y, v.z, [d.x, d.y, d.z], (FLASH[key] ?? 1) * (1 - 0.45 * ads), true);
    else this.fx.light(v.x, v.y, v.z, [5, 3, 1.4], 5.5, 0.055);
  }
  /** Follow one bullet to whatever it meets and dress the hit. dist > 0 means the server already said how far it flew. */
  private bullet(
    x: number,
    y: number,
    z: number,
    yaw: number,
    pitch: number,
    dist: number,
    own: boolean,
    i: number,
    n: number,
    team: number,
  ) {
    const s = this.ses!,
      d = dirFromAngles(yaw, pitch),
      R = 140,
      h = s.world.trace(x, y, z, d.x * R, d.y * R, d.z * R, 0, 0, 0, F_SHOT, this.hit);
    let t = h.t * R,
      wall = h.t < 1;
    if (dist > 0 && dist < t - 0.6) {
      t = dist;
      wall = false;
    } else if (own)
      for (const g of s.shown.values()) {
        if (this.teamOf(g.id) === s.team && s.mode !== 'tdm') continue;
        const q = rayCapsules(x, y, z, d.x, d.y, d.z, t, pose(g, this.caps));
        if (q >= 0 && q < t) {
          t = q;
          wall = false;
        }
      }
    const ex = x + d.x * t,
      ey = y + d.y * t,
      ez = z + d.z * t,
      from = own ? [this.vm.muzzle.x, this.vm.muzzle.y, this.vm.muzzle.z] : [x, y, z];
    if (n === 1 || i % 2 === 0) {
      const c: [number, number, number] = own || team === s.team ? [2.2, 2.0, 1.5] : [5.5, 3.2, 1.5];
      this.fx.tracer(from[0]!, from[1]!, from[2]!, ex, ey, ez, c, own ? 0.014 : 0.024, !own);
    }
    if (wall && !h.startSolid) {
      this.fx.impact(ex, ey, ez, h.nx, h.ny, h.nz, h.mat, n > 1 ? 0.75 : 1);
      if (n === 1 || i < 3)
        this.mix.at(this.mix.pick('imp_' + (MATS[h.mat]?.impact ?? 'concrete'), 3), 'weapons', ex, ey, ez, {
          range: 34,
          ref: 4,
          gain: n > 1 ? 0.6 : 1,
        });
    }
  }
  private ownSound(id: number) {
    const p = (n: string, g = 1) => this.mix.play(n, 'weapons', g, 0.97 + Math.random() * 0.06);
    if (id === SFX.dry) p('dry');
    else if (id === SFX.melee) p('swing');
    else if (id === SFX.jump) this.mix.play('jump', 'footsteps', 0.6);
    else if (id === SFX.slide) this.mix.play('slideOn', 'footsteps', 0.8);
  }

  // ---- Facts from the server -----------------------------------------------------------------------
  private event(e: Ev) {
    const s = this.ses!,
      me = this.first,
      mix = this.mix,
      foe = (id: number) => (s.mode === 'tdm' ? this.teamOf(id) !== s.team : this.teamOf(id) !== s.team);
    switch (e.t) {
      case 'shot': {
        const w = WEAPONS[e.w];
        if (!w || w.mode === 'melee') break;
        const mine = e.pid === me,
          mz = mine ? null : this.people.shot(e.pid),
          x = mz ? mz[0] : e.x,
          y = mz ? mz[1] : e.y,
          z = mz ? mz[2] : e.z;
        if (mine) {
          mix.shotOwn(w.key, SIZE[w.key]!);
          this.muzzle(w.key, s.me.c.ads);
        } else {
          mix.shotAt(w.key, e.x, e.y, e.z, w.loud * 1.6, SIZE[w.key]!);
          if (e.p[0]) {
            const d = dirFromAngles(e.p[0].yaw, e.p[0].pit);
            if (mz) this.fx.muzzle(x, y, z, [d.x, d.y, d.z], FLASH[w.key] ?? 1, false);
            if (e.pid > 0 && foe(e.pid)) this.hud.noise(e.pid, e.x, e.z);
          }
        }
        e.p.forEach((p, i) =>
          this.bullet(
            mine ? this.vm.muzzle.x : x,
            mine ? this.vm.muzzle.y : y,
            mine ? this.vm.muzzle.z : z,
            p.yaw,
            p.pit,
            p.d,
            false,
            i,
            e.p.length,
            this.teamOf(e.pid),
          ),
        );
        break;
      }
      case 'hit': {
        this.lastHit.set(e.v, { x: e.ax, z: e.az, part: e.part, dmg: e.dmg });
        const l = Math.hypot(e.x - e.ax, e.z - e.az) || 1,
          dx = (e.x - e.ax) / l,
          dz = (e.z - e.az) / l;
        if (e.a === s.pid && e.v !== s.pid) {
          this.hud.mark(e.part === 0 ? 'head' : e.plate ? 'plate' : 'body', e.dead, e.dmg, e.x, e.y, e.z);
          mix.play(e.part === 0 ? 'ui_hitHead' : e.plate ? 'ui_hitPlate' : 'ui_hit', 'interface', 1, 0.98 + Math.random() * 0.04);
          this.tally.hits++;
          this.tally.damage += e.dmg;
          this.accuracy.hits++;
          if (e.part === 0) this.accuracy.heads++;
          const q = this.dmgDealt.get(e.v) ?? { dmg: 0, n: 0 };
          q.dmg += e.dmg;
          q.n++;
          this.dmgDealt.set(e.v, q);
        }
        if (e.v === me) {
          this.hud.hurt(e.ax, e.az, e.dmg);
          this.hurt = Math.min(1, this.hurt + e.dmg / 60);
          this.roll.v += (Math.random() < 0.5 ? -1 : 1) * 0.5 * this.s.game.shake;
          mix.play(e.plate ? this.mix.pick('plate', 2) : this.mix.pick('flesh', 3), 'environment', 0.9);
          if (e.v === s.pid) {
            if (this.dmgTaken.by !== e.a) this.dmgTaken = { by: e.a, n: 0, dmg: 0 };
            this.dmgTaken.n++;
            this.dmgTaken.dmg += e.dmg;
          }
        } else {
          this.fx.body(e.x, e.y, e.z, dx, dz, e.plate, e.part === 0);
          this.people.hurt(e.v, dx, dz);
          mix.at(e.plate ? this.mix.pick('plate', 2) : this.mix.pick('flesh', 3), 'weapons', e.x, e.y, e.z, {
            range: 22,
            ref: 3.5,
            gain: 0.9,
          });
        }
        break;
      }
      case 'kill': {
        const h = this.lastHit.get(e.v),
          g = s.shown.get(e.v),
          px = g?.x ?? 0,
          pz = g?.z ?? 0,
          l = h ? Math.hypot(px - h.x, pz - h.z) || 1 : 1;
        this.people.die(
          e.v,
          h ? [(px - h.x) / l, 0.12, (pz - h.z) / l] : [0, 0.2, 0],
          e.w === W.SLAG || e.w === W.AWL ? 4.6 : 2.8,
          e.head,
          [g?.vx ?? 0, g?.vy ?? 0, g?.vz ?? 0],
        );
        this.hud.kill(e, this);
        const w = WEAPONS[e.w];
        if (e.a === s.pid && e.v !== s.pid) {
          this.roundKills++;
          const t = this.tally;
          t.kills++;
          t.bestRound = Math.max(t.bestRound, this.roundKills);
          if (e.head) t.heads++;
          if (e.wall) t.wall++;
          if (w) {
            const q = (t.guns[w.key] ??= { kills: 0, heads: 0 });
            q.kills++;
            if (e.head) q.heads++;
            if (w.key === 'tine') t.blade++;
          }
          mix.play(e.head ? 'ui_killHead' : 'ui_kill', 'interface', 1, 1 + Math.min(4, this.roundKills - 1) * 0.045);
        }
        if (e.as === s.pid) this.tally.assists++;
        if (e.v === s.pid) {
          this.tally.deaths++;
          this.deadT = this.time;
          this.killer = e.a;
          const v = s.view;
          this.died = { x: v.x, y: v.y, z: v.z };
          this.hud.death(e, this, this.dmgTaken, this.dmgDealt.get(e.a));
          this.dmgTaken = { by: -1, n: 0, dmg: 0 };
          mix.play('swingHit', 'environment', 0.8, 0.7);
          if (this.s.gfx.fx >= 0) this.ctl.adsOn = this.ctl.crouchOn = false;
        }
        if (s.mode === 'ignition') {
          const live = s.roster.filter((r) => r.team === s.team && (r.id === s.pid ? s.me.alive : r.alive) && r.id !== e.v);
          if (
            live.length === 1 &&
            live[0]!.id === s.pid &&
            s.phase !== 'end' &&
            s.roster.some((r) => r.team !== s.team && r.alive && r.id !== e.v)
          )
            this.alone = true;
        }
        break;
      }
      case 'step':
        if (e.pid === me) mix.step(MATS[e.mat]?.step ?? 'concrete', 0, 0, 0, 1, true);
        else {
          mix.step(
            MATS[e.mat]?.step ?? 'concrete',
            e.x,
            e.y,
            e.z,
            (this.teamOf(e.pid) === s.team ? 0.45 : 1) * (e.loud === 1 ? 1.2 : e.loud === 2 ? 1.3 : 0.9),
            false,
          );
        }
        break;
      case 'sfx':
        this.other(e);
        break;
      case 'phase':
        this.phase(e.phase, e.round);
        break;
      case 'round': {
        const won = e.winner === s.team;
        if (s.mode !== 'range') {
          this.tally.rounds++;
          if (won) {
            this.tally.roundWins++;
            if (this.alone && s.me.alive) this.tally.clutch++;
          }
        }
        this.hud.round(e.winner, e.why, e.mvp, this);
        mix.loop('tense', null, 'music', 0, 0.8);
        mix.play(won ? 'm_roundWin' : 'm_roundLose', 'music', 1.5);
        break;
      }
      case 'gate': {
        const g = s.def.gates[e.gate];
        if (!g) break;
        const b = g.box;
        mix.at('gate', 'environment', (b[0] + b[3]) / 2, 1.6, (b[2] + b[5]) / 2, { range: 90, ref: 16, gain: 1.4 });
        this.hud.gate(e.gate, e.by, this);
        break;
      }
      case 'spawn':
        break;
      case 'pop':
        this.pop(e);
        break;
      case 'blind':
        if (e.pid === s.pid && e.dur > 0.25) mix.flash(e.dur);
        break;
      case 'bomb':
        this.bomb(e);
        break;
      case 'wallhit': {
        const v = s.ents.get(e.ent);
        if (v) mix.at('wallhit', 'environment', v.x, v.y + 1, v.z, { range: 40, ref: 6, gain: 0.7 });
        break;
      }
      case 'say':
        this.hud.say(e, this);
        mix.play('ui_tick', 'interface', 0.8);
        break;
    }
  }
  private other(e: Extract<Ev, { t: 'sfx' }>) {
    const s = this.ses!,
      m = this.mix,
      g = s.shown.get(e.pid),
      w = WEAPONS[g?.w ?? s.roster.find((r) => r.id === e.pid)?.w ?? 0],
      own = e.pid === this.first,
      near = { range: 16, ref: 3 },
      at = (
        n: string,
        o: { range: number; ref?: number; gain?: number; delay?: number },
        bus: 'weapons' | 'environment' | 'footsteps' = 'weapons',
      ) => (own ? m.play(n, bus, 0.9 * (o.gain ?? 1), 1, o.delay ?? 0) : m.at(n, bus, e.x, e.y, e.z, o)),
      mat = () => {
        s.world.trace(e.x, e.y, e.z, 0, -2.4, 0, 0, 0, 0, F_ALL, this.hit);
        return MATS[this.hit.mat]?.step ?? 'concrete';
      };
    switch (e.id) {
      case SFX.reload:
      case SFX.reloadEmpty:
      case SFX.equip: {
        if (own || !w) break;
        const k = e.id === SFX.reload ? 'reload' : e.id === SFX.reloadEmpty ? 'empty' : 'equip',
          T0 = k === 'reload' ? w.reload : k === 'empty' ? w.reloadEmpty : w.equip;
        for (const [f, n] of CUES[w.key]?.[k] ?? []) at(n, { ...near, gain: 1.1, delay: f * T0 });
        break;
      }
      case SFX.insert:
        at('shellIn', { ...near, gain: 1.1 });
        break;
      case SFX.dry:
        at('dry', near);
        break;
      case SFX.jump:
        at('jump', { range: 18, ref: 4 }, 'footsteps');
        break;
      case SFX.land:
        if (!own) m.step(mat(), e.x, e.y - 1, e.z, this.teamOf(e.pid) === s.team ? 0.5 : 1.1, false, true);
        break;
      case SFX.throw:
        at('throw', { range: 17, ref: 4 });
        break;
      case SFX.dash:
        at('dash', { range: 36, ref: 8, gain: 1.2 });
        {
          const v = g ? Math.hypot(g.vx, g.vz) || 1 : 1;
          this.fx.dash(e.x, e.y - 1, e.z, g ? [g.vx / v, 0, g.vz / v] : [0, 0, 0]);
        }
        break;
      case SFX.melee:
        at('swing', { range: 13, ref: 3 });
        break;
      case SFX.meleeHit:
        at('swingHit', { range: 18, ref: 4 });
        break;
      case SFX.wall:
        at('wall', { range: 38, ref: 9, gain: 1.2 }, 'environment');
        break;
      case SFX.ping:
        m.at('sounding', 'environment', e.x, e.y, e.z, { range: 40, ref: 10, gain: 1.2 });
        this.fx.ping(e.x, e.y, e.z, PING_R);
        break;
      case SFX.arm:
        at('key', { range: 26, ref: 6 }, 'environment');
        break;
      case SFX.pickup:
        at('pickup', near);
        break;
      case SFX.slide:
        at('slideOn', { range: 24, ref: 5 }, 'footsteps');
        break;
      case SFX.hiss:
        m.at('fuse', 'environment', e.x, e.y, e.z, { range: 26, ref: 6, gain: 1.2 });
        break;
      case SFX.buy:
        if (e.pid === s.pid) m.play('ui_buy', 'interface', 1);
        break;
    }
  }
  private pop(e: Extract<Ev, { t: 'pop' }>) {
    const m = this.mix;
    if (e.team === 9) {
      if (e.kind === 5) m.at('wallbreak', 'environment', e.x, e.y + 1, e.z, { range: 60, ref: 10, gain: 1.2 });
      else {
        m.at(m.pick('imp_glass', 3), 'environment', e.x, e.y, e.z, { range: 30, ref: 5, gain: 1.3 });
        this.fx.debris(e.x, e.y, e.z, 5, [0.3, 0.32, 0.34]);
      }
      return;
    }
    if (e.kind === 0) {
      this.fx.flash(e.x, e.y, e.z);
      m.at('flare', 'environment', e.x, e.y, e.z, { range: 70, ref: 12, gain: 1.2 });
    } else if (e.kind === 3) {
      this.fx.puffs(e.x, e.y, e.z, 12, 2.4, [0.74, 0.77, 0.84], 0.5, 0.9, 5);
      m.at('shroud', 'environment', e.x, e.y, e.z, { range: 44, ref: 9, gain: 1.2 });
      m.at('hiss', 'environment', e.x, e.y, e.z, { range: 30, ref: 6, delay: 0.15 });
    }
  }
  private bomb(e: Extract<Ev, { t: 'bomb' }>) {
    const s = this.ses!,
      m = this.mix,
      at = (n: string, range: number, gain = 1) => m.at(n, 'environment', e.x, e.y + 0.4, e.z, { range, ref: 8, gain }),
      mine = e.pid === s.pid;
    if (e.what === BOMB.plantStart) at('key', 26);
    else if (e.what === BOMB.plant) {
      at('arm', 70, 1.3);
      if (mine) this.tally.plants++;
    } else if (e.what === BOMB.defuseStart) at('ratchet', 26, 1.1);
    else if (e.what === BOMB.defused) {
      at('defused', 90, 1.4);
      if (mine) {
        this.tally.defuses++;
        if (s.head!.clock < 5) this.tally.lateDefuse = true;
      }
    } else if (e.what === BOMB.pick) at('pickup', 14);
    else if (e.what === BOMB.drop) at('pickup', 14, 0.8);
    else if (e.what === BOMB.blown) {
      this.fx.blast(e.x, e.y, e.z);
      m.at('blast', 'environment', e.x, e.y + 1, e.z, { range: 200, ref: 60, gain: 1.4, solid: false });
      this.exploded = 1;
    }
    this.hud.bomb(e, this);
  }
  private phase(p: number, round: number) {
    const s = this.ses!,
      m = this.mix;
    if (p === 0) {
      this.fx.clear();
      this.people.reset();
      this.roundKills = 0;
      this.alone = false;
      this.dmgDealt.clear();
      this.lastHit.clear();
      this.exploded = 0;
      this.deadT = -1;
      m.play('ui_gatePick', 'interface', 0.8);
    } else if (p === 1) {
      m.play('ui_roundStart', 'interface', 1);
      if (s.mode === 'tdm') this.exploded = 0;
    } else if (p === 2) m.loop('tense', 'm_tense', 'music', 1.1, 2);
    else if (p === 4) {
      m.loop('tense', null, 'music', 0, 0.6);
      const w = s.head!.score[s.team]! - s.head!.score[1 - s.team]!;
      m.play(w >= 0 ? 'm_win' : 'm_lose', 'music', 1.7, 1, 0.4);
      this.tally.flawless = s.mode === 'ignition' && s.head!.score[1 - s.team] === 0 && w > 0;
      this.tally.seconds = (performance.now() - this.startedAt) / 1000;
      this.tally.matches = 1;
      if (w > 0) this.tally.wins = 1;
    }
    if (p !== 2 && p !== 1) m.loop('tense', null, 'music', 0, 1);
    this.hud.phase(p, round, this);
    this.hooks.phase(p);
    if (p === 4) this.hooks.over();
  }

  // ---- The frame --------------------------------------------------------------------------------
  camYaw = 0;
  camPitch = 0;
  frame(t: number) {
    const cap = this.s.gfx.fps;
    if (cap > 0) {
      if (t < this.nextFrame - 0.6) return;
      this.nextFrame = Math.max(this.nextFrame + 1000 / cap, t - 1000 / cap);
    }
    const ms = t - this.last;
    this.last = t;
    const dt = Math.min(0.1, Math.max(0.0005, ms / 1000)),
      c0 = performance.now();
    if (!this.frozen) this.time += dt;
    if (this.ses?.inMatch && this.ses.head) this.match(t, this.frozen ? 1e-9 : dt);
    else this.idle(dt);
    this.perf.add(Math.min(ms, 1000), performance.now() - c0);
    if (this.s.gfx.auto && !this.benchDone && this.time > 4 && this.auto.step(ms, cap)) {
      this.e.gfx.scale = this.auto.scale;
      this.e.sizeTo();
    }
  }
  /** Turn to face the way the spawn faces. The server never touches your view, so the client does it. */
  private place(x: number, z: number) {
    const s = this.ses!,
      all = Object.values(s.def.spawns).flat();
    let b = 1e9,
      yaw = this.ctl.yaw;
    for (const p of all) {
      const d = Math.hypot(p.x - x, p.z - z);
      if (d < b) {
        b = d;
        yaw = p.yaw;
      }
    }
    if (b < 2.5) {
      this.ctl.yaw = yaw;
      this.ctl.pitch = 0;
    }
    this.stepOff = 0;
    this.lastY = s.view.y;
    this.vm.gun.fade = 0;
  }
  private wasAt = { x: 0, z: 0 };

  private match(t: number, dt: number) {
    const s = this.ses!,
      ctl = this.ctl,
      U = this.e.U,
      cam = this.e.cam,
      me = s.me;
    const blocked = this.paused || !ctl.locked;
    if (blocked) ctl.release();
    s.peek = ctl.peek();
    if (!this.frozen) s.frame(t, () => ctl.take());
    if (!s.inMatch || !s.head) return;
    const h = s.head,
      v = s.view,
      alive = me.alive && !s.watching,
      w = weaponOf(me.c);
    ctl.weapon = me.c.slot;
    if (alive && (!this.seenAlive || Math.hypot(v.x - this.wasAt.x, v.z - this.wasAt.z) > 3)) this.place(v.x, v.z);
    this.seenAlive = me.alive;
    this.wasAt.x = v.x;
    this.wasAt.z = v.z;
    // View
    let yaw = ctl.yaw,
      pitch = ctl.pitch,
      x = v.x,
      y = s.eyeY,
      z = v.z,
      roll = this.roll.step(dt);
    const g = s.me.m.ground;
    if (alive) {
      yaw += me.c.py;
      pitch += me.c.px;
      const dy = v.y - this.lastY;
      if (g && this.wasGround && Math.abs(dy) > 0.04 + 5 * dt && Math.abs(dy) < 0.6) this.stepOff -= dy;
      this.stepOff *= Math.exp(-dt * 15);
      y += this.stepOff;
      if (g && !this.wasGround && this.fallV < -3) {
        this.mix.step(MATS[me.m.floor]?.step ?? 'concrete', 0, 0, 0, clamp01(-this.fallV / 9), true, true);
        this.roll.v += 0.12 * this.s.game.shake;
      }
      this.wasGround = g;
      if (!g) this.fallV = me.m.vy;
      const side = (me.m.vx * Math.cos(yaw) - me.m.vz * Math.sin(yaw)) / 6;
      roll += (-side * 0.01 + (me.m.slide > 0 ? 0.03 : 0)) * this.s.game.bob;
    }
    this.lastY = v.y;
    if (s.watching) {
      yaw = v.yaw;
      pitch = v.pitch;
    } else if (!me.alive && this.deadT >= 0) {
      const q = ease((this.time - this.deadT) / 0.6),
        k = this.killer > 0 ? s.shown.get(this.killer) : null;
      x = this.died.x;
      z = this.died.z;
      y = this.died.y + 1.64 - 1.25 * q;
      roll = 0.42 * q;
      pitch = ctl.pitch * (1 - q) + 0.05 * q;
      if (k) {
        let d = Math.atan2(-(k.x - x), -(k.z - z)) - ctl.yaw;
        d = Math.atan2(Math.sin(d), Math.cos(d));
        ctl.yaw += d * Math.min(1, dt * 3);
      }
      yaw = ctl.yaw;
    }
    if (this.exploded > 0) {
      this.exploded = Math.max(0, this.exploded - dt * 0.7);
      const k = this.exploded ** 2 * 0.09 * this.s.game.shake;
      roll += Math.sin(this.time * 41) * k;
      y += Math.sin(this.time * 53) * k * 0.7;
      x += Math.sin(this.time * 47) * k * 0.7;
    }
    this.camYaw = yaw;
    this.camPitch = pitch;
    cam.position.set(x, y, z);
    cam.rotation.set(pitch, yaw, roll, 'YXZ');
    const ads = ease(me.c.ads),
      base = this.s.gfx.fov,
      zoom = 1 + (w.zoom - 1) * ads,
      half = Math.tan((base * Math.PI) / 360);
    this.fovK += ((me.m.dash > 0 ? 1.07 : 1 + 0.035 * me.m.sprint) - this.fovK) * Math.min(1, dt * 9);
    this.e.fov((2 * Math.atan((half / zoom) * (alive ? this.fovK : 1)) * 180) / Math.PI);
    ctl.zoom = 1 + ((w.key === 'awl' ? this.s.ctl.scope : this.s.ctl.ads) / w.zoom - 1) * ads;
    // People, things and hands
    const c = ENEMY[this.s.game.enemy].rgb,
      o: PeopleOpts = {
        myTeam: s.team,
        ffa: false,
        outline: this.s.game.outline,
        enemy: c,
        ally: ALLY,
        zoom,
        lodBias: this.s.gfx.detail === 0 ? 1 : 0,
        shadows: this.s.gfx.shadows > 0,
      };
    const shown = s.watching ? new Map([...s.shown].filter(([id]) => id !== s.watching)) : s.shown;
    this.people.update(dt, shown, s.roster, s.world, o);
    this.gad.update(s, dt, this.time, { enemy: c, ally: ALLY, carrierHidden: false });
    if ((this.sunT -= dt) < 0) {
      this.sunT = 0.08;
      const q = U.uSun.value;
      this.sun = s.world.blocked(x, y - 0.15, z, x + q.x * 60, y - 0.15 + q.y * 60, z + q.z * 60, F_SIGHT) ? 0 : 1;
    }
    const sh = this.vm.gun;
    sh.finish = this.finish;
    sh.sunHead += (this.sun - sh.sunHead) * Math.min(1, dt * 9);
    sh.footY = -99;
    if (ctl.enabled && ctl.locked && ctl.buttons & 8192 && alive) this.inspect = Math.max(this.inspect, 0.001);
    if (this.inspect > 0) {
      this.inspect += dt;
      if (this.inspect > 3.2 || me.c.reload > 0 || me.c.equip > 0 || me.c.since < 0.1 || me.c.ads > 0.05 || me.m.sprint > 0.3)
        this.inspect = 0;
    }
    const ab = me.k.cast > 0 ? AGENTS[me.agent]!.a[me.k.which ? 1 : 0] : null,
      inspT = this.inspect;
    this.vm.update({
      c: me.c,
      m: me.m,
      dt,
      yaw,
      pitch,
      cast: ab?.id ?? '',
      castT: ab && ab.cast > 0 ? clamp01(1 - me.k.cast / ab.cast) : 0,
      use: me.use,
      useT: me.useT,
      inspect: inspT > 0 ? clamp01(inspT / 3.2) : 0,
      paint: AGENTS[me.agent]!.tint,
      hide: !(alive || s.watching) || h.phase === 4,
    });
    this.fx.update(dt, this.ambient());
    this.mix.tick(x, y, z, yaw, pitch);
    this.mix.ambience(true);
    this.mix.loop('music', null, 'music', 0); // a menu frame may be drawn after the match was announced and start it again
    this.hurt = Math.max(0, this.hurt - dt * 1.3);
    const low = alive && me.hp < 35 ? 0.35 + 0.15 * Math.sin(this.time * 5) : 0;
    this.e.post.finalU.uHurt!.value = Math.max(this.hurt, low);
    if (alive && me.hp < 30 && Math.floor(this.time / 0.95) !== Math.floor((this.time - dt) / 0.95))
      this.mix.play('ui_heart', 'environment', 0.8);
    const tension = s.mode === 'ignition' && h.phase === 1 && h.clock < 15 && h.clock > 0;
    if (tension) this.mix.loop('tense', 'm_tense', 'music', 0.8, 2);
    this.e.render(this.time, cam.position);
    this.hud.frame(this, dt);
  }
  private amb = { cube: new Float32Array(18), zone: 0 };
  private ambient() {
    const c = this.e.cam.position;
    this.e.ambientAt(c.x, c.y, c.z, this.amb as never);
    let s = 0;
    for (const v of this.amb.cube) s += v;
    return (s / 18) * 2.4 + 0.15;
  }
  /** Current accuracy cone in degrees, for the dynamic crosshair. */
  get cone() {
    const m = this.ses!.me;
    return coneOf(m.c, m.m);
  }

  // ---- Behind the menus --------------------------------------------------------------------------
  private idle(dt: number) {
    const cam = this.e.cam,
      t = this.time;
    if (this.scene === 'bench') {
      this.bench(dt);
      return;
    }
    const S = this.idleScene;
    if (!S.size) {
      this.idleRoster = [0, 1, 2].map((i) => ({
        id: i + 1,
        name: '',
        team: 0,
        agent: i,
        bot: true,
        k: 0,
        d: 0,
        a: 0,
        dmg: 0,
        money: 0,
        ping: 0,
        on: true,
        alive: true,
        w: 5,
        ready: true,
      }));
    }
    S.clear();
    const look = Math.sin(t * 0.4) * 0.12;
    const agent = this.sceneAgent;
    if (this.idleRoster[0]) this.idleRoster[0].agent = agent;
    S.set(1, {
      id: 1,
      x: -24.45,
      y: 0,
      z: 0.62,
      vx: 0,
      vy: 0,
      vz: 0,
      yaw: Math.PI + 0.62 + look,
      pitch: -0.04 + Math.sin(t * 0.7) * 0.02,
      crouch: 0,
      ads: 0,
      sprint: 0.62,
      w: this.sceneGun,
      hp: 100,
      flags: 1,
      gait: 0,
      since: 9,
    });
    const wide = this.e.w / Math.max(1, this.e.h);
    cam.position.set(-24 + Math.sin(t * 0.11) * 0.16, 1.36 + Math.sin(t * 0.17) * 0.035, 3.2);
    cam.rotation.set(0.1, 0.52 + Math.sin(t * 0.09) * 0.02 + (wide < 1 ? -0.34 : 0), 0, 'YXZ');
    this.e.fov(66);
    this.people.update(dt, S, this.idleRoster, this.fx.world ?? this.emptyWorld, {
      myTeam: 0,
      ffa: false,
      outline: false,
      enemy: [1, 1, 1],
      ally: [0.5, 0.8, 0.85],
      zoom: 1,
      lodBias: 0,
      shadows: this.s.gfx.shadows > 0,
    });
    const mine = this.people.all.get(1);
    if (mine) mine.gun.finish = this.finish;
    this.fx.update(dt, this.ambient());
    this.mix.tick(cam.position.x, cam.position.y, cam.position.z, 0, 0);
    this.mix.ambience(true);
    this.mix.loop('music', 'm_menu', 'music', 1);
    this.e.post.finalU.uHurt!.value = 0;
    this.e.render(t, cam.position);
  }
  /** Hardware test: eight views of the real map with a fight and smoke in front of the camera, on the current settings. */
  benchmark(): Promise<BenchResult> {
    return new Promise((ok) => {
      this.scene = 'bench';
      this.benchT = 0;
      this.perf.clear();
      this.benchDone = ok;
      this.full();
    });
  }
  /** Back to the resolution the player asked for. */
  private full() {
    this.auto.reset(this.baseScale);
    const g = this.e.gfx;
    if (g.scale !== this.baseScale) {
      g.scale = this.baseScale;
      this.e.sizeTo();
    }
  }
  private bench(dt: number) {
    const P: [number, number, number, number, number][] = [
        [0, 1.7, 34, 0, 0.03],
        [-20, 1.7, 24, 0.5, 0],
        [-28, 1.7, 6, 0.1, 0.02],
        [-16, 1.7, 2, 0.9, 0.05],
        [0, 1.7, 8, 0, 0.06],
        [2, 2.4, -14, 3.1, -0.02],
        [22, 1.7, 2, 0.4, 0.04],
        [26, 1.7, -2, 0.9, 0.05],
      ],
      D = 1.8,
      warm = 1.2;
    this.benchT += dt;
    const T0 = this.benchT - warm,
      i = Math.min(P.length - 1, Math.max(0, Math.floor(T0 / D))),
      a = P[i]!,
      f = clamp01(T0 / D - i),
      cam = this.e.cam;
    if (T0 < 0) this.perf.clear();
    cam.position.set(a[0], a[1], a[2]);
    cam.rotation.set(a[4], a[3] + (f - 0.5) * 1.1, 0, 'YXZ');
    this.e.fov(this.s.gfx.fov);
    const S = this.idleScene;
    S.clear();
    const yaw = a[3];
    this.idleRoster = [];
    for (let k = 0; k < 9; k++) {
      const r = 5 + k * 1.5,
        q = yaw + ((k % 3) - 1) * 0.28;
      this.idleRoster.push({
        id: k + 1,
        name: '',
        team: k % 2,
        agent: k % 3,
        bot: true,
        k: 0,
        d: 0,
        a: 0,
        dmg: 0,
        money: 0,
        ping: 0,
        on: true,
        alive: true,
        w: 1 + (k % 7),
        ready: true,
      });
      S.set(k + 1, {
        id: k + 1,
        x: a[0] - Math.sin(q) * r,
        y: 0,
        z: a[2] - Math.cos(q) * r,
        vx: Math.sin(this.time * 2 + k) * 4,
        vy: 0,
        vz: Math.cos(this.time * 2 + k) * 3,
        yaw: yaw + Math.PI + Math.sin(this.time + k),
        pitch: 0,
        crouch: k % 4 === 0 ? 1 : 0,
        ads: 0,
        sprint: 0,
        w: 1 + (k % 7),
        hp: 100,
        flags: 1,
        gait: (this.time * 7 + k) % (2 * Math.PI),
        since: 9,
      });
      if (Math.random() < dt * 6) {
        const m = this.people.shot(k + 1);
        if (m) {
          this.fx.muzzle(m[0], m[1], m[2], [Math.sin(yaw), 0, Math.cos(yaw)], 1, false);
          this.fx.impact(a[0] - Math.sin(yaw) * 6, 1.2, a[2] - Math.cos(yaw) * 6, Math.sin(yaw), 0, Math.cos(yaw), 0);
        }
      }
    }
    if (i % 2) {
      this.e.U.uSmoke.value[0]!.set(a[0] - Math.sin(yaw) * 8, 1.8, a[2] - Math.cos(yaw) * 8, 3.9);
      this.e.U.uSmokeB.value[0]!.set(0.74, 0.77, 0.84, 1);
      this.e.U.uSmokeN.value = 1;
    } else this.e.U.uSmokeN.value = 0;
    this.people.update(dt, S, this.idleRoster, this.fx.world ?? this.emptyWorld, {
      myTeam: 0,
      ffa: false,
      outline: true,
      enemy: ENEMY.orange.rgb,
      ally: ALLY,
      zoom: 1,
      lodBias: 0,
      shadows: this.s.gfx.shadows > 0,
    });
    this.fx.update(dt, 0.8);
    this.e.render(this.time, cam.position);
    if (T0 >= P.length * D || (this.perf.n >= this.perf.buf.length && T0 > P.length * D * 0.98)) {
      const p = this.perf.stats();
      this.e.U.uSmokeN.value = 0;
      this.scene = 'menu';
      this.idleScene.clear();
      this.idleRoster = [];
      this.people.reset();
      this.fx.clear();
      const cb = this.benchDone;
      this.benchDone = null;
      cb?.({
        avg: p.avg,
        low1: p.low1,
        worst: p.worst,
        cpu: this.perf.cpu,
        gpu: this.e.gpu,
        w: this.e.pw,
        h: this.e.ph,
        draws: this.e.draws,
        tris: this.e.tris,
        frames: p.n,
      });
    }
  }
  flashAmount() {
    const m = this.ses?.me;
    if (!m || m.blind <= 0) return 0;
    return Math.min(1, m.blind / Math.max(0.35, Math.min(FLARE_MAX, m.blindMax) * 0.55));
  }
}
export interface BenchResult {
  avg: number;
  low1: number;
  worst: number;
  cpu: number;
  gpu: string;
  w: number;
  h: number;
  draws: number;
  tris: number;
  frames: number;
}
class Spring2 {
  x = 0;
  v = 0;
  step(dt: number) {
    const n = Math.ceil(dt / 0.008),
      h = dt / n;
    for (let i = 0; i < n; i++) {
      this.v += (-260 * this.x - 22 * this.v) * h;
      this.x += this.v * h;
    }
    return this.x;
  }
}
export { T };
