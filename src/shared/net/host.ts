// Authoritative host for one match. Owns the clock, consumes input, and tells each client only what it may know.
// The same class runs in the dedicated server and in the offline worker.
import { Match, BOMB, SFX_RANGE, PHASES, ENT_KINDS, MAX_REWIND, type Ev, type Player, type Ent } from '../sim.ts';
import { F_SIGHT } from '../collision.ts';
import { DT, eyeHeight, type Cmd } from '../movement.ts';
import { WEAPONS } from '../weapons.ts';
import { weaponOf } from '../combat.ts';
import { clamp } from '../math.ts';
import { Writer, Reader } from './bytes.ts';
import {
  MSG,
  GF,
  readInput,
  writeHead,
  writeSelf,
  writeGhost,
  writeEnt,
  writeEvent,
  type Ghost,
  type NetEnt,
  type RosterRow,
  type ToServer,
  type ToClient,
  type Head,
} from './protocol.ts';

const BURST = 10; // commands a client may "save up" (156 ms). Beyond that, extra commands are dropped: no speed hacks.
const STARVE = 16; // ticks without input before the server moves the body on its own
const KEEP = 0.45; // seconds an enemy stays known after losing sight

export interface HostClient {
  pid: number;
  send(d: Uint8Array | string): void;
  queue: Cmd[];
  ack: number;
  tokens: number;
  starve: number;
  last: Cmd | null;
  seen: Map<number, number>;
  known: Map<number, string>;
  events: Ev[];
  watch: number;
  diedAt: number;
  ping: number;
  roster: string;
  spent: string;
  dropped: number;
  bytesOut: number;
  bytesIn: number;
}

export class MatchHost {
  match: Match;
  snapEvery: number;
  clients = new Map<number, HostClient>();
  now: () => number;
  private w = new Writer(4096);
  private sent = new Float64Array(256);
  private cmds = new Map<number, Cmd[]>();
  tickMs = 0;
  tickWorst = 0;
  constructor(match: Match, snapEvery: number, now: () => number = () => performance.now()) {
    this.match = match;
    this.snapEvery = snapEvery;
    this.now = now;
  }

  attach(pid: number, send: HostClient['send']): HostClient {
    const c: HostClient = {
      pid,
      send,
      queue: [],
      ack: 0,
      tokens: BURST,
      starve: 0,
      last: null,
      seen: new Map(),
      known: new Map(),
      events: [],
      watch: 0,
      diedAt: 0,
      ping: 0,
      roster: '',
      spent: '',
      dropped: 0,
      bytesOut: 0,
      bytesIn: 0,
    };
    this.clients.set(pid, c);
    const p = this.match.get(pid);
    if (p) {
      p.brain = null;
      p.connected = true;
    }
    return c;
  }
  detach(pid: number) {
    this.clients.delete(pid);
  }

  /** Returns false when the packet is malformed; callers should count strikes. */
  binary(c: HostClient, data: ArrayBuffer | Uint8Array): boolean {
    const r = new Reader(data),
      k = r.u8();
    c.bytesIn += r.left + 1;
    if (k === MSG.ping) {
      const t = r.f64();
      if (r.bad || r.left) return false;
      const w = this.w.reset();
      w.u8(MSG.pong);
      w.f64(t);
      w.u32(this.match.tick);
      this.out(c, w.done());
      return true;
    }
    if (k !== MSG.input) return false;
    const m = readInput(r);
    if (!m) return false;
    if (m.seen && this.match.tick - m.seen < 255) c.ping += (this.now() - this.sent[m.seen & 255]! - c.ping) * 0.1;
    for (const q of m.cmds) {
      if (q.seq <= (c.queue.length ? c.queue[c.queue.length - 1]!.seq : c.ack)) continue; // duplicates and replays
      if (c.queue.length >= 64) {
        c.queue.shift();
        c.dropped++;
      }
      c.queue.push(q);
    }
    return true;
  }

  control(c: HostClient, m: ToServer): void {
    const M = this.match,
      p = M.get(c.pid);
    if (!p) return;
    switch (m.t) {
      case 'buy':
        if (typeof m.id === 'string') M.buy(p, m.id);
        break;
      case 'sell':
        if (typeof m.id === 'string') M.sell(p, m.id);
        break;
      case 'gate':
        if (Number.isInteger(m.id)) M.pickGate(p, m.id);
        break;
      case 'ready':
        p.ready = m.on === true;
        break;
      case 'say':
        if (Number.isInteger(m.id) && m.id >= 0 && m.id < 8 && p.alive && M.time - (p.idle || -9) > 1) {
          p.idle = M.time;
          M.emit({ t: 'say', pid: p.id, id: m.id, x: p.m.x, y: p.m.y + 1, z: p.m.z });
          M.orders[p.team] = { id: m.id, t: M.time, x: p.m.x, z: p.m.z, pid: p.id };
        }
        break;
      case 'agent':
        if (Number.isInteger(m.id) && m.id >= 0 && m.id < 3) {
          if (M.mode === 'range') {
            p.agent = m.id;
            p.k.cast = 0;
          } else if (M.mode === 'tdm' && !p.alive) p.agent = m.id;
          else if (M.mode === 'tdm') p.nextAgent = m.id;
        }
        break;
      case 'watch':
        if (!p.alive) {
          const l = M.players.filter((q) => q.team === p.team && q.alive);
          if (l.length) {
            const i = l.findIndex((q) => q.id === c.watch);
            c.watch = l[(i + (m.dir < 0 ? -1 : 1) + l.length) % l.length]!.id;
          }
        }
        break;
      case 'range':
        if (M.mode === 'range') M.setRange(m.move, m.plate, m.reset === true);
        break;
    }
  }

  tick(): void {
    const t0 = this.now(),
      M = this.match;
    this.cmds.clear();
    for (const c of this.clients.values()) {
      c.tokens = Math.min(BURST, c.tokens + 1 + 1 / 48);
      const want = c.queue.length > 3 ? 2 : c.queue.length ? 1 : 0,
        n = Math.min(want, Math.floor(c.tokens));
      if (n) {
        const l = c.queue.splice(0, n),
          lo = M.tick - clamp(Math.ceil(c.ping / 1000 / DT) + this.snapEvery * 2 + 5, 4, MAX_REWIND);
        for (const q of l) q.view = Math.max(q.view, lo); // rewind only as far as this connection's measured latency justifies
        c.tokens -= n;
        c.ack = l[n - 1]!.seq;
        c.last = l[n - 1]!;
        c.starve = 0;
        this.cmds.set(c.pid, l);
      } else if (++c.starve > STARVE && c.last) {
        c.tokens = Math.max(0, c.tokens - 1);
        this.cmds.set(c.pid, [{ ...c.last, buttons: 0, slot: 0, view: M.tick }]);
      }
    }
    M.step(this.cmds);
    this.sent[M.tick & 255] = this.now();
    const look = M.tick % 4;
    for (const c of this.clients.values()) {
      const p = M.get(c.pid);
      if (!p) continue;
      const eyes = this.eyes(c, p);
      if (c.pid % 4 === look) this.vision(c, eyes);
      for (const e of M.events) {
        const f = this.filter(c, p, eyes, e);
        if (f && c.events.length < 250) c.events.push(f);
      }
      if (M.tick % this.snapEvery === 0) this.snapshot(c, p, eyes);
      if ((M.tick + c.pid * 5) % 24 === 0) this.roster(c, p);
    }
    const d = this.now() - t0;
    this.tickMs += (d - this.tickMs) * 0.02;
    this.tickWorst = Math.max(this.tickWorst * 0.999, d);
  }

  private out(c: HostClient, d: Uint8Array | string) {
    c.bytesOut += d.length;
    c.send(d);
  }
  tell(c: HostClient, m: ToClient) {
    this.out(c, JSON.stringify(m));
  }

  /** Whose eyes this client sees through: its own, or a living teammate's once dead (Ignition only). */
  private eyes(c: HostClient, p: Player): Player {
    const M = this.match;
    if (p.alive) {
      c.watch = 0;
      c.diedAt = M.time;
      return p;
    }
    if (M.mode !== 'ignition' || M.time - c.diedAt < 2.4) {
      return p;
    }
    let q = c.watch ? M.get(c.watch) : undefined;
    if (!q || !q.alive || q.team !== p.team) {
      q = M.players.find((x) => x.team === p.team && x.alive);
      c.watch = q?.id ?? 0;
      if (q) c.seen.clear();
    }
    return q ?? p;
  }

  // ---- What may this client know? --------------------------------------------------------------
  /** Fog of war. An enemy is sent only if a line of sight exists now, or could exist within about a quarter second. */
  private vision(c: HostClient, v: Player) {
    const M = this.match,
      t = M.time,
      e = v.m.y + eyeHeight(v.m.crouch),
      k = 0.28;
    const can = (ax: number, ay: number, az: number, bx: number, by: number, bz: number) =>
      !M.world.blocked(ax, ay, az, bx, by, bz, F_SIGHT) && M.smokeBetween(ax, ay, az, bx, by, bz) < 2.4;
    for (const q of M.players) {
      if (q.team === v.team || !q.alive) continue;
      const dx = q.m.x - v.m.x,
        dz = q.m.z - v.m.z,
        d = Math.hypot(dx, dz) || 1,
        sx = -dz / d,
        sz = dx / d,
        h = q.m.y + eyeHeight(q.m.crouch) + 0.1,
        b = q.m.y + 0.5;
      const ex = v.m.x + v.m.vx * k,
        ez = v.m.z + v.m.vz * k,
        qx = q.m.x + q.m.vx * k,
        qz = q.m.z + q.m.vz * k;
      const ok =
        d < 5 ||
        can(v.m.x, e, v.m.z, q.m.x, h, q.m.z) ||
        can(v.m.x, e, v.m.z, q.m.x, b, q.m.z) ||
        can(v.m.x, e, v.m.z, q.m.x + sx * 0.5, h - 0.3, q.m.z + sz * 0.5) ||
        can(v.m.x, e, v.m.z, q.m.x - sx * 0.5, h - 0.3, q.m.z - sz * 0.5) ||
        can(ex, e, ez, qx, h, qz) ||
        can(v.m.x + sx * 0.8, e, v.m.z + sz * 0.8, qx, h, qz) ||
        can(v.m.x - sx * 0.8, e, v.m.z - sz * 0.8, qx, h, qz);
      if (ok) c.seen.set(q.id, t + KEEP);
    }
  }
  private knows(c: HostClient, v: Player, q: Player) {
    return q.team === v.team || q.dummy > 0 || (c.seen.get(q.id) ?? 0) > this.match.time;
  }

  private filter(c: HostClient, me: Player, v: Player, e: Ev): Ev | null {
    const M = this.match,
      near = (x: number, y: number, z: number, r: number) => Math.hypot(x - v.m.x, y - v.m.y, z - v.m.z) < r;
    // Sounds from people you cannot see arrive without a name and with a blurred position.
    const hide = <T extends { pid: number; x: number; y: number; z: number }>(q: T, blur: boolean): T => {
      const s = M.get(q.pid);
      if (s && this.knows(c, v, s)) return q;
      if (!s && q.pid === 0) return q;
      return blur ? { ...q, pid: 0, x: Math.round(q.x * 2) / 2, z: Math.round(q.z * 2) / 2 } : { ...q, pid: 0 };
    };
    switch (e.t) {
      case 'shot':
        return e.pid === me.id || near(e.x, e.y, e.z, WEAPONS[e.w]!.loud * 1.7) ? hide(e, false) : null;
      case 'hit':
        return e.a === me.id || e.v === me.id || e.a === v.id || e.v === v.id ? e : null;
      case 'step':
        return e.pid === me.id || near(e.x, e.y, e.z, e.loud === 0 ? 20 : e.loud === 1 ? 27 : 24) ? hide(e, true) : null;
      case 'sfx':
        return e.pid === me.id || (SFX_RANGE[e.id]! > 0 && near(e.x, e.y, e.z, SFX_RANGE[e.id]!)) ? hide(e, true) : null;
      case 'blind':
        return e.pid === me.id || e.pid === v.id ? e : null;
      case 'say': {
        const s = M.get(e.pid);
        return s && s.team === me.team ? e : null;
      }
      case 'spawn': {
        const s = M.get(e.pid);
        return e.pid === me.id || (s && s.team === me.team) ? e : null;
      }
      case 'bomb':
        if (e.what === BOMB.plant || e.what === BOMB.defused || e.what === BOMB.blown) return e;
        if (e.what === BOMB.drop || e.what === BOMB.pick) return me.team === M.attack ? e : null;
        return near(e.x, e.y, e.z, 22) ? { ...e, pid: M.get(e.pid)?.team === me.team ? e.pid : -1 } : null;
      case 'pop':
        return near(e.x, e.y, e.z, 60) ? e : null;
      default:
        return e;
    }
  }

  private ghost(q: Player, v: Player, outline: boolean): Ghost {
    const m = q.m,
      w = weaponOf(q.c),
      mate = q.team === v.team;
    return {
      id: q.id,
      x: m.x,
      y: m.y,
      z: m.z,
      vx: m.vx,
      vy: m.vy,
      vz: m.vz,
      yaw: q.yaw,
      pitch: q.pitch,
      crouch: m.crouch,
      ads: q.c.ads,
      sprint: m.sprint,
      w: w.id,
      hp: mate ? Math.max(0, q.hp) : 0,
      gait: q.gait,
      flags:
        (m.ground ? GF.ground : 0) |
        (m.slide > 0 ? GF.slide : 0) |
        (m.dash > 0 ? GF.dash : 0) |
        (q.c.reload > 0 ? GF.reload : 0) |
        (q.k.cast > 0 ? GF.cast : 0) |
        (q.use ? GF.use : 0) |
        (this.match.time < q.protect ? GF.safe : 0) |
        (outline ? GF.outline : 0),
    };
  }

  private snapshot(c: HostClient, me: Player, v: Player) {
    const M = this.match,
      w = this.w.reset(),
      b = M.bomb,
      mine = me.team === M.attack,
      eye = v.m.y + eyeHeight(v.m.crouch);
    // Defenders learn that the Igniter is on the ground only by seeing it.
    const seen =
        b.state === 2 &&
        (mine ||
          (Math.hypot(b.x - v.m.x, b.z - v.m.z) < 45 &&
            !M.world.blocked(v.m.x, eye, v.m.z, b.x, b.y + 0.25, b.z, F_SIGHT) &&
            M.smokeBetween(v.m.x, eye, v.m.z, b.x, b.y + 0.25, b.z) < 2.4)),
      shown = b.state >= 3 || seen;
    const h: Head = {
      tick: M.tick,
      ack: c.ack,
      buf: Math.min(255, c.queue.length),
      phase: PHASES.indexOf(M.phase),
      round: M.round,
      clock: M.clock,
      score: [M.score[0]!, M.score[1]!],
      attack: M.attack,
      gate: M.gate,
      gateTimer: M.mode === 'tdm' || (M.phase === 'buy' && !M.gateLocked) ? M.gateTimer : 0,
      chooser: M.gateChooser,
      bomb: b.state === 2 && !seen ? 1 : b.state,
      bombPid: mine && b.state === 1 ? b.pid : -1,
      bx: shown ? b.x : 0,
      by: shown ? b.y : 0,
      bz: shown ? b.z : 0,
      site: b.state >= 3 ? b.site : -1,
      prog: b.state === 3 ? b.prog / M.rules.defuse : 0,
      watch: v === me ? 0 : v.id,
    };
    w.u8(MSG.snap);
    writeHead(w, h);
    writeSelf(w, v);
    let at = w.n,
      n = 0;
    w.u8(0);
    for (const q of M.players) {
      if (!q.alive || q === v) continue;
      const out = q.team !== v.team && q.reveal > M.time;
      if (out || this.knows(c, v, q)) {
        writeGhost(w, this.ghost(q, v, out));
        n++;
      }
    }
    w.patchU8(at, n);
    // Entities: created, moved or removed since the last snapshot this client got.
    at = w.n;
    n = 0;
    w.u8(0);
    const live = new Set<number>();
    for (const e of M.ents) {
      if (n >= 60) break;
      if (
        e.team !== v.team &&
        (e.kind === 'dart' || e.kind === 'mimic') &&
        !c.known.has(e.id) &&
        M.world.blocked(v.m.x, v.m.y + 1.6, v.m.z, e.x, e.y + 0.08, e.z, F_SIGHT)
      )
        continue;
      live.add(e.id);
      const sig = e.stuck ? `s${Math.ceil(e.hp / 40)}` : `m${M.tick}`;
      if (c.known.get(e.id) === sig) continue;
      c.known.set(e.id, sig);
      writeEnt(w, this.netEnt(e, me));
      n++;
    }
    w.patchU8(at, n);
    at = w.n;
    n = 0;
    w.u8(0);
    for (const id of c.known.keys())
      if (!live.has(id)) {
        c.known.delete(id);
        w.u16(id);
        n++;
      }
    w.patchU8(at, n);
    w.u8(c.events.length);
    for (const e of c.events) writeEvent(w, e);
    c.events.length = 0;
    this.out(c, w.done());
  }
  private netEnt(e: Ent, me: Player): NetEnt {
    return {
      id: e.id,
      kind: ENT_KINDS.indexOf(e.kind),
      team: e.team,
      mine: e.owner === me.id,
      stuck: e.stuck,
      x: e.x,
      y: e.y,
      z: e.z,
      vx: e.vx,
      vy: e.vy,
      vz: e.vz,
      yaw: e.yaw,
      t: e.t,
      w: e.w,
      hp: Math.max(0, Math.round(e.hp)),
    };
  }

  private roster(c: HostClient, me: Player) {
    const M = this.match,
      rows: RosterRow[] = M.players
        .filter((p) => !p.dummy)
        .map((p) => ({
          id: p.id,
          name: p.name,
          team: p.team,
          agent: p.agent,
          bot: !!p.brain && p.connected,
          k: p.st.k,
          d: p.st.d,
          a: p.st.a,
          dmg: p.st.dmg,
          money: p.team === me.team ? p.money : -1,
          ping: Math.round(this.clients.get(p.id)?.ping ?? 0),
          on: p.connected,
          alive: p.alive,
          w: p.team === me.team ? p.c.prim || p.c.side : 0,
          ready: p.ready,
        }));
    const s = JSON.stringify({ t: 'roster', rows } satisfies ToClient);
    if (s !== c.roster) {
      c.roster = s;
      this.out(c, s);
    }
    const sp = JSON.stringify({ t: 'spent', items: me.spent.map((x) => x.id) } satisfies ToClient);
    if (sp !== c.spent) {
      c.spent = sp;
      this.out(c, sp);
    }
  }
}
