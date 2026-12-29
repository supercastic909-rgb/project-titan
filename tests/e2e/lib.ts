// Browser test helpers: a static server, a dedicated game server, a page with recorded problems, and a direct line
// into the offline simulation (test build only) so a case can start from an exact situation.
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { execFileSync, spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import type { Settings } from '../../src/client/app/settings.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */
export type Page = any;
function playwright(): any {
  const need = createRequire(import.meta.url);
  for (const from of ['playwright', 'playwright-core']) {
    try {
      return need(from);
    } catch {
      /* try the next place */
    }
  }
  try {
    return need(join(execFileSync('npm', ['root', '-g'], { encoding: 'utf8' }).trim(), 'playwright'));
  } catch {
    throw new Error(
      'The browser tests need Playwright. Run: npm install --no-save playwright && npx playwright install chromium',
    );
  }
}
const { chromium } = playwright();
const TYPES: Record<string, string> = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
};

/** Plain files, nothing else: the way the game runs on an ordinary web host. */
export const files = (root: string) =>
  new Promise<{ url: string; close(): void }>((ok) => {
    const s = createServer((q, r) => {
      readFile(join(root, decodeURIComponent(new URL(q.url!, 'http://x').pathname).replace(/\/$/, '/index.html'))).then(
        (b) => {
          r.setHeader(
            'Content-Type',
            TYPES[extname(new URL(q.url!, 'http://x').pathname) || '.html'] ?? 'application/octet-stream',
          );
          r.end(b);
        },
        () => {
          r.statusCode = 404;
          r.end('no');
        },
      );
    }).listen(0, () => {
      const a = s.address();
      ok({
        url: `http://localhost:${typeof a === 'object' && a ? a.port : 0}/`,
        close: () => {
          s.closeAllConnections();
          s.close();
        },
      });
    });
  });
/** The real dedicated server in its own process. */
export async function gameServer(root: string, env: Record<string, string> = {}) {
  const p = spawn(process.execPath, [`${root}/server.js`], { env: { ...process.env, PORT: '0', ...env } });
  let log = '';
  p.stdout.on('data', (d) => {
    log += d;
  });
  p.stderr.on('data', (d) => {
    log += d;
  });
  process.on('exit', () => p.kill());
  for (let i = 0; i < 200 && !/listening on \d+/.test(log); i++) await new Promise((r) => setTimeout(r, 50));
  const port = /listening on (\d+)/.exec(log)?.[1];
  if (!port) throw new Error('server did not start: ' + log);
  return {
    url: `http://localhost:${port}/`,
    log: () => log,
    close: () =>
      new Promise<void>((r) => {
        p.once('exit', () => r());
        p.kill('SIGTERM');
      }),
  };
}

type Deep<T> = { [K in keyof T]?: T[K] extends object ? Deep<T[K]> : T[K] };
/** Cheap graphics, so a software renderer keeps up. */
export const quick = (x: Deep<Settings> = {}): object => ({
  v: 1,
  preset: 'custom',
  name: 'Tester',
  agent: 0,
  level: 1,
  ...x,
  gfx: {
    height: 0,
    scale: 0.5,
    auto: false,
    tex: 256,
    aniso: 1,
    shadows: 0,
    aa: 0,
    ao: 0,
    fx: 1,
    detail: 0,
    view: 0,
    post: 1,
    fps: 0,
    lowLatency: false,
    fov: 103,
    ...x.gfx,
  },
});
export interface Opts {
  w?: number;
  h?: number;
  settings?: object | null;
  init?: () => void;
  ctx?: object;
  hooks?: boolean;
  query?: string;
  nowait?: boolean;
  gl?: boolean;
}
export async function open(url: string, o: Opts = {}) {
  const gl = process.env.HEADED ? [] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
    b = await chromium.launch({ headless: !process.env.HEADED, args: ['--autoplay-policy=no-user-gesture-required', ...gl] });
  const c = await b.newContext({ viewport: { width: o.w ?? 960, height: o.h ?? 540 }, ...o.ctx }),
    p = await c.newPage(),
    errs: string[] = [];
  p.setDefaultTimeout(20000);
  p.on('console', (m: any) => {
    if (m.type() === 'error' && !/404|Failed to load resource/.test(m.text())) errs.push(m.text().slice(0, 400));
  });
  p.on('pageerror', (e: Error) => errs.push('PAGE ' + e.message + ' ' + (e.stack ?? '').split('\n').slice(1, 3).join(' ')));
  await p.addInitScript(() => {
    const g = globalThis as any,
      S = g.WebSocket,
      W = g.Worker;
    g.__socks = [];
    g.WebSocket = class extends S {
      constructor(...a: any[]) {
        super(...a);
        g.__socks.push(this);
      }
    };
    g.Worker = class extends W {
      constructor(...a: any[]) {
        super(...a);
        g.__worker = this;
        (this as any).addEventListener('message', (e: any) => {
          if (typeof e.data === 'string' && e.data.startsWith('{"t":"note","text":"dev ')) {
            g.__dev?.(JSON.parse(JSON.parse(e.data).text.slice(4)));
            e.stopImmediatePropagation();
          }
        });
      }
    };
  });
  if (o.settings !== null)
    await p.addInitScript((s: object) => {
      try {
        if (!localStorage.getItem('titan.settings')) localStorage.setItem('titan.settings', JSON.stringify(s));
      } catch {
        /* a case may block storage */
      }
    }, o.settings ?? quick());
  if (o.init) await p.addInitScript(o.init);
  if (o.hooks)
    await p.route('**/worker.js', (r: any) =>
      r.fulfill({ path: 'dist-dev/client/worker-dev.js', contentType: 'text/javascript' }),
    );
  await p.goto(url + (o.query ?? ''));
  if (!o.nowait)
    await p.waitForFunction(() => (globalThis as any).titan || document.querySelector('#boot.bad'), null, { timeout: 90000 });
  const T = {
    p,
    errs,
    get: <R>(f: string): Promise<R> => p.evaluate(`(() => { const t = globalThis.titan, q = t.ses; return (${f}); })()`),
    /** Asks from outside every 50 ms. The page itself may not evaluate text: the server's content policy forbids it. */
    until: async (f: string, ms = 25000) => {
      const end = Date.now() + ms;
      for (;;) {
        let v: unknown = null,
          why = '';
        try {
          v = await p.evaluate(`(() => { const t = globalThis.titan, q = t?.ses; return !!(${f}); })()`);
        } catch (e) {
          why = (e as Error).message.split('\n')[0]!; // a page that is loading, or something that does not exist yet
          if (p.isClosed()) throw e;
        }
        if (v) return;
        if (Date.now() > end) throw new Error(`waited ${ms / 1000} s for ${f}${why && ` (${why})`}`);
        await p.waitForTimeout(50);
      }
    },
    /** Runs inside the offline simulation. M = match, P = the player. */
    sim: <R>(code: string): Promise<R> =>
      p.evaluate(
        (c: string) =>
          new Promise((ok) => {
            const g = globalThis as any;
            g.__dev = ok;
            g.__worker.postMessage('dev:' + c);
          }),
        code,
      ),
    solo: async (mode: string, x: object = {}) => {
      await p.evaluate(
        ([m, y]: [string, object]) => (globalThis as any).titan.H.solo({ mode: m, bots: 1, level: 1, size: 5, ...y }),
        [mode, x],
      );
      await T.until('q?.head && q.inMatch && !t.screens.busy', 40000);
    },
    /** Bots stand still and the round goes live. */
    calm: async () => {
      await T.sim(
        'M.clock = 0.05; for (const b of M.players) if (b.brain) b.brain = { think: () => ({ buttons: 0, yaw: b.yaw, pitch: 0, slot: 0 }) }; return 1',
      );
      await T.until("q.phase === 'live'");
      await p.evaluate(() => (globalThis as any).titan.panels.hide());
    },
    put: async (x: number, y: number, z: number, yaw = 0, pitch = 0) => {
      await T.sim(`P.m.x=${x};P.m.y=${y};P.m.z=${z};P.m.vx=P.m.vy=P.m.vz=0;return 1`);
      await T.look(yaw, pitch);
      await T.until(`Math.hypot(q.me.m.x-(${x}), q.me.m.z-(${z})) < 0.3`);
    },
    look: (yaw: number, pitch = 0) =>
      p.evaluate(
        ([y, q]: [number, number]) => {
          const t = (globalThis as any).titan;
          t.ctl.yaw = y;
          t.ctl.pitch = q;
        },
        [yaw, pitch],
      ),
    key: (c: string, ms = 150) => p.keyboard.press(c, { delay: ms }),
    wait: (ms: number) => p.waitForTimeout(ms),
    shot: (f: string) => p.screenshot({ path: f }),
    btn: (t: string) => p.click(`button:visible:has-text("${t}")`),
    close: () => b.close(),
  };
  return T;
}
export type Tab = Awaited<ReturnType<typeof open>>;
export function ok(v: unknown, why: string): asserts v {
  if (!v) throw new Error(why);
}
export function same(a: unknown, b: unknown, why: string) {
  const x = JSON.stringify(a),
    y = JSON.stringify(b);
  if (x !== y) throw new Error(`${why}: got ${x}, wanted ${y}`);
}
export const near = (a: number, b: number, d: number, why: string) =>
  ok(Math.abs(a - b) <= d, `${why}: got ${a}, wanted ${b} within ${d}`);
export const has = (f: string) => existsSync(f);
export const read = (f: string) => readFileSync(f, 'utf8');
