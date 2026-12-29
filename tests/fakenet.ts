// Virtual-time network: a real Lobby and real Sessions joined by links with latency, jitter and TCP-style loss stalls.
import { Lobby, type Peer } from '../src/shared/net/room.ts';
import { Session, type Link, type Input } from '../src/client/net/session.ts';
import { Rng } from '../src/shared/math.ts';

export interface Cond {
  rtt: number;
  jitter: number;
  loss: number;
} // ms, ms, probability per packet (a lost packet stalls the ordered stream)
export class FakeNet {
  t = 1000;
  lobby: Lobby;
  rng: Rng;
  clients: { s: Session; peer: Peer; fps: number; next: number; input: () => Input; cond: Cond; onFrame?: () => void }[] = [];
  private q: { at: number; n: number; f: () => void }[] = [];
  private n = 0;
  private nextTick = 1000;
  constructor(seed = 1, snapEvery = 2) {
    this.rng = new Rng(seed);
    this.lobby = new Lobby({ snapEvery, maxRooms: 8, now: () => this.t, rand: () => this.rng.next(), reserve: 5000 });
  }
  private later(at: number, f: () => void) {
    this.q.push({ at, n: this.n++, f });
    this.q.sort((a, b) => a.at - b.at || a.n - b.n);
  }
  connect(cond: Cond, input: () => Input, fps = 60) {
    let up = 0,
      down = 0,
      open = true;
    const trip = (last: number) => {
      let d = cond.rtt / 2 + Math.abs(this.rng.gauss()) * cond.jitter;
      if (this.rng.chance(cond.loss)) d += cond.rtt * 1.2 + 30;
      return Math.max(last, this.t + d);
    };
    const link: Link = {
      onData: () => {},
      onClose: () => {},
      send: (d) => {
        if (!open) return;
        up = trip(up);
        this.later(up, () => {
          if (open) {
            if (typeof d === 'string') this.lobby.text(peer, d);
            else this.lobby.binary(peer, d);
          }
        });
      },
      close: () => {
        open = false;
      },
    };
    const peer = this.lobby.connect(
      (d) => {
        if (!open) return;
        down = trip(down);
        this.later(down, () => {
          if (open) link.onData(d);
        });
      },
      (why) => {
        open = false;
        link.onClose(why);
      },
    );
    const s = new Session(link, () => this.t),
      c = { s, peer, fps, next: this.t, input, cond };
    this.clients.push(c as (typeof this.clients)[0]);
    return {
      s,
      peer,
      drop: () => {
        open = false;
        this.lobby.disconnect(peer);
        this.clients = this.clients.filter((x) => x.s !== s);
      },
      client: c as (typeof this.clients)[0],
    };
  }
  run(ms: number) {
    const end = this.t + ms;
    while (this.t < end) {
      let at = Math.min(end, this.nextTick, this.q[0]?.at ?? Infinity, ...this.clients.map((c) => c.next));
      this.t = Math.max(this.t, at);
      while (this.q.length && this.q[0]!.at <= this.t) this.q.shift()!.f();
      if (this.nextTick <= this.t) {
        this.lobby.tick();
        this.nextTick += 1000 / 64;
      }
      for (const c of this.clients)
        if (c.next <= this.t) {
          c.s.peek = null;
          c.s.frame(this.t, c.input);
          c.onFrame?.();
          c.next += (1000 / c.fps) * (0.9 + this.rng.next() * 0.2);
        }
    }
  }
}
