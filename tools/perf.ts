// What one frame costs at each quality preset: processor time, draw calls, triangles and graphics memory.
// Usage: npm run build && node tools/perf.ts [preset … | loading]
// It plays the game's own hardware test in a browser. Processor time, draw calls and memory are meaningful on any machine.
// Frame rate is only meaningful with a real graphics card: set HEADED=1 on a computer that has one.
import { files, gameServer, open, quick } from '../tests/e2e/lib.ts';
import { PRESETS, type Preset } from '../src/client/render/quality.ts';
/* eslint-disable @typescript-eslint/no-explicit-any */

/** Adds up what the page asks the driver to store. Drivers add padding, so read it as a lower bound. */
const meter = () => {
  const G = WebGL2RenderingContext.prototype as any,
    size: Record<number, number> = {
      0x8229: 1, // R8
      0x822b: 2, // RG8
      0x822d: 2, // R16F
      0x822f: 4, // RG16F
      0x8c3a: 4, // R11F_G11F_B10F
      0x881a: 8, // RGBA16F
      0x8814: 16, // RGBA32F
      0x81a5: 2, // DEPTH16
    },
    bytes = (f: number) => size[f] ?? 4,
    held = new Map<any, number>(),
    bound = new Map<string, any>();
  let unit = 0;
  const g = globalThis as any,
    wrap = (n: string, f: (a: any[], ctx: any) => void) => {
      const old = G[n];
      G[n] = function (...a: any[]) {
        f(a, this);
        return old.apply(this, a);
      };
    },
    kind = (t: number) => (t >= 0x8515 && t <= 0x851a ? 0x8513 : t); // cube faces belong to the cube
  g.__gpu = () => ({ mb: [...held.values()].reduce((s, v) => s + v, 0) / 1048576, things: held.size });
  wrap('activeTexture', (a) => (unit = a[0]));
  wrap('bindTexture', (a) => bound.set(unit + ':' + a[0], a[1]));
  wrap('bindBuffer', (a) => bound.set('b' + a[0], a[1]));
  wrap('bindRenderbuffer', (a) => bound.set('r', a[1]));
  const now = (t: number) => bound.get(unit + ':' + kind(t)),
    chain = (levels: number, f: number, w: number, h: number, d: number) => {
      let s = 0;
      for (let i = 0; i < levels; i++) s += Math.max(1, w >> i) * Math.max(1, h >> i) * d * bytes(f);
      return s;
    };
  wrap('texStorage2D', (a) => held.set(now(a[0]), chain(a[1], a[2], a[3], a[4], a[0] === 0x8513 ? 6 : 1)));
  wrap('texStorage3D', (a) => held.set(now(a[0]), chain(a[1], a[2], a[3], a[4], a[5])));
  wrap('texImage2D', (a) => {
    const t = now(a[0]),
      s = a[a.length - 1],
      [w, h] = a.length >= 9 ? [a[3], a[4]] : [s?.width ?? 0, s?.height ?? 0];
    held.set(t, (a[1] ? (held.get(t) ?? 0) : 0) + w * h * bytes(a[2]));
  });
  wrap('texImage3D', (a) => {
    const t = now(a[0]);
    held.set(t, (a[1] ? (held.get(t) ?? 0) : 0) + a[3] * a[4] * a[5] * bytes(a[2]));
  });
  wrap('generateMipmap', (a) => {
    const t = now(a[0]);
    held.set(t, ((held.get(t) ?? 0) * 4) / 3);
  });
  wrap('renderbufferStorage', (a) => held.set(bound.get('r'), a[2] * a[3] * bytes(a[1])));
  wrap('renderbufferStorageMultisample', (a) => held.set(bound.get('r'), Math.max(1, a[1]) * a[3] * a[4] * bytes(a[2])));
  wrap('bufferData', (a) => held.set(bound.get('b' + a[0]), typeof a[1] === 'number' ? a[1] : (a[1]?.byteLength ?? 0)));
  for (const n of ['deleteTexture', 'deleteBuffer', 'deleteRenderbuffer']) wrap(n, (a) => held.delete(a[0]));
};

const want = process.argv.slice(2) as Preset[],
  list = (Object.keys(PRESETS) as Preset[]).filter((p) => !want.length || want.includes(p)),
  site = await files('dist/client');
console.log('preset   processor ms per frame   draw calls   triangles     graphics memory  page memory  frames/s');
for (const p of list) {
  const T = await open(site.url, {
    w: 640,
    h: 360, // small, so that a machine without a graphics card finishes too
    init: meter,
    settings: { ...quick({ gfx: { ...PRESETS[p], auto: false } }), preset: p },
  });
  const r = await T.p.evaluate(async () => {
    const t = (globalThis as any).titan,
      cpu: number[] = [],
      draws: number[] = [],
      tris: number[] = [];
    const add = t.game.perf.add.bind(t.game.perf);
    t.game.perf.add = (ms: number, c: number) => {
      add(ms, c);
      if (t.game.scene === 'bench') {
        cpu.push(c);
        draws.push(t.e.draws);
        tris.push(t.e.tris);
      }
    };
    const b = await t.game.benchmark(),
      mid = (a: number[], q: number) => [...a].sort((x, y) => x - y)[Math.floor((a.length - 1) * q)]!;
    return {
      n: cpu.length,
      cpu: [mid(cpu.slice(3), 0.5), mid(cpu.slice(3), 0.95)],
      draws: [mid(draws, 0.5), mid(draws, 1)],
      tris: [mid(tris, 0.5), mid(tris, 1)],
      fps: b.avg,
      card: t.H?.gpu ?? '',
    };
  });
  await T.p.setViewportSize({ width: 1920, height: 1080 }); // memory is counted at 1080p
  await T.until('t.e.gl.domElement.clientWidth === 1920', 60000);
  const m = await T.p.evaluate(async () => {
    const g = globalThis as any;
    for (let i = 0; i < 3; i++) await new Promise((r) => requestAnimationFrame(r));
    return { mb: g.__gpu().mb as number };
  });
  const cdp = await T.p.context().newCDPSession(T.p); // the page itself only gets rounded numbers
  await cdp.send('HeapProfiler.collectGarbage');
  const h = await cdp.send('Runtime.getHeapUsage'),
    heap = (h.usedSize + (h.backingStorageSize ?? 0)) / 1048576;
  const c = (s: string, n: number) => s.padEnd(n);
  console.log(
    `${c(p, 8)} ${c(`${r.cpu[0]!.toFixed(1)} typical, ${r.cpu[1]!.toFixed(1)} slow 5%`, 24)} ${c(`${r.draws[0]} to ${r.draws[1]}`, 12)} ${c(`${(r.tris[0]! / 1000).toFixed(0)}k to ${(r.tris[1]! / 1000).toFixed(0)}k`, 13)} ${c(`${m.mb.toFixed(0)} MB`, 16)} ${c(`${heap.toFixed(0)} MB`, 12)} ${r.fps.toFixed(1)} (${r.n} frames, ${/swiftshader|llvmpipe/i.test(r.card) ? 'drawn by the processor, not a graphics card' : r.card})`,
  );
  await T.close();
}
site.close();

// Loading, from the real server on this machine: add your players' download time to these seconds.
if (!want.length || process.argv.includes('loading')) {
  const srv = await gameServer('dist');
  for (const tex of [256, 1024]) {
    const T = await open(srv.url, { w: 640, h: 360, settings: quick({ gfx: { tex } }) }),
      visit = async () => {
        await T.until('t', 90000);
        return T.p.evaluate(() => {
          const all = [...performance.getEntriesByType('navigation'), ...performance.getEntriesByType('resource')] as any[];
          return { mb: all.reduce((n, e) => n + e.transferSize, 0) / 1e6, s: performance.now() / 1000 };
        });
      },
      first = await visit();
    await T.p.reload();
    const again = await visit(),
      t0 = Date.now();
    await T.solo('ignition');
    const match = (Date.now() - t0) / 1000;
    console.log(
      `loading with ${tex} px textures: first visit ${first.mb.toFixed(1)} MB, menu after ${first.s.toFixed(1)} s; next visit ${again.mb.toFixed(2)} MB, menu after ${again.s.toFixed(1)} s; menu to match ${match.toFixed(1)} s`,
    );
    await T.close();
  }
  await srv.close();
}
