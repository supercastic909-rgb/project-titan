// Things that live in the level: connector shutters, spawn barriers, the Igniter, deployed abilities, dropped guns, smoke.
import * as T from 'three';
import { COMMON, MAX_SMOKE, OUTPUT } from './glsl.ts';
import { Actor, type ActorKit, type Model } from './actors.ts';
import { mul, move, place, rotAxis, type M34, type V3 } from './hand.ts';
import { put } from './viewmodel.ts';
import { ease } from './anim.ts';
import type { Engine } from './engine.ts';
import type { Fx } from './fx.ts';
import { AGENTS, SMOKE_R, SMOKE_TIME, WALL_HP } from '../../shared/agents.ts';
import { ENT_KINDS, type EntKind } from '../../shared/sim.ts';
import type { EntView, Session } from '../net/session.ts';
import { WEAPONS } from '../../shared/weapons.ts';
import { F_SIGHT } from '../../shared/collision.ts';

const EFS =
  COMMON +
  OUTPUT +
  /* glsl */ `uniform vec3 uInk; uniform float uAlpha; in vec3 vP; in vec2 v; out vec4 o; void main(){ vec2 g=v*vec2(1.,1.); float hx=smoothstep(.46,.5,max(abs(fract(g.x*1.6+floor(mod(g.y*1.6,2.))*.5)-.5),abs(fract(g.y*1.6)-.5))); float sc=.5+.5*sin(vP.y*9.-uTime*3.2); float n=texture(tNoise,vP*.35+vec3(0.,-uTime*.16,0.)).r; float near=1.-smoothstep(1.2,5.,distance(uCam,vP)); float a=(.16+.55*hx+.20*sc*n+.25*near*n)*uAlpha; o=finish(atmosphere(uInk*(1.1+1.5*hx+n),vP,false),a); }`;
const EVS = `in vec3 position; in vec2 uv; uniform mat4 modelMatrix, viewMatrix, projectionMatrix; out vec3 vP; out vec2 v; void main(){ vec4 p=modelMatrix*vec4(position,1.); vP=p.xyz; v=uv; gl_Position=projectionMatrix*viewMatrix*p; }`;
const GUN_KEY = (w: number) => WEAPONS[w]?.key ?? 'rivet';

export class Gadgets {
  private e: Engine;
  private kit: ActorKit;
  private guns: Map<string, Model>;
  private fx: Fx;
  private shutters: { a: Actor; k: number; h: number; m: M34 }[] = [];
  private bars: T.Mesh[] = [];
  private barA = 0;
  private bomb: Actor;
  private ents = new Map<number, { a: Actor; kind: EntKind; seen: number; spin: number; hp: number; pop: number }>();
  private pool: Actor[] = [];
  private frame = 0;
  bombPlanted = false;
  beep = 0;
  onBeep: (rate: number) => void = () => {};
  private legs = 0;
  constructor(e: Engine, kit: ActorKit, guns: Map<string, Model>, fx: Fx) {
    this.e = e;
    this.kit = kit;
    this.guns = guns;
    this.fx = fx;
    this.bomb = new Actor(kit, guns.get('igniter')!, { cast: true, outline: false }).add(e.scene);
    this.bomb.visible = false;
  }
  begin(s: Session) {
    this.end();
    s.def.gates.forEach((g, i) => {
      const m = this.guns.get('gate' + i);
      if (!m) return;
      const a = new Actor(this.kit, m, { cast: true }).add(this.e.scene),
        b = g.box,
        c: V3 = [(b[0] + b[3]) / 2, b[1], (b[2] + b[5]) / 2];
      this.e.ambientAt(c[0], 1.5, c[2], a.amb);
      a.sunFeet = a.sunHead = 0;
      a.visible = false;
      this.shutters.push({ a, k: 0, h: b[4] - b[1], m: move(...c) });
    });
    s.def.barriers.forEach((b) => {
      const [x0, y0, z0, x1, y1, z1] = b.box,
        wx = x1 - x0,
        wz = z1 - z0,
        along = wx > wz,
        g = new T.PlaneGeometry(along ? wx : wz, y1 - y0),
        uv = g.getAttribute('uv');
      for (let i = 0; i < 4; i++) uv.setXY(i, uv.getX(i) * (along ? wx : wz), uv.getY(i) * (y1 - y0));
      const own = b.team === s.team,
        m = new T.Mesh(
          g,
          this.e.material(EVS, EFS, {
            transparent: true,
            side: T.DoubleSide,
            uniforms: { uInk: { value: new T.Vector3(...(own ? [0.25, 1.1, 1.0] : [1.3, 0.42, 0.16])) }, uAlpha: { value: 1 } },
          }),
        );
      m.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
      if (!along) m.rotation.y = Math.PI / 2;
      m.renderOrder = 12;
      m.visible = false;
      this.bars.push(m);
      this.e.scene.add(m);
    });
  }
  end() {
    for (const s of this.shutters) s.a.remove();
    this.shutters = [];
    for (const b of this.bars) {
      b.removeFromParent();
      b.geometry.dispose();
    }
    this.bars = [];
    for (const v of this.ents.values()) this.release(v.a);
    this.ents.clear();
    this.bomb.visible = false;
    this.e.U.uSmokeN.value = 0;
  }
  private take(model: string): Actor {
    const a = this.pool.pop() ?? new Actor(this.kit, this.guns.get(model)!, { cast: true, outline: true }).add(this.e.scene);
    a.setModel(this.guns.get(model)!);
    a.visible = true;
    a.rim.k = 0;
    a.fade = 0;
    a.glow = 1;
    a.paint = 0xe08a3c;
    return a;
  }
  private release(a: Actor) {
    a.visible = false;
    this.pool.push(a);
  }

  update(s: Session, dt: number, time: number, o: { enemy: V3; ally: V3; carrierHidden: boolean }) {
    this.frame++;
    const h = s.head!;
    const gate = h.gate;
    this.shutters.forEach((q, i) => {
      const want = gate === i ? 1 : 0;
      if (want !== q.k) {
        const was = q.k;
        q.k = want ? Math.min(1, q.k + dt / 0.65) : Math.max(0, q.k - dt / 1.1);
        if (was < 1 && q.k === 1) {
          const m = q.m;
          this.fx.puffs(m[3]!, 0.1, m[11]!, 8, 1.0, [0.62, 0.61, 0.58], 0.4, 1.1, 2.4);
        }
      }
      q.a.visible = q.k > 0.001;
      const f = want ? q.k * q.k : ease(q.k),
        M = mul(q.m, move(0, (1 - f) * q.h * 1.02, 0));
      put(q.a.bones, 0, M);
      put(q.a.bones, 1, q.m);
    });
    const barOn = s.mode === 'ignition' && h.phase === 0;
    this.barA += ((barOn ? 1 : 0) - this.barA) * Math.min(1, dt * (barOn ? 8 : 3));
    for (const b of this.bars) {
      b.visible = this.barA > 0.02;
      (b.material as T.RawShaderMaterial).uniforms.uAlpha!.value = this.barA;
    }
    // Igniter: 0 none, 1 carried, 2 on the ground, 3 planted
    const B = this.bomb,
      st = h.bomb;
    this.bombPlanted = st === 3;
    B.visible = st === 2 || st === 3;
    this.legs += ((st === 3 ? 1 : 0) - this.legs) * Math.min(1, dt * 7);
    if (B.visible) {
      this.e.ambientAt(h.bx, h.by + 0.3, h.bz, B.amb);
      B.footY = h.by;
      const sun = s.world.blocked(
        h.bx,
        h.by + 0.4,
        h.bz,
        h.bx + this.e.U.uSun.value.x * 50,
        h.by + 0.4 + this.e.U.uSun.value.y * 50,
        h.bz + this.e.U.uSun.value.z * 50,
        F_SIGHT,
      )
        ? 0
        : 1;
      B.sunFeet = B.sunHead = sun;
      const M =
        st === 3
          ? place(h.bx, h.by + 0.02, h.bz, 0, 0.6, 0)
          : mul(place(h.bx, h.by + 0.12, h.bz, 0, 1.1, 0), rotAxis(0, 0, 1, 1.45));
      B.model.bones.forEach((n, i) => {
        if (n.startsWith('leg')) {
          const a = (+n.slice(3) * Math.PI * 2) / 3,
            up = (1 - this.legs) * 1.45;
          put(
            B.bones,
            i,
            mul(
              M,
              mul(
                mul(rotAxis(0, 1, 0, a), mul(move(0, 0.05, 0.1), rotAxis(1, 0, 0, -up))),
                mul(move(0, -0.05, -0.1), rotAxis(0, 1, 0, -a)),
              ),
            ),
          );
        } else put(B.bones, i, M);
      });
      let g = 0.8 + 0.2 * Math.sin(time * 3);
      if (st === 3) {
        const left = Math.max(0, h.clock),
          rate = left < 5 ? 7 : left < 12 ? 3.6 : left < 24 ? 2 : 1.1;
        this.beep += dt * rate;
        if (this.beep >= 1) {
          this.beep -= 1;
          this.onBeep(rate);
          this.fx.light(h.bx, h.by + 0.45, h.bz, [0.9, 2.6, 3.4], 5.5, 0.32, 9);
        }
        g = 0.5 + 1.7 * Math.exp(-this.beep * 5);
      } else this.beep = 0;
      B.glow = g;
    }
    // Thrown and deployed things
    let ns = 0;
    const U = this.e.U;
    for (const [id, v] of s.ents) {
      const kind = ENT_KINDS[v.e.kind]!;
      if (kind === 'smoke') {
        if (ns < MAX_SMOKE) {
          const grow = ease(v.age / 0.55),
            fade = 1 - ease((v.age - SMOKE_TIME + 0.9) / 0.9);
          U.uSmoke.value[ns]!.set(v.x, v.y, v.z, SMOKE_R * (0.25 + 0.75 * grow));
          U.uSmokeB.value[ns]!.set(0.74, 0.77, 0.84, Math.min(1, v.age * 6) * fade);
          ns++;
        }
        continue;
      }
      let q = this.ents.get(id);
      if (!q) {
        const model = kind === 'dart' ? 'dart' : kind === 'wall' ? 'bulkhead' : kind === 'drop' ? GUN_KEY(v.e.w) : kind;
        q = { a: this.take(model), kind, seen: 0, spin: Math.random() * 6, hp: v.e.hp, pop: 0 };
        this.ents.set(id, q);
        q.a.paint = AGENTS[1]!.tint;
      }
      q.seen = this.frame;
      this.placeEnt(q, v, s, dt, time, o);
    }
    U.uSmokeN.value = ns;
    for (const [id, q] of this.ents)
      if (q.seen !== this.frame) {
        if (q.kind === 'wall') {
          const b = q.a.bones;
          this.fx.debris(b[12]!, b[13]! + 1.1, b[14]!, 16, [0.5, 0.52, 0.55]);
        }
        this.release(q.a);
        this.ents.delete(id);
      }
  }
  private placeEnt(
    q: { a: Actor; kind: EntKind; spin: number; hp: number },
    v: EntView,
    s: Session,
    dt: number,
    time: number,
    o: { enemy: V3; ally: V3 },
  ) {
    const a = q.a,
      e = v.e,
      foe = e.team !== s.team || (s.mode === 'tdm' && !e.mine && e.team !== s.team),
      c = foe ? o.enemy : o.ally;
    this.e.ambientAt(v.x, v.y + 0.3, v.z, a.amb);
    a.sunFeet = a.sunHead = 0.5;
    a.footY = v.y;
    let M: M34;
    if (q.kind === 'wall') {
      const up = ease(v.age / 0.32),
        sx = e.vx / 1.5,
        sy = e.vy / 2.2;
      M = mul(place(v.x, v.y - (1 - up) * e.vy, v.z, 0, e.yaw, 0), [sx, 0, 0, 0, 0, sy, 0, 0, 0, 0, 1, 0]);
      a.rim = { r: c[0], g: c[1], b: c[2], k: 0.18 };
      if (e.hp < q.hp) {
        a.glow = 1;
        q.hp = e.hp;
      }
      const hurt = 1 - e.hp / WALL_HP;
      a.paint = 0x7f8fd8;
      if (hurt > 0.7) M[3]! += Math.sin(time * 60) * 0.004;
    } else if (q.kind === 'drop') {
      M = mul(place(v.x, v.y + 0.045, v.z, 0, e.yaw + id(e.id), 0), rotAxis(0, 0, 1, Math.PI / 2));
      a.rim = { r: 0.9, g: 0.9, b: 0.8, k: 0.22 + 0.16 * Math.sin(time * 3) };
      a.setLod(1);
    } else if (q.kind === 'dart') {
      const sp = Math.hypot(e.vx, e.vy, e.vz);
      if (!e.stuck && sp > 0.5) M = place(v.x, v.y, v.z, Math.asin(e.vy / sp), Math.atan2(-e.vx, -e.vz), time * 9);
      else M = place(v.x, v.y, v.z, Math.asin(Math.max(-1, Math.min(1, e.vy || 0))), e.yaw, 0);
      a.rim = { r: c[0], g: c[1], b: c[2], k: 0.8 };
      if (e.stuck) this.fx.light(v.x, v.y + 0.1, v.z, [c[0] * 1.2, c[1] * 1.2, c[2] * 1.2], 2.2, 0.1, 20 + (e.id & 7));
    } else if (q.kind === 'mimic') {
      const land = e.stuck || Math.hypot(e.vx, e.vy, e.vz) < 0.3;
      M = land
        ? mul(place(v.x, v.y + 0.02, v.z, 0, e.yaw, 0), [1, 0, 0, 0, 0, 1 + 0.03 * Math.sin(time * 30), 0, 0, 0, 0, 1, 0])
        : place(v.x, v.y, v.z, time * 11, e.yaw, 0);
      a.rim = { r: c[0], g: c[1], b: c[2], k: 0.8 };
    } else {
      if (!e.stuck) q.spin += dt * 14;
      M = place(v.x, v.y, v.z, q.spin, e.yaw, 0.4);
      a.rim = q.kind === 'flare' ? { r: 1.6, g: 0.9, b: 0.4, k: 1.2 } : { r: c[0], g: c[1], b: c[2], k: 0.8 };
      if (q.kind === 'flare') {
        this.fx.light(v.x, v.y, v.z, [3.4, 2.2, 1.2], 3.4, 0.1, 30 + (e.id & 7));
        if (Math.random() < dt * 40)
          this.fx.add({
            x: v.x,
            y: v.y,
            z: v.z,
            vx: (Math.random() - 0.5) * 1.5,
            vy: 0.8,
            vz: (Math.random() - 0.5) * 1.5,
            s0: 0.02,
            s1: 0.005,
            len: 0.05,
            life: 0.3,
            k: 1,
            r: 11,
            g: 7,
            b: 3,
          });
      }
    }
    a.outline!.visible = false;
    a.model.bones.forEach((n, i) => put(a.bones, i, n === 'shell' || n === 'loader' ? HIDE : M));
  }
}
const HIDE: M34 = [0, 0, 0, 0, 0, 0, 0, -999, 0, 0, 0, 0],
  id = (n: number) => ((n * 1.7) % 1.2) - 0.6;
