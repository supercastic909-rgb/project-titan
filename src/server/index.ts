// Dedicated server: static files, WebSocket transport, limits, health and metrics. All game rules live in src/shared.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { join, normalize, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import { Lobby, type Peer } from '../shared/net/room.ts';
import { loadMap } from '../shared/map/load.ts';
import { TICK_RATE } from '../shared/movement.ts';
import { Files } from './files.ts';

export interface ServerOpts {
  port: number;
  host?: string;
  root?: string;
  maxConn?: number;
  perIp?: number;
  maxRooms?: number;
  origins?: string[];
  /** How many proxies of yours stand in front. Each adds one address to X-Forwarded-For; anything before that is a claim. */
  proxies?: number;
  /** Lets a monitoring system read /metrics from elsewhere. Without it, only this machine may. */
  metricsToken?: string;
  quiet?: boolean;
  snapEvery?: number;
}
const secure = () => randomBytes(4).readUInt32LE() / 2 ** 32; // seat tokens and lobby codes must not be guessable

export async function startServer(o: ServerOpts) {
  const maxConn = o.maxConn ?? 400,
    perIp = o.perIp ?? 12,
    log = (s: string) => {
      if (!o.quiet) console.log(new Date().toISOString(), s);
    };
  loadMap('cradle');
  loadMap('range'); // build collision and navigation before anyone connects
  const lobby = new Lobby({
    snapEvery: o.snapEvery ?? 2,
    maxRooms: o.maxRooms ?? 40,
    now: () => performance.now(),
    rand: secure,
    log,
  });
  const perAddr = new Map<string, number>();
  let conns = 0,
    bytesOut = 0,
    bytesIn = 0,
    tickMs = 0,
    tickWorst = 0,
    late = 0,
    refused = 0;
  const t0 = Date.now(),
    files = o.root ? new Files(o.root) : null,
    hops = o.proxies ?? 0;
  const address = (req: IncomingMessage) => {
    const list = String(req.headers['x-forwarded-for'] ?? '')
      .split(',')
      .map((x) => x.trim());
    return (hops > 0 && list[list.length - hops]) || req.socket.remoteAddress || '?';
  };
  const mayRead = (req: IncomingMessage) => {
    if (o.metricsToken) {
      const a = Buffer.from(String(req.headers.authorization ?? '')),
        b = Buffer.from(`Bearer ${o.metricsToken}`);
      return a.length === b.length && timingSafeEqual(a, b);
    }
    return !req.headers['x-forwarded-for'] && /^(::1|(::ffff:)?127\.\d+\.\d+\.\d+)$/.test(req.socket.remoteAddress ?? '');
  };

  const http = createServer((req, res) => {
    void serve(req, res).catch(() => {
      res.statusCode = 500;
      res.end();
    });
  });
  async function serve(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? '/', 'http://x');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.statusCode = 405;
      return void res.end();
    }
    if (url.pathname === '/health') {
      const ok = tickMs < 1000 / TICK_RATE;
      res.statusCode = ok ? 200 : 503;
      res.setHeader('Content-Type', 'application/json');
      return void res.end(
        JSON.stringify({
          ok,
          uptime: Math.round((Date.now() - t0) / 1000),
          players: conns,
          rooms: lobby.rooms.size,
          tickMs: +tickMs.toFixed(3),
        }),
      );
    }
    if (url.pathname === '/metrics') {
      if (!mayRead(req)) {
        res.statusCode = 403;
        return void res.end();
      }
      res.setHeader('Content-Type', 'text/plain; version=0.0.4');
      return void res.end(
        Object.entries({
          titan_connections: conns,
          titan_rooms: lobby.rooms.size,
          titan_tick_ms: tickMs,
          titan_tick_ms_worst: tickWorst,
          titan_ticks_late_total: late,
          titan_bytes_out_total: bytesOut,
          titan_bytes_in_total: bytesIn,
          titan_refused_total: refused,
          titan_heap_bytes: process.memoryUsage().heapUsed,
        })
          .map(([k, v]) => `${k} ${v}`)
          .join('\n') + '\n',
      );
    }
    if (files) return files.serve(req, res, url.pathname);
    res.statusCode = 404;
    res.end();
  }

  const wss = new WebSocketServer({ noServer: true, maxPayload: 4096, perMessageDeflate: false });
  http.on('upgrade', (req, socket, head) => {
    const ip = address(req),
      origin = req.headers.origin;
    const bad =
      conns >= maxConn
        ? '503 Busy'
        : (perAddr.get(ip) ?? 0) >= perIp
          ? '429 Too Many Connections'
          : o.origins?.length && (!origin || !o.origins.includes(origin))
            ? '403 Forbidden'
            : '';
    if (bad) {
      refused++;
      socket.end(`HTTP/1.1 ${bad}\r\nConnection: close\r\n\r\n`);
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => join1(ws, ip));
  });
  function join1(ws: WebSocket, ip: string) {
    conns++;
    perAddr.set(ip, (perAddr.get(ip) ?? 0) + 1);
    let alive = true,
      tokens = 200,
      tAt = performance.now(),
      done = false;
    const peer: Peer = lobby.connect(
      (d) => {
        if (ws.readyState !== WebSocket.OPEN) return;
        bytesOut += d.length;
        if (ws.bufferedAmount > 512 * 1024) {
          ws.terminate();
          return;
        } // cannot keep up: let them reconnect instead of growing memory
        ws.send(d);
      },
      (why) => {
        ws.close(4000, why.slice(0, 100));
      },
    );
    ws.on('message', (d: Buffer, binary) => {
      const n = performance.now();
      tokens = Math.min(200, tokens + (n - tAt) * 0.14);
      tAt = n;
      if (--tokens < 0) {
        ws.close(4008, 'Too many messages');
        return;
      } // 140 messages a second is twice what the game sends
      bytesIn += d.length;
      if (binary) lobby.binary(peer, d);
      else lobby.text(peer, d.toString('utf8'));
    });
    ws.on('pong', () => {
      alive = true;
    });
    const beat = setInterval(() => {
      if (!alive) {
        ws.terminate();
        return;
      }
      alive = false;
      ws.ping();
    }, 8000);
    const end = () => {
      if (done) return;
      done = true;
      clearInterval(beat);
      conns--;
      const k = (perAddr.get(ip) ?? 1) - 1;
      if (k) perAddr.set(ip, k);
      else perAddr.delete(ip);
      lobby.disconnect(peer);
    };
    ws.on('close', end);
    ws.on('error', end);
  }

  // Fixed 64 Hz loop that corrects its own drift.
  const step = 1000 / TICK_RATE;
  let next = performance.now(),
    timer: NodeJS.Timeout,
    stopped = false;
  const loop = () => {
    if (stopped) return;
    let n = performance.now(),
      k = 0;
    while (n >= next && k++ < 4) {
      const a = performance.now();
      lobby.tick();
      const d = performance.now() - a;
      tickMs += (d - tickMs) * 0.02;
      tickWorst = Math.max(tickWorst * 0.9995, d);
      next += step;
      n = performance.now();
    }
    if (n - next > 250) {
      late += Math.round((n - next) / step);
      next = n;
    }
    timer = setTimeout(loop, Math.max(0, next - performance.now() - 0.4));
  };
  await new Promise<void>((ok, no) => {
    http.once('error', no);
    http.listen(o.port, o.host ?? '0.0.0.0', () => ok());
  });
  timer = setTimeout(loop, 0);
  const a = http.address(),
    port = typeof a === 'object' && a ? a.port : o.port;
  log(`listening on ${port}`);
  return {
    port,
    lobby,
    stats: () => ({ tickMs, tickWorst, bytesOut, bytesIn, late, conns }),
    close: async () => {
      stopped = true;
      clearTimeout(timer);
      for (const c of wss.clients) c.close(1012, 'Server restarting');
      await new Promise<void>((r) => {
        http.close(() => r());
        http.closeAllConnections();
      });
    },
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === normalize(process.argv[1])) {
  const e = process.env,
    here = dirname(fileURLToPath(import.meta.url));
  const s = await startServer({
    port: +(e.PORT ?? 8080),
    host: e.HOST,
    root: e.ROOT ?? join(here, 'client'),
    maxConn: +(e.MAX_CONNECTIONS ?? 400),
    perIp: +(e.MAX_PER_IP ?? 12),
    maxRooms: +(e.MAX_ROOMS ?? 40),
    origins: e.ALLOWED_ORIGINS?.split(',')
      .map((x) => x.trim())
      .filter(Boolean),
    proxies: Math.max(0, Math.floor(+(e.TRUST_PROXY ?? 0))) || 0,
    metricsToken: e.METRICS_TOKEN || undefined,
  });
  for (const sig of ['SIGINT', 'SIGTERM'] as const)
    process.once(sig, () => {
      void s.close().then(() => process.exit(0));
    });
}
