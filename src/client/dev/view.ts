// Developer viewer. Map: /view.html?map=cradle&q=high&at=x,y,z,yaw,pitch   Models: /view.html?model=temper&at=yaw,pitch,distance
import * as T from 'three';
import { Engine } from '../render/engine.ts';
import { Actor, ActorKit, loadModels } from '../render/actors.ts';
import { defaultGfx, type Preset } from '../render/quality.ts';
import { buildCradle } from '../../shared/map/cradle.ts';
import { buildRange } from '../../shared/map/range.ts';
import { ViewModel } from '../render/viewmodel.ts';
import { newCombat } from '../../shared/combat.ts';
import { newMove } from '../../shared/movement.ts';
import { WEAPONS } from '../../shared/weapons.ts';
import { People } from '../render/people.ts';
import { Fx } from '../render/fx.ts';
import { World } from '../../shared/collision.ts';
import type { Shown } from '../net/session.ts';
import { loadMap } from '../../shared/map/load.ts';
const q = new URLSearchParams(location.search),
  canvas = document.querySelector('canvas')!,
  id = q.get('map') ?? 'cradle',
  g = defaultGfx((q.get('q') ?? 'high') as Preset);
g.auto = false;
interface Stage {
  cam: number[];
  outline?: boolean;
  steps?: number;
  after?: number;
  people: {
    x: number;
    y?: number;
    z: number;
    yaw?: number;
    pitch?: number;
    crouch?: number;
    vx?: number;
    vz?: number;
    w?: number;
    agent?: number;
    team?: number;
    flags?: number;
    gait?: number;
    sprint?: number;
    die?: [number, number, number];
    force?: number;
    head?: boolean;
    fire?: boolean;
  }[];
  fx?: { k: string; a: number[] }[];
}
const w = window as unknown as {
  ready: boolean;
  error?: string;
  shot: (...a: number[]) => void;
  engine: Engine;
  model: (n: string, rot?: number) => void;
};
try {
  const e = (w.engine = new Engine(canvas, 'assets/', g));
  e.sizeTo(innerWidth, innerHeight);
  await e.apply(g);
  await e.loadMap(id, id === 'range' ? buildRange() : buildCradle());
  const one = q.get('model');
  if (q.get('stage')) {
    // third-person and effects: stage({ cam, people, steps, fx })
    const kit = new ActorKit(e),
      guns = await loadModels(e, 'guns'),
      bodies = await loadModels(e, 'bodies'),
      world: World = loadMap(id as 'cradle', false).world,
      fx = new Fx(e, kit, guns);
    fx.world = world;
    let people = new People(e, kit, guns, bodies);
    (w as unknown as { stage: (s: Stage) => void }).stage = (s) => {
      people.reset();
      fx.clear();
      people = new People(e, kit, guns, bodies);
      (w as unknown as { people: People }).people = people;
      const [x, y, z, yaw, pitch, fov] = s.cam;
      e.cam.position.set(x!, y!, z!);
      e.cam.rotation.set(pitch!, yaw!, 0, 'YXZ');
      e.fov(fov ?? 70);
      const shown = new Map<number, Shown>(),
        roster = s.people.map((p, i) => ({
          id: i + 1,
          name: 'P' + i,
          team: p.team ?? 1,
          agent: p.agent ?? 0,
          bot: true,
          k: 0,
          d: 0,
          a: 0,
          dmg: 0,
          money: 0,
          ping: 0,
          on: true,
          alive: true,
          w: p.w ?? 5,
          ready: true,
        })),
        o = {
          myTeam: 0,
          ffa: false,
          outline: s.outline ?? true,
          enemy: [1.5, 0.42, 0.2] as [number, number, number],
          ally: [0.3, 0.9, 1.0] as [number, number, number],
          zoom: 1,
          lodBias: 0,
          shadows: true,
        };
      s.people.forEach((p, i) =>
        shown.set(i + 1, {
          id: i + 1,
          x: p.x,
          y: p.y ?? 0,
          z: p.z,
          vx: p.vx ?? 0,
          vy: 0,
          vz: p.vz ?? 0,
          yaw: p.yaw ?? 0,
          pitch: p.pitch ?? 0,
          crouch: p.crouch ?? 0,
          ads: 0,
          sprint: p.sprint ?? 0,
          w: p.w ?? 5,
          hp: 100,
          flags: p.flags ?? 1,
          gait: p.gait ?? 0,
          since: 9,
        }),
      );
      const step = 1 / 60;
      for (let i = 0; i < (s.steps ?? 40); i++) {
        people.update(step, shown, roster, world, o);
      }
      s.people.forEach((p, i) => {
        if (p.fire) people.shot(i + 1);
        if (p.die) {
          people.die(i + 1, p.die, p.force ?? 3, !!p.head, [p.vx ?? 0, 0, p.vz ?? 0]);
          shown.delete(i + 1);
        }
      });
      for (const f of s.fx ?? []) {
        const a = f.a;
        if (f.k === 'impact') fx.impact(a[0]!, a[1]!, a[2]!, a[3]!, a[4]!, a[5]!, a[6]!);
        else if (f.k === 'body') fx.body(a[0]!, a[1]!, a[2]!, a[3]!, a[4]!, !!a[5], !!a[6]);
        else if (f.k === 'muzzle') fx.muzzle(a[0]!, a[1]!, a[2]!, [a[3]!, a[4]!, a[5]!], a[6]!, false);
        else if (f.k === 'tracer') fx.tracer(a[0]!, a[1]!, a[2]!, a[3]!, a[4]!, a[5]!, [7, 4.4, 2.2], 0.03);
        else if (f.k === 'blast') fx.blast(a[0]!, a[1]!, a[2]!);
        else if (f.k === 'ping') fx.ping(a[0]!, a[1]!, a[2]!, 13);
        else if (f.k === 'flash') fx.flash(a[0]!, a[1]!, a[2]!);
        else if (f.k === 'dash') fx.dash(a[0]!, a[1]!, a[2]!, [a[3]!, 0, a[4]!]);
        else if (f.k === 'debris') fx.debris(a[0]!, a[1]!, a[2]!, 16, [0.5, 0.52, 0.55]);
        else if (f.k === 'smoke') {
          e.U.uSmoke.value[0]!.set(a[0]!, a[1]!, a[2]!, 3.9);
          e.U.uSmokeB.value[0]!.set(0.74, 0.77, 0.84, 1);
          e.U.uSmokeN.value = 1;
        }
      }
      for (let i = 0; i < (s.after ?? 1); i++) {
        people.update(step, shown, roster, world, o);
        fx.update(step, 1);
      }
      e.render(3, e.cam.position);
      if (!s.fx?.some((f) => f.k === 'smoke')) e.U.uSmokeN.value = 0;
    };
  } else if (q.get('vm')) {
    // first-person check: shot(weaponId, x, y, z, yaw, pitch, ads, reload 0..1, empty, sinceShot, sprint, castIndex, castT, inspect)
    const kit = new ActorKit(e),
      vm = new ViewModel(e, kit, await loadModels(e, 'guns'), await loadModels(e, 'bodies')),
      casts = ['', 'flare', 'sounding', 'mimic', 'shroud', 'bulkhead'];
    w.shot = (id, x, y, z, yaw, pitch, ads = 0, rel = 0, empty = 0, since = 9, sprint = 0, cast = 0, castT = 0, inspect = 0) => {
      const c = newCombat(),
        m = newMove(),
        wp = WEAPONS[id!]!;
      m.ground = true;
      c.shots = 0;
      if (wp.slot === 1) {
        c.prim = id!;
        c.slot = 1;
        c.a1 = empty ? 0 : wp.mag;
      } else if (wp.slot === 2) {
        c.side = id!;
        c.slot = 2;
        c.a2 = empty ? 0 : wp.mag;
      } else c.slot = 3;
      const T0 = wp.shells ? wp.reload : empty ? wp.reloadEmpty : wp.reload,
        st = {
          c,
          m,
          dt: 1 / 60,
          yaw: yaw!,
          pitch: pitch!,
          cast: '',
          castT: 0,
          use: 0,
          useT: 0,
          inspect: 0,
          paint: 0xe08a3c,
          hide: false,
        };
      e.cam.position.set(x!, y!, z!);
      e.cam.rotation.set(pitch!, yaw!, 0, 'YXZ');
      vm.gun.sunHead = 1;
      for (let i = 0; i < 40; i++) vm.update(st);
      if (since < 5) {
        c.shots = 1;
        vm.update(st);
        for (let i = 1; i < since * 60; i++) vm.update(st);
      }
      if (rel > 0)
        for (let i = 1; i <= 60 * rel; i++) {
          c.reload = T0 * (1 - i / 60);
          if (i / 60 >= wp.insert && !c.inserted) {
            c.inserted = true;
            if (wp.slot === 1) c.a1 = wp.mag;
            else c.a2 = wp.mag;
          }
          vm.update(st);
        }
      c.ads = ads;
      m.sprint = sprint;
      st.cast = casts[cast]!;
      st.castT = castT;
      st.inspect = inspect;
      if (ads > 0) e.fov(103 / wp.zoom);
      else e.fov(103);
      vm.update({ ...st, dt: 0 });
      e.render(3, e.cam.position);
    };
  } else if (one) {
    const kit = new ActorKit(e),
      all = new Map([...(await loadModels(e, 'guns')), ...(await loadModels(e, 'bodies').catch(() => new Map<string, never>()))]),
      at = new T.Vector3(-8.6, 1.5, 32.2);
    let a: Actor | null = null;
    w.model = (n, rot = 0) => {
      a?.remove();
      const m = all.get(n)!;
      (w as unknown as { modelRadius: number }).modelRadius = m.radius;
      a = new Actor(kit, m, { cast: true }).add(e.scene);
      a.paint = n === 'vesna' ? 0x59b8a8 : n === 'halden' ? 0x7f8fd8 : 0xe08a3c;
      a.all(
        new T.Matrix4()
          .makeTranslation(at.x, at.y, at.z)
          .multiply(new T.Matrix4().makeRotationY(rot))
          .multiply(
            new T.Matrix4().makeTranslation(
              -(m.min[0]! + m.max[0]!) / 2,
              -(m.min[1]! + m.max[1]!) / 2,
              -(m.min[2]! + m.max[2]!) / 2,
            ),
          ),
      );
      e.ambientAt(at.x, at.y, at.z, a.amb);
      a.footY = 0;
    };
    w.model(one);
    w.shot = (yaw, pitch, dist, fov = 30) => {
      const r = a!.model.radius * dist!;
      e.cam.fov = fov;
      e.cam.updateProjectionMatrix();
      e.cam.position.set(
        at.x + Math.sin(yaw!) * Math.cos(pitch!) * r,
        at.y + Math.sin(pitch!) * r,
        at.z + Math.cos(yaw!) * Math.cos(pitch!) * r,
      );
      e.cam.lookAt(at);
      e.render(3, at);
    };
  } else
    w.shot = (x, y, z, yaw, pitch) => {
      e.cam.position.set(x!, y!, z!);
      e.cam.rotation.set(pitch!, yaw!, 0, 'YXZ');
      e.render(3, e.cam.position);
    };
  w.ready = true;
} catch (e) {
  w.error = String((e as Error).stack ?? e);
  w.ready = true;
}
