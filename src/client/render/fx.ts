// Effects: one instanced buffer for soft particles, one for light (sparks, tracers, flashes), one for surface marks.
// Everything is procedural in the shader and hidden by smoke exactly like the world, so effects never leak information.
import * as T from 'three';
import { COMMON, OUTPUT, MAX_LIGHTS, THROUGH } from './glsl.ts';
import { Actor, type ActorKit, type Model } from './actors.ts';
import { mul, move, place, rotAxis, type V3 } from './hand.ts';
import type { Engine } from './engine.ts';
import { F_ALL, newHit, type World } from '../../shared/collision.ts';
import { MATS, type Impact } from '../../shared/map/materials.ts';

const VS = /* glsl */ `
in vec3 position; in vec4 iA; in vec4 iB; in vec4 iC; in float iK;
uniform mat4 viewMatrix, projectionMatrix; uniform vec3 uCam; out vec2 v; out vec4 vC; flat out int vK; out vec3 vP; flat out float vS;
void main(){ v=position.xy*2.; vC=iC; vK=int(iK+.5); vS=iB.w; vec3 p=iA.xyz; float L=length(iB.xyz);
  if(L>1e-5){ vec3 ax=iB.xyz/L, to=normalize(uCam-p), sd=normalize(cross(ax,to)+1e-6); p+=iB.xyz*position.y+sd*iA.w*position.x; }
  else { vec3 r=vec3(viewMatrix[0][0],viewMatrix[1][0],viewMatrix[2][0]), u=vec3(viewMatrix[0][1],viewMatrix[1][1],viewMatrix[2][1]); float c=cos(iB.w), s=sin(iB.w); vec2 q=mat2(c,s,-s,c)*position.xy; p+=(r*q.x+u*q.y)*iA.w; }
  vP=p; gl_Position=projectionMatrix*viewMatrix*vec4(p,1.); }`;
const FS =
  COMMON +
  OUTPUT +
  THROUGH +
  /* glsl */ `
in vec2 v; in vec4 vC; flat in int vK; in vec3 vP; flat in float vS; out vec4 o;
void main(){ float r=length(v), a=0.; vec3 c=vC.rgb;
  if(vK==0){ float n=texture(tNoise,vec3(v*.23+vS*.37,vS*.71)).r*.65+texture(tNoise,vec3(v*.61-vS,vS*.3)).r*.35; a=smoothstep(1.,.15,r+(n-.5)*1.1)*.9; c*=.72+.5*n+.18*v.y; }
  else if(vK==1){ float e=1.-abs(v.x); a=e*e*smoothstep(-1.,-.2,v.y)*smoothstep(1.,.8,v.y); }
  else if(vK==2){ float t=atan(v.y,v.x); float s=.42+.34*sin(t*5.+vS*9.)*sin(t*3.-vS*5.)+.22*sin(t*11.+vS*3.); a=smoothstep(s,s*.12,r)+.8*smoothstep(.34,0.,r); }
  else if(vK==3){ float w=vS; a=smoothstep(w,0.,abs(r-(1.-w)))*.9; }
  else if(vK==4){ a=pow(max(0.,1.-r),2.2); }
  else if(vK==5){ a=step(max(abs(v.x),abs(v.y)*1.0),1.); c*=.8+.3*v.y; }
  a*=vC.a; if(a<.004) discard;
  #ifdef ADD
  o=vec4(finish(c*a*through(vP),1.).rgb,0.);
  #else
  o=finish(c,a*through(vP));
  #endif
}`;
const DVS = /* glsl */ `in vec3 position; in vec4 iA; in vec4 iB; in vec4 iC; uniform mat4 viewMatrix, projectionMatrix; out vec2 v; out vec3 vP; out vec4 vC; void main(){ v=position.xy*2.; vC=iC; vec3 n=iB.xyz, t=normalize(abs(n.y)>.9?cross(n,vec3(1.,0.,0.)):cross(vec3(0.,1.,0.),n)), b=cross(n,t); float c=cos(iB.w), s=sin(iB.w); vec2 q=mat2(c,s,-s,c)*position.xy*iA.w; vP=iA.xyz+t*q.x+b*q.y+n*.004; gl_Position=projectionMatrix*viewMatrix*vec4(vP,1.); }`;
const DFS =
  COMMON +
  THROUGH +
  /* glsl */ `in vec2 v; in vec3 vP; in vec4 vC; out vec4 o; void main(){ float r=length(v), n=texture(tNoise,vec3(v*.31+vC.g*7.,vC.g)).r, a; if(vC.r<.5){ float e=r+(n-.5)*.35; a=.55*smoothstep(.17,.08,e)+.40*smoothstep(.34,.25,e+(n-.5)*.25)+.20*smoothstep(.90,.25,e+(n-.5)*.7); } else if(vC.r<1.5){ a=.80*smoothstep(.34,.24,r)+.30*smoothstep(.62,.5,r)*smoothstep(.36,.46,r); } else { a=.80*smoothstep(1.,.1,r+(n-.5)*1.3); } o=vec4(.018,.017,.016,min(a,1.)*vC.a*through(vP)); if(o.a<.01) discard; }`;

interface P {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  s0: number;
  s1: number;
  t: number;
  life: number;
  r: number;
  g: number;
  b: number;
  a: number;
  k: number;
  rot: number;
  spin: number;
  grav: number;
  drag: number;
  len: number;
  hold: number;
}
class Batch {
  mesh: T.Mesh;
  n = 0;
  cap: number;
  A: Float32Array;
  B: Float32Array;
  C: Float32Array;
  K: Float32Array;
  at: T.InstancedBufferAttribute[];
  geo: T.InstancedBufferGeometry;
  constructor(mat: T.Material, cap: number, order: number) {
    this.cap = cap;
    const g = (this.geo = new T.InstancedBufferGeometry());
    g.setAttribute(
      'position',
      new T.BufferAttribute(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), 3),
    );
    g.setIndex([0, 1, 2, 0, 2, 3]);
    this.A = new Float32Array(cap * 4);
    this.B = new Float32Array(cap * 4);
    this.C = new Float32Array(cap * 4);
    this.K = new Float32Array(cap);
    this.at = (
      [
        ['iA', this.A, 4],
        ['iB', this.B, 4],
        ['iC', this.C, 4],
        ['iK', this.K, 1],
      ] as const
    ).map(([n, a, s]) => {
      const b = new T.InstancedBufferAttribute(a, s);
      b.setUsage(T.DynamicDrawUsage);
      g.setAttribute(n, b);
      return b;
    });
    this.mesh = new T.Mesh(g, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = order;
    g.instanceCount = 0;
  }
  push(
    x: number,
    y: number,
    z: number,
    s: number,
    ax: number,
    ay: number,
    az: number,
    rot: number,
    r: number,
    g: number,
    b: number,
    a: number,
    k: number,
  ) {
    if (this.n >= this.cap) return;
    const i = this.n++ * 4;
    this.A[i] = x;
    this.A[i + 1] = y;
    this.A[i + 2] = z;
    this.A[i + 3] = s;
    this.B[i] = ax;
    this.B[i + 1] = ay;
    this.B[i + 2] = az;
    this.B[i + 3] = rot;
    this.C[i] = r;
    this.C[i + 1] = g;
    this.C[i + 2] = b;
    this.C[i + 3] = a;
    this.K[i >> 2] = k;
  }
  flush() {
    this.geo.instanceCount = this.n;
    for (const a of this.at) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, this.n * a.itemSize);
      a.needsUpdate = this.n > 0;
    }
    this.mesh.visible = this.n > 0;
    this.n = 0;
  }
}
interface Light {
  x: number;
  y: number;
  z: number;
  r: number;
  g: number;
  b: number;
  rad: number;
  t: number;
  life: number;
  key: number;
}
interface Tracer {
  x: number;
  y: number;
  z: number;
  dx: number;
  dy: number;
  dz: number;
  d: number;
  t: number;
  w: number;
  c: V3;
  whiz: boolean;
}
interface Case {
  a: Actor;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  r: number;
  s: number;
  t: number;
  floor: number;
  rung: boolean;
  big: boolean;
}
const DUST: Record<Impact, V3> = {
  concrete: [0.62, 0.61, 0.58],
  metal: [0.45, 0.46, 0.47],
  gravel: [0.6, 0.52, 0.42],
  wood: [0.62, 0.48, 0.32],
  enamel: [0.86, 0.83, 0.78],
  glass: [0.7, 0.85, 0.9],
  energy: [0.4, 0.8, 0.9],
};
const rnd = (a = 1) => (Math.random() - 0.5) * 2 * a;

export class Fx {
  parts: P[] = [];
  lights: Light[] = [];
  tracers: Tracer[] = [];
  cases: Case[] = [];
  level = 2;
  private e: Engine;
  private soft: Batch;
  private glow: Batch;
  private dec: T.Mesh;
  private decA: Float32Array;
  private decB: Float32Array;
  private decC: Float32Array;
  private decAt: T.InstancedBufferAttribute[];
  private decN = 0;
  private decI = 0;
  private kit: ActorKit;
  private guns: Map<string, Model>;
  private pool: Actor[] = [];
  private h = newHit();
  world: World | null = null;
  private gain = 1;
  onBounce: (x: number, y: number, z: number, big: boolean, mat: number) => void = () => {};
  onWhiz: (x: number, y: number, z: number) => void = () => {};
  constructor(e: Engine, kit: ActorKit, guns: Map<string, Model>) {
    this.e = e;
    this.kit = kit;
    this.guns = guns;
    const soft = e.material(VS, FS, { transparent: true, side: T.DoubleSide }),
      glow = e.material(VS, FS, { transparent: true, side: T.DoubleSide, blending: T.CustomBlending, extra: { ADD: '' } });
    glow.blendSrc = T.OneFactor;
    glow.blendDst = T.OneFactor;
    glow.blendSrcAlpha = T.ZeroFactor;
    glow.blendDstAlpha = T.OneFactor;
    glow.blendEquation = T.AddEquation;
    this.soft = new Batch(soft, 420, 20);
    this.glow = new Batch(glow, 420, 21);
    e.scene.add(this.soft.mesh, this.glow.mesh);
    const CAP = 160,
      g = new T.InstancedBufferGeometry();
    g.setAttribute('position', this.soft.geo.getAttribute('position'));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    this.decA = new Float32Array(CAP * 4);
    this.decB = new Float32Array(CAP * 4);
    this.decC = new Float32Array(CAP * 4);
    this.decAt = (
      [
        ['iA', this.decA],
        ['iB', this.decB],
        ['iC', this.decC],
      ] as const
    ).map(([n, a]) => {
      const b = new T.InstancedBufferAttribute(a, 4);
      b.setUsage(T.DynamicDrawUsage);
      g.setAttribute(n, b);
      return b;
    });
    g.instanceCount = 0;
    this.dec = new T.Mesh(g, e.material(DVS, DFS, { transparent: true, offset: -3 }));
    this.dec.frustumCulled = false;
    this.dec.renderOrder = 6;
    e.scene.add(this.dec);
  }
  clear() {
    this.parts.length = this.lights.length = this.tracers.length = 0;
    for (const c of this.cases) {
      c.a.visible = false;
      this.pool.push(c.a);
    }
    this.cases.length = 0;
    this.decN = this.decI = 0;
    (this.dec.geometry as T.InstancedBufferGeometry).instanceCount = 0;
  }
  add(o: Partial<P> & { x: number; y: number; z: number; life: number }) {
    if (this.parts.length > 380) this.parts.shift();
    this.parts.push({
      vx: 0,
      vy: 0,
      vz: 0,
      s0: 0.1,
      s1: 0.1,
      t: 0,
      r: 1,
      g: 1,
      b: 1,
      a: 1,
      k: 0,
      rot: Math.random() * 6.28,
      spin: 0,
      grav: 0,
      drag: 0,
      len: 0,
      hold: 0,
      ...o,
    });
  }
  light(x: number, y: number, z: number, c: V3, rad: number, life: number, key = -1) {
    if (key >= 0) {
      const l = this.lights.find((q) => q.key === key);
      if (l) {
        Object.assign(l, { x, y, z, r: c[0], g: c[1], b: c[2], rad, t: 0, life });
        return;
      }
    }
    this.lights.push({ x, y, z, r: c[0], g: c[1], b: c[2], rad, t: 0, life, key });
    if (this.lights.length > 10) this.lights.shift();
  }
  mark(x: number, y: number, z: number, nx: number, ny: number, nz: number, s: number, kind: number) {
    const i = this.decI * 4;
    this.decA.set([x, y, z, s], i);
    this.decB.set([nx, ny, nz, Math.random() * 6.28], i);
    this.decC.set([kind, Math.random(), 0, 1], i);
    this.decI = (this.decI + 1) % 160;
    this.decN = Math.min(160, this.decN + 1);
    (this.dec.geometry as T.InstancedBufferGeometry).instanceCount = this.decN;
    for (const a of this.decAt) {
      a.clearUpdateRanges();
      a.addUpdateRange(i, 4);
      a.needsUpdate = true;
    }
  }
  muzzle(x: number, y: number, z: number, d: V3, size: number, own: boolean) {
    const k = own ? 0.62 : 1,
      s = size * k;
    this.add({
      x: x + d[0] * 0.05 * k,
      y: y + d[1] * 0.05 * k,
      z: z + d[2] * 0.05 * k,
      s0: 0.17 * s,
      s1: 0.24 * s,
      life: 0.045,
      k: 2,
      r: 11,
      g: 5.6,
      b: 2.0,
      a: 0.85,
    });
    if (this.level > 0) {
      this.add({
        x: x + d[0] * 0.1 * s,
        y: y + d[1] * 0.1 * s,
        z: z + d[2] * 0.1 * s,
        s0: 0.05 * s,
        s1: 0.03 * s,
        vx: d[0],
        vy: d[1],
        vz: d[2],
        len: 0.24 * s,
        life: 0.05,
        k: 1,
        r: 12,
        g: 6.5,
        b: 2.6,
      });
      this.add({
        x,
        y,
        z,
        vx: d[0] * 1.6 + rnd(0.2),
        vy: d[1] * 1.6 + 0.25,
        vz: d[2] * 1.6 + rnd(0.2),
        s0: 0.05 * s,
        s1: 0.3 * s,
        life: 0.3,
        r: 0.5,
        g: 0.5,
        b: 0.5,
        a: 0.13,
        drag: 5,
        spin: rnd(1),
      });
    }
    this.light(x, y, z, [5.2 * size, 3.2 * size, 1.5 * size], 5.5, 0.055);
  }
  /** Bullet hits the world. */
  impact(x: number, y: number, z: number, nx: number, ny: number, nz: number, mat: number, size = 1) {
    const kind = MATS[mat]?.impact ?? 'concrete',
      c = DUST[kind],
      n = this.level,
      amb = this.gain;
    if (kind !== 'energy')
      this.mark(
        x,
        y,
        z,
        nx,
        ny,
        nz,
        (kind === 'metal' ? 0.1 : 0.15) * (0.85 + Math.random() * 0.3) * size,
        kind === 'metal' || kind === 'glass' ? 1 : 0,
      );
    const hard = kind === 'metal' || kind === 'glass' || kind === 'enamel';
    this.add({
      x: x + nx * 0.03,
      y: y + ny * 0.03,
      z: z + nz * 0.03,
      vx: nx * 0.7,
      vy: ny * 0.7 + 0.15,
      vz: nz * 0.7,
      s0: 0.05,
      s1: 0.34 * size,
      life: 0.42,
      r: c[0] * amb,
      g: c[1] * amb,
      b: c[2] * amb,
      a: hard ? 0.22 : 0.46,
      drag: 3,
      spin: rnd(1.5),
    });
    if (n > 0 && !hard)
      this.add({
        x,
        y,
        z,
        vx: nx * 2.6 + rnd(0.4),
        vy: ny * 2.6 + rnd(0.4),
        vz: nz * 2.6 + rnd(0.4),
        s0: 0.04,
        s1: 0.2 * size,
        life: 0.26,
        r: c[0] * amb,
        g: c[1] * amb,
        b: c[2] * amb,
        a: 0.55,
        drag: 7,
      });
    const sp = hard ? 3 + n * 2 : n;
    for (let i = 0; i < sp; i++)
      this.add({
        x: x + nx * 0.02,
        y: y + ny * 0.02,
        z: z + nz * 0.02,
        vx: nx * 3 + rnd(3.2),
        vy: ny * 3 + rnd(2.6) + 1,
        vz: nz * 3 + rnd(3.2),
        s0: 0.012,
        s1: 0.004,
        len: 0.03,
        life: 0.16 + Math.random() * 0.22,
        k: 1,
        r: 9,
        g: 5,
        b: 2,
        grav: 12,
      });
    if (n > 0)
      for (let i = 0; i < 1 + n; i++)
        this.add({
          x,
          y,
          z,
          vx: nx * 2 + rnd(1.6),
          vy: ny * 2 + 1.2 + rnd(1.2),
          vz: nz * 2 + rnd(1.6),
          s0: 0.02,
          s1: 0.016,
          life: 0.5,
          k: 5,
          r: c[0] * 0.55 * amb,
          g: c[1] * 0.55 * amb,
          b: c[2] * 0.55 * amb,
          grav: 11,
          spin: rnd(20),
        });
    if (hard) this.light(x + nx * 0.1, y + ny * 0.1, z + nz * 0.1, [0.9, 0.5, 0.2], 1.6, 0.05);
  }
  /** Bullet hits a person: plate throws sparks, suit throws a short burst of red grit. */
  body(x: number, y: number, z: number, dx: number, dz: number, plate: boolean, head: boolean) {
    const g = this.gain;
    if (plate)
      for (let i = 0; i < 6 + this.level * 2; i++)
        this.add({
          x,
          y,
          z,
          vx: dx * -2 + rnd(3.2),
          vy: 1.4 + rnd(2),
          vz: dz * -2 + rnd(3.2),
          s0: 0.014,
          s1: 0.004,
          len: 0.034,
          life: 0.22,
          k: 1,
          r: 4,
          g: 7,
          b: 10,
          grav: 9,
        });
    this.add({
      x,
      y,
      z,
      vx: dx * 1.2,
      vy: 0.3,
      vz: dz * 1.2,
      s0: 0.07,
      s1: head ? 0.42 : 0.3,
      life: 0.3,
      r: 0.42 * g,
      g: 0.06 * g,
      b: 0.05 * g,
      a: 0.62,
      drag: 4,
    });
    for (let i = 0; i < 2 + this.level * (head ? 3 : 2); i++)
      this.add({
        x,
        y,
        z,
        vx: dx * 2.4 + rnd(1.5),
        vy: 1 + rnd(1.4),
        vz: dz * 2.4 + rnd(1.5),
        s0: 0.03,
        s1: 0.012,
        life: 0.42,
        k: 0,
        r: 0.36 * g,
        g: 0.05 * g,
        b: 0.045 * g,
        a: 0.9,
        grav: 11,
      });
  }
  tracer(x: number, y: number, z: number, tx: number, ty: number, tz: number, c: V3, w: number, whiz = false) {
    const dx = tx - x,
      dy = ty - y,
      dz = tz - z,
      d = Math.hypot(dx, dy, dz);
    if (d < 1.5) return;
    this.tracers.push({ x, y, z, dx: dx / d, dy: dy / d, dz: dz / d, d, t: 0, w, c, whiz });
    if (this.tracers.length > 60) this.tracers.shift();
  }
  casing(p: T.Vector3, d: T.Vector3, big: boolean, carry: V3 = [0, 0, 0]) {
    if (this.level === 0 && this.cases.length > 5) return;
    const name = big ? 'hull' : 'casing';
    let a = this.pool.pop();
    if (!a) {
      if (this.cases.length >= 26) {
        a = this.cases.shift()!.a;
      } else a = new Actor(this.kit, this.guns.get(name)!, {}).add(this.e.scene);
    }
    a.setModel(this.guns.get(name)!);
    a.visible = true;
    const v = 1.7 + Math.random() * 0.8;
    let floor = -99;
    if (this.world) {
      this.world.trace(p.x, p.y, p.z, d.x * 0.7, -6, d.z * 0.7, 0, 0, 0, F_ALL, this.h);
      floor = p.y - 6 * this.h.t + 0.006;
    }
    this.e.ambientAt(p.x, p.y, p.z, a.amb);
    a.sunFeet = a.sunHead = 0.6;
    this.cases.push({
      a,
      x: p.x,
      y: p.y,
      z: p.z,
      vx: d.x * v + carry[0] * 0.6 + rnd(0.25),
      vy: d.y * v + 0.7,
      vz: d.z * v + carry[2] * 0.6 + rnd(0.25),
      r: Math.random() * 6,
      s: 14 + Math.random() * 16,
      t: 0,
      floor,
      rung: false,
      big,
    });
  }
  flash(x: number, y: number, z: number) {
    this.add({ x, y, z, s0: 0.6, s1: 5.5, life: 0.16, k: 4, r: 30, g: 28, b: 24 });
    this.add({ x, y, z, s0: 0.5, s1: 2.6, life: 0.22, k: 2, r: 16, g: 14, b: 11 });
    this.light(x, y, z, [26, 24, 20], 14, 0.28);
    for (let i = 0; i < 8 + this.level * 6; i++)
      this.add({
        x,
        y,
        z,
        vx: rnd(7),
        vy: rnd(7),
        vz: rnd(7),
        s0: 0.03,
        s1: 0.006,
        len: 0.05,
        life: 0.5,
        k: 1,
        r: 12,
        g: 9,
        b: 6,
        grav: 8,
      });
    this.puffs(x, y, z, 5, 1.1, [0.8, 0.8, 0.82], 0.4, 1.4);
  }
  puffs(x: number, y: number, z: number, n: number, size: number, c: V3, a: number, life: number, v = 1.6) {
    const g = this.gain;
    for (let i = 0; i < n; i++)
      this.add({
        x: x + rnd(0.2),
        y: y + rnd(0.15),
        z: z + rnd(0.2),
        vx: rnd(v),
        vy: rnd(v * 0.5) + 0.5,
        vz: rnd(v),
        s0: size * 0.35,
        s1: size * (1.2 + Math.random() * 0.6),
        life: life * (0.7 + Math.random() * 0.5),
        r: c[0] * g,
        g: c[1] * g,
        b: c[2] * g,
        a,
        drag: 2.4,
        spin: rnd(0.8),
      });
  }
  dash(x: number, y: number, z: number, d: V3) {
    this.puffs(x, y + 0.2, z, 5, 0.9, [0.75, 0.68, 0.58], 0.42, 0.6, 2);
    for (let i = 0; i < 8 + this.level * 4; i++)
      this.add({
        x: x + rnd(0.3),
        y: y + 0.5 + rnd(0.5),
        z: z + rnd(0.3),
        vx: -d[0] * 5 + rnd(1.2),
        vy: rnd(1),
        vz: -d[2] * 5 + rnd(1.2),
        s0: 0.02,
        s1: 0.004,
        len: 0.05,
        life: 0.35,
        k: 1,
        r: 10,
        g: 4.6,
        b: 1.4,
        grav: 2,
      });
    this.light(x, y + 0.6, z, [6, 3, 1], 5, 0.16);
  }
  /** Sounding: two readable rings on the ground plane and in the air. */
  ping(x: number, y: number, z: number, r: number) {
    this.add({ x, y: y + 0.1, z, s0: 0.5, s1: r * 2, life: 0.75, k: 3, rot: 0.035, r: 1.2, g: 3.6, b: 3.2, a: 0.8, hold: 1 });
    this.light(x, y + 0.3, z, [1.2, 4, 3.6], 7, 0.5);
  }
  blast(x: number, y: number, z: number) {
    this.light(x, y + 2, z, [70, 46, 26], 46, 1.1);
    this.add({ x, y: y + 1.5, z, s0: 3, s1: 34, life: 0.5, k: 4, r: 34, g: 24, b: 15 });
    this.add({ x, y: y + 0.5, z, s0: 2, s1: 60, life: 0.9, k: 3, rot: 0.06, r: 8, g: 6, b: 4, a: 0.7, hold: 1 });
    for (let i = 0; i < 26 + this.level * 16; i++) {
      const a = Math.random() * 6.28,
        v = 6 + Math.random() * 12;
      this.add({
        x,
        y: y + 0.6,
        z,
        vx: Math.cos(a) * v,
        vy: 5 + Math.random() * 10,
        vz: Math.sin(a) * v,
        s0: 0.1,
        s1: 0.02,
        len: 0.1,
        life: 1.1,
        k: 1,
        r: 14,
        g: 6,
        b: 1.6,
        grav: 12,
      });
    }
    for (let i = 0; i < 22; i++) {
      const a = Math.random() * 6.28,
        v = 2 + Math.random() * 7;
      this.add({
        x: x + rnd(1),
        y: y + 0.6 + Math.random() * 2,
        z: z + rnd(1),
        vx: Math.cos(a) * v,
        vy: 1.5 + Math.random() * 4,
        vz: Math.sin(a) * v,
        s0: 1.4,
        s1: 6.5,
        life: 2.2 + Math.random(),
        r: 0.2,
        g: 0.18,
        b: 0.17,
        a: 0.75,
        drag: 1.8,
        spin: rnd(0.4),
      });
    }
    this.mark(x, y + 0.02, z, 0, 1, 0, 7, 2);
  }
  debris(x: number, y: number, z: number, n: number, c: V3) {
    const g = this.gain;
    for (let i = 0; i < n; i++)
      this.add({
        x: x + rnd(0.8),
        y: y + rnd(0.8),
        z: z + rnd(0.8),
        vx: rnd(3),
        vy: 1 + Math.random() * 3,
        vz: rnd(3),
        s0: 0.05 + Math.random() * 0.09,
        s1: 0.04,
        life: 0.9,
        k: 5,
        r: c[0] * g,
        g: c[1] * g,
        b: c[2] * g,
        grav: 12,
        spin: rnd(14),
      });
    this.puffs(x, y, z, 6, 1.4, [0.6, 0.6, 0.62], 0.45, 1);
  }

  update(dt: number, ambient: number) {
    // Everything short-lived is drawn at least once, so a muzzle flash never vanishes between two slow frames.
    this.gain = Math.max(0.25, Math.min(1.5, ambient));
    const cam = this.e.cam.position;
    for (let i = this.parts.length - 1; i >= 0; i--) {
      const p = this.parts[i]!;
      p.t += p.t ? dt : Math.min(dt, p.life * 0.4);
      if (p.t >= p.life) {
        this.parts.splice(i, 1);
        continue;
      }
      const f = p.t / p.life,
        k = Math.exp(-p.drag * dt);
      p.vx *= k;
      p.vy = p.vy * k - p.grav * dt;
      p.vz *= k;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.rot += p.spin * dt;
      const s = p.s0 + (p.s1 - p.s0) * (1 - (1 - f) * (1 - f)),
        a = p.a * (p.k === 0 ? (f < 0.12 ? f / 0.12 : 1 - (f - 0.12) / 0.88) : p.k === 5 ? 1 : 1 - f);
      let ax = 0,
        ay = 0,
        az = 0;
      if (p.len > 0) {
        ax = p.vx * p.len;
        ay = p.vy * p.len;
        az = p.vz * p.len;
        const l = Math.hypot(ax, ay, az);
        if (l < 0.01) {
          ay = 0.01;
        }
      }
      (p.k === 0 || p.k === 5 ? this.soft : this.glow).push(
        p.x,
        p.y,
        p.z,
        s,
        ax,
        ay,
        az,
        p.hold ? p.rot : p.rot,
        p.r,
        p.g,
        p.b,
        a,
        p.k,
      );
    }
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const q = this.tracers[i]!,
        v = 330;
      const was = q.t * v;
      q.t += q.t ? dt : Math.min(dt, (q.d * 0.7) / v);
      const head = q.t * v,
        tail = Math.max(0, head - 9);
      if (tail > q.d) {
        this.tracers.splice(i, 1);
        continue;
      }
      if (q.whiz) {
        const c = (cam.x - q.x) * q.dx + (cam.y - q.y) * q.dy + (cam.z - q.z) * q.dz;
        if (c > was && c <= head && c < q.d) {
          const px = q.x + q.dx * c,
            py = q.y + q.dy * c,
            pz = q.z + q.dz * c,
            m = Math.hypot(px - cam.x, py - cam.y, pz - cam.z);
          if (m < 2.4) this.onWhiz(px, py, pz);
          q.whiz = false;
        }
      }
      const h = Math.min(head, q.d),
        l = h - tail;
      if (l <= 0.05) continue;
      const mid = tail + l / 2;
      this.glow.push(
        q.x + q.dx * mid,
        q.y + q.dy * mid,
        q.z + q.dz * mid,
        q.w,
        q.dx * l,
        q.dy * l,
        q.dz * l,
        0,
        q.c[0],
        q.c[1],
        q.c[2],
        0.75,
        1,
      );
    }
    for (let i = this.cases.length - 1; i >= 0; i--) {
      const c = this.cases[i]!;
      c.t += dt;
      if (c.t > 3.2) {
        c.a.visible = false;
        this.pool.push(c.a);
        this.cases.splice(i, 1);
        continue;
      }
      if (c.y > c.floor + 0.001 || c.vy > 0) {
        c.vy -= 11 * dt;
        c.x += c.vx * dt;
        c.y += c.vy * dt;
        c.z += c.vz * dt;
        c.r += c.s * dt;
        if (c.y <= c.floor) {
          c.y = c.floor;
          if (!c.rung) {
            c.rung = true;
            this.onBounce(c.x, c.y, c.z, c.big, 0);
          }
          if (c.vy < -0.8) {
            c.vy *= -0.32;
            c.vx *= 0.55;
            c.vz *= 0.55;
            c.s *= 0.5;
          } else {
            c.vy = 0;
            c.vx = c.vz = 0;
            c.r = 0;
          }
        }
      }
      const M = mul(move(c.x, c.y, c.z), mul(place(0, 0, 0, 0, c.s, 0), rotAxis(1, 0, 0, c.r)));
      for (let q = 0; q < 1; q++) {
        const b = c.a.bones;
        b[0] = M[0]!;
        b[1] = M[4]!;
        b[2] = M[8]!;
        b[4] = M[1]!;
        b[5] = M[5]!;
        b[6] = M[9]!;
        b[8] = M[2]!;
        b[9] = M[6]!;
        b[10] = M[10]!;
        b[12] = M[3]!;
        b[13] = M[7]!;
        b[14] = M[11]!;
      }
    }
    this.soft.flush();
    this.glow.flush();
    // The strongest three lights win.
    const U = this.e.U;
    for (let i = this.lights.length - 1; i >= 0; i--) {
      const l = this.lights[i]!;
      l.t += l.t ? dt : Math.min(dt, l.life * 0.4);
      if (l.t >= l.life) this.lights.splice(i, 1);
    }
    const best = this.lights
      .map((l) => ({
        l,
        k: ((1 - l.t / l.life) * l.r * l.rad) / (4 + (l.x - cam.x) ** 2 + (l.y - cam.y) ** 2 + (l.z - cam.z) ** 2),
      }))
      .sort((a, b) => b.k - a.k)
      .slice(0, this.level > 0 ? MAX_LIGHTS : 1);
    best.forEach(({ l }, i) => {
      const f = 1 - l.t / l.life;
      U.uPL.value[i]!.set(l.x, l.y, l.z, l.rad);
      U.uPC.value[i]!.set(l.r * f, l.g * f, l.b * f);
    });
    U.uPLN.value = best.length;
  }
}
