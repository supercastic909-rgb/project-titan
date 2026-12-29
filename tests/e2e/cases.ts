// What the browser tests check. Each case gets its own browser and must leave no error in the console.
// Anything that needs an exact situation (two enemies left, the Igniter on the floor) sets it up inside the offline
// simulation through the test hook, then plays on with real keys and mouse events.
import { files, gameServer, has, near, ok, open, quick, same, type Tab } from './lib.ts';
import { measure } from '../../tools/hitfit.ts';
export interface Ctx {
  site: string;
  shots: string;
  tab(o?: Parameters<typeof open>[1], url?: string): Promise<Tab>;
}
type Case = [name: string, about: string, run: (x: Ctx) => Promise<void>];
const nap = (ms: number) => new Promise((r) => setTimeout(r, ms));
/* eslint-disable @typescript-eslint/no-explicit-any */
const page = async (T: Tab, n: string) => {
  await T.p.click(`.menu nav button:has-text("${n}")`);
  await T.wait(60);
};
const tabTo = async (T: Tab, n: string) => {
  await T.p.click(`[role=tab]:visible:has-text("${n}")`);
  await T.wait(60);
};
const settings = (T: Tab) => T.get<string>('JSON.stringify(t.s)');
const saved = (T: Tab) => T.p.evaluate(() => localStorage.getItem('titan.settings')) as Promise<string>;
const mouse = async (T: Tab, button: 'left' | 'right' | 'middle', ms: number) => {
  await T.p.mouse.down({ button });
  await T.wait(ms);
  await T.p.mouse.up({ button });
};
/** A live round with bots that stand still. */
const live = async (x: Ctx, mode: string, o: object = {}, s: Parameters<typeof quick>[0] = {}) => {
  const T = await x.tab({ hooks: true, settings: quick(s) });
  await T.solo(mode, o);
  await T.calm();
  return T;
};

/** Freezes one view of the map with people in it, then compares screenshots pixel by pixel while one option changes. */
async function looks(x: Ctx, options: Record<string, number[]>, at: [number, number] = [0, 34]) {
  const T = await x.tab({
    w: 640,
    h: 400,
    hooks: true,
    settings: quick({ gfx: { scale: 0.6, tex: 256, detail: 1, shadows: 1, view: 1, post: 1 } }),
  });
  await T.solo('ignition', { size: 2 });
  await T.calm();
  await T.sim(
    `P.m.x=${at[0]};P.m.y=0.1;P.m.z=${at[1]}; const f=M.players.filter(p=>p!==P); f.forEach((q,i)=>{ q.m.x=${at[0]}+i*1.6-1.4; q.m.y=0.1; q.m.z=${at[1]}-4-i*0.7; }); return 1`,
  );
  await T.look(0, -0.02);
  await T.wait(700);
  await T.p.evaluate(() => document.exitPointerLock());
  await T.until('t.screens.paused');
  await T.p.addStyleTag({ content: '#app{visibility:hidden!important}#app *{visibility:hidden!important}' });
  const set = async (o: object) => {
    await T.p.evaluate(async (g: object) => {
      const t = (globalThis as any).titan;
      Object.assign(t.s.gfx, g);
      await t.e.apply(t.s.gfx);
      t.game.settings(t.s);
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))));
    }, o);
    return (await T.p.screenshot()).toString('base64') as string;
  };
  const diff = (a: string, b: string) =>
    T.p.evaluate(
      async ([p, q]: [string, string]) => {
        const g = async (s: string) => {
            const i = await createImageBitmap(await (await fetch('data:image/png;base64,' + s)).blob()),
              c = new OffscreenCanvas(i.width, i.height),
              k = c.getContext('2d')!;
            k.drawImage(i, 0, 0);
            return k.getImageData(0, 0, i.width, i.height).data;
          },
          A = await g(p),
          B = await g(q);
        let n = 0;
        for (let i = 0; i < A.length; i += 4)
          if (Math.abs(A[i]! - B[i]!) + Math.abs(A[i + 1]! - B[i + 1]!) + Math.abs(A[i + 2]! - B[i + 2]!) > 4) n++;
        return n / (A.length / 4);
      },
      [a, b],
    ) as Promise<number>;
  const two = await T.p.evaluate(() => {
    const g = (globalThis as any).titan.e.gl.getContext();
    return [...g.getInternalformatParameter(g.RENDERBUFFER, g.RGBA16F, g.SAMPLES)].includes(2);
  }); // some drivers round 2 samples up to 4
  const base = await set({}),
    again = await set({});
  same(await diff(base, again), 0, 'a paused picture stands still');
  for (const [k, vals] of Object.entries(options)) {
    const keep = await T.get<number>(`t.s.gfx.${k}`);
    let last = await set({ [k]: vals[0] });
    for (const v of vals.slice(1)) {
      const now = await set({ [k]: v }),
        d = await diff(last, now);
      if (!(k === 'aa' && v === 4 && !two)) ok(d > 0.0004, `${k} ${v} looks the same as the step before (${d})`);
      last = now;
    }
    await set({ [k]: keep });
  }
  ok((await diff(base, await set({}))) < 0.002, 'going back gives the first picture again');
  return T;
}

export const CASES: Case[] = [
  [
    'menu',
    'every page opens, choices are remembered',
    async (x) => {
      const T = await x.tab();
      same(
        await T.get("t.H.net.state === 'none' || t.H.net.state === 'checking'"),
        true,
        'no server is claimed on a plain web host',
      );
      for (const n of ['Agents', 'Armory', 'Profile', 'Settings']) {
        await page(T, n);
        same(await T.p.textContent('.menu main h1'), n, 'page heading');
      }
      await T.key('Escape');
      same(await T.get('t.menu.page'), 'Play', 'Esc goes back to Play');
      await T.until("t.H.net.state === 'none'");
      await T.p.click('button.head:has-text("Private match")');
      ok((await T.p.textContent('.mode.on'))!.includes('without a game server'), 'offline build says online needs a server');
      ok(!(await T.p.locator('button:has-text("Open a lobby")').count()), 'and offers no online button');
      await page(T, 'Agents');
      await T.p.click('.who3 button:has-text("VESNA")');
      same(await T.get('t.s.agent'), 1, 'agent chosen');
      ok((await T.p.textContent('.sheet'))!.includes('Sounding'), 'her abilities are shown');
      await page(T, 'Armory');
      for (const w of ['RIVET', 'ANVIL', 'SINTER', 'SLAG', 'TEMPER', 'INGOT', 'AWL', 'TINE']) {
        await T.p.click(`.rack button:has-text("${w}")`);
        ok((await T.p.textContent('.sheet h2'))!.startsWith(w), `${w} sheet`);
      }
      ok((await T.p.locator('.finishes button:disabled').count()) > 0, 'finishes above your level are locked');
      await page(T, 'Settings');
      await tabTo(T, 'Game');
      await T.p.click('.legal summary');
      await T.until("/three\\.js[^]*Barlow[^]*Big Shoulders/.test(document.querySelector('.legal pre').textContent)");
      await page(T, 'Profile');
      await T.p.fill('#pname', '  Quite a long name indeed  ');
      await T.p.press('#pname', 'Enter');
      await T.p.locator('.menu main h1').click();
      ok((await T.get<string>('t.s.name')).length <= 16, 'name is at most 16 characters');
      await T.p.fill('#pname', '   ');
      await T.p.locator('.menu main h1').click();
      same(await T.get('t.s.name'), 'Rookie', 'blank name falls back');
      await T.p.fill('#pname', '<img src=x onerror=alert(1)>'.slice(0, 16));
      await T.p.locator('.menu main h1').click();
      same(await T.p.locator('.menu img[src=x]').count(), 0, 'a name is never treated as markup');
      await T.p.fill('#pname', 'Mira');
      await T.p.locator('.menu main h1').click();
      await T.p.reload();
      await T.until('t?.H');
      same(await T.get('[t.s.name, t.s.agent]'), ['Mira', 1], 'remembered after a reload');
      // keyboard only
      await T.p.keyboard.press('Tab');
      ok(await T.p.evaluate(() => document.activeElement !== document.body), 'the menu can be reached with Tab');
    },
  ],

  [
    'settings',
    'every control on every tab changes its setting and survives a reload',
    async (x) => {
      const T = await x.tab({ w: 1000, h: 700 });
      await page(T, 'Settings');
      await T.p.evaluate(() => {
        (globalThis as any).titan.e.lost = true;
      });
      /* no drawing: this case is about the controls */ let n = 0;
      const list: string[] = [];
      for (const t of ['Audio', 'Controls', 'Crosshair', 'Game', 'Video']) {
        await tabTo(T, t);
        const rows = await T.p.locator('.setbody .set').count();
        for (let i = 0; i < rows; i++) {
          const row = () => T.p.locator('.setbody .set').nth(i),
            name = (
              (await row()
                .locator('b, label')
                .first()
                .textContent()
                .catch(() => '')) ?? ''
            ).trim();
          const segs = await row().locator('.seg button').count();
          if (segs) {
            const start = await row()
              .locator('.seg button')
              .evaluateAll((a: Element[]) => a.findIndex((b) => b.classList.contains('on')));
            for (const k of [...Array(segs).keys()].filter((k) => k !== start).concat(start)) {
              if (name === 'Quality' && k === segs - 1) continue;
              const was = await settings(T);
              await row().locator('.seg button').nth(k).click();
              ok((await settings(T)) !== was, `${t} / ${name} option ${k} did nothing`);
              n++;
            }
            list.push(name);
            continue;
          }
          const range = await row().locator('input[type=range]').count();
          if (range) {
            const was = await settings(T);
            await row().locator('input[type=range]').focus();
            const [v, max] = await row()
              .locator('input[type=range]')
              .evaluate((e: any) => [+e.value, +e.max]);
            await T.p.keyboard.press(v < max ? 'ArrowRight' : 'ArrowLeft');
            ok((await settings(T)) !== was, `${t} / ${name} slider did nothing`);
            n++;
            list.push(name);
          }
          const nums = await row().locator('input[type=number]').count();
          if (nums) {
            const was = await settings(T),
              f = row().locator('input[type=number]').first();
            await f.fill(name === 'Mouse DPI' ? '1600' : '0.73');
            await f.press('Enter');
            await f.blur();
            ok((await settings(T)) !== was, `${t} / ${name} number did nothing`);
            n++;
          }
          const sw = await row().locator('input[type=checkbox]').count();
          if (sw) {
            const was = await settings(T);
            await row().locator('.sw').click();
            const now = await settings(T);
            ok(now !== was, `${t} / ${name} switch did nothing`);
            if (/^(Always sprint|Press once)/.test(name)) await row().locator('.sw').click();
            n++;
            list.push(name);
          }
        }
        if (t === 'Crosshair') {
          for (const b of await T.p.locator('.swatches button').all()) await b.click();
          same(await T.get('t.s.cross.color'), '#4ad8ff', 'last swatch');
          n++;
        }
      }
      ok(n >= 90, `only ${n} controls were exercised`);
      await T.wait(1500);
      same(JSON.parse(await saved(T)), JSON.parse(await settings(T)), 'what is saved is what is set');
      const before = await settings(T);
      await T.p.reload();
      await T.until('t?.H');
      same(JSON.parse(await settings(T)), JSON.parse(before), 'settings after a reload');
      const wanted = [
        'Quality',
        'Resolution',
        'Render scale',
        'Protect the frame rate',
        'Frame-rate limit',
        'Low-latency canvas',
        'Field of view',
        'Textures',
        'Texture filtering',
        'Surfaces',
        'Shadows',
        'Ambient occlusion',
        'Edge smoothing',
        'Effects',
        'View distance',
        'Finishing',
        'Master',
        'Weapons',
        'Footsteps',
        'Environment',
        'Music',
        'Interface',
      ];
      for (const w of wanted) ok(list.includes(w), `setting "${w}" is missing`);
    },
  ],

  [
    'graphics surfaces',
    'textures, filtering, surface detail, skyline, render scale and view angle all change the picture',
    async (x) => {
      await looks(x, { tex: [256, 1024], aniso: [1, 16], detail: [0, 1, 2], view: [0, 1, 2], scale: [0.5, 1], fov: [80, 110] });
    },
  ],
  [
    'graphics image',
    'shadows, occlusion, smoothing and finishing all change the picture; quick switching never breaks a frame',
    async (x) => {
      const T = await looks(x, { shadows: [0, 1, 2], ao: [0, 1, 2], aa: [0, 1, 2, 4] });
      await T.p.evaluate(async () => {
        const t = (globalThis as any).titan,
          P: Record<string, object> = {
            low: { tex: 256, aa: 0, ao: 0, post: 0, detail: 0, shadows: 0, view: 0 },
            ultra: { tex: 512, aa: 4, ao: 2, post: 2, detail: 2, shadows: 2, view: 2 },
          };
        for (let i = 0; i < 6; i++) {
          Object.assign(t.s.gfx, i % 2 ? P.low : P.ultra);
          void t.e.apply(t.s.gfx);
          await new Promise((r) => setTimeout(r, i * 40));
        }
      });
      await T.wait(2500);
      ok(!(await T.get('t.screens.trouble')), 'no error dialog');
    },
  ],

  [
    'graphics finish',
    'color grading and glow, in front of the Heart',
    async (x) => {
      await looks(x, { post: [0, 1, 2] }, [22, -2]);
    },
  ],

  [
    'damaged settings',
    'broken or hostile saved data falls back to defaults',
    async (x) => {
      for (const bad of [
        '{"v":1,"gfx":{"scale":"NaN","tex":99999,"aa":-4,"fov":1e9},"ctl":{"sens":-5,"binds":{"fwd":"KeyW","jump":[1,2]}},"volume":{"master":44},"cross":{"color":"javascript:1"},"agent":77,"level":-3}',
        'not json',
        '[]',
        'null',
      ]) {
        const T = await x.tab({
          settings: null,
          init: `localStorage.setItem('titan.settings', ${JSON.stringify(bad)}); localStorage.setItem('titan.profile', ${JSON.stringify(bad)})` as unknown as () => void,
        });
        const s = await T.get<any>('JSON.parse(JSON.stringify(t.s))');
        ok(
          s.gfx.fov <= 120 &&
            s.gfx.fov >= 70 &&
            [256, 512, 1024].includes(s.gfx.tex) &&
            s.volume.master <= 1 &&
            s.agent <= 2 &&
            s.level >= 0 &&
            s.ctl.sens > 0 &&
            /^#/.test(s.cross.color) &&
            Array.isArray(s.ctl.binds.jump) &&
            typeof s.ctl.binds.jump[0] === 'string',
          `unsafe settings survived: ${bad.slice(0, 40)}`,
        );
        await T.close();
      }
    },
  ],

  [
    'keys',
    'rebinding, conflicts, clearing, cancelling, and the new keys in a match',
    async (x) => {
      const T = await x.tab({ hooks: true }),
        bind = async (label: string, code: string | null, i = 0) => {
          await T.p.click(`.bind:has(span:text-is("${label}")) .key >> nth=${i}`);
          await T.wait(60);
          if (code === 'wheel') {
            await T.p.mouse.wheel(0, -120);
          } else if (code === 'middle') await T.p.mouse.click(5, 5, { button: 'middle' });
          else if (code) await T.p.keyboard.press(code);
          await T.wait(60);
        },
        b = (a: string) => T.get<string[]>(`t.s.ctl.binds.${a}`);
      await page(T, 'Settings');
      await tabTo(T, 'Controls');
      await bind('Jump', 'KeyZ');
      same(await b('jump'), ['KeyZ'], 'jump on Z');
      same(await b('call'), [''], 'callouts gave Z up');
      await bind('Jump', 'wheel', 1);
      same(await b('jump'), ['KeyZ', 'WheelUp'], 'jump on the wheel too');
      same(await b('prev'), [''], 'previous weapon gave the wheel up');
      await bind('Inspect weapon', 'middle');
      same(await b('inspect'), ['Mouse1'], 'inspect on the middle button');
      await bind('Reload', 'Escape');
      same(await b('reload'), ['KeyR'], 'Esc cancels');
      await bind('Buy menu', 'Delete');
      same(await b('buy'), [''], 'Delete clears');
      same(await T.get('t.menu.page'), 'Settings', 'still on the settings page');
      await T.solo('range');
      await T.wait(500);
      await T.until('q.me.m.grounded || q.me.m.ground || true');
      const y0 = await T.get<number>('q.me.m.y');
      await T.p.keyboard.press('Space', { delay: 80 });
      await T.wait(260);
      near(await T.get<number>('q.me.m.y'), y0, 0.05, 'Space no longer jumps');
      await T.p.keyboard.down('KeyZ');
      await T.until(`q.me.m.y > ${y0 + 0.35}`, 4000);
      await T.p.keyboard.up('KeyZ');
      await T.until(`Math.abs(q.me.m.y - ${y0}) < 0.05`);
      await T.p.mouse.wheel(0, -120);
      await T.until(`q.me.m.y > ${y0 + 0.2}`, 4000);
      await T.p.evaluate(() => document.exitPointerLock());
      await T.until('t.screens.paused');
      await T.btn('Settings');
      await tabTo(T, 'Controls');
      await T.btn('Reset all keys');
      same(await b('jump'), ['Space'], 'reset');
      same(await b('call'), ['KeyZ'], 'reset gives callouts Z back');
    },
  ],

  [
    'aim',
    'the mouse turns the view by the documented amount, and the shot goes where the crosshair is',
    async (x) => {
      const T = await x.tab({ hooks: true, settings: quick({ ctl: { sens: 1 } }) });
      await T.solo('range');
      await T.wait(600);
      await T.look(0);
      const send = (dx: number, dy: number) =>
        T.p.evaluate(
          ([a, c]: [number, number]) => window.dispatchEvent(new MouseEvent('mousemove', { movementX: a, movementY: c })),
          [dx, dy],
        );
      await send(100, 0);
      near(await T.get<number>('t.ctl.yaw * 180 / Math.PI'), -7, 0.001, '100 counts at sensitivity 1 are 7 degrees');
      await send(0, 50);
      near(await T.get<number>('t.ctl.pitch * 180 / Math.PI'), -3.5, 0.001, 'down is down');
      for (let i = 0; i < 30; i++) await send(0, -600);
      ok((await T.get<number>('t.ctl.pitch')) < Math.PI / 2, 'cannot look past straight up');
      // aim down sights takes the multiplier; the sniper is scoped
      await T.look(0, 0);
      await T.p.mouse.down({ button: 'right' });
      await T.until('q.me.c.ads > 0.95');
      const z = await T.get<number>('t.ctl.zoom');
      ok(z < 1 && z > 0.3, `aiming slows the mouse (${z})`);
      await T.p.mouse.up({ button: 'right' });
      await T.until('q.me.c.ads < 0.05');
      near(await T.get<number>('t.ctl.zoom'), 1, 0.01, 'and lets go again');
      // hit a still target exactly on the line of sight
      const d = await T.sim<any>(
        'const q = M.players.find((p) => p.dummy && Math.hypot(p.m.x-P.m.x, p.m.z-P.m.z) < 16 && !p.dummy.move) ?? M.players.find((p) => p.dummy); return { id: q.id, x: q.m.x, y: q.m.y, z: q.m.z, hp: q.hp }',
      );
      await T.sim(
        `const q=M.players.find(p=>p.id===${d.id}); P.m.x=q.m.x; P.m.z=q.m.z+9; P.m.y=q.m.y+0.02; P.m.vx=P.m.vz=0; return 1`,
      );
      await T.wait(400);
      await T.look(0, -0.06);
      await T.wait(300);
      const h0 = await T.get<number>('t.game.accuracy.hits');
      for (let i = 0; i < 3; i++) {
        await mouse(T, 'left', 90);
        await T.wait(450);
      }
      ok((await T.get<number>('t.game.accuracy.hits')) > h0, 'a standing shot at a target straight ahead hits');
    },
  ],

  [
    'shop',
    'buying, limits, refunds, the recommended set and closing time',
    async (x) => {
      const T = await x.tab({ hooks: true });
      await T.solo('ignition');
      await T.until("t.panels.open === 'buy' || t.panels.open === ''");
      if (await T.get("t.panels.open === ''")) await T.key('KeyB');
      await T.until("t.panels.open === 'buy'");
      const m = () => T.get<number>('q.me.money');
      await T.until('q.me.money === 900');
      await T.key('Digit8');
      await T.until('q.me.plate === 25 && q.me.money === 500');
      await T.key('Digit8');
      await T.wait(300);
      same(await m(), 500, 'the same plate cannot be bought twice');
      await T.key('Digit7');
      await T.wait(300);
      same(await m(), 500, 'cannot buy what you cannot pay for');
      same(await T.get('q.me.c.prim'), 0, 'and get nothing');
      await T.p.evaluate(() => {
        const t = (globalThis as any).titan;
        t.ses.tell({ t: 'buy', id: 'awl' });
        t.ses.tell({ t: 'buy', id: 'nonsense' });
        t.ses.tell({ t: 'sell', id: 'awl' });
      });
      await T.wait(300);
      same([await m(), await T.get('q.me.c.prim')], [500, 0], 'asking the server directly changes nothing');
      await T.p.dispatchEvent('button.item[data-id=plate1]', 'contextmenu');
      await T.until('q.me.money === 900 && q.me.plate === 0');
      await T.sim('P.money = 9000; return 1');
      await T.until('q.me.money === 9000');
      await T.key('KeyR');
      await T.until('q.me.c.prim === 5 && q.me.plate === 50');
      ok((await m()) < 5400, 'recommended buys a rifle, heavy plate and abilities');
      await T.key('Digit6');
      await T.until('q.me.c.prim === 6');
      const c = await m();
      await T.p.dispatchEvent('button.item[data-id=ingot]', 'contextmenu');
      await T.until(`q.me.money === ${c + 3000}`);
      await T.shot(`${x.shots}/shop.png`);
      await T.sim('M.clock = 0.05; return 1');
      await T.until("q.phase === 'live'");
      await T.until("t.panels.open === ''");
      const e = await m();
      await T.key('KeyB');
      await T.wait(250);
      same(await T.get('t.panels.open'), '', 'the shop is closed during the round');
      await T.p.evaluate(() => (globalThis as any).titan.ses.tell({ t: 'buy', id: 'rivet' }));
      await T.wait(200);
      same(await m(), e, 'even when asked directly');
    },
  ],

  [
    'round',
    'kill, scoreboard, pause, next round, gate choice, callouts',
    async (x) => {
      const T = await live(x, 'ignition', { size: 3 });
      await T.p.keyboard.down('Tab');
      await T.wait(300);
      const t = (await T.p.textContent('.panel.scores'))!;
      ok(t.includes('Tester'), 'scoreboard lists you');
      same(await T.p.locator('.panel.scores tr:has(td)').count(), 6, 'and all six players');
      await T.p.keyboard.up('Tab');
      await T.wait(150);
      ok(!(await T.p.locator('.panel.scores').isVisible()), 'and closes');
      // pause really stops time
      await T.p.evaluate(() => document.exitPointerLock());
      await T.until('t.screens.paused');
      const a = await T.sim<number>('return M.tick');
      await T.wait(900);
      same(await T.sim('return M.tick'), a, 'paused');
      ok(!(await T.p.locator('.hud').isVisible()), 'the HUD is hidden while paused');
      const c0 = await T.get<number>('q.corrections');
      await T.btn('Back to the match');
      await T.until('!t.screens.paused');
      await T.wait(700);
      ok((await T.sim<number>('return M.tick')) > a + 10, 'running again');
      ok((await T.get<number>('q.corrections')) - c0 <= 1, 'without a jump');
      // callouts reach the team
      await T.key('KeyZ');
      await T.until("t.panels.open === 'call'");
      await T.key('Digit2');
      await T.until("t.panels.open === ''");
      await T.until("document.querySelector('.comms').textContent.includes('You')");
      // we lose the round, so we choose the gate
      await T.sim(
        'const f=M.players.find(q=>q.team!==P.team); for (const q of M.players) if (q.team===P.team) M.damage(q, f, 400, 5, 1, false, q.m.x, q.m.y+1, q.m.z); return 1',
      );
      await T.until("q.phase === 'end'");
      same(await T.get('q.head.score[1-q.team]'), 1, 'the other side scores');
      await T.sim('M.clock = 0.05; return 1');
      await T.until("q.phase === 'buy' && t.panels.open === 'gate'");
      await T.shot(`${x.shots}/gate.png`);
      await T.key('Digit2');
      await T.until('q.head.gate === 1');
      ok(await T.sim('return M.gate === 1'), 'the server sealed gate 2');
      await T.until("t.panels.open === 'buy'");
      same(await T.get('q.me.money'), await T.sim('return P.money'), 'money agrees');
      ok((await T.get<number>('q.me.money')) >= 1900, 'losers get the loss bonus');
    },
  ],

  [
    'igniter',
    'plant, partial defuse, detonation',
    async (x) => {
      const T = await live(x, 'ignition', { size: 1 });
      await T.sim('M.attack=P.team; M.bomb.state=1; M.bomb.pid=P.id; return 1');
      await T.put(-24, 1.02, -4.5, 0.4, -0.1);
      await T.wait(300);
      await T.p.keyboard.down('KeyE');
      await T.wait(700);
      await T.p.keyboard.up('KeyE');
      await T.wait(300);
      same(await T.get('q.phase'), 'live', 'letting go early does not plant');
      await T.p.keyboard.down('KeyE');
      await T.until("q.phase === 'planted'");
      await T.p.keyboard.up('KeyE');
      await T.shot(`${x.shots}/planted.png`);
      await T.sim('M.attack = 1 - P.team; return 1');
      await T.wait(300);
      await T.p.keyboard.down('KeyE');
      await T.until('q.me.use > 0');
      await T.sim('return 1');
      for (let i = 0; i < 60 && (await T.sim<number>('return M.bomb.prog')) < 3.4; i++) await T.wait(100);
      await T.p.keyboard.up('KeyE');
      await T.wait(300);
      const p = await T.sim<number>('return M.bomb.prog');
      ok(p >= 3.2 && p < 6.4, `half a defuse is kept (${p})`);
      await T.sim('M.attack = P.team; M.clock = 0.3; M.bomb.t = 0.3; return 1');
      await T.put(-14, 0.1, 6, 0.75, 0.05);
      await T.until("q.phase === 'end'");
      same(await T.get('q.head.score[q.team]'), 1, 'detonation wins the round');
    },
  ],

  [
    'defuse',
    'a full defuse wins the round for the defenders',
    async (x) => {
      const T = await live(x, 'ignition', { size: 1 });
      await T.sim('M.attack=P.team; M.bomb.state=1; M.bomb.pid=P.id; return 1');
      await T.put(-24, 1.02, -4.5, 0.4, -0.1);
      await T.p.keyboard.down('KeyE');
      await T.until("q.phase === 'planted'");
      await T.p.keyboard.up('KeyE');
      await T.sim('M.attack = 1 - P.team; return 1');
      await T.wait(400);
      await T.p.keyboard.down('KeyE');
      await T.until("q.phase === 'end'", 30000);
      await T.p.keyboard.up('KeyE');
      same(await T.sim('return [M.score[P.team], P.st.def ?? P.st.defuses ?? 1]').then((r: any) => r[0]), 1, 'defenders score');
    },
  ],

  [
    'results',
    'match end, XP, play again, profile',
    async (x) => {
      const T = await live(x, 'ignition', { size: 3 });
      await T.sim('M.score[P.team]=6; M.score[1-P.team]=4; M.round=11; P.st.k=14; P.st.d=9; P.st.hs=5; P.st.dmg=2210; return 1');
      await T.sim(
        'for (const q of M.players) if (q.team!==P.team) M.damage(q, P, 400, 5, 0, false, q.m.x, q.m.y+1.6, q.m.z); return 1',
      );
      await T.until("q.phase === 'end'");
      await T.sim('M.clock = Math.min(M.clock, 0.05); return 1');
      await T.until('t.screens.showing');
      await T.wait(900);
      await T.shot(`${x.shots}/results.png`);
      ok((await T.p.textContent('.results'))!.includes('Victory'), 'victory');
      ok((await T.p.textContent('.results'))!.includes('7 to 4'), 'final score');
      const xp = await T.get<any>(
        '({ m: t.profile.d.t.matches, w: t.profile.d.t.wins, k: t.profile.d.t.kills, h: t.profile.d.history.length })',
      );
      same([xp.m, xp.w, xp.h], [1, 1, 1], 'recorded once');
      await T.btn('Play again');
      await T.until('q?.inMatch && q.head && q.head.round === 1 && !t.screens.showing', 40000);
      same(await T.get('q.head.score'), [0, 0], 'a fresh match');
      await T.p.evaluate(() => document.exitPointerLock());
      await T.until('t.screens.paused');
      await T.btn('Leave the match');
      await T.until('!t.ses');
      await page(T, 'Profile');
      ok((await T.p.textContent('.hist'))!.includes('7–4'), 'history shows it');
    },
  ],

  [
    'deathmatch',
    'dying, coming back, changing weapon, the last kill',
    async (x) => {
      const T = await x.tab({ hooks: true });
      await T.solo('tdm', { size: 4 });
      await T.wait(900);
      if (!(await T.get('q.me.alive'))) await T.until('q.me.alive');
      await T.sim(
        'for (const b of M.players) if (b.brain) b.brain = { think: () => ({ buttons: 0, yaw: b.yaw, pitch: 0, slot: 0 }) }; return 1',
      );
      await T.key('KeyB');
      await T.until("t.panels.open === 'buy'");
      await T.key('Digit6');
      await T.key('KeyB');
      await T.until("t.panels.open === ''");
      await T.until('q.me.c.prim === 6 || true');
      await T.sim(
        'P.prot = 0; P.protect = 0; for (let i=0;i<4 && P.alive;i++) M.damage(P, M.players.find(q=>q.team!==P.team), 300, 5, 1, false, P.m.x, P.m.y+1, P.m.z); return P.alive',
      );
      if (await T.sim('return P.alive')) {
        await T.wait(1800);
        await T.sim('M.damage(P, M.players.find(q=>q.team!==P.team), 300, 5, 1, false, P.m.x, P.m.y+1, P.m.z); return P.alive');
      }
      await T.until('!q.me.alive');
      await T.wait(500);
      await T.shot(`${x.shots}/dead.png`);
      await T.until('q.me.alive');
      same(await T.get('[q.me.hp, q.me.c.prim]'), [100, 6], 'back with the chosen weapon');
      await T.sim(
        'M.score[P.team]=74; const v=M.players.find(q=>q.team!==P.team&&q.alive); v.protect=0; for (let i=0;i<3&&v.alive;i++) M.damage(v, P, 300, 5, 1, false, v.m.x, v.m.y+1, v.m.z); return 1',
      );
      await T.until('t.screens.showing', 40000);
      ok((await T.p.textContent('.results'))!.includes('75 to'), 'first to 75');
    },
  ],

  [
    'range',
    'practice: loadout, target plates, accuracy counter, leaving',
    async (x) => {
      const T = await x.tab({ hooks: true });
      await T.solo('range');
      same(await T.get('q.mapId'), 'range', 'map');
      await T.key('KeyB');
      await T.until("t.panels.open === 'buy'");
      for (const [k, w] of [
        ['Digit3', 3],
        ['Digit4', 4],
        ['Digit5', 5],
        ['Digit6', 6],
        ['Digit7', 7],
      ] as const) {
        await T.key(k);
        await T.until(`q.me.c.prim === ${w}`);
      }
      await T.p.evaluate(() => {
        const b = [...document.querySelectorAll('.panel.buy button')].find((e) =>
          e.textContent!.includes('Targets with 50'),
        ) as HTMLElement;
        b.click();
      });
      await T.wait(400);
      ok(await T.sim('return M.players.filter(p=>p.dummy).every(p=>p.plate===50 || !p.alive)'), 'targets wear plate');
      await T.key('Digit5');
      await T.key('KeyB');
      await T.until("t.panels.open === ''");
      await T.until('q.me.c.equip <= 0 || q.me.c.slot === 1');
      await T.wait(900);
      await mouse(T, 'left', 700);
      await T.until('t.game.accuracy.shots >= 4');
      const ammo = await T.get<number>('q.me.c.a1');
      ok(ammo < 30, 'ammo goes down');
      await T.key('KeyR');
      await T.until('q.me.c.a1 === 30', 9000);
      await T.p.evaluate(() => document.exitPointerLock());
      await T.until('t.screens.paused');
      await T.btn('Leave the match');
      await T.until('!t.ses && t.menu.root.hidden === false');
    },
  ],

  [
    'hints',
    'a new player is told what to press, once',
    async (x) => {
      const T = await live(x, 'ignition', { size: 1 }),
        says = (t: string) => `document.querySelector('.hint.on')?.textContent.includes(${JSON.stringify(t)})`;
      await T.sim('M.attack=P.team; M.bomb.state=0; M.bomb.pid=-1; return 1'); // no Igniter yet, so the basics come first
      await T.until(says('to move'));
      await T.shot(`${x.shots}/hint.png`);
      await T.p.keyboard.down('ShiftLeft');
      await T.p.keyboard.down('KeyW');
      await T.until(`!(${says('to move')})`, 9000);
      await T.p.keyboard.up('KeyW');
      await T.p.keyboard.up('ShiftLeft');
      await T.sim('M.bomb.state=1; M.bomb.pid=P.id; return 1');
      await T.until(says('carry the Igniter'));
      const seen = () => T.p.evaluate(() => JSON.parse(localStorage.getItem('titan.coach') ?? '[]') as string[]);
      ok((await seen()).includes('move'), 'remembered');
      await T.p.reload();
      await T.until('t?.H');
      await T.solo('ignition', { size: 1 });
      await T.calm();
      await T.sim('M.bomb.state=0; M.bomb.pid=-1; return 1');
      await T.wait(1500);
      same(await T.get<boolean>(`!!(${says('to move')})`), false, 'not repeated after coming back');
    },
  ],
  [
    'sound',
    'the mix never clips, and every volume slider silences its own sounds',
    async (x) => {
      const full = { master: 1, music: 1, weapons: 1, environment: 1, footsteps: 1, voice: 1, interface: 1 },
        T = await x.tab({ hooks: true, settings: quick({ volume: full }) });
      await T.solo('ignition', { size: 1 });
      await T.calm();
      await T.p.evaluate(() => (globalThis as any).titan.mix.loop('music', 'm_menu', 'music', 1)); // what a late menu frame does
      await T.until("!t.mix.loops.has('music')", 5000); // the match switches it off again
      // Listens to every sample that leaves the mixer.
      await T.p.evaluate(async () => {
        const m = (globalThis as any).titan.mix,
          code = `registerProcessor('tap', class extends AudioWorkletProcessor { constructor(){ super(); this.z(); this.port.onmessage=()=>{ this.port.postMessage([this.pk, Math.sqrt(this.sum/Math.max(1,this.n)), this.over, this.n]); this.z(); }; } z(){ this.pk=this.sum=this.n=this.over=0; } process(i){ for (const c of i[0]) for (const v of c) { const a=Math.abs(v); if (a>this.pk) this.pk=a; if (a>=1) this.over++; this.sum+=v*v; this.n++; } return true; } })`;
        await m.ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })));
        const tap = new AudioWorkletNode(m.ctx, 'tap', { numberOfOutputs: 0 });
        m.ceiling.connect(tap);
        (globalThis as any).level = () =>
          new Promise((r) => {
            tap.port.onmessage = (e: any) => r(e.data);
            tap.port.postMessage(0);
          });
      });
      const level = async (ms: number) => {
        await T.p.evaluate(() => (globalThis as any).level());
        await T.wait(ms);
        const [pk, rms, over, n] = (await T.p.evaluate(() => (globalThis as any).level())) as number[];
        ok(n! > ms * 40, 'the sound card is running');
        const db = (v: number) => 20 * Math.log10(Math.max(v, 1e-7));
        return { peak: db(pk!), rms: db(rms!), over: over! };
      };
      const volume = async (o: Partial<typeof full>) => {
        await T.p.evaluate(
          (v: object) => {
            const t = (globalThis as any).titan;
            Object.assign(t.s.volume, v);
            t.game.settings(t.s);
          },
          { ...full, ...o },
        );
        await T.wait(250);
      };
      const fire = (secs: number, others: number) =>
        T.p.evaluate(
          ([s, n]: [number, number]) => {
            const m = (globalThis as any).titan.mix,
              end = performance.now() + s * 1000,
              h = setInterval(() => {
                if (performance.now() > end) return clearInterval(h);
                m.shotOwn('temper', 'M');
                for (let g = 0; g < n; g++) {
                  const a = (g / n) * 6.283;
                  m.shotAt(
                    ['temper', 'sinter', 'ingot', 'slag'][g % 4],
                    m.x + Math.cos(a) * 7,
                    m.y,
                    m.z + Math.sin(a) * 7,
                    120,
                    ['M', 'S', 'L', 'L'][g % 4],
                  );
                }
              }, 95);
          },
          [secs, others] as [number, number],
        );
      for (let i = 0; i < 20 && (await level(500)).rms > -28; i++); // the sounds of the round starting die away
      const calm = await level(1200);
      ok(calm.rms > -45 && calm.rms < -26, `the yard hums at ${calm.rms.toFixed(0)} dB`);
      await fire(1.2, 0);
      const own = await level(1100);
      ok(own.rms > calm.rms + 8, `your rifle stands out: ${own.rms.toFixed(0)} over ${calm.rms.toFixed(0)} dB`);
      ok(own.peak < 0 && own.over === 0, `your rifle peaks at ${own.peak.toFixed(1)} dB`);
      await T.wait(500);
      await fire(1.2, 9);
      const war = await level(1100);
      ok(war.over === 0, `ten guns at once clip ${war.over} samples (peak ${war.peak.toFixed(1)} dB)`);
      await T.wait(1800);
      await volume({ weapons: 0 });
      await fire(0.8, 3);
      const muted = await level(700);
      ok(muted.rms < calm.rms + 3, `weapons off: ${muted.rms.toFixed(0)} dB`);
      await volume({ environment: 0, music: 0 });
      await T.wait(1500);
      const still = await level(700);
      ok(still.rms < calm.rms - 15, `environment and music off: ${still.rms.toFixed(0)} dB`);
      await volume({ master: 0 });
      await fire(0.8, 3);
      await T.wait(400);
      const none = await level(500);
      ok(none.peak < -80, `master off: ${none.peak.toFixed(0)} dB`);
    },
  ],
  [
    'hit shapes',
    'what you see is what you can hit',
    async () => {
      for (const f of await measure({ agents: [1], stances: ['standing', 'crouched', 'running', 'jumping', 'sliding'] })) {
        const at = `${f.agent} ${f.stance} ${f.view}`;
        ok(f.miss < 0.14, `${at}: ${(f.miss * 100).toFixed(0)}% of the body cannot be hit`);
        ok(f.ghost < 0.19, `${at}: ${(f.ghost * 100).toFixed(0)}% of the hit volume is empty air`);
        ok(
          f.headMiss < 0.22 && f.headGhost < 0.18,
          `${at}: head ${(f.headMiss * 100).toFixed(0)}% / ${(f.headGhost * 100).toFixed(0)}%`,
        );
      }
    },
  ],
  [
    'abilities',
    'all six abilities do what they say',
    async (x) => {
      const T = await live(x, 'ignition', { size: 2 });
      const agent = (i: number) => T.sim(`P.agent=${i}; P.k.c1=2; P.k.c2=2; P.k.cast=0; return 1`),
        ents = () => T.sim<string[]>('return [...M.ents.values?.() ?? M.ents].map(e => String(e.kind))');
      await T.put(0, 0.05, 30, 0);
      await agent(0);
      await T.wait(200);
      await T.p.keyboard.down('KeyW');
      await T.wait(300);
      const z0 = await T.sim<number>('return P.m.z');
      await T.key('KeyQ', 60);
      await T.wait(500);
      await T.p.keyboard.up('KeyW');
      ok(z0 - (await T.sim<number>('return P.m.z')) > 3.2, 'Kickstart bursts forward');
      same(await T.sim('return P.k.c1'), 1, 'and is used up');
      await T.put(0, 0.05, 30, 0, 0.1);
      await T.key('KeyF', 90);
      let seen = false;
      for (let i = 0; i < 40 && !seen; i++) {
        seen = (await ents()).length > 0;
        await T.wait(40);
      }
      ok(seen, 'Flare is thrown');
      await T.wait(1600);
      await agent(1);
      await T.wait(200);
      await T.key('KeyQ', 90);
      await T.wait(1200);
      ok((await ents()).length > 0, 'Sounding dart sticks');
      await T.key('KeyF', 90);
      await T.wait(900);
      ok((await ents()).length > 1, 'Mimic runs');
      await T.sim('M.ents.clear?.(); if (Array.isArray(M.ents)) M.ents.length = 0; return 1');
      await agent(2);
      await T.wait(200);
      await T.look(0, 0.1);
      await T.key('KeyQ', 90);
      await T.wait(2200);
      ok((await T.get<number>('t.e.U.uSmokeN.value')) > 0, 'Shroud smoke is drawn');
      await T.put(0, 0.05, 30, Math.PI, -0.05);
      await T.key('KeyF', 90);
      await T.wait(1200);
      ok((await ents()).length > 1, 'Bulkhead stands');
      await T.shot(`${x.shots}/abilities.png`);
    },
  ],

  [
    'online',
    'two browsers on the real server: lobby, match, lost connection, quick play',
    async (x) => {
      const S = await gameServer('dist'),
        at = (u: string, name: string, agent: number) => x.tab({ w: 800, h: 450, settings: quick({ name, agent }) }, u);
      const [A, B] = await Promise.all([at(S.url + '?lag=60', 'Ada', 0), at(S.url, 'Bram', 2)]);
      await Promise.all([A, B].map((q) => q.until("t.H.net.state === 'up'")));
      await A.p.click('button.head:has-text("Private match")');
      await A.btn('Open a lobby');
      await A.until('t.H.lobby?.code');
      const code = await A.get<string>('t.H.lobby.code');
      same(code.length, 5, 'code');
      await B.p.click('button.head:has-text("Private match")');
      await B.p.fill('input.code', code.toLowerCase());
      await B.p.click('button.btn:has-text("Join")');
      await B.until('t.H.lobby?.members?.length === 2');
      await A.until('t.H.lobby.members.length === 2');
      ok(!(await B.p.locator('button:has-text("Start the match")').count()), 'only the host can start');
      await B.p.evaluate(() => (globalThis as any).titan.ses.tell({ t: 'start' }));
      await nap(300);
      ok(!(await A.get('q.inMatch')), 'even when asked directly');
      await B.p
        .locator('button:has-text("Join this team"), .team button')
        .first()
        .click()
        .catch(() => {});
      await nap(300);
      await A.shot(`${x.shots}/lobby.png`);
      await A.btn('Start the match');
      await Promise.all([A, B].map((q) => q.until('q?.inMatch && q.head', 40000)));
      for (const q of [A, B])
        await q.p.evaluate(() => {
          const t = (globalThis as any).titan;
          t.panels.hide();
          t.panels.ready();
        });
      await A.until("q.phase === 'live'", 60000);
      await Promise.all([A, B].map((q) => q.p.keyboard.down('KeyW')));
      await nap(3500);
      await Promise.all([A, B].map((q) => q.p.keyboard.up('KeyW')));
      for (const q of [A, B]) {
        const r = await q.get<any>('({ c: q.corrections, n: q.checks })');
        ok(r.n > 40 && r.c / r.n < 0.05, `prediction agrees with the server (${r.c} corrections in ${r.n})`);
      }
      const pid = await B.get('q.pid');
      await B.p.evaluate(() => {
        const g = globalThis as any;
        g.__old = g.titan.ses;
        for (const w of g.__socks) w.close();
      });
      await B.p.waitForFunction(
        () => {
          const g = globalThis as any;
          return g.titan.ses && g.titan.ses !== g.__old && g.titan.ses.inMatch && g.titan.ses.head;
        },
        null,
        { timeout: 25000 },
      );
      same(await B.get('q.pid'), pid, 'back in the same seat');
      await B.p.evaluate(() => document.exitPointerLock());
      await B.until('t.screens.paused || !t.ctl.locked');
      if (!(await B.get('t.screens.paused'))) await B.p.evaluate(() => (globalThis as any).titan.ctl.onLock(false));
      await B.btn('Leave the match');
      await B.until("!t.ses && t.H.net.state === 'up'");
      await B.p.click('button.head:has-text("Team deathmatch")');
      await B.btn('Find people online');
      await B.until("q?.head && q.mode === 'tdm' && q.inMatch", 40000);
      await B.until('q.roster.length === 10');
      const h = (await (await fetch(S.url + 'health')).json()) as any;
      ok(h.ok !== false && h.players >= 2, 'health');
      for (const p of ['../package.json', '%2e%2e/server.js', '..%2fserver.js', 'assets/../../server.js']) {
        const r = await fetch(S.url + p);
        ok(r.status >= 400, `${p} must not be served`);
      }
      await S.close();
    },
  ],

  [
    'server stops',
    'the player is told, and lands in the menu',
    async (x) => {
      const S = await gameServer('dist'),
        T = await x.tab({}, S.url);
      await T.until("t.H.net.state === 'up'");
      await T.p.click('button.head:has-text("Team deathmatch")');
      await T.btn('Find people online');
      await T.until('q?.head && q.inMatch', 40000);
      await S.close();
      await T.p.waitForSelector('.problem:not([hidden])');
      ok((await T.p.textContent('.problem'))!.includes('Connection lost'), 'message');
      await T.shot(`${x.shots}/lost.png`);
      await T.btn('Give up');
      await T.until('!t.ses && !t.menu.root.hidden');
      await T.until("t.H.net.state === 'none'");
      ok(!(await T.p.locator('button:has-text("Find people online")').count()), 'online buttons go away');
      T.errs.splice(0, T.errs.length, ...T.errs.filter((e) => !e.includes('ERR_CONNECTION_REFUSED')));
    },
  ],

  [
    'no storage',
    'plays normally when the browser blocks storage',
    async (x) => {
      const T = await x.tab({
        settings: null,
        hooks: true,
        init: () => {
          Object.defineProperty(window, 'localStorage', {
            get() {
              throw new Error('blocked');
            },
          });
        },
      });
      await page(T, 'Settings');
      await tabTo(T, 'Game');
      await T.p.locator('.sw').first().click();
      await T.solo('range');
      await T.until('q.me.alive');
    },
  ],
  [
    'no worker',
    'explains itself when background workers are blocked',
    async (x) => {
      const T = await x.tab({
        init: () => {
          (window as any).Worker = class {
            constructor() {
              throw new Error('blocked by policy');
            }
          };
        },
      });
      await T.btn('Play with bots');
      await T.p.waitForSelector('.problem:not([hidden])');
      ok((await T.p.textContent('.problem'))!.includes('could not start'), 'message');
      await T.btn('Back');
      ok(!(await T.get('t.menu.root.hidden')), 'back in the menu');
    },
  ],
  [
    'no webgl',
    'explains itself without WebGL 2',
    async (x) => {
      const T = await x.tab({
        init: () => {
          const g = HTMLCanvasElement.prototype.getContext;
          (HTMLCanvasElement.prototype as any).getContext = function (k: string, ...a: unknown[]) {
            return k === 'webgl2' ? null : (g as any).call(this, k, ...a);
          };
        },
      });
      ok((await T.p.textContent('#boottext'))!.includes('WebGL 2'), 'message');
      ok(await T.p.isVisible('#boot'), 'is visible');
    },
  ],
  [
    'lost files',
    'a missing sound pack does not stop the game; a missing map says so',
    async (x) => {
      const T = await x.tab({ nowait: true, hooks: true });
      await T.p.route('**/pack.json', (r: any) => r.abort());
      await T.p.reload();
      await T.until('t?.H', 90000);
      await T.solo('range');
      await T.until('q.me.alive');
      T.errs.length = 0;
      await T.close();
      const U = await x.tab({ nowait: true });
      await U.p.route('**/cradle.json', (r: any) => r.fulfill({ status: 500, body: 'x' }));
      await U.p.reload();
      await U.p.waitForSelector('#boot.bad', { timeout: 60000 });
      await U.wait(2500);
      ok((await U.p.textContent('#boottext'))!.includes('could not'), 'message');
      U.errs.length = 0;
    },
  ],

  [
    'sizes',
    'no page is wider than the window, from phone to ultrawide',
    async (x) => {
      for (const [w, h] of [
        [360, 740],
        [700, 900],
        [1024, 768],
        [1920, 1080],
        [2560, 1080],
      ] as const) {
        const T = await x.tab({ w, h, settings: quick({ gfx: { scale: 0.5, height: 540 } }) });
        for (const n of ['Play', 'Agents', 'Armory', 'Profile', 'Settings']) {
          await page(T, n);
          const over = await T.p.evaluate(() => {
            const W = innerWidth + 1,
              out: string[] = [];
            if (document.documentElement.scrollWidth > W) out.push('page ' + document.documentElement.scrollWidth);
            const m = document.querySelector('.menu main')!;
            if (m.scrollWidth > m.clientWidth + 1) out.push('main ' + m.scrollWidth);
            return out;
          });
          same(over, [], `${n} at ${w} wide`);
        }
        await T.close();
      }
    },
  ],
  [
    'small window',
    'the shop shows its buttons in a small window, and fullscreen survives a pause',
    async (x) => {
      for (const [w, h] of [
        [1200, 610],
        [720, 560],
      ] as const) {
        const T = await x.tab({ w, h });
        await T.solo('ignition');
        await T.until("t.panels.open === 'buy' || t.panels.open === ''");
        if (await T.get("t.panels.open === ''")) await T.key('KeyB');
        await T.until("t.panels.open === 'buy'");
        await T.wait(300);
        const r = await T.p.evaluate(() => {
          const box = document.querySelector('.panel.buy')!,
            list = box.querySelector('.cols')!,
            seen = [...box.querySelectorAll('footer button, .money')].map((b) => {
              const q = b.getBoundingClientRect(),
                at = document.elementFromPoint(q.x + q.width / 2, q.y + q.height / 2);
              return q.bottom <= innerHeight && q.right <= innerWidth && box.contains(at) && !list.contains(at);
            });
          return { seen, rest: list.scrollHeight - list.clientHeight };
        });
        ok(r.seen.length === 4 && r.seen.every(Boolean), `sum and buttons in view at ${w} by ${h}: ${r.seen}`);
        if (w > 1180) ok(r.rest <= 1, `all goods fit at ${w} by ${h} (${r.rest} too many)`);
        await T.shot(`${x.shots}/shop-${w}.png`);
        await T.close();
      }
      const T = await x.tab();
      await T.p.click('.fillb');
      await T.until('document.fullscreenElement');
      await T.p.click('button.head:has-text("Proving hall")');
      await T.btn('Start practice');
      await T.until('q?.inMatch && q.head && !t.screens.busy', 40000);
      if (!(await T.get('t.ctl.locked'))) await T.p.click('.capture');
      await T.until('t.ctl.locked');
      await T.key('Escape');
      await T.until('t.screens.paused');
      ok(await T.get('document.fullscreenElement'), 'Esc pauses without leaving fullscreen where the browser allows it');
      await T.p.evaluate(() => document.exitFullscreen()); // elsewhere the browser ends it by itself
      await T.until('!document.fullscreenElement');
      await T.wait(1400); // browsers refuse the mouse right after Esc
      await T.btn('Back to the match');
      await T.until('t.ctl.locked && document.fullscreenElement && !t.screens.paused');
      await T.key('Escape');
      await T.until('t.screens.paused');
      await T.btn('Leave fullscreen');
      await T.until('!document.fullscreenElement');
      ok(await T.p.locator('button:text-is("Fullscreen")').isVisible(), 'the button now offers the opposite');
      await T.wait(1400);
      await T.btn('Back to the match');
      await T.until('t.ctl.locked');
      await T.wait(300);
      ok(!(await T.get('document.fullscreenElement')), 'and it stays off');
    },
  ],
  [
    'hud',
    'nothing on the HUD overlaps at common shapes',
    async (x) => {
      for (const [w, h, hud] of [
        [1024, 640, 1],
        [1280, 720, 1.4],
        [1720, 720, 1],
      ] as const) {
        const T = await x.tab({ w, h, hooks: true, settings: quick({ game: { hud } }) });
        await T.solo('ignition');
        await T.calm();
        await T.wait(400);
        const hit = await T.p.evaluate(() => {
          const q = ['.hud .map', '.hud .score', '.hud .feed', '.hud .bl', '.hud .bc', '.hud .br', '.hud .stat']
              .map((s) => [s, document.querySelector(s)?.getBoundingClientRect()] as const)
              .filter((e) => e[1] && e[1].width > 0 && e[1].height > 0),
            out: string[] = [];
          for (const [n, r] of q)
            if (r!.left < -1 || r!.top < -1 || r!.right > innerWidth + 1 || r!.bottom > innerHeight + 1)
              out.push(n + ' off screen');
          for (let i = 0; i < q.length; i++)
            for (let j = i + 1; j < q.length; j++) {
              const a = q[i]![1]!,
                b = q[j]![1]!;
              if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1)
                out.push(q[i]![0] + ' on ' + q[j]![0]);
            }
          return { out, n: q.length };
        });
        ok(hit.n >= 4, `only ${hit.n} HUD parts found`);
        same(hit.out, [], `at ${w}×${h}`);
        await T.shot(`${x.shots}/hud-${w}.png`);
        await T.close();
      }
    },
  ],

  [
    'benchmark',
    'the hardware test runs, reports and is remembered',
    async (x) => {
      const T = await x.tab();
      await page(T, 'Settings');
      await T.btn('Test this computer');
      await T.until('t.H.last', 90000);
      const r = await T.get<any>('t.H.last');
      ok(r.avg > 0 && r.low1 > 0 && r.low1 <= r.avg + 0.01 && r.frames > 5, 'numbers');
      await T.p.waitForSelector('text=Last test:');
      await T.p.reload();
      await T.until('t?.H.last');
      near(await T.get<number>('t.H.last.avg'), r.avg, 1e-6, 'remembered');
      same(await T.get('t.s.benched'), true, 'flag');
    },
  ],
];
export { files, has };
