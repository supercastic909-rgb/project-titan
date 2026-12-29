// Start-up and the flow between menu, match and results.
import { Engine } from './render/engine.ts';
import { ActorKit, loadModels } from './render/actors.ts';
import { guessPreset } from './render/quality.ts';
import { Mixer } from './audio/audio.ts';
import { Session } from './net/session.ts';
import { socketLink, workerLink, badLink } from './net/links.ts';
import { Controls } from './app/input.ts';
import { Game, type BenchResult } from './app/game.ts';
import { Profile } from './app/profile.ts';
import { loadSettings, saveSettings, store } from './app/settings.ts';
import { Hud } from './ui/hud.ts';
import { Menu, type MenuHost } from './ui/menu.ts';
import { preloadArt } from './ui/dom.ts';
import { Panels } from './ui/panels.ts';
import { Screens } from './ui/screens.ts';
import { full, refill } from './ui/settings.ts';
import { loadMap, type MapId } from '../shared/map/load.ts';
import type { RoomOpts, ToClient } from '../shared/net/protocol.ts';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T,
  canvas = $<HTMLCanvasElement>('gl'),
  app = $('app'),
  boot = $('boot'),
  bootBar = $('bootbar'),
  bootText = $('boottext');
const mobile = matchMedia('(pointer: coarse)').matches && !matchMedia('(any-pointer: fine)').matches,
  calm = matchMedia('(prefers-reduced-motion: reduce)').matches,
  query = new URLSearchParams(location.search);
let gaveUp = false;
const fail = (title: string, body: string) => {
  gaveUp = true;
  boot.hidden = false;
  boot.classList.add('bad');
  bootText.textContent = `${title} ${body}`;
  bootBar.parentElement!.hidden = true;
};

async function start() {
  // ---- Settings and devices ----
  const probe = document.createElement('canvas').getContext('webgl2');
  if (!probe) {
    fail('This game needs WebGL 2.', 'Update your browser, or turn on hardware acceleration in its settings, then reload.');
    return;
  }
  const di = probe.getExtension('WEBGL_debug_renderer_info'),
    gpuName = String(di ? probe.getParameter(di.UNMASKED_RENDERER_WEBGL) : probe.getParameter(probe.RENDERER));
  probe.getExtension('WEBGL_lose_context')?.loseContext();
  const { s, fresh } = loadSettings(guessPreset(gpuName, navigator.hardwareConcurrency || 4, mobile));
  if (fresh && calm) {
    s.game.shake = 0;
    s.game.bob = 0.2;
  }
  const profile = new Profile(),
    mix = new Mixer();
  mix.setVolumes(s.volume);
  mix.hrtf = s.hrtf;
  let e: Engine;
  try {
    e = new Engine(canvas, 'assets/', s.gfx);
  } catch (err) {
    fail('The graphics could not start.', String((err as Error).message));
    return;
  }
  const fit = () => {
    const w = innerWidth,
      q = innerHeight;
    canvas.style.width = w + 'px';
    canvas.style.height = q + 'px';
    e.sizeTo(w, q);
  };
  fit();
  addEventListener('resize', fit);
  document.addEventListener('fullscreenchange', () => setTimeout(fit, 60));
  const parts = { gfx: 0, snd: 0, map: 0 },
    show = (t: string) => {
      if (gaveUp) return;
      /* late files must not hide the reason */ bootBar.style.transform = `scaleX(${(parts.gfx * 0.5 + parts.snd * 0.25 + parts.map * 0.25).toFixed(3)})`;
      bootText.textContent = t;
    };
  e.loader.onProgress = (f, what) => {
    if (!booted) {
      parts.gfx = Math.max(parts.gfx, Math.min(0.98, f));
      show(/tex/.test(what) ? 'Loading surfaces' : /model/.test(what) ? 'Loading weapons and people' : 'Loading the drydock');
    } else screens.progress(f, 'Loading');
  };
  let booted = false;
  const sound = mix
    .load('assets/audio/pack.json', (f) => {
      parts.snd = f;
      if (!booted) show('Loading sounds');
    })
    .catch(() => {
      mix.ready = false;
    });
  const pictures = preloadArt(),
    cradle = loadMap('cradle', false);
  parts.map = 0.5;
  const [guns, bodies] = await Promise.all([
    loadModels(e, 'guns'),
    loadModels(e, 'bodies'),
    e.apply(s.gfx),
    e.loadMap('cradle', cradle.def),
  ]);
  parts.map = parts.gfx = 1;
  show('Loading sounds');
  await Promise.all([sound, pictures]);
  let mapOn: MapId = 'cradle';

  // ---- Objects ----
  const ctl = new Controls(canvas, s),
    hud = new Hud(s),
    screens = new Screens(),
    kit = new ActorKit(e);
  let rewarded = false,
    state: 'menu' | 'match' = 'menu',
    solo: RoomOpts | null = null,
    ses: Session | null = null,
    worker: Worker | null = null,
    lastBench = store.get<BenchResult>('bench'),
    wantLobby = false,
    retry = 0,
    quitting = false,
    overT = 0;
  const game = new Game({
      e,
      kit,
      guns,
      bodies,
      mix,
      s,
      ctl,
      hud,
      hooks: {
        menu: () => {},
        message: (m) => message(m),
        phase: (p) => {
          if (p === 0 || p === 1) screens.results({ on: false });
        },
        over: () => {
          overT = window.setTimeout(results, 2600);
        },
        lost: (why) => lost(why),
        started: () => {
          state = 'match';
          rewarded = false;
          void enter();
        },
      },
    }),
    panels = new Panels({ s, ctl, mix, game: () => game });
  game.finish = profile.finish.rgb;
  const live = () => {
    game.settings(s);
    hud.settings(s);
    panels.s = s;
    game.finish = profile.finish.rgb;
  };
  const applyGfx = async () => {
    try {
      await e.apply(s.gfx);
      fit();
      game.settings(s);
    } catch (err) {
      screens.notice(`Could not change graphics: ${(err as Error).message}`);
    }
  };
  const H: MenuHost = {
    s,
    ctl,
    mix,
    gpu: e.gpu.replace(/^ANGLE \((.*)\)$/, '$1').slice(0, 90),
    gfx: () => void applyGfx(),
    live,
    get test() {
      return state === 'menu' ? test : null;
    },
    get last() {
      return lastBench;
    },
    set last(v) {
      lastBench = v;
    },
    bench: (r) => {
      lastBench = r;
      store.set('bench', r);
      s.benched = true;
      saveSettings(s);
      menu.show('Settings', 'Video');
    },
    size: () => `${e.pw}×${e.ph}`,
    profile,
    net: { state: 'checking', players: 0 },
    solo: (o) => void playSolo(o),
    quick: (m) => online((q) => q.tell({ t: 'quick', mode: m })),
    host: (o) => {
      wantLobby = true;
      online((q) => q.tell({ t: 'create', opts: o }));
    },
    join: (code) => {
      wantLobby = true;
      online((q) => q.tell({ t: 'join', code }));
    },
    lobby: null,
    mobile,
    lobbyDo: (w, v) => {
      if (!ses) return;
      if (w === 'start') {
        void ctl.lock();
        ses.tell({ t: 'start' });
      } else if (w === 'leave') {
        toMenu();
      } else if (w === 'team') ses.tell({ t: 'team', team: v as number });
      else ses.tell({ t: 'opts', opts: v as Partial<RoomOpts> });
    },
    scene: (a, g) => {
      game.sceneAgent = a;
      game.sceneGun = g;
      const mine = H.lobby?.members.find((m) => m.you);
      if (mine && ses && mine.agent !== a && asked !== a) {
        asked = a;
        ses.tell({ t: 'agent', id: a });
      }
    },
  };
  let asked = -1;
  const menu = new Menu(H);
  app.append(menu.root, hud.root, panels.root, screens.root);
  const showMenu = (on: boolean) => {
    menu.root.hidden = !on;
    document.body.classList.toggle('inmatch', !on);
  };
  const test = async () => {
    showMenu(false);
    screens.notice('Testing for 16 seconds. Leave the mouse alone.', 15);
    const r = await game.benchmark();
    showMenu(true);
    return r;
  };

  // ---- Playing ----
  const connect = (link: ReturnType<typeof workerLink>, isOnline: boolean) => {
    const q = new Session(link);
    ses = q;
    game.attach(q, isOnline);
    q.hello(s.name, s.agent, isOnline ? (store.get<string>('seat') ?? undefined) : undefined);
    return q;
  };
  async function playSolo(o: RoomOpts) {
    if (screens.busy) return;
    mix.resume();
    void ctl.lock();
    solo = o;
    quitting = false;
    screens.loading(
      o.mode === 'range' ? 'Proving hall' : 'Cradle',
      o.mode === 'range' ? 'Practice' : o.mode === 'tdm' ? 'Team deathmatch' : 'Ignition',
    );
    screens.progress(0.2, 'Starting the match');
    try {
      worker?.terminate();
      worker = new Worker(new URL('worker.js', document.baseURI), { type: 'module' });
    } catch (err) {
      screens.loading(null);
      screens.problem(
        'The match could not start',
        `This browser blocked the background worker the bots run in. ${(err as Error).message}`,
        [
          'Back',
          () => {
            screens.problem(null);
            toMenu();
          },
        ],
      );
      return;
    }
    const q = connect(workerLink(worker), false);
    q.tell({ t: 'create', opts: o, solo: true });
  }
  const wsUrl = () => {
    const u = new URL('ws', document.baseURI);
    u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:';
    u.search = '';
    return u.href;
  };
  function online(then: (q: Session) => void) {
    if (screens.busy) return;
    mix.resume();
    void ctl.lock();
    solo = null;
    quitting = false;
    screens.loading('Online', 'Finding you a match');
    const bad = +(query.get('lag') ?? 0),
      raw = socketLink(wsUrl(), () => {}),
      q = connect(bad ? badLink(raw, { rtt: bad, jitter: bad * 0.2, loss: 0.01 }) : raw, true);
    then(q);
  }
  /** Connection dropped during a match: the server keeps the seat for two minutes. */
  function lost(why: string) {
    if (quitting) return;
    if (state === 'match' && game.online && retry < 8) {
      retry++;
      screens.problem('Connection lost', 'Your seat is held for two minutes. Trying to get back in…', [
        'Give up',
        () => {
          retry = 99;
          screens.problem(null);
          toMenu();
        },
      ]);
      setTimeout(
        () => {
          if (retry > 8 || quitting) return;
          const q = connect(
            socketLink(wsUrl(), () => {}),
            true,
          );
          setTimeout(() => {
            if (ses === q && q.welcomed && !q.inMatch) {
              screens.problem(null);
              toMenu();
              screens.notice('That match has ended.');
            }
          }, 2500);
        },
        Math.min(8000, 700 * 1.7 ** retry),
      );
      return;
    }
    screens.loading(null);
    toMenu();
    screens.problem(solo ? 'The match stopped' : 'Could not stay connected', why, ['OK', () => screens.problem(null)]);
  }
  function message(m: ToClient) {
    if (m.t === 'welcome' && game.online) store.set('seat', m.token);
    else if (m.t === 'error') {
      screens.loading(null);
      toMenu();
      screens.notice(m.why, 6);
    } else if (m.t === 'note') screens.notice(m.text);
    else if (m.t === 'lobby') {
      asked = -1;
      H.lobby = game.online && m.code && m.state === 'lobby' ? m : null;
      if (m.state === 'lobby' && game.online && wantLobby && !screens.showing) {
        state = 'menu';
        screens.loading(null);
        ctl.unlock();
        ctl.enabled = false;
        showMenu(true);
        menu.page === 'Play' ? menu.render() : menu.show('Play');
      }
    }
  }
  async function enter() {
    const q = ses!,
      back = screens.trouble;
    screens.problem(null);
    retry = 0;
    if (mapOn !== q.mapId) {
      screens.loading(q.mapId === 'range' ? 'Proving hall' : 'Cradle', '');
      await e.loadMap(q.mapId, q.def);
      mapOn = q.mapId;
    }
    game.fx.world = q.world;
    screens.loading(null);
    showMenu(false);
    screens.results({ on: false });
    ctl.enabled = true;
    game.paused = false;
    if (!ctl.captured && back) {
      quiet = true;
      await ctl.lock();
      quiet = false;
    } // after a dropped connection, straight back into the fight
    if (!ctl.captured) screens.capture(true);
  }
  function toMenu() {
    quitting = true;
    clearTimeout(overT);
    panels.end();
    game.leave();
    worker = null;
    ses = null;
    H.lobby = null;
    wantLobby = false;
    state = 'menu';
    ctl.enabled = false;
    ctl.unlock();
    screens.capture(false);
    screens.loading(null);
    screens.pause({ on: false });
    screens.results({ on: false });
    showMenu(true);
    menu.render();
    if (mapOn !== 'cradle')
      void e.loadMap('cradle', cradle.def).then(() => {
        mapOn = 'cradle';
        game.fx.world = cradle.world;
      });
    probeServer();
  }
  function results() {
    const q = ses;
    if (!q?.head || state !== 'match') return;
    const a = q.head.score[q.team]!,
      b = q.head.score[1 - q.team]!,
      t = game.tally;
    t.matches = 1;
    t.wins = a > b ? 1 : 0;
    const reward = rewarded
      ? null
      : profile.finishMatch(t, {
          mode: q.mode,
          won: a > b,
          draw: a === b,
          mine: a,
          theirs: b,
          agent: q.me.agent,
          online: game.online,
        });
    if (!reward) return;
    rewarded = true;
    panels.end();
    ctl.enabled = false;
    ctl.unlock();
    screens.capture(false);
    screens.pause({ on: false });
    const again = () => {
      void ctl.lock();
      screens.results({ on: false });
      if (solo) {
        screens.loading('Cradle', 'Another match');
        game.leave();
        void Promise.resolve().then(() => {
          screens.loading(null);
          void playSolo(solo!);
        });
      } else if (H.lobby || wantLobby) {
        toLobby();
      } else {
        ctl.enabled = true;
      }
    };
    screens.results({
      on: true,
      g: game,
      won: a > b,
      draw: a === b,
      reward,
      again: [solo ? 'Play again' : wantLobby ? 'Back to the lobby' : 'Stay for the next match', again],
      leave: toMenu,
      note: game.online && !wantLobby ? 'The next match starts by itself.' : '',
    });
  }
  const toLobby = () => {
    state = 'menu';
    panels.end();
    hud.end();
    ctl.unlock();
    showMenu(true);
    menu.show('Play');
  };

  // ---- Pause, mouse capture and keys ----
  const setPause = (on: boolean) => {
    if (state !== 'match' || screens.showing) return;
    const q = ses;
    if (!q) return;
    game.paused = on;
    if (!game.online && worker) {
      worker.postMessage(on ? 'pause' : 'resume');
      game.frozen = on;
      if (!on) q.resync();
    }
    if (on) {
      panels.end();
      screens.capture(false);
      screens.pause({
        on: true,
        g: game,
        H,
        resume: () => {
          void ctl.lock().then(refill);
          setPause(false);
        },
        leave: toMenu,
        restart: solo
          ? () => {
              const o = solo!;
              screens.pause({ on: false });
              game.leave();
              void ctl.lock().then(refill);
              void playSolo(o);
            }
          : null,
        agent: (i) => {
          s.agent = i;
          saveSettings(s);
          q.tell({ t: 'agent', id: i });
        },
      });
    } else screens.pause({ on: false });
  };
  document.addEventListener('fullscreenchange', () => {
    if (!document.fullscreenElement && state === 'menu') full.want = false; // left on purpose
  });
  let quiet = false;
  screens.onProblem = () => ctl.unlock(); // a dialog needs the mouse
  ctl.onLock = (on) => {
    if (on && (screens.trouble || (state !== 'match' && !screens.busy))) {
      ctl.unlock();
      return;
    } // the browser answered late: a menu or dialog is already up
    if (on) {
      screens.capture(false);
      if (screens.paused) setPause(false);
    } else if (state === 'match' && ctl.enabled && !quiet && !screens.busy && !screens.showing && !screens.trouble)
      setPause(true);
  };
  screens.onCapture = () => {
    mix.resume();
    void ctl.lock().then(refill);
    setTimeout(() => {
      if (!ctl.locked && state === 'match') {
        screens.capture(false);
        screens.notice('The browser did not give the mouse to the game. Click once more, or open the game in its own tab.', 6);
        screens.capture(true);
      }
    }, 900);
  };
  ctl.onEscape = () => {
    if (state !== 'match') {
      if (menu.page !== 'Play') menu.show('Play');
      return;
    }
    if (panels.open) {
      panels.hide();
      return;
    }
    if (ctl.locked) ctl.unlock();
  };
  ctl.onAction = (a, on) => {
    if (state !== 'match' || !ses?.inMatch) return;
    if (a === 'score') {
      panels.score(on);
      return;
    }
    if (!on || !ctl.locked) return;
    if (a === 'buy') panels.toggle('buy');
    else if (a === 'call') panels.toggle('call');
    else if (a === 'ready') panels.ready();
    else if (a === 'fire' && ses.watching) ses.tell({ t: 'watch', dir: 1 });
    else if (a === 'ads' && ses.watching) ses.tell({ t: 'watch', dir: -1 });
  };
  addEventListener('pointerdown', () => mix.resume(), { capture: true });
  addEventListener('keydown', () => mix.resume(), { capture: true });
  document.addEventListener('visibilitychange', () => {
    if (s.blurMute) mix.setVolumes(document.hidden ? { ...s.volume, master: 0 } : s.volume);
  });
  let hot: Element | null = null;
  app.addEventListener('pointerover', (ev) => {
    const b = (ev.target as Element).closest('button:not(:disabled)');
    if (b !== hot) {
      hot = b;
      if (b && !ctl.locked) mix.play('ui_hover', 'interface', 0.45);
    }
  });
  app.addEventListener('click', (ev) => {
    if ((ev.target as Element).closest('button') && !ctl.locked) mix.play('ui_click', 'interface', 0.6);
  });
  addEventListener('beforeunload', (ev) => {
    if (state === 'match' && ctl.locked) ev.preventDefault();
  });
  canvas.addEventListener('webglcontextlost', () =>
    screens.problem('The graphics driver restarted', 'Your profile is safe. Reload to carry on.', [
      'Reload',
      () => location.reload(),
    ]),
  );
  addEventListener('unhandledrejection', (ev) => console.error('unhandled', ev.reason));

  // ---- Is there a game server behind this page? ----
  function probeServer() {
    fetch(new URL('health', document.baseURI), { cache: 'no-store' })
      .then(async (r) => {
        const j = (await r.json()) as { players?: number; rooms?: number };
        if (typeof j.rooms !== 'number') throw new Error('not a game server');
        H.net = { state: 'up', players: j.players ?? 0 };
      })
      .catch(() => {
        H.net = { state: 'none', players: 0 };
      })
      .finally(() => {
        if (
          state === 'menu' &&
          menu.page === 'Play' &&
          !menu.root.hidden &&
          !menu.root.contains(document.activeElement?.closest('input') ?? null)
        )
          menu.render();
      });
  }
  probeServer();
  game.fx.world = cradle.world;
  menu.show('Play');
  booted = true;
  let last = 0;
  const loop = (t: number) => {
    requestAnimationFrame(loop);
    if (e.lost) return;
    try {
      game.frame(t);
      panels.frame(Math.min(0.1, (t - last) / 1000));
      last = t;
    } catch (err) {
      console.error(err);
      if (!broken) {
        broken = true;
        screens.problem(
          'Something broke',
          String((err as Error).message),
          [
            'Main menu',
            () => {
              broken = false;
              screens.problem(null);
              toMenu();
            },
          ],
          ['Reload', () => location.reload()],
        );
      }
    }
  };
  let broken = false;
  requestAnimationFrame(loop);
  requestAnimationFrame(() => {
    boot.classList.add('gone');
    setTimeout(() => {
      boot.hidden = true;
    }, 500);
  });
  (globalThis as unknown as { titan: object }).titan = {
    e,
    game,
    ctl,
    mix,
    menu,
    panels,
    screens,
    profile,
    s,
    H,
    get ses() {
      return ses;
    },
  }; // for the automated tests
}
start().catch((err) => {
  console.error(err);
  fail('The game could not load.', String((err as Error).message));
});
