// Transports. All carry the same messages: a WebSocket to a dedicated server, or a Worker running the server code offline.
import type { Link } from './session.ts';

export function socketLink(url: string, open: () => void): Link {
  const ws = new WebSocket(url);
  ws.binaryType = 'arraybuffer';
  const early: (Uint8Array | string)[] = [];
  const l: Link = {
    onData: () => {},
    onClose: () => {},
    send: (d) => {
      if (ws.readyState === 1) ws.send(d as Uint8Array<ArrayBuffer> | string);
      else if (ws.readyState === 0) early.push(d);
    },
    close: () => {
      l.onClose = () => {};
      ws.close();
    },
  };
  ws.onopen = () => {
    for (const d of early) ws.send(d as Uint8Array<ArrayBuffer> | string);
    early.length = 0;
    open();
  };
  ws.onmessage = (e) => l.onData(e.data as ArrayBuffer | string);
  let gone = false;
  const end = (w: string) => {
    if (!gone) {
      gone = true;
      l.onClose(w);
    }
  };
  ws.onclose = (e) => end(e.reason || 'Connection lost');
  ws.onerror = () => end('Could not reach the server');
  return l;
}
export function workerLink(w: Worker): Link {
  const l: Link = {
    onData: () => {},
    onClose: () => {},
    send: (d) => w.postMessage(d),
    close: () => {
      w.terminate();
    },
  };
  w.onmessage = (e) => {
    if (e.data === 'ready') return;
    l.onData(e.data as ArrayBuffer | string);
  };
  w.onerror = (e) => l.onClose(e.message || 'The offline game stopped');
  return l;
}
/** Adds artificial delay, jitter and loss stalls for testing how the game feels on a bad connection. */
export function badLink(inner: Link, c: { rtt: number; jitter: number; loss: number }): Link {
  let up = 0,
    down = 0;
  const trip = (last: number) => {
    let d = c.rtt / 2 + Math.random() * c.jitter;
    if (Math.random() < c.loss) d += c.rtt + 40;
    return Math.max(last + 0.01, performance.now() + d);
  };
  const l: Link = {
    onData: () => {},
    onClose: () => {},
    send: (d) => {
      if (!c.rtt && !c.jitter && !c.loss) {
        inner.send(d);
        return;
      }
      up = trip(up);
      setTimeout(() => inner.send(d), up - performance.now());
    },
    close: () => inner.close(),
  };
  inner.onData = (d) => {
    if (!c.rtt && !c.jitter && !c.loss) {
      l.onData(d);
      return;
    }
    down = trip(down);
    setTimeout(() => l.onData(d), down - performance.now());
  };
  inner.onClose = (w) => l.onClose(w);
  return l;
}
