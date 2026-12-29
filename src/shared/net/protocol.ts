// Wire format. Text frames carry JSON control messages (lobby, buying, chat); binary frames carry input and snapshots.
import { Writer, Reader } from './bytes.ts';
import type { Cmd, MoveState } from '../movement.ts';
import type { Combat } from '../combat.ts';
import type { Kit } from '../agents.ts';
import type { Ev } from '../sim.ts';

export const PROTOCOL = 5;
export const MSG = { input: 1, ping: 2, snap: 3, pong: 4 } as const;
export const MAX_CMDS = 16;

// ---- Input ----------------------------------------------------------------------------------------
/** `seen` is the newest server tick received; the server uses it to measure round-trip time itself. */
export function writeInput(w: Writer, cmds: Cmd[], seen: number): Uint8Array {
  w.reset();
  w.u8(MSG.input);
  w.u8(cmds.length);
  w.u32(cmds[0]!.seq);
  w.u32(seen);
  for (const c of cmds) {
    w.u16(c.buttons);
    w.f32(c.yaw);
    w.f32(c.pitch);
    w.u8(c.slot);
    w.f32(c.view);
  }
  return w.done();
}
/** Returns null for anything malformed. Values are range-checked here so the simulation never sees NaN. */
export function readInput(r: Reader): { cmds: Cmd[]; seen: number } | null {
  const n = r.u8(),
    s0 = r.u32(),
    seen = r.u32(),
    out: Cmd[] = [];
  if (n < 1 || n > MAX_CMDS || r.left !== n * 15) return null;
  for (let i = 0; i < n; i++) {
    const c: Cmd = { seq: s0 + i, buttons: r.u16(), yaw: r.f32(), pitch: r.f32(), slot: r.u8(), view: r.f32() };
    if (
      !Number.isFinite(c.yaw) ||
      !Number.isFinite(c.pitch) ||
      !Number.isFinite(c.view) ||
      Math.abs(c.yaw) > 1e4 ||
      Math.abs(c.pitch) > 1.6 ||
      c.slot > 5
    )
      return null;
    out.push(c);
  }
  return r.bad ? null : { cmds: out, seen };
}

// ---- Own player: everything prediction needs ------------------------------------------------------
export interface SelfState {
  m: MoveState;
  c: Combat;
  k: Kit;
  yaw: number;
  pitch: number;
  alive: boolean;
  hp: number;
  plate: number;
  plateMax: number;
  money: number;
  blind: number;
  blindMax: number;
  use: number;
  useT: number;
  respawn: number;
  protect: number;
  reveal: number;
  agent: number;
}
const FM = [
  'x',
  'y',
  'z',
  'vx',
  'vy',
  'vz',
  'crouch',
  'sprint',
  'slide',
  'slideCd',
  'dash',
  'ddx',
  'ddz',
  'air',
  'land',
  'fell',
] as const;
const FC = ['equip', 'cool', 'reload', 'heat', 'since', 'px', 'py', 'ads'] as const;
export function writeSelf(w: Writer, p: SelfState) {
  const { m, c, k } = p;
  for (const f of FM) w.f32(m[f]);
  w.u8(m.floor);
  w.u8(
    (m.ground ? 1 : 0) |
      (m.jumpHeld ? 2 : 0) |
      (c.inserted ? 4 : 0) |
      (c.held ? 8 : 0) |
      (k.fired ? 16 : 0) |
      (k.h1 ? 32 : 0) |
      (k.h2 ? 64 : 0) |
      (p.alive ? 128 : 0),
  );
  w.u8(c.prim);
  w.u8(c.side);
  w.u8(c.slot);
  w.u8(c.last);
  w.u8(c.a1);
  w.u8(c.r1);
  w.u8(c.a2);
  w.u8(c.r2);
  w.u16(c.shots);
  for (const f of FC) w.f32(c[f]);
  w.u8(k.c1);
  w.u8(k.c2);
  w.u8(k.which);
  w.f32(k.cast);
  w.u8(p.hp);
  w.u8(p.plate);
  w.u8(p.plateMax);
  w.u16(p.money);
  w.f32(p.blind);
  w.f32(p.blindMax);
  w.u8(p.use);
  w.f32(p.useT);
  w.f32(p.respawn);
  w.f32(p.protect);
  w.f32(p.reveal);
  w.u8(p.agent);
  w.f32(p.yaw);
  w.f32(p.pitch);
}
export function readSelf(r: Reader, p: SelfState) {
  const { m, c, k } = p;
  for (const f of FM) m[f] = r.f32();
  m.floor = r.u8();
  const b = r.u8();
  m.ground = !!(b & 1);
  m.jumpHeld = !!(b & 2);
  c.inserted = !!(b & 4);
  c.held = !!(b & 8);
  k.fired = !!(b & 16);
  k.h1 = !!(b & 32);
  k.h2 = !!(b & 64);
  p.alive = !!(b & 128);
  c.prim = r.u8();
  c.side = r.u8();
  c.slot = r.u8();
  c.last = r.u8();
  c.a1 = r.u8();
  c.r1 = r.u8();
  c.a2 = r.u8();
  c.r2 = r.u8();
  c.shots = r.u16();
  for (const f of FC) c[f] = r.f32();
  k.c1 = r.u8();
  k.c2 = r.u8();
  k.which = r.u8();
  k.cast = r.f32();
  p.hp = r.u8();
  p.plate = r.u8();
  p.plateMax = r.u8();
  p.money = r.u16();
  p.blind = r.f32();
  p.blindMax = r.f32();
  p.use = r.u8();
  p.useT = r.f32();
  p.respawn = r.f32();
  p.protect = r.f32();
  p.reveal = r.f32();
  p.agent = r.u8();
  p.yaw = r.f32();
  p.pitch = r.f32();
}

// ---- Other players --------------------------------------------------------------------------------
/** What another player looks like at one server tick. */
export interface Ghost {
  id: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  pitch: number;
  crouch: number;
  ads: number;
  sprint: number;
  w: number;
  hp: number;
  flags: number;
  gait: number;
}
export const GF = { ground: 1, slide: 2, dash: 4, reload: 8, cast: 16, use: 32, safe: 64, outline: 128 } as const;
export function writeGhost(w: Writer, g: Ghost) {
  w.u8(g.id);
  w.u8(g.flags);
  w.u8(g.w);
  w.pos(g.x);
  w.pos(g.y);
  w.pos(g.z);
  w.i8(g.vx * 7);
  w.i8(g.vy * 7);
  w.i8(g.vz * 7);
  w.ang(g.yaw);
  w.i8(g.pitch * 80);
  w.u8(g.crouch * 255);
  w.u8((Math.round(g.ads * 15) << 4) | Math.round(g.sprint * 15));
  w.u8(g.hp);
  w.u8(Math.floor((g.gait / (2 * Math.PI)) * 256) & 255);
}
export function readGhost(r: Reader): Ghost {
  const id = r.u8(),
    flags = r.u8(),
    wp = r.u8(),
    x = r.pos(),
    y = r.pos(),
    z = r.pos(),
    vx = r.i8() / 7,
    vy = r.i8() / 7,
    vz = r.i8() / 7,
    yaw = r.ang(),
    pitch = r.i8() / 80,
    crouch = r.u8() / 255,
    as = r.u8();
  return {
    id,
    flags,
    w: wp,
    x,
    y,
    z,
    vx,
    vy,
    vz,
    yaw,
    pitch,
    crouch,
    ads: (as >> 4) / 15,
    sprint: (as & 15) / 15,
    hp: r.u8(),
    gait: (r.u8() / 256) * 2 * Math.PI,
  };
}

// ---- Entities (thrown and deployed things) --------------------------------------------------------
export interface NetEnt {
  id: number;
  kind: number;
  team: number;
  mine: boolean;
  stuck: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  t: number;
  w: number;
  hp: number;
}
export function writeEnt(w: Writer, e: NetEnt) {
  w.u16(e.id);
  w.u8(e.kind | ((e.team & 1) << 4) | (e.mine ? 32 : 0) | (e.stuck ? 64 : 0));
  w.pos(e.x);
  w.pos(e.y);
  w.pos(e.z);
  w.i16(e.vx * 500);
  w.i16(e.vy * 500);
  w.i16(e.vz * 500);
  w.ang(e.yaw);
  w.f32(e.t);
  w.u8(e.w);
  w.u16(e.hp);
}
export function readEnt(r: Reader): NetEnt {
  const id = r.u16(),
    b = r.u8();
  return {
    id,
    kind: b & 15,
    team: (b >> 4) & 1,
    mine: !!(b & 32),
    stuck: !!(b & 64),
    x: r.pos(),
    y: r.pos(),
    z: r.pos(),
    vx: r.i16() / 500,
    vy: r.i16() / 500,
    vz: r.i16() / 500,
    yaw: r.ang(),
    t: r.f32(),
    w: r.u8(),
    hp: r.u16(),
  };
}

// ---- Events ---------------------------------------------------------------------------------------
// Field codes: b u8, B i8, p position, w u16, f f32, ? bool. Order in this table is the wire id, so only append.
type Schema = Record<string, string>;
const EV: [Ev['t'], Schema][] = [
  ['shot', { pid: 'b', w: 'b', x: 'p', y: 'p', z: 'p', p: '*' }],
  ['hit', { a: 'b', v: 'b', dmg: 'w', part: 'b', dead: '?', plate: '?', x: 'p', y: 'p', z: 'p', ax: 'p', az: 'p' }],
  ['kill', { a: 'b', v: 'b', w: 'b', head: '?', wall: '?', as: 'b' }],
  ['step', { pid: 'b', x: 'p', y: 'p', z: 'p', mat: 'b', loud: 'b' }],
  ['sfx', { pid: 'b', id: 'b', x: 'p', y: 'p', z: 'p' }],
  ['phase', { phase: 'b', round: 'b', time: 'f' }],
  ['round', { winner: 'b', why: 'b', mvp: 'B' }],
  ['gate', { gate: 'B', by: 'B' }],
  ['spawn', { pid: 'b' }],
  ['pop', { kind: 'b', x: 'p', y: 'p', z: 'p', team: 'b' }],
  ['blind', { pid: 'b', dur: 'f' }],
  ['bomb', { what: 'b', pid: 'B', x: 'p', y: 'p', z: 'p' }],
  ['wallhit', { ent: 'w', hp: 'w' }],
  ['say', { pid: 'b', id: 'b', x: 'p', y: 'p', z: 'p' }],
];
const EV_ID = new Map(EV.map(([t], i) => [t, i]));
type Any = Record<string, unknown>;
export function writeEvent(w: Writer, e: Ev) {
  const i = EV_ID.get(e.t)!,
    sc = EV[i]![1],
    q = e as unknown as Any;
  w.u8(i);
  for (const k in sc) {
    const v = q[k] as number;
    switch (sc[k]) {
      case 'b':
        w.u8(v);
        break;
      case 'B':
        w.i8(v);
        break;
      case 'p':
        w.pos(v);
        break;
      case 'w':
        w.u16(v);
        break;
      case 'f':
        w.f32(v);
        break;
      case '?':
        w.u8(v ? 1 : 0);
        break;
      case '*': {
        const l = q[k] as { yaw: number; pit: number; d: number }[];
        w.u8(l.length);
        for (const s of l) {
          w.ang(s.yaw);
          w.i16(s.pit * 20000);
          w.u16(s.d * 200);
        }
        break;
      }
    }
  }
}
export function readEvent(r: Reader): Ev | null {
  const s = EV[r.u8()];
  if (!s) {
    r.bad = true;
    return null;
  }
  const o: Any = { t: s[0] };
  for (const k in s[1])
    switch (s[1][k]) {
      case 'b':
        o[k] = r.u8();
        break;
      case 'B':
        o[k] = r.i8();
        break;
      case 'p':
        o[k] = r.pos();
        break;
      case 'w':
        o[k] = r.u16();
        break;
      case 'f':
        o[k] = r.f32();
        break;
      case '?':
        o[k] = r.u8() === 1;
        break;
      case '*': {
        const n = r.u8(),
          l = [];
        for (let i = 0; i < n && !r.bad; i++) l.push({ yaw: r.ang(), pit: r.i16() / 20000, d: r.u16() / 200 });
        o[k] = l;
        break;
      }
    }
  return o as unknown as Ev;
}

// ---- Match header ---------------------------------------------------------------------------------
export interface Head {
  tick: number;
  ack: number;
  buf: number;
  phase: number;
  round: number;
  clock: number;
  score: [number, number];
  attack: number;
  gate: number;
  gateTimer: number;
  chooser: number;
  bomb: number;
  bombPid: number;
  bx: number;
  by: number;
  bz: number;
  site: number;
  prog: number;
  watch: number; // watch: player whose eyes a dead client looks through (0 = own)
}
export function writeHead(w: Writer, h: Head) {
  w.u32(h.tick);
  w.u32(h.ack);
  w.u8(h.buf);
  w.u8(h.phase);
  w.u8(h.round);
  w.f32(h.clock);
  w.u8(h.score[0]);
  w.u8(h.score[1]);
  w.u8(h.attack);
  w.i8(h.gate);
  w.u16(Math.max(0, h.gateTimer) * 10);
  w.i8(h.chooser);
  w.u8(h.bomb);
  w.u8(h.bombPid + 1);
  w.pos(h.bx);
  w.pos(h.by);
  w.pos(h.bz);
  w.i8(h.site);
  w.u8(h.prog * 255);
  w.u8(h.watch);
}
export function readHead(r: Reader): Head {
  return {
    tick: r.u32(),
    ack: r.u32(),
    buf: r.u8(),
    phase: r.u8(),
    round: r.u8(),
    clock: r.f32(),
    score: [r.u8(), r.u8()],
    attack: r.u8(),
    gate: r.i8(),
    gateTimer: r.u16() / 10,
    chooser: r.i8(),
    bomb: r.u8(),
    bombPid: r.u8() - 1,
    bx: r.pos(),
    by: r.pos(),
    bz: r.pos(),
    site: r.i8(),
    prog: r.u8() / 255,
    watch: r.u8(),
  };
}
export interface Snapshot {
  head: Head;
  self: SelfState | null;
  ghosts: Ghost[];
  ents: NetEnt[];
  gone: number[];
  events: Ev[];
}

// ---- Control messages (JSON) ----------------------------------------------------------------------
export interface RosterRow {
  id: number;
  name: string;
  team: number;
  agent: number;
  bot: boolean;
  k: number;
  d: number;
  a: number;
  dmg: number;
  money: number;
  ping: number;
  on: boolean;
  alive: boolean;
  w: number;
  ready: boolean;
}
export interface RoomOpts {
  mode: 'ignition' | 'tdm' | 'range';
  bots: number;
  level: number;
  size: number;
  allyLevel?: number;
}
export type ToServer =
  | { t: 'hello'; v: number; name: string; agent: number; token?: string }
  | { t: 'quick'; mode: 'ignition' | 'tdm' }
  | { t: 'create'; opts: RoomOpts; solo?: boolean }
  | { t: 'join'; code: string }
  | { t: 'leave' }
  | { t: 'opts'; opts: Partial<RoomOpts> }
  | { t: 'start' }
  | { t: 'team'; team: number }
  | { t: 'agent'; id: number }
  | { t: 'buy'; id: string }
  | { t: 'sell'; id: string }
  | { t: 'gate'; id: number }
  | { t: 'ready'; on: boolean }
  | { t: 'say'; id: number }
  | { t: 'watch'; dir: number }
  | { t: 'range'; move?: boolean; plate?: number; reset?: boolean };
export interface LobbyMember {
  id: number;
  name: string;
  agent: number;
  team: number;
  host: boolean;
  you: boolean;
}
export type ToClient =
  | { t: 'welcome'; v: number; token: string; rate: number }
  | { t: 'lobby'; code: string; opts: RoomOpts; members: LobbyMember[]; host: boolean; state: 'lobby' | 'playing'; count: number }
  | { t: 'start'; pid: number; map: 'cradle' | 'range'; mode: RoomOpts['mode']; snap: number; tick: number; team: number }
  | { t: 'roster'; rows: RosterRow[] }
  | { t: 'spent'; items: string[] }
  | { t: 'left'; why: string }
  | { t: 'error'; why: string }
  | { t: 'note'; text: string };
