// The client's view of a match. Predicts the local player with the server's own code, corrects itself when the
// server disagrees, and shows everyone else slightly in the past so their movement is smooth. No DOM: tests run it headless.
import { World } from '../../shared/collision.ts';
import { boxBrush, F_ALL, F_MOVE, F_SHOT } from '../../shared/collision.ts';
import { loadMap, type MapId } from '../../shared/map/load.ts';
import type { MapBuilder } from '../../shared/map/kit.ts';
import { DT, TICK_RATE, newMove, copyMove, simulateMove, eyeHeight, type Cmd, type MoveState } from '../../shared/movement.ts';
import { newCombat, copyCombat, moveModsOf, type Combat, type CombatHooks } from '../../shared/combat.ts';
import { newKit, type Ability, type Kit } from '../../shared/agents.ts';
import { stepCore, type FeetHooks } from '../../shared/core.ts';
import { PHASES, ENT_KINDS, wallBrush, SFX, MAX_REWIND, type Ev, type ModeId, type Phase } from '../../shared/sim.ts';
import { clamp, lerp, lerpAngle } from '../../shared/math.ts';
import { Writer, Reader } from '../../shared/net/bytes.ts';
import {
  MSG,
  PROTOCOL,
  readHead,
  readSelf,
  readGhost,
  readEnt,
  readEvent,
  writeInput,
  GF,
  type Ghost,
  type Head,
  type NetEnt,
  type RosterRow,
  type SelfState,
  type ToClient,
  type ToServer,
} from '../../shared/net/protocol.ts';

export interface Link {
  send(d: Uint8Array | string): void;
  close(): void;
  onData: (d: ArrayBuffer | Uint8Array | string) => void;
  onClose: (why: string) => void;
}
export interface Input {
  buttons: number;
  yaw: number;
  pitch: number;
  slot: number;
  shotYaw?: number;
  shotPitch?: number;
}

interface Past {
  cmd: Cmd;
  m: MoveState;
  c: Combat;
  k: Kit;
}
interface Track {
  s: { tick: number; g: Ghost }[];
}
export interface EntView {
  e: NetEnt;
  s: { tick: number; x: number; y: number; z: number }[];
  x: number;
  y: number;
  z: number;
  age: number;
  dyn: number;
  born: number;
}
export interface Shown extends Ghost {
  since: number;
}

export interface SessionHooks {
  /** Things the local player did, played instantly. */
  shot?(w: number, pellets: { yaw: number; pitch: number }[]): void;
  sound?(id: number, w: number): void;
  step?(loud: number, mat: number): void;
  ability?(ab: Ability, stage: 'start' | 'release'): void;
  /** Facts from the server, delivered when the picture on screen reaches that moment. */
  event?(e: Ev): void;
  message?(m: ToClient): void;
  started?(): void;
  closed?(why: string): void;
}
const newSelf = (): SelfState & { stride: number; gait: number } => ({
  m: newMove(),
  c: newCombat(),
  k: newKit(),
  yaw: 0,
  pitch: 0,
  alive: false,
  hp: 0,
  plate: 0,
  plateMax: 0,
  money: 0,
  blind: 0,
  blindMax: 0,
  use: 0,
  useT: 0,
  respawn: 0,
  protect: 0,
  reveal: 0,
  agent: 0,
  stride: 0,
  gait: 0,
});
const HIST = 256,
  NOW_EVENTS = new Set(['blind', 'phase', 'round', 'gate', 'kill']);

export class Session {
  link: Link;
  hooks: SessionHooks = {};
  now: () => number;
  // lobby
  token = '';
  welcomed = false;
  lobby: Extract<ToClient, { t: 'lobby' }> | null = null;
  roster: RosterRow[] = [];
  spent: string[] = [];
  // match
  inMatch = false;
  pid = 0;
  team = 0;
  mode: ModeId = 'ignition';
  mapId: MapId = 'cradle';
  def!: MapBuilder;
  world!: World;
  head: Head | null = null;
  me = newSelf();
  snapEvery = 2;
  ents = new Map<number, EntView>();
  tracks = new Map<number, Track>();
  shown = new Map<number, Shown>();
  // timing
  private seq = 0;
  private acc = 0;
  private lastT = 0;
  private off = -1e18;
  private jitter = 0;
  delay = 3;
  renderTick = 0;
  private drawnTick = 0;
  estTick = 0;
  newest = 0;
  rtt = 0;
  private pingAt = 0;
  // correction
  private past: Past[] = [];
  errX = 0;
  errY = 0;
  errZ = 0;
  corrections = 0;
  checks = 0;
  lastError = 0;
  replayed = 0;
  private srv = newSelf();
  private gateIds: number[] = [];
  private barIds: number[] = [];
  private queue: { tick: number; e: Ev }[] = [];
  private w = new Writer(256);
  private pellets: { yaw: number; pitch: number }[] = [];
  private watchBuf: { tick: number; x: number; y: number; z: number; yaw: number; pitch: number; crouch: number }[] = [];
  watching = 0;
  // diagnostics
  bytesIn = 0;
  bytesOut = 0;
  packetsIn = 0;
  stalls = 0;
  private gapT = 0;
  view = { x: 0, y: 0, z: 0, crouch: 0, yaw: 0, pitch: 0 };

  constructor(link: Link, now: () => number = () => performance.now()) {
    this.link = link;
    this.now = now;
    link.onData = (d) => this.data(d);
    link.onClose = (w) => {
      this.inMatch = false;
      this.hooks.closed?.(w);
    };
  }
  tell(m: ToServer) {
    const s = JSON.stringify(m);
    this.bytesOut += s.length;
    this.link.send(s);
  }
  hello(name: string, agent: number, token?: string) {
    this.tell({ t: 'hello', v: PROTOCOL, name, agent, token });
  }

  get phase(): Phase {
    return PHASES[this.head?.phase ?? 0]!;
  }
  get canMove() {
    return this.me.alive && !this.watching;
  }

  /** After a pause the server's clock is behind ours: measure it again from the next packet. */
  resync() {
    this.off = -1e18;
    this.jitter = 0;
    this.lastT = 0;
    this.acc = 0;
  }

  // ---- Receiving ------------------------------------------------------------------------------
  private data(d: ArrayBuffer | Uint8Array | string) {
    this.packetsIn++;
    this.bytesIn += typeof d === 'string' ? d.length : d.byteLength;
    if (typeof d === 'string') {
      let m: ToClient;
      try {
        m = JSON.parse(d) as ToClient;
      } catch {
        return;
      }
      this.message(m);
      return;
    }
    const r = new Reader(d),
      k = r.u8();
    if (k === MSG.pong) {
      const t = r.f64();
      this.rtt += (this.now() - t - this.rtt) * (this.rtt ? 0.2 : 1);
      return;
    }
    if (k === MSG.snap && this.inMatch) this.snapshot(r);
  }
  private message(m: ToClient) {
    if (m.t === 'welcome') {
      this.token = m.token;
      this.welcomed = true;
    } else if (m.t === 'lobby') this.lobby = m;
    else if (m.t === 'roster') this.roster = m.rows;
    else if (m.t === 'spent') this.spent = m.items;
    else if (m.t === 'start') this.begin(m);
    else if (m.t === 'left') {
      this.inMatch = false;
      this.lobby = null;
    }
    this.hooks.message?.(m);
  }
  private begin(m: Extract<ToClient, { t: 'start' }>) {
    const L = loadMap(m.map, false);
    this.mapId = m.map;
    this.def = L.def;
    this.world = L.world;
    this.mode = m.mode;
    this.pid = m.pid;
    this.team = m.team;
    this.snapEvery = m.snap;
    this.inMatch = true;
    this.head = null;
    this.me = newSelf();
    this.srv = newSelf();
    this.ents.clear();
    this.tracks.clear();
    this.shown.clear();
    this.queue.length = 0;
    this.past.length = 0;
    this.acc = 0;
    this.lastT = 0;
    this.off = -1e18;
    this.jitter = 0;
    this.newest = 0;
    this.watching = 0;
    this.watchBuf.length = 0;
    this.gateIds = this.def.gates.map((g) => this.world.addDynamic(boxBrush(...g.box, 10, F_ALL), false));
    this.barIds = this.def.barriers.map((b) => this.world.addDynamic(boxBrush(...b.box, 15, F_MOVE | F_SHOT), false));
    this.hooks.started?.();
  }

  private snapshot(r: Reader) {
    const h = readHead(r);
    if (h.tick <= this.newest) return;
    readSelf(r, this.srv);
    const ghosts: Ghost[] = [];
    for (let n = r.u8(); n > 0 && !r.bad; n--) ghosts.push(readGhost(r));
    const ents: NetEnt[] = [];
    for (let n = r.u8(); n > 0 && !r.bad; n--) ents.push(readEnt(r));
    const gone: number[] = [];
    for (let n = r.u8(); n > 0 && !r.bad; n--) gone.push(r.u16());
    const evs: Ev[] = [];
    for (let n = r.u8(); n > 0 && !r.bad; n--) {
      const e = readEvent(r);
      if (e) evs.push(e);
    }
    if (r.bad) return;
    // Clock: the packet with the least delay defines "server now"; the rest measures jitter.
    const s = h.tick - (this.now() / 1000) * TICK_RATE;
    if (this.newest && h.tick - this.newest > this.snapEvery * 4) this.stalls++;
    if (Math.abs(s - this.off) > 64) this.off = s;
    else if (s > this.off) this.off = s;
    else this.off += (s - this.off) * 0.004;
    const late = this.off - s;
    this.jitter = Math.max(0, this.jitter + (late > this.jitter ? 0.24 : -0.027)); // tracks the 90th percentile: one lost packet must not make everyone laggier
    this.newest = h.tick;
    this.head = h;

    this.statics(h);
    for (const id of gone) this.dropEnt(id);
    for (const e of ents) this.putEnt(e, h.tick);
    for (const g of ghosts) {
      let t = this.tracks.get(g.id);
      if (!t) this.tracks.set(g.id, (t = { s: [] }));
      t.s.push({ tick: h.tick, g });
      if (t.s.length > 40) t.s.shift();
    }
    for (const e of evs) {
      if (this.mineAlready(e)) continue;
      if (NOW_EVENTS.has(e.t) || (e.t === 'hit' && (e.a === this.pid || e.v === this.pid))) this.hooks.event?.(e);
      else this.queue.push({ tick: h.tick, e });
    }

    this.watching = h.watch;
    if (h.watch) {
      // looking through a teammate
      const q = this.srv;
      this.watchBuf.push({ tick: h.tick, x: q.m.x, y: q.m.y, z: q.m.z, yaw: q.yaw, pitch: q.pitch, crouch: q.m.crouch });
      if (this.watchBuf.length > 40) this.watchBuf.shift();
      this.adopt();
      this.past.length = 0;
      return;
    }
    this.watchBuf.length = 0;
    this.reconcile(h.ack);
  }
  private mineAlready(e: Ev): boolean {
    if (this.watching) return false;
    if (e.t === 'shot' || e.t === 'step') return e.pid === this.pid;
    return (
      e.t === 'sfx' && e.pid === this.pid && e.id !== SFX.meleeHit && e.id !== SFX.wall && e.id !== SFX.pickup && e.id !== SFX.buy
    );
  }

  private adopt() {
    const a = this.me,
      b = this.srv;
    copyMove(a.m, b.m);
    copyCombat(a.c, b.c);
    Object.assign(a.k, b.k);
    this.facts();
    a.yaw = b.yaw;
    a.pitch = b.pitch;
  }
  /** Values the client never predicts. */
  private facts() {
    const a = this.me,
      b = this.srv;
    a.alive = b.alive;
    a.hp = b.hp;
    a.plate = b.plate;
    a.plateMax = b.plateMax;
    a.money = b.money;
    a.blind = b.blind;
    a.blindMax = b.blindMax;
    a.use = b.use;
    a.useT = b.useT;
    a.respawn = b.respawn;
    a.protect = b.protect;
    a.reveal = b.reveal;
    a.agent = b.agent;
  }

  /** Compare the server's result for command `ack` with what we predicted then. Replay newer commands only if they differ. */
  private reconcile(ack: number) {
    const was = this.me.alive,
      s = this.srv;
    while (this.past.length && this.past[0]!.cmd.seq < ack) this.past.shift();
    this.facts();
    if (!s.alive) {
      this.adopt();
      this.past.length = 0;
      return;
    }
    if (!was) {
      this.adopt();
      this.past.length = 0;
      this.errX = this.errY = this.errZ = 0;
      return;
    } // just spawned
    const p = this.past[0];
    if (!p) {
      this.adopt();
      return;
    }
    if (p.cmd.seq !== ack) return; // that command predates our first prediction
    this.checks++;
    const d = Math.hypot(p.m.x - s.m.x, p.m.y - s.m.y, p.m.z - s.m.z),
      dv = Math.hypot(p.m.vx - s.m.vx, p.m.vy - s.m.vy, p.m.vz - s.m.vz),
      a = p.c,
      b = s.c;
    const gun =
      a.slot !== b.slot ||
      a.prim !== b.prim ||
      a.side !== b.side ||
      a.a1 !== b.a1 ||
      a.a2 !== b.a2 ||
      a.r1 !== b.r1 ||
      a.r2 !== b.r2 ||
      a.shots !== b.shots ||
      Math.abs(a.reload - b.reload) > 0.03 ||
      Math.abs(a.equip - b.equip) > 0.03 ||
      Math.abs(a.px - b.px) > 0.002 ||
      Math.abs(a.heat - b.heat) > 0.05;
    const kit = p.k.c1 !== s.k.c1 || p.k.c2 !== s.k.c2 || Math.abs(p.k.cast - s.k.cast) > 0.03;
    this.lastError = d;
    if (d < 0.012 && dv < 0.06 && !gun && !kit && Math.abs(p.m.crouch - s.m.crouch) < 0.02) return;
    this.corrections++;
    const m = this.me.m,
      ox = m.x,
      oy = m.y,
      oz = m.z;
    copyMove(m, s.m);
    copyCombat(this.me.c, s.c);
    Object.assign(this.me.k, s.k);
    for (const q of this.past)
      if (q.cmd.seq > ack) {
        this.run(q.cmd, false);
        copyMove(q.m, m);
        copyCombat(q.c, this.me.c);
        Object.assign(q.k, this.me.k);
        this.replayed++;
      }
    this.errX += ox - m.x;
    this.errY += oy - m.y;
    this.errZ += oz - m.z;
    if (Math.hypot(this.errX, this.errY, this.errZ) > 2.5) this.errX = this.errY = this.errZ = 0; // teleported (respawn, round start): do not glide
  }

  // ---- World state that affects collision -------------------------------------------------------
  private statics(h: Head) {
    this.gateIds.forEach((id, i) => this.world.setDynamic(id, h.gate === i));
    this.barIds.forEach((id) => this.world.setDynamic(id, this.mode === 'ignition' && h.phase === 0));
  }
  private putEnt(e: NetEnt, tick: number) {
    let v = this.ents.get(e.id);
    if (!v) {
      v = { e, s: [], x: e.x, y: e.y, z: e.z, age: e.t, dyn: 0, born: this.now() - e.t * 1000 };
      this.ents.set(e.id, v);
      if (ENT_KINDS[e.kind] === 'wall') v.dyn = this.world.addDynamic(wallBrush(e.x, e.y, e.z, e.yaw, e.vx, e.vy));
    }
    v.e = e;
    v.s.push({ tick, x: e.x, y: e.y, z: e.z });
    if (v.s.length > 24) v.s.shift();
  }
  private dropEnt(id: number) {
    const v = this.ents.get(id);
    if (!v) return;
    if (v.dyn) this.world.removeDynamic(v.dyn);
    this.ents.delete(id);
  }

  // ---- Local player ---------------------------------------------------------------------------
  private loud = false;
  private ch: CombatHooks = {
    shot: (_w, yaw, pitch) => {
      if (this.loud) this.pellets.push({ yaw, pitch });
    },
    fired: (w) => {
      if (this.loud) {
        this.hooks.shot?.(w.id, this.pellets);
        this.pellets = [];
      }
    },
    melee: () => this.say(SFX.melee),
    dry: () => this.say(SFX.dry),
    reload: (_w, empty) => this.say(empty ? SFX.reloadEmpty : SFX.reload),
    equip: () => this.say(SFX.equip),
  };
  private kh = {
    start: (ab: Ability) => {
      if (this.loud) this.hooks.ability?.(ab, 'start');
    },
    release: (ab: Ability) => {
      if (this.loud) this.hooks.ability?.(ab, 'release');
    },
  };
  private fh: FeetHooks = {
    step: (l) => {
      if (this.loud) this.hooks.step?.(l, this.me.m.floor);
    },
    jump: () => this.say(SFX.jump),
    slide: () => this.say(SFX.slide),
  };
  private say(id: number) {
    if (this.loud) this.hooks.sound?.(id, this.me.c.slot);
  }
  private run(cmd: Cmd, loud: boolean) {
    const p = this.me;
    this.loud = loud;
    const y = p.yaw,
      pt = p.pitch,
      st = p.stride,
      ga = p.gait;
    p.yaw = cmd.yaw;
    p.pitch = cmd.pitch;
    stepCore(
      this.world,
      p,
      cmd.buttons & 0xffff,
      cmd.slot,
      { busy: p.use > 0, over: this.phase === 'over', buy: this.phase === 'buy', range: this.mode === 'range' },
      this.kh,
      this.ch,
      this.fh,
    );
    if (!loud) {
      p.yaw = y;
      p.pitch = pt;
      p.stride = st;
      p.gait = ga;
    }
    this.loud = false;
  }

  /** Advance to wall-clock time t (ms). Runs whole ticks, sends them, then prepares what to draw. */
  frame(t: number, input: () => Input): void {
    if (!this.inMatch || !this.head) {
      this.lastT = t;
      return;
    }
    if (!this.lastT) this.lastT = t;
    let dt = (t - this.lastT) / 1000;
    this.lastT = t;
    if (dt > 0.5) dt = DT; // tab was hidden: do not try to catch up
    this.acc = Math.min(this.acc + dt, DT * 12);
    // Where the server is now, and how far behind we show other people. Grows with jitter, shrinks slowly.
    this.estTick = this.off + (t / 1000) * TICK_RATE;
    const want = clamp(this.snapEvery + 0.6 + this.jitter * 1.1, 1.5, MAX_REWIND);
    this.delay += clamp(want - this.delay, -0.6 * dt * 4, 2.5 * dt * 4);
    this.renderTick = this.estTick - this.delay;
    const cmds: Cmd[] = [];
    while (this.acc >= DT) {
      this.acc -= DT;
      const i = input(),
        fire = i.shotYaw !== undefined;
      const cmd: Cmd = {
        seq: ++this.seq,
        buttons: i.buttons,
        yaw: fire ? i.shotYaw! : i.yaw,
        pitch: fire ? i.shotPitch! : i.pitch,
        slot: i.slot,
        view: this.drawnTick,
      };
      cmds.push(cmd);
      if (this.canMove) {
        this.run(cmd, true);
        this.past.push({ cmd, m: copyMove(newMove(), this.me.m), c: copyCombat(newCombat(), this.me.c), k: { ...this.me.k } });
        if (this.past.length > HIST) this.past.shift();
      }
    }
    for (let i = 0; i < cmds.length; i += 8) {
      const d = writeInput(this.w, cmds.slice(i, i + 8), this.newest);
      this.bytesOut += d.length;
      this.link.send(d);
    }
    if (t - this.pingAt > 500) {
      this.pingAt = t;
      const w = new Writer(16);
      w.u8(MSG.ping);
      w.f64(this.now());
      this.link.send(w.done());
    }
    if (this.me.blind > 0) this.me.blind = Math.max(0, this.me.blind - dt);
    const k = Math.exp(-dt * 14);
    this.errX *= k;
    this.errY *= k;
    this.errZ *= k;
    this.deliver();
    this.camera();
    this.interpolate(t);
  }
  private deliver() {
    while (this.queue.length && this.queue[0]!.tick <= this.renderTick + 0.5) {
      const q = this.queue.shift()!;
      this.hooks.event?.(q.e);
    }
    if (this.queue.length > 400) this.queue.splice(0, 200);
  }

  /** Eye position for this exact frame: the last full tick plus the fraction since, so movement has no added delay. */
  private ghostMove = newMove();
  private camera() {
    const v = this.view,
      p = this.me;
    if (this.watching) {
      const b = this.watchBuf,
        T = this.renderTick;
      let i = b.length - 1;
      while (i > 0 && b[i - 1]!.tick > T) i--;
      const n = b[i],
        q = b[i - 1];
      if (!n) return;
      if (!q || n.tick <= T) Object.assign(v, { x: n.x, y: n.y, z: n.z, yaw: n.yaw, pitch: n.pitch, crouch: n.crouch });
      else {
        const f = clamp((T - q.tick) / (n.tick - q.tick), 0, 1);
        v.x = lerp(q.x, n.x, f);
        v.y = lerp(q.y, n.y, f);
        v.z = lerp(q.z, n.z, f);
        v.yaw = lerpAngle(q.yaw, n.yaw, f);
        v.pitch = lerp(q.pitch, n.pitch, f);
        v.crouch = lerp(q.crouch, n.crouch, f);
      }
      return;
    }
    const m = copyMove(this.ghostMove, p.m);
    if (p.alive && this.acc > 1e-4) {
      const i = this.peek;
      simulateMove(this.world, m, i ? i.buttons : 0, i ? i.yaw : p.yaw, this.acc, {
        ...moveModsOf(p.c),
        frozen: p.use > 0 || this.phase === 'over',
      });
    }
    v.x = m.x + this.errX;
    v.y = m.y + this.errY;
    v.z = m.z + this.errZ;
    v.crouch = m.crouch;
  }
  /** Current held input, for partial-tick movement. Set by the game loop each frame. */
  peek: Input | null = null;

  private interpolate(now: number) {
    const T = this.renderTick;
    this.drawnTick = T;
    this.shown.clear(); // shots are judged against the frame the player was looking at
    for (const [id, t] of this.tracks) {
      const s = t.s;
      while (s.length > 2 && s[1]!.tick <= T) s.shift();
      const a = s[0]!,
        b = s[1],
        last = s[s.length - 1]!;
      if (T - last.tick > this.snapEvery * 3 + 8 || (this.newest - last.tick > this.snapEvery * 2 && T > last.tick)) {
        if (T - last.tick > 200) this.tracks.delete(id);
        continue;
      } // culled, dead or gone
      if (T < a.tick - this.snapEvery) continue;
      let g: Ghost;
      if (b && T >= a.tick && b.tick - a.tick <= this.snapEvery * 3 + 1) {
        const f = clamp((T - a.tick) / (b.tick - a.tick), 0, 1),
          p = a.g,
          q = b.g,
          jump = Math.hypot(q.x - p.x, q.y - p.y, q.z - p.z) > 3;
        g = jump
          ? { ...q }
          : {
              ...q,
              x: lerp(p.x, q.x, f),
              y: lerp(p.y, q.y, f),
              z: lerp(p.z, q.z, f),
              vx: lerp(p.vx, q.vx, f),
              vy: lerp(p.vy, q.vy, f),
              vz: lerp(p.vz, q.vz, f),
              yaw: lerpAngle(p.yaw, q.yaw, f),
              pitch: lerp(p.pitch, q.pitch, f),
              crouch: lerp(p.crouch, q.crouch, f),
              ads: lerp(p.ads, q.ads, f),
              sprint: lerp(p.sprint, q.sprint, f),
              gait: lerpAngle(p.gait, q.gait, f),
            };
      } else {
        // nothing newer: carry on for up to 80 ms
        const base = b && T >= b.tick ? b : a,
          e = clamp((T - base.tick) * DT, 0, 0.08),
          q = base.g;
        g = {
          ...q,
          x: q.x + q.vx * e,
          y: q.y + (q.flags & GF.ground ? 0 : q.vy * e),
          z: q.z + q.vz * e,
          gait: q.gait + (q.flags & GF.ground ? (Math.PI * Math.hypot(q.vx, q.vz) * e) / 1.9 : 0),
        };
      }
      this.shown.set(id, { ...g, since: a.tick });
    }
    for (const v of this.ents.values()) {
      const s = v.s;
      while (s.length > 2 && s[1]!.tick <= T) s.shift();
      const a = s[0]!,
        b = s[1];
      v.age = (now - v.born) / 1000;
      if (b) {
        const f = clamp((T - a.tick) / (b.tick - a.tick), 0, 1);
        v.x = lerp(a.x, b.x, f);
        v.y = lerp(a.y, b.y, f);
        v.z = lerp(a.z, b.z, f);
      } else {
        v.x = a.x;
        v.y = a.y;
        v.z = a.z;
      }
    }
  }
  /** Eye height including the crouch blend, at the drawn position. */
  get eyeY() {
    return this.view.y + eyeHeight(this.view.crouch);
  }
  get delayMs() {
    return this.delay * DT * 1000;
  }
  get jitterMs() {
    return this.jitter * DT * 1000;
  }
  get netStall() {
    this.gapT = this.estTick - this.newest;
    return this.gapT * DT > 0.35 + this.rtt / 1000;
  }
}
