// The same client code over real WebSockets to a real server process loop.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request, type IncomingHttpHeaders } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { WebSocket } from 'ws';
import { startServer } from '../src/server/index.ts';
import { Session, type Link, type Input } from '../src/client/net/session.ts';
import { B } from '../src/shared/movement.ts';
import { Rng } from '../src/shared/math.ts';

export function wsLink(url: string, headers?: Record<string, string>): { link: Link; ws: WebSocket; opened: Promise<boolean> } {
  const ws = new WebSocket(url, { headers });
  ws.binaryType = 'arraybuffer';
  const early: (Uint8Array | string)[] = [];
  const link: Link = {
    onData: () => {},
    onClose: () => {},
    send: (d) => {
      if (ws.readyState === 1) ws.send(d);
      else if (ws.readyState === 0) early.push(d);
    },
    close: () => ws.close(),
  };
  ws.on('message', (d, bin) => link.onData(bin ? (d as ArrayBuffer) : Buffer.from(d as ArrayBuffer).toString('utf8')));
  ws.on('close', (c, r) => link.onClose(`${c} ${r}`));
  ws.on('error', () => {});
  return {
    link,
    ws,
    opened: new Promise((ok) => {
      ws.on('open', () => {
        for (const d of early) ws.send(d);
        ok(true);
      });
      ws.on('error', () => ok(false));
    }),
  };
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
function player(seed: number): () => Input {
  const r = new Rng(seed);
  let n = 0,
    i: Input = { buttons: 0, yaw: 0, pitch: 0, slot: 0 };
  return () => {
    if (--n <= 0) {
      n = 10 + r.int(60);
      i = {
        buttons:
          (r.chance(0.8) ? B.FWD : 0) |
          (r.chance(0.3) ? B.LEFT : 0) |
          (r.chance(0.2) ? B.JUMP : 0) |
          (r.chance(0.25) ? B.FIRE : 0),
        yaw: i.yaw + r.gauss(),
        pitch: 0,
        slot: 0,
      };
    }
    return i;
  };
}

test('ten people on real sockets share one match and agree with the server', async () => {
  const srv = await startServer({ port: 0, host: '127.0.0.1', quiet: true }),
    url = `ws://127.0.0.1:${srv.port}`;
  const list = Array.from({ length: 10 }, (_, i) => {
    const { link, ws } = wsLink(url),
      s = new Session(link);
    s.hello('P' + i, i % 3);
    s.tell({ t: 'quick', mode: 'tdm' });
    return { s, ws, input: player(i + 1) };
  });
  const loop = setInterval(() => {
    for (const c of list) c.s.frame(performance.now(), c.input);
  }, 8);
  await wait(7000);
  assert.equal(srv.lobby.rooms.size, 1, 'everyone landed in one match');
  const M = [...srv.lobby.rooms.values()][0]!.host!.match;
  assert.equal(M.players.filter((p) => p.brain).length, 0, 'no bots left in a full match');
  assert.equal(M.players.filter((p) => p.team === 0).length, 5);
  let checks = 0,
    fixes = 0;
  for (const c of list) {
    assert.ok(c.s.inMatch && c.s.head);
    checks += c.s.checks;
    fixes += c.s.corrections;
    assert.ok(Math.abs(c.s.newest - M.tick) < 30, `client is ${M.tick - c.s.newest} ticks behind`);
    assert.equal(c.s.roster.length, 10);
  }
  assert.ok(checks > 800, `${checks}`);
  assert.ok(fixes / checks < 0.05, `${fixes} corrections in ${checks} checks`);
  const h = (await fetch(`http://127.0.0.1:${srv.port}/health`).then((r) => r.json())) as { ok: boolean; players: number };
  assert.ok(h.ok);
  assert.equal(h.players, 10);
  console.log(
    `    ${fixes} corrections in ${checks} checks; server tick ${srv.stats().tickMs.toFixed(3)} ms; rtt ${list[0]!.s.rtt.toFixed(1)} ms`,
  );
  // Pull the plug on one, come back with the same token.
  const a = list[0]!,
    { pid, token } = a.s;
  a.ws.terminate();
  await wait(300);
  assert.equal(M.get(pid)!.connected, false);
  const { link, ws } = wsLink(url),
    back = new Session(link);
  back.hello('P0', 0, token);
  await wait(500);
  assert.equal(back.pid, pid);
  assert.ok(back.inMatch);
  ws.close();
  clearInterval(loop);
  for (const c of list) c.ws.close();
  await srv.close();
});

test('limits: connections per address and in total, foreign origins, oversized frames, message floods, path traversal', async () => {
  const srv = await startServer({
      port: 0,
      host: '127.0.0.1',
      quiet: true,
      perIp: 3,
      origins: ['https://play.example'],
      root: new URL('../src/shared', import.meta.url).pathname,
    }),
    url = `ws://127.0.0.1:${srv.port}`,
    H = { origin: 'https://play.example' };
  assert.equal(await wsLink(url, { origin: 'https://evil.example' }).opened, false, 'foreign origin');
  const c = [wsLink(url, H), wsLink(url, H), wsLink(url, H)];
  assert.deepEqual(await Promise.all(c.map((x) => x.opened)), [true, true, true]);
  assert.equal(await wsLink(url, H).opened, false, 'fourth from one address');
  const closed = (x: (typeof c)[0]) => new Promise<number>((r) => x.ws.on('close', (code) => r(code)));
  const big = closed(c[0]!);
  c[0]!.ws.send(new Uint8Array(9000));
  assert.equal(await big, 1009);
  const flood = closed(c[1]!);
  for (let i = 0; i < 600; i++) c[1]!.ws.send('{"t":"ready","on":true}');
  assert.ok([4008, 4000].includes(await flood));
  for (const p of ['/../package.json', '/..%2f..%2fpackage.json', '/%2e%2e/%2e%2e/package.json', '//etc/passwd']) {
    const r = await fetch(`http://127.0.0.1:${srv.port}${p}`);
    assert.equal(r.status, 404, p);
    await r.arrayBuffer();
  }
  c[2]!.ws.close();
  await srv.close();
  const small = await startServer({ port: 0, host: '127.0.0.1', quiet: true, maxConn: 1 }),
    only = wsLink(`ws://127.0.0.1:${small.port}`);
  assert.equal(await only.opened, true);
  assert.equal(await wsLink(`ws://127.0.0.1:${small.port}`).opened, false, 'the server is full');
  only.ws.close();
  await small.close();
});

test('files: compressed once, cached by the browser, refreshed when they change, nothing outside the folder', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'titan-files-')),
    code = 'export const a = 1;\n'.repeat(400);
  writeFileSync(join(dir, 'index.html'), '<!DOCTYPE html><title>t</title>');
  writeFileSync(join(dir, 'app.js'), code);
  const srv = await startServer({ port: 0, host: '127.0.0.1', quiet: true, root: dir }),
    ask = (path: string, headers: Record<string, string> = {}, method = 'GET') =>
      new Promise<{ code: number; head: IncomingHttpHeaders; body: Buffer }>((ok, no) =>
        request({ port: srv.port, host: '127.0.0.1', path, headers, method }, (r) => {
          const c: Buffer[] = [];
          r.on('data', (d: Buffer) => c.push(d));
          r.on('end', () => ok({ code: r.statusCode!, head: r.headers, body: Buffer.concat(c) }));
        })
          .on('error', no)
          .end(),
      );
  const page = await ask('/');
  assert.equal(page.code, 200);
  assert.match(String(page.head['content-security-policy']), /default-src 'self'.*object-src 'none'/);
  const plain = await ask('/app.js'),
    br = await ask('/app.js', { 'accept-encoding': 'gzip, deflate, br' }),
    gz = await ask('/app.js', { 'accept-encoding': 'gzip' });
  assert.equal(plain.body.toString(), code);
  assert.equal(brotliDecompressSync(br.body).toString(), code);
  assert.equal(gunzipSync(gz.body).toString(), code);
  assert.ok(br.body.length < code.length / 5);
  assert.equal(new Set([plain, br, gz].map((r) => r.head.etag)).size, 3, 'each encoding has its own tag');
  const again = await ask('/app.js', { 'accept-encoding': 'br', 'if-none-match': br.head.etag! });
  assert.equal(again.code, 304);
  assert.equal(again.body.length, 0);
  const head = await ask('/app.js', {}, 'HEAD');
  assert.equal(head.head['content-length'], String(code.length));
  assert.equal(head.body.length, 0);
  writeFileSync(join(dir, 'app.js'), code + 'export const b = 2;\n');
  const fresh = await ask('/app.js', { 'if-none-match': plain.head.etag! });
  assert.equal(fresh.code, 200, 'a new version is sent at once');
  assert.match(fresh.body.toString(), /const b = 2/);
  for (const p of ['/%', '/%00', '/..%2f..%2fetc%2fpasswd', '/app.js/../../x', '/missing.js'])
    assert.equal((await ask(p)).code, 404, p);
  assert.equal((await ask('/', {}, 'POST')).code, 405);
  await srv.close();
  rmSync(dir, { recursive: true });
});

test('a forged proxy header does not get around the limit per address, and metrics stay private', async () => {
  const srv = await startServer({ port: 0, host: '127.0.0.1', quiet: true, perIp: 2, proxies: 1, metricsToken: 'sesame' }),
    url = `ws://127.0.0.1:${srv.port}`,
    via = (claim: string, real: string) => wsLink(url, { 'x-forwarded-for': `${claim}, ${real}` });
  const a = [via('1.1.1.1', '9.9.9.9'), via('2.2.2.2', '9.9.9.9')];
  assert.deepEqual(await Promise.all(a.map((x) => x.opened)), [true, true]);
  assert.equal(await via('3.3.3.3', '9.9.9.9').opened, false, 'the address the proxy saw counts, not the one that was claimed');
  assert.equal(await via('9.9.9.9', '8.8.8.8').opened, true, 'somebody else gets in');
  const metrics = (h: Record<string, string> = {}) =>
    fetch(`http://127.0.0.1:${srv.port}/metrics`, { headers: h }).then(async (r) => [r.status, await r.text()] as const);
  assert.equal((await metrics())[0], 403);
  assert.equal((await metrics({ authorization: 'Bearer wrong!' }))[0], 403);
  assert.match((await metrics({ authorization: 'Bearer sesame' }))[1], /titan_connections 3/);
  await srv.close();
  const own = await startServer({ port: 0, host: '127.0.0.1', quiet: true }),
    code = (h: Record<string, string> = {}) =>
      fetch(`http://127.0.0.1:${own.port}/metrics`, { headers: h }).then(async (r) => (await r.text(), r.status));
  assert.equal(await code(), 200, 'this machine may look');
  assert.equal(await code({ 'x-forwarded-for': '9.9.9.9' }), 403, 'a visitor through a proxy may not');
  await own.close();
});
