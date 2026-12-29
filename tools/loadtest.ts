// How many matches fit on one core? Runs the server in a child process and fills it with real socket clients.
// Usage: node tools/loadtest.ts [matches=8] [seconds=15]
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { WebSocket } from 'ws';
import { Session, type Link, type Input } from '../src/client/net/session.ts';
import { B } from '../src/shared/movement.ts';
import { Rng } from '../src/shared/math.ts';
const N = +(process.argv[2] ?? 8),
  SEC = +(process.argv[3] ?? 15),
  PORT = 18080 + Math.floor(Math.random() * 500);
const srv = spawn(process.execPath, ['src/server/index.ts'], {
  env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', MAX_PER_IP: '1000', MAX_ROOMS: '100', MAX_CONNECTIONS: '1000' },
  stdio: ['ignore', 'pipe', 'inherit'],
});
await new Promise<void>((ok) =>
  srv.stdout!.on('data', (d: Buffer) => {
    if (String(d).includes('listening')) ok();
  }),
);
const cpu = () => {
  const f = readFileSync(`/proc/${srv.pid}/stat`, 'utf8').split(') ')[1]!.split(' ');
  return (+f[11]! + +f[12]!) * 10;
}; // ms
const list: { s: Session; ws: WebSocket; input: () => Input }[] = [],
  wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const player = (seed: number) => {
  const r = new Rng(seed);
  let n = 0,
    i: Input = { buttons: 0, yaw: 0, pitch: 0, slot: 0 };
  return () => {
    if (--n <= 0) {
      n = 10 + r.int(60);
      i = {
        buttons: (r.chance(0.8) ? B.FWD : 0) | (r.chance(0.3) ? B.LEFT : 0) | (r.chance(0.35) ? B.FIRE : 0),
        yaw: i.yaw + r.gauss(),
        pitch: 0,
        slot: 0,
      };
    }
    return i;
  };
};
// Full matches of ten, joined through quick play in order.
for (let i = 0; i < N * 10; i++) {
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}`);
  ws.binaryType = 'arraybuffer';
  const l: Link = {
    onData: () => {},
    onClose: () => {},
    send: (d) => {
      if (ws.readyState === 1) ws.send(d);
    },
    close: () => ws.close(),
  };
  await new Promise<void>((ok) => ws.on('open', () => ok()));
  const s = new Session(l);
  ws.on('message', (d, bin) => l.onData(bin ? (d as ArrayBuffer) : Buffer.from(d as ArrayBuffer).toString()));
  s.hello('L' + i, i % 3);
  s.tell({ t: 'quick', mode: 'tdm' });
  list.push({ s, ws, input: player(i) });
  if (i % 10 === 9) await wait(30);
}
const loop = setInterval(() => {
  const t = performance.now();
  for (const c of list) c.s.frame(t, c.input);
}, 15);
await wait(3000);
const c0 = cpu(),
  t0 = performance.now(),
  b0 = list.reduce((s, c) => s + c.s.bytesIn, 0),
  u0 = list.reduce((s, c) => s + c.s.bytesOut, 0);
await wait(SEC * 1000);
const dt = performance.now() - t0,
  use = (cpu() - c0) / dt,
  down = (((list.reduce((s, c) => s + c.s.bytesIn, 0) - b0) / dt) * 1000) / list.length,
  up = (((list.reduce((s, c) => s + c.s.bytesOut, 0) - u0) / dt) * 1000) / list.length;
const m = Object.fromEntries(
  (await fetch(`http://127.0.0.1:${PORT}/metrics`).then((r) => r.text()))
    .trim()
    .split('\n')
    .map((l) => l.split(' ') as [string, string]),
);
console.log(
  `${m.titan_rooms} matches, ${m.titan_connections} people: server CPU ${(use * 100).toFixed(1)}% of one core (${((use * 100) / +m.titan_rooms!).toFixed(2)}% per match), tick ${(+m.titan_tick_ms!).toFixed(2)} ms average, ${(+m.titan_tick_ms_worst!).toFixed(1)} ms recent worst, ${m.titan_ticks_late_total} ticks dropped, heap ${(+m.titan_heap_bytes! / 1e6).toFixed(0)} MB`,
);
console.log(
  `per person: down ${(down / 1024).toFixed(1)} KB/s, up ${(up / 1024).toFixed(1)} KB/s; one ten-person match sends ${((down * 10 * 3600) / 1e9).toFixed(2)} GB per hour (payload)`,
);
clearInterval(loop);
for (const c of list) c.ws.terminate();
srv.kill('SIGTERM');
