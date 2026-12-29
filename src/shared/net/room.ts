// Rooms, quick play, private lobbies and reconnecting. Transport-agnostic: the WebSocket server and the offline
// worker both drive this class, and tests drive it directly.
import { Match } from '../sim.ts';
import { Bot, BOT_NAMES } from '../bot.ts';
import { clamp } from '../math.ts';
import { MatchHost, type HostClient } from './host.ts';
import { PROTOCOL, type RoomOpts, type ToServer, type ToClient } from './protocol.ts';

export interface Peer {
  id: number;
  send(d: Uint8Array | string): void;
  close(why: string): void;
  name: string;
  agent: number;
  token: string;
  hello: boolean;
  room: Room | null;
  team: number;
  hc: HostClient | null;
  strikes: number;
}
export interface LobbyCfg {
  snapEvery: number;
  maxRooms: number;
  now: () => number;
  rand: () => number;
  log?: (s: string) => void;
  reserve?: number;
}
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // no I or O: codes get read out loud

/** Names are shown to other people: strip control and direction-override characters, collapse space, cap length. */
export function cleanName(s: unknown): string {
  const t = String(s ?? '')
    .normalize('NFKC')
    .replace(/[\p{C}\p{Zl}\p{Zp}<>]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
  return [...t].slice(0, 16).join('').trim() || 'Player';
}
const int = (v: unknown, a: number, b: number, d: number) =>
  typeof v === 'number' && Number.isFinite(v) ? clamp(Math.round(v), a, b) : d;

export class Room {
  code: string;
  opts: RoomOpts;
  open: boolean;
  peers = new Set<Peer>();
  owner: Peer | null = null;
  state: 'lobby' | 'playing' = 'lobby';
  host: MatchHost | null = null;
  private lobby: Lobby;
  private seats = new Map<string, number>();
  emptyAt = 0;
  private names: string[] = [];
  matches = 0;
  constructor(lobby: Lobby, code: string, opts: RoomOpts, open: boolean) {
    this.lobby = lobby;
    this.code = code;
    this.opts = opts;
    this.open = open;
    this.emptyAt = lobby.cfg.now();
  }
  get humans() {
    return this.peers.size;
  }
  get size() {
    return this.opts.size * 2;
  }

  static clean(o: Partial<RoomOpts> | undefined, d: RoomOpts): RoomOpts {
    const mode = o?.mode === 'tdm' || o?.mode === 'range' || o?.mode === 'ignition' ? o.mode : d.mode;
    return {
      mode,
      bots: int(o?.bots, 0, 1, d.bots),
      level: int(o?.level, 0, 3, d.level),
      size: mode === 'range' ? 5 : int(o?.size, 1, 5, d.size),
    };
  }

  add(p: Peer): boolean {
    if (this.peers.size >= this.size) return false;
    const n = [0, 0];
    for (const q of this.peers) n[q.team]!++;
    p.team = n[0]! <= n[1]! ? 0 : 1;
    this.peers.add(p);
    p.room = this;
    this.owner ??= p;
    this.emptyAt = 0;
    if (this.state === 'playing') this.seat(p);
    this.announce();
    return true;
  }

  start() {
    const M = new Match({ mode: this.opts.mode, seed: Math.floor(this.lobby.cfg.rand() * 2 ** 31) }),
      o = this.opts;
    this.matches++;
    this.host = new MatchHost(M, this.lobby.cfg.snapEvery, this.lobby.cfg.now);
    this.state = 'playing';
    this.seats.clear();
    this.names = [...BOT_NAMES].sort(() => this.lobby.cfg.rand() - 0.5);
    for (const p of this.peers) {
      if (o.mode === 'range') p.team = 0;
      const q = M.addPlayer(p.name, p.team, p.agent);
      this.seats.set(p.token, q.id);
      this.bind(p, q.id);
    }
    if (o.bots && o.mode !== 'range')
      for (const t of [0, 1]) for (let i = M.players.filter((q) => q.team === t).length; i < o.size; i++) this.addBot(t);
    M.start();
    this.announce();
    this.lobby.log(`room ${this.code} started ${o.mode} with ${this.peers.size} people`);
  }
  private addBot(t: number) {
    const M = this.host!.match,
      have = [0, 0, 0];
    for (const q of M.players) if (q.team === t) have[q.agent]!++;
    M.addPlayer(
      this.names.pop() ?? 'Bot',
      t,
      have.indexOf(Math.min(...have)),
      new Bot(this.opts.level, Math.floor(this.lobby.cfg.rand() * 1e9)),
    );
  }
  /** Join a running match: take over a bot, on the team that has fewer people. */
  private seat(p: Peer) {
    const M = this.host!.match,
      n = [0, 0];
    for (const q of M.players) if (!q.brain && !q.dummy) n[q.team]!++;
    const order = n[0]! <= n[1]! ? [0, 1] : [1, 0];
    let q = undefined as ReturnType<Match['get']>;
    for (const t of order) {
      q =
        M.players.find((x) => x.team === t && x.brain && x.connected && x.alive) ??
        M.players.find((x) => x.team === t && x.brain && x.connected);
      if (q) break;
    }
    if (q) {
      q.name = p.name;
      q.nextAgent = p.agent;
      if (!q.alive) q.agent = p.agent;
      q.brain = null;
    } else {
      const t =
        M.mode === 'range'
          ? 0
          : M.players.filter((x) => x.team === 0).length <= M.players.filter((x) => x.team === 1).length
            ? 0
            : 1;
      q = M.addPlayer(p.name, t, p.agent);
    }
    p.team = q.team;
    this.seats.set(p.token, q.id);
    this.bind(p, q.id);
  }
  private bind(p: Peer, pid: number) {
    const M = this.host!.match,
      q = M.get(pid)!;
    p.team = q.team;
    p.hc = this.host!.attach(pid, (d) => p.send(d));
    this.lobby.tell(p, {
      t: 'start',
      pid,
      map: M.map.id,
      mode: M.mode,
      snap: this.lobby.cfg.snapEvery,
      tick: M.tick,
      team: q.team,
    });
  }

  /** gone = connection lost: a bot keeps the seat warm so the team is not short and the player can come back. */
  remove(p: Peer, gone: boolean) {
    this.peers.delete(p);
    p.room = null;
    const hc = p.hc;
    p.hc = null;
    if (this.host && hc) {
      this.host.detach(hc.pid);
      const M = this.host.match,
        q = M.get(hc.pid);
      if (q) {
        if (this.opts.mode === 'range') M.removePlayer(q.id);
        else {
          q.brain = new Bot(this.opts.level, q.id * 77 + M.tick);
          q.connected = !gone;
          if (!gone) {
            if (this.opts.bots) q.name = this.names.pop() ?? 'Bot';
            else M.removePlayer(q.id);
          }
        }
      }
      if (gone) this.lobby.hold(p.token, this, hc.pid, p);
      else this.seats.delete(p.token);
    }
    if (this.owner === p) this.owner = [...this.peers][0] ?? null;
    if (!this.peers.size) this.emptyAt = this.lobby.cfg.now();
    else this.announce();
  }
  /** Reservation ran out: the seat belongs to the bot now. */
  release(pid: number) {
    const q = this.host?.match.get(pid);
    if (q && !q.connected) {
      q.connected = true;
      q.name = this.names.pop() ?? 'Bot';
    }
  }
  resume(p: Peer, pid: number): boolean {
    const q = this.host?.match.get(pid);
    if (!q || this.state !== 'playing') return false;
    this.peers.add(p);
    p.room = this;
    this.owner ??= p;
    this.emptyAt = 0;
    q.connected = true;
    this.seats.set(p.token, pid);
    this.bind(p, pid);
    this.announce();
    return true;
  }

  tick() {
    if (this.dirty && this.lobby.cfg.now() - this.told >= 100) this.tellAll();
    if (!this.host) return;
    const M = this.host.match;
    this.host.tick();
    if (M.phase === 'over' && M.clock <= 0) {
      for (const p of this.peers) p.hc = null;
      this.host = null;
      this.state = 'lobby';
      if (this.open && this.peers.size) this.start();
      else this.announce();
    }
  }
  /** Lobby changes go out at most ten times a second, so one person clicking fast cannot flood nine others. */
  announce() {
    if (this.lobby.cfg.now() - this.told >= 100) this.tellAll();
    else this.dirty = true;
  }
  private told = -1e9;
  private dirty = false;
  private tellAll() {
    this.told = this.lobby.cfg.now();
    this.dirty = false;
    const members = [...this.peers].map((p) => ({
      id: p.id,
      name: p.name,
      agent: p.agent,
      team: p.team,
      host: p === this.owner,
      you: false,
    }));
    for (const p of this.peers)
      this.lobby.tell(p, {
        t: 'lobby',
        code: this.open ? '' : this.code,
        opts: this.opts,
        members: members.map((m) => ({ ...m, you: m.id === p.id })),
        host: p === this.owner,
        state: this.state,
        count: this.peers.size,
      });
  }
}

export class Lobby {
  cfg: LobbyCfg;
  rooms = new Map<string, Room>();
  peers = new Set<Peer>();
  private nextId = 1;
  private held = new Map<string, { room: Room; pid: number; until: number; name: string; agent: number }>();
  constructor(cfg: LobbyCfg) {
    this.cfg = cfg;
  }
  log(s: string) {
    this.cfg.log?.(s);
  }
  tell(p: Peer, m: ToClient) {
    p.send(JSON.stringify(m));
  }
  private token() {
    let s = '';
    for (let i = 0; i < 24; i++) s += '0123456789abcdefghijklmnopqrstuvwxyz'[Math.floor(this.cfg.rand() * 36)];
    return s;
  }

  connect(send: Peer['send'], close: Peer['close']): Peer {
    const p: Peer = {
      id: this.nextId++,
      send,
      close,
      name: 'Player',
      agent: 0,
      token: '',
      hello: false,
      room: null,
      team: 0,
      hc: null,
      strikes: 0,
    };
    this.peers.add(p);
    return p;
  }
  disconnect(p: Peer) {
    p.room?.remove(p, true);
    this.peers.delete(p);
  }
  hold(token: string, room: Room, pid: number, p: Peer) {
    this.held.set(token, { room, pid, until: this.cfg.now() + (this.cfg.reserve ?? 120000), name: p.name, agent: p.agent });
  }
  private strike(p: Peer, n = 1) {
    p.strikes += n;
    if (p.strikes >= 20) p.close('Too many invalid messages');
  }

  binary(p: Peer, d: ArrayBuffer | Uint8Array) {
    if (!p.hc || !p.room?.host) return;
    if (!p.room.host.binary(p.hc, d)) this.strike(p);
  }

  text(p: Peer, s: string) {
    let m: ToServer;
    if (s.length > 2000) return this.strike(p, 5);
    try {
      m = JSON.parse(s) as ToServer;
    } catch {
      return this.strike(p);
    }
    if (!m || typeof m !== 'object' || typeof m.t !== 'string') return this.strike(p);
    if (m.t === 'hello') {
      if (p.hello) return;
      if (m.v !== PROTOCOL) {
        this.tell(p, { t: 'error', why: 'This page is out of date. Reload to update.' });
        return p.close('version');
      }
      p.hello = true;
      p.name = cleanName(m.name);
      p.agent = int(m.agent, 0, 2, 0);
      const h = typeof m.token === 'string' ? this.held.get(m.token) : undefined;
      p.token = h ? m.token! : this.token();
      this.tell(p, { t: 'welcome', v: PROTOCOL, token: p.token, rate: 64 });
      if (h) {
        this.held.delete(p.token);
        if (!h.room.resume(p, h.pid)) this.tell(p, { t: 'note', text: 'That match has ended.' });
      }
      return;
    }
    if (!p.hello) return this.strike(p);
    const r = p.room;
    switch (m.t) {
      case 'agent': {
        const was = p.agent;
        p.agent = int(m.id, 0, 2, was);
        if (r?.host && p.hc) r.host.control(p.hc, m);
        else if (p.agent !== was) r?.announce();
        return;
      }
      case 'quick': {
        if (r) return;
        const mode = m.mode === 'tdm' ? 'tdm' : 'ignition';
        const best = [...this.rooms.values()]
          .filter((q) => q.open && q.opts.mode === mode && q.humans < q.size && q.host && q.host.match.phase !== 'over')
          .sort((a, b) => b.humans - a.humans)[0];
        if (best) {
          best.add(p);
          return;
        }
        const n = this.make({ mode, bots: 1, level: 1, size: 5 }, true);
        if (!n) return this.tell(p, { t: 'error', why: 'The server is full. Try again in a minute.' });
        n.add(p);
        n.start();
        return;
      }
      case 'create': {
        if (r) return;
        const n = this.make(Room.clean(m.opts, { mode: 'ignition', bots: 1, level: 1, size: 5 }), false);
        if (!n) return this.tell(p, { t: 'error', why: 'The server is full. Try again in a minute.' });
        n.add(p);
        if (m.solo === true) n.start();
        return;
      }
      case 'join': {
        if (r) return;
        const q = this.rooms.get(
          String(m.code ?? '')
            .toUpperCase()
            .trim(),
        );
        if (!q || q.open) return this.tell(p, { t: 'error', why: 'No lobby has that code.' });
        if (!q.add(p)) this.tell(p, { t: 'error', why: 'That lobby is full.' });
        return;
      }
      case 'leave':
        if (r) {
          r.remove(p, false);
          this.tell(p, { t: 'left', why: '' });
        }
        return;
      case 'opts':
        if (r && r.owner === p && r.state === 'lobby' && !r.open) {
          r.opts = Room.clean(m.opts, r.opts);
          r.announce();
        }
        return;
      case 'start':
        if (r && r.owner === p && r.state === 'lobby') r.start();
        return;
      case 'team':
        if (r && r.state === 'lobby' && (m.team === 0 || m.team === 1)) {
          let n = 0;
          for (const q of r.peers) if (q !== p && q.team === m.team) n++;
          if (n < r.opts.size) {
            p.team = m.team;
            r.announce();
          }
        }
        return;
      default:
        if (r?.host && p.hc) r.host.control(p.hc, m);
        else this.strike(p, 0);
    }
  }
  private make(opts: RoomOpts, open: boolean): Room | null {
    if (this.rooms.size >= this.cfg.maxRooms) return null;
    let code = '';
    do {
      code = Array.from({ length: 5 }, () => LETTERS[Math.floor(this.cfg.rand() * LETTERS.length)]).join('');
    } while (this.rooms.has(code));
    const r = new Room(this, code, opts, open);
    this.rooms.set(code, r);
    return r;
  }
  tick() {
    const t = this.cfg.now();
    for (const [k, h] of this.held)
      if (t > h.until || !this.rooms.has(h.room.code)) {
        this.held.delete(k);
        h.room.release(h.pid);
      }
    for (const r of this.rooms.values()) {
      if (!r.humans) {
        const kept = [...this.held.values()].some((h) => h.room === r);
        if (!kept || t - r.emptyAt > 60000) {
          this.rooms.delete(r.code);
          this.log(`room ${r.code} closed`);
          continue;
        }
      }
      r.tick();
    }
  }
}
