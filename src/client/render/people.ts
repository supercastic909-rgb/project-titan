// Everyone else. No canned animation: legs, arms and spine are solved every frame from what the server says the player
// is doing, and the head is locked to the hit volume, so what you see is what you can hit.
import * as T from 'three';
import { Actor, type ActorKit, type Model } from './actors.ts';
import { mul, move, place, rotAxis, type Grip, type M34, type V3 } from './hand.ts';
import { put } from './viewmodel.ts';
import { clamp01, ease } from './anim.ts';
import { COMMON, THROUGH } from './glsl.ts';
import type { Engine } from './engine.ts';
import { F_ALL, F_SIGHT, newHit, type World } from '../../shared/collision.ts';
import { bend, hipTurn, legAt, RIG, SINK, type Stride } from '../../shared/hitbox.ts';
import { GF, type RosterRow } from '../../shared/net/protocol.ts';
import type { Shown } from '../net/session.ts';
import { AGENTS } from '../../shared/agents.ts';
import { WEAPONS } from '../../shared/weapons.ts';
import { lerp, lerpAngle } from '../../shared/math.ts';

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  addS = (a: V3, b: V3, s: number): V3 => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s],
  cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  unit = (a: V3): V3 => {
    const l = Math.hypot(a[0], a[1], a[2]) || 1;
    return [a[0] / l, a[1] / l, a[2] / l];
  };
const at = (m: M34, p: V3): V3 => [
    m[0]! * p[0] + m[1]! * p[1] + m[2]! * p[2] + m[3]!,
    m[4]! * p[0] + m[5]! * p[1] + m[6]! * p[2] + m[7]!,
    m[8]! * p[0] + m[9]! * p[1] + m[10]! * p[2] + m[11]!,
  ],
  turn = (m: M34, p: V3): V3 => [
    m[0]! * p[0] + m[1]! * p[1] + m[2]! * p[2],
    m[4]! * p[0] + m[5]! * p[1] + m[6]! * p[2],
    m[8]! * p[0] + m[9]! * p[1] + m[10]! * p[2],
  ];
/** Rotation taking the bind frame (d0, n0) to (d1, n1), pivoting on joint J placed at o. */
function aimBone(o: V3, d1: V3, n1: V3, d0: V3, n0: V3, J: V3): M34 {
  const a = unit(d1),
    c = unit(cross(a, n1)),
    b = cross(c, a),
    A = unit(d0),
    C = unit(cross(A, n0)),
    B = cross(C, A),
    r: number[] = [];
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) r.push(a[i]! * A[j]! + b[i]! * B[j]! + c[i]! * C[j]!);
  const q: V3 = [
    r[0]! * J[0] + r[1]! * J[1] + r[2]! * J[2],
    r[3]! * J[0] + r[4]! * J[1] + r[5]! * J[2],
    r[6]! * J[0] + r[7]! * J[1] + r[8]! * J[2],
  ];
  return [r[0]!, r[1]!, r[2]!, o[0] - q[0], r[3]!, r[4]!, r[5]!, o[1] - q[1], r[6]!, r[7]!, r[8]!, o[2] - q[2]];
}
const LEG = [RIG.thigh, RIG.shin],
  ARM = [0.279, 0.259];
const HOLD: Record<string, { off: V3; rot: V3 }> = {
    rivet: { off: [0.045, -0.125, -0.47], rot: [0, 0, 0] },
    anvil: { off: [0.045, -0.125, -0.46], rot: [0, 0, 0] },
    tine: { off: [0.2, -0.3, -0.36], rot: [0.5, 0.3, -0.3] },
  },
  RIFLE = { off: [0.105, -0.185, -0.385] as V3, rot: [0, 0, 0] as V3 };
const PIV: [number, number][] = [
    [0, 1],
    [1, 2],
    [1, 3],
    [1, 4],
    [3, 4],
    [0, 9],
    [0, 10],
    [9, 10],
    [3, 9],
    [4, 10],
    [3, 10],
    [4, 9],
    [3, 5],
    [5, 7],
    [4, 6],
    [6, 8],
    [9, 11],
    [11, 13],
    [10, 12],
    [12, 14],
    [2, 0],
  ],
  FAR: [number, number, number][] = [
    [2, 3, 0.2],
    [2, 4, 0.2],
    [11, 12, 0.16],
    [13, 14, 0.16],
    [7, 0, 0.22],
    [8, 0, 0.22],
    [13, 9, 0.42],
    [14, 10, 0.42],
    [5, 0, 0.26],
    [6, 0, 0.26],
    [11, 1, 0.42],
    [12, 1, 0.42],
    [7, 2, 0.22],
    [8, 2, 0.22],
  ];

interface Doll {
  p: Float64Array;
  q: Float64Array;
  len: number[];
  t: number;
  acc: number;
  still: number;
}
class Person {
  body: Actor;
  gun: Actor;
  ghost: T.Mesh;
  J: V3[];
  M: M34[] = [];
  g: Shown | null = null;
  team = 0;
  agent = -1;
  phase = 0;
  hipYaw = 0;
  speed = 0;
  move = 0;
  mx = 0;
  mz = 0;
  air = 0;
  since = 9;
  rel = 0;
  relT = 0;
  act = 0;
  slide = 0;
  flinch = 0;
  fx = 0;
  fz = 0;
  sun = 1;
  sunHead = 1;
  tick = 0;
  doll: Doll | null = null;
  seen = 0;
  muzzle: V3 = [0, 0, 0];
  gunM: M34 = place();
  alive = false;
  enemy = false;
  feet = 0;
  land = 0;
  wasGround = true;
  blob: T.Mesh;
  constructor(e: Engine, kit: ActorKit, body: Model, gun: Model, xray: T.Material, blob: T.Mesh) {
    this.body = new Actor(kit, body, { cast: true, outline: true }).add(e.scene);
    this.gun = new Actor(kit, gun, { cast: true, outline: true }).add(e.scene);
    this.J = body.meta.joints as V3[];
    this.ghost = new T.Mesh(body.geo[1] ?? body.geo[0], xray);
    this.ghost.frustumCulled = false;
    this.ghost.matrixAutoUpdate = false;
    this.ghost.renderOrder = 40;
    this.ghost.visible = false;
    const b = this.body;
    this.ghost.onBeforeRender = (_r, _s, _c, _g, m) => {
      const u = (m as T.RawShaderMaterial).uniforms;
      u.uBones!.value = b.bones;
      (m as T.RawShaderMaterial).uniformsNeedUpdate = true;
    };
    e.scene.add(this.ghost);
    this.blob = blob;
    e.scene.add(blob);
  }
  hide() {
    this.body.visible = this.gun.visible = this.ghost.visible = this.blob.visible = false;
    if (this.body.outline) this.body.outline.visible = false;
    if (this.gun.outline) this.gun.outline.visible = false;
  }
  remove() {
    this.body.remove();
    this.gun.remove();
    this.ghost.removeFromParent();
    this.blob.removeFromParent();
  }
}
export interface PeopleOpts {
  myTeam: number;
  ffa: boolean;
  outline: boolean;
  enemy: [number, number, number];
  ally: [number, number, number];
  zoom: number;
  lodBias: number;
  shadows: boolean;
}

export class People {
  all = new Map<number, Person>();
  private e: Engine;
  private kit: ActorKit;
  private guns: Map<string, Model>;
  private bodies: Map<string, Model>;
  private xray: T.RawShaderMaterial;
  private blobMat: T.RawShaderMaterial;
  private blobGeo: T.BufferGeometry;
  private hit = newHit();
  private frame = 0;
  private clock = 0;
  onStep: (pid: number, x: number, y: number, z: number, vol: number) => void = () => {};
  constructor(e: Engine, kit: ActorKit, guns: Map<string, Model>, bodies: Map<string, Model>) {
    this.e = e;
    this.kit = kit;
    this.guns = guns;
    this.bodies = bodies;
    this.xray = e.material(
      `in vec3 position; in vec4 nrm; in vec4 skin; uniform mat4 viewMatrix, projectionMatrix; uniform mat4 uBones[24]; uniform vec3 uCam; out vec3 vN; out vec3 vP; void main(){ mat4 b=uBones[int(skin.x+.5)]*(skin.z/255.)+uBones[int(skin.y+.5)]*(skin.w/255.); vec4 p=b*vec4(position,1.); vP=p.xyz; vN=mat3(b)*nrm.xyz; gl_Position=projectionMatrix*viewMatrix*vec4(p.xyz,1.); gl_Position.z-=.0004*gl_Position.w; }`,
      `precision highp float; uniform vec3 uCam, uInk; in vec3 vN; in vec3 vP; out vec4 o; void main(){ float f=1.-abs(dot(normalize(vN),normalize(uCam-vP))); o=vec4(uInk*(.35+2.4*f*f),.30+.55*f*f); }`,
      {
        transparent: true,
        uniforms: { uBones: { value: new Float32Array(16 * 24) }, uInk: { value: new T.Vector3(2.2, 0.35, 0.2) } },
      },
    );
    this.xray.depthFunc = T.GreaterDepth;
    this.xray.depthWrite = false;
    this.blobGeo = new T.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    this.blobMat = e.material(
      `in vec3 position; uniform mat4 modelMatrix, viewMatrix, projectionMatrix; out vec2 v; out vec3 vP; void main(){ v=position.xz*2.; vec4 p=modelMatrix*vec4(position,1.); vP=p.xyz; gl_Position=projectionMatrix*viewMatrix*p; }`,
      `${COMMON}${THROUGH} in vec2 v; in vec3 vP; out vec4 o; void main(){ float d=length(v); o=vec4(0.,0.,0.,.46*pow(max(0.,1.-d),1.5)*through(vP)); }`,
      { transparent: true, offset: -4 },
    );
  }
  reset() {
    for (const p of this.all.values()) p.remove();
    this.all.clear();
  }
  private get(id: number, r: RosterRow | undefined): Person {
    let p = this.all.get(id);
    const ag = r?.agent ?? 0,
      key = AGENTS[ag]!.key;
    if (!p) {
      p = new Person(
        this.e,
        this.kit,
        this.bodies.get(key)!,
        this.guns.get('rivet')!,
        this.xray,
        new T.Mesh(this.blobGeo, this.blobMat),
      );
      this.all.set(id, p);
    }
    if (p.agent !== ag && !p.doll) {
      p.agent = ag;
      p.body.setModel(this.bodies.get(key)!);
      p.J = p.body.model.meta.joints as V3[];
      p.body.paint = AGENTS[ag]!.tint;
    }
    return p;
  }
  /** A shot by someone else: kick the gun and return the muzzle in world space (or null if not drawn). */
  shot(id: number): V3 | null {
    const p = this.all.get(id);
    if (!p || !p.alive) return null;
    p.since = 0;
    return p.muzzle;
  }
  hurt(id: number, dx: number, dz: number) {
    const p = this.all.get(id);
    if (p) {
      p.flinch = 1;
      p.fx = dx;
      p.fz = dz;
    }
  }

  update(dt: number, shown: Map<number, Shown>, roster: RosterRow[], world: World, o: PeopleOpts) {
    this.frame++;
    this.clock += dt;
    const cam = this.e.cam.position;
    for (const p of this.all.values()) p.g = null;
    for (const g of shown.values()) {
      const r = roster.find((q) => q.id === g.id),
        p = this.get(g.id, r);
      if (p.doll) {
        p.doll = null;
        p.hide();
      }
      if (!p.alive || p.seen < this.frame - 20) {
        p.hipYaw = g.yaw;
        p.sun = -1;
        p.rel = 0;
      }
      p.alive = true;
      p.g = g;
      p.seen = this.frame;
      p.team = r?.team ?? 0;
      p.enemy = o.ffa || p.team !== o.myTeam;
    }
    for (const [id, p] of this.all) {
      if (p.doll) {
        if (!this.ragdoll(p, dt, world)) {
          p.remove();
          this.all.delete(id);
        }
        continue;
      }
      if (!p.g) {
        p.alive = false;
        p.hide();
        if (p.seen < this.frame - 1200) {
          p.remove();
          this.all.delete(id);
        }
        continue;
      }
      this.pose(p, dt, p.g, o);
      this.light(p, world, id, dt);
      const d = Math.hypot(p.g.x - cam.x, p.g.y - cam.y, p.g.z - cam.z) / o.zoom,
        lod = (d > 38 ? 2 : d > 15 ? 1 : 0) + o.lodBias;
      p.body.setLod(lod);
      p.gun.setLod(lod + (d > 7 ? 1 : 0));
      p.body.visible = p.gun.visible = true;
      const rim = p.body.rim,
        c = p.enemy ? o.enemy : o.ally,
        k = p.enemy ? 0.5 : 0.26;
      rim.r = c[0];
      rim.g = c[1];
      rim.b = c[2];
      rim.k = k;
      Object.assign(p.gun.rim, rim, { k: k * 0.6 });
      const line = p.enemy && o.outline;
      p.body.outline!.visible = p.gun.outline!.visible = line;
      p.body.fade = p.gun.fade = p.g.flags & GF.safe ? 0.35 + 0.1 * Math.sin(this.clock * 12) : 0;
      p.ghost.visible = !!(p.g.flags & GF.outline) && p.enemy;
      if (p.ghost.visible) {
        p.ghost.geometry = p.body.model.geo[Math.min(1, p.body.model.geo.length - 1)]!;
        (this.xray.uniforms.uInk!.value as T.Vector3).set(c[0] * 2.4, c[1] * 2.4, c[2] * 2.4);
      }
      p.blob.visible = !o.shadows;
      if (!o.shadows) {
        world.trace(p.g.x, p.g.y + 0.4, p.g.z, 0, -4, 0, 0, 0, 0, F_ALL, this.hit);
        p.blob.position.set(p.g.x, p.g.y + 0.4 - this.hit.t * 4 + 0.015, p.g.z);
        const s = 1.35 * (1 - 0.6 * this.hit.t);
        p.blob.scale.set(s, 1, s);
        p.blob.updateMatrix();
      }
    }
  }
  private light(p: Person, w: World, id: number, dt: number) {
    const near = 1 - Math.exp(-dt * 17),
      g = p.g!,
      s = this.e.U.uSun.value;
    if (p.sun < 0 || (this.frame + id) % 5 === 0) {
      const f = w.blocked(g.x, g.y + 0.25, g.z, g.x + s.x * 60, g.y + 0.25 + s.y * 60, g.z + s.z * 60, F_SIGHT) ? 0 : 1,
        y = g.y + 1.55 - 0.55 * g.crouch,
        h = w.blocked(g.x, y, g.z, g.x + s.x * 60, y + s.y * 60, g.z + s.z * 60, F_SIGHT) ? 0 : 1;
      if (p.sun < 0) {
        p.sun = f;
        p.sunHead = h;
        p.body.sunFeet = f;
        p.body.sunHead = h;
      }
      p.sun = f;
      p.sunHead = h;
    }
    const b = p.body;
    b.sunFeet += (p.sun - b.sunFeet) * near;
    b.sunHead += (p.sunHead - b.sunHead) * near;
    b.footY = g.y;
    this.e.ambientAt(g.x, g.y + 1.0, g.z, b.amb);
    p.gun.amb = b.amb;
    p.gun.sunFeet = b.sunFeet;
    p.gun.sunHead = b.sunHead;
    p.gun.footY = g.y;
  }

  private pose(p: Person, dt: number, g: Shown, o: PeopleOpts) {
    const J = p.J,
      k = ease(g.crouch),
      cy = Math.cos(g.yaw),
      sy = Math.sin(g.yaw),
      ground = !!(g.flags & GF.ground),
      v = Math.hypot(g.vx, g.vz);
    let mr = g.vx * cy - g.vz * sy,
      mf = -(g.vx * sy + g.vz * cy); // right and forward speed in view space
    p.mx += (mr - p.mx) * Math.min(1, dt * 12);
    p.mz += (mf - p.mz) * Math.min(1, dt * 12);
    mr = p.mx;
    mf = p.mz;
    p.move += ((ground ? clamp01(v / 2.2) : 0) - p.move) * Math.min(1, dt * 10);
    p.air += ((ground ? 0 : 1) - p.air) * Math.min(1, dt * 14);
    const sl = g.flags & GF.slide ? 1 : 0;
    p.slide += (sl - p.slide) * Math.min(1, dt * 14);
    if (ground && !p.wasGround) p.land = 1;
    p.wasGround = ground;
    p.land = Math.max(0, p.land - dt * 4);
    p.phase = g.gait;
    p.since += dt;
    p.flinch = Math.max(0, p.flinch - dt * 5);
    const w = WEAPONS[g.w] ?? WEAPONS[1]!,
      sprint = ease(g.sprint);
    // Hips turn towards the direction of travel; the chest keeps facing where the player looks.
    let hy = v > 0.6 ? hipTurn(mr, mf) * (1 - p.slide) : 0;
    if (v <= 0.6) {
      let d = p.hipYaw - g.yaw;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      hy = Math.max(-0.75, Math.min(0.75, d));
      if (Math.abs(d) < 0.75) {
        /* feet stay planted while looking around */
      }
    }
    p.hipYaw = lerpAngle(p.hipYaw, g.yaw + hy, v > 0.6 ? Math.min(1, dt * 11) : Math.abs(hy) >= 0.75 ? Math.min(1, dt * 9) : 0);
    let q = p.hipYaw - g.yaw;
    q = Math.atan2(Math.sin(q), Math.cos(q));
    q = Math.max(-1, Math.min(1, q));
    const bob = Math.abs(Math.sin(p.phase)) * 0.035 * p.move * (1 - k * 0.6),
      sway = Math.sin(p.phase) * 0.025 * p.move,
      headY = lerp(RIG.headStand, RIG.headCrouch, g.crouch),
      fwd = -RIG.leanCrouch * g.crouch,
      runLean = 0.1 * p.move * clamp01(mf / 4) + 0.1 * sprint,
      sideLean = -mr * 0.012 * p.move,
      L1 = 0.1 + 0.52 * k + runLean - p.slide * 0.55,
      L2 = L1 * 0.9 + g.pitch * -0.3 + p.flinch * 0.1;
    let hip = mul(
        place(0, 0.95, 0),
        mul(rotAxis(0, 1, 0, q), mul(rotAxis(1, 0, 0, -L1 * 0.35), rotAxis(0, 0, 1, sway + sideLean))),
      ),
      spine = mul(mul(hip, move(...sub(J[1]!, J[0]!))), mul(rotAxis(0, 1, 0, -q * 0.5), rotAxis(1, 0, 0, -L1 * 0.5))),
      chest = mul(
        mul(spine, move(...sub(J[2]!, J[1]!))),
        mul(rotAxis(0, 1, 0, -q * 0.5 + (w.slot === 1 ? -0.22 : 0) * (1 - sprint)), rotAxis(1, 0, 0, -L2 * 0.55)),
      );
    const head = mul(move(0, headY - 0.02, fwd - 0.015), mul(rotAxis(0, 1, 0, 0), rotAxis(1, 0, 0, g.pitch * 0.85))),
      neck = at(head, [0, -0.125, 0.012]),
      N = at(chest, sub(J[3]!, J[2]!)),
      D = sub(neck, N);
    const sink = SINK * p.move * (1 - p.air) * (1 - p.slide),
      S = move(D[0], D[1], D[2]);
    hip = mul(move(0, -sink, 0), mul(S, hip));
    spine = mul(move(0, -sink * 0.5, 0), mul(S, spine));
    chest = mul(S, chest);
    const M = p.M;
    M[0] = mul(hip, move(-J[0]![0], -J[0]![1], -J[0]![2]));
    M[1] = mul(spine, move(-J[1]![0], -J[1]![1], -J[1]![2]));
    M[2] = mul(chest, move(-J[2]![0], -J[2]![1], -J[2]![2]));
    const HM = mul(
      move(neck[0], neck[1], neck[2]),
      mul(rotAxis(0, 0, 1, Math.sin(p.phase) * 0.02 * p.move), rotAxis(1, 0, 0, g.pitch * 0.85)),
    );
    M[3] = mul(HM, move(-J[3]![0], -J[3]![1], -J[3]![2]));
    // Legs
    const stride: Stride = {
      phase: p.phase,
      right: mr,
      ahead: mf,
      move: p.move,
      crouch: k,
      hips: q,
      air: p.air,
      slide: p.slide,
      side: D[0],
      back: D[2],
    };
    for (const s of [-1, 1] as const) {
      const b = s < 0 ? 10 : 13,
        root = at(hip, sub(J[b]!, J[0]!)),
        { foot: f, knee: kn, pole, toe } = legAt(s, root, stride),
        d0 = sub(J[b + 1]!, J[b]!),
        d1 = sub(J[b + 2]!, J[b + 1]!),
        Z: V3 = [0, 0, -1];
      M[b] = aimBone(root, sub(kn, root), pole, d0, Z, J[b]!);
      M[b + 1] = aimBone(kn, sub(f, kn), pole, d1, Z, J[b + 1]!);
      M[b + 2] = mul(
        mul(move(...f), mul(rotAxis(0, 1, 0, q - s * 0.16), rotAxis(1, 0, 0, toe))),
        move(-J[b + 2]![0], -J[b + 2]![1], -J[b + 2]![2]),
      );
    }
    // Weapon and arms
    const key = w.key,
      gm = this.guns.get(key)!;
    if (p.gun.model !== gm) p.gun.setModel(gm);
    const H = HOLD[key] ?? RIFLE,
      meta = gm.meta as unknown as { hands?: Record<string, Grip>; muzzle: V3; parts: Record<string, V3> },
      eye = headY - 0.02,
      rc = p.since < 0.25 ? Math.exp(-p.since * 16) : 0,
      relOn = !!(g.flags & GF.reload),
      busy = !!(g.flags & (GF.cast | GF.use));
    p.rel += ((relOn ? 1 : 0) - p.rel) * Math.min(1, dt * 9);
    p.relT = relOn ? p.relT + dt : 0;
    p.act += ((busy ? 1 : 0) - p.act) * Math.min(1, dt * 9);
    let G = mul(
      place(0, eye - 0.02, fwd - 0.01, g.pitch, 0, 0),
      place(H.off[0], H.off[1], H.off[2] + rc * 0.035, H.rot[0] + rc * 0.05, H.rot[1], H.rot[2]),
    );
    const low = mul(
      place(0, eye, fwd, g.pitch * 0.4, 0, 0),
      w.slot === 2
        ? place(0.1, -0.34, -0.36, -0.55, 0.15, 0)
        : w.slot === 3
          ? place(0.26, -0.44, -0.2, -0.4, 0, 0)
          : place(0.12, -0.36, -0.28, -0.42, 0.85, 0.15),
    );
    const mixM = (a: M34, b: M34, t: number): M34 => {
      if (t <= 0.001) return a;
      const r = a.map((x, i) => x + (b[i]! - x) * t);
      const X = unit([r[0]!, r[4]!, r[8]!]),
        Yt: V3 = [r[1]!, r[5]!, r[9]!],
        Zz = unit(cross(X, Yt)),
        Y = cross(Zz, X);
      return [X[0], Y[0], Zz[0], r[3]!, X[1], Y[1], Zz[1], r[7]!, X[2], Y[2], Zz[2], r[11]!];
    };
    G = mixM(G, low, Math.max(sprint, p.act * 0.85));
    if (p.rel > 0.01) G = mixM(G, mul(G, place(-0.05, -0.02, 0.05, 0.3, 0.1, -0.45)), p.rel);
    G[7] = G[7]! - bob * 0.6;
    p.gunM = G;
    const grip = (h: Grip | undefined, alt: V3): V3 => (h ? at(G, [h.m[3]! * 0.62, h.m[7]!, h.m[11]!]) : at(G, alt));
    for (const s of [1, -1] as const) {
      const a = s > 0 ? 7 : 4,
        sh = at(chest, sub(J[a]!, J[2]!));
      let wr = s > 0 ? grip(meta.hands?.R, [0.02, -0.03, 0.12]) : grip(meta.hands?.L, [-0.03, -0.03, -0.2]),
        dir: V3,
        nrm: V3;
      if (s > 0) {
        dir = turn(G, [-0.1, -0.3, -1]);
        nrm = turn(G, [1, 0, -0.1]);
        if (key === 'tine') {
          dir = turn(G, [-0.2, -0.9, -0.5]);
          nrm = turn(G, [1, 0, 0]);
        }
      } else {
        dir = turn(G, w.slot === 2 ? [0.35, 0.05, -1] : [0.55, 0.1, -0.85]);
        nrm = turn(G, w.slot === 2 ? [-1, -0.2, 0] : [-0.45, -0.9, 0]);
      }
      if (s < 0) {
        if (key === 'tine' || p.act > 0.02) {
          const t = key === 'tine' ? Math.max(p.act, 0.999) : p.act,
            up = p.act > 0.02 ? 1 : 0,
            side = at(chest, [-0.3 + 0.12 * up, -0.32 + 0.38 * up + (g.flags & GF.use ? -0.35 : 0), -0.1 - 0.34 * up]);
          wr = [lerp(wr[0], side[0], t), lerp(wr[1], side[1], t), lerp(wr[2], side[2], t)];
          dir = [lerp(dir[0], 0, t), lerp(dir[1], up ? 0.3 : -1, t), lerp(dir[2], up ? -1 : -0.2, t)];
          nrm = [-1, 0, 0];
        }
        if (p.rel > 0.02) {
          const c = Math.min(1, p.relT / Math.max(0.4, w.reload)),
            dn = Math.sin(Math.min(1, c * 1.6) * Math.PI),
            m2 = at(G, [-0.03, -0.1 - 0.16 * dn, -0.02]);
          wr = [lerp(wr[0], m2[0], p.rel), lerp(wr[1], m2[1], p.rel), lerp(wr[2], m2[2], p.rel)];
        }
      }
      const far = Math.hypot(wr[0] - sh[0], wr[1] - sh[1], wr[2] - sh[2]),
        mx = 0.532;
      if (far > mx) {
        const u = mx / far;
        wr = [sh[0] + (wr[0] - sh[0]) * u, sh[1] + (wr[1] - sh[1]) * u, sh[2] + (wr[2] - sh[2]) * u];
      }
      const pole: V3 = [s * (w.slot === 2 ? 0.75 : 0.55), -1, 0.15],
        el = bend(sh, wr, ARM[0]!, ARM[1]!, pole),
        d0 = sub(J[a + 1]!, J[a]!),
        n0: V3 = [0.784 * s, 0.62, 0];
      M[a] = aimBone(sh, sub(el, sh), pole, d0, n0, J[a]!);
      M[a + 1] = aimBone(el, sub(wr, el), pole, sub(J[a + 2]!, J[a + 1]!), n0, J[a + 1]!);
      M[a + 2] = aimBone(wr, dir, nrm, [0.62 * s, -0.784, 0], n0, J[a + 2]!);
    }
    const W = place(g.x, g.y, g.z, 0, g.yaw, 0);
    for (let i = 0; i < 16; i++) {
      M[i] = mul(W, M[i]!);
      put(p.body.bones, i, M[i]!);
    }
    const GW = mul(W, G);
    gm.bones.forEach((n, i) =>
      put(
        p.gun.bones,
        i,
        n === 'shell' || n === 'loader' ? HIDE : n === 'slide' && rc > 0.2 ? mul(GW, move(0, 0, meta.parts.slide![2])) : GW,
      ),
    );
    p.muzzle = at(GW, meta.muzzle);
    void o;
  }

  /** Turn a living pose into a falling body. dir = where the bullet was going. */
  die(id: number, dir: V3, force: number, head: boolean, vel: V3) {
    const p = this.all.get(id);
    if (!p || p.doll || p.M.length < 16) return;
    const J = p.J,
      P: V3[] = [
        at(p.M[0]!, J[0]!),
        at(p.M[2]!, [0, 1.46, 0]),
        at(p.M[3]!, [0, 1.66, 0]),
        at(p.M[4]!, J[4]!),
        at(p.M[7]!, J[7]!),
        at(p.M[5]!, J[5]!),
        at(p.M[8]!, J[8]!),
        at(p.M[6]!, J[6]!),
        at(p.M[9]!, J[9]!),
        at(p.M[10]!, J[10]!),
        at(p.M[13]!, J[13]!),
        at(p.M[11]!, J[11]!),
        at(p.M[14]!, J[14]!),
        at(p.M[12]!, J[12]!),
        at(p.M[15]!, J[15]!),
      ];
    const d: Doll = { p: new Float64Array(45), q: new Float64Array(45), len: [], t: 0, acc: 0, still: 0 },
      h = 1 / 60;
    P.forEach((a, i) => {
      const up = i <= 6 || i === 7 || i === 8 ? 1 : 0.25,
        k = force * up * (head ? (i === 2 ? 1.9 : 0.7) : i === 1 || i === 3 || i === 4 ? 1.3 : 0.8);
      for (let c = 0; c < 3; c++) {
        d.p[i * 3 + c] = a[c]!;
        d.q[i * 3 + c] = a[c]! - (vel[c]! * 0.8 + dir[c]! * k + (c === 1 ? 0.4 : 0)) * h;
      }
    });
    d.len = PIV.map(([a, b]) => Math.hypot(...sub(P[a]!, P[b]!)));
    [
      [11, 9, LEG[0]!],
      [13, 11, LEG[1]!],
    ].forEach(() => {});
    p.doll = d;
    p.alive = false;
    p.g = null;
    p.gun.visible = false;
    if (p.gun.outline) p.gun.outline.visible = false;
    p.body.outline!.visible = false;
    p.ghost.visible = p.blob.visible = false;
    p.body.rim.k *= 0.35;
  }
  private ragdoll(p: Person, dt: number, w: World): boolean {
    const d = p.doll!,
      P = d.p,
      Q = d.q;
    d.t += dt;
    if (d.t > 9) return false;
    p.body.fade = clamp01((d.t - 7.4) / 1.5);
    d.acc = Math.min(d.acc + dt, 0.1);
    const h = 1 / 60;
    while (d.acc >= h) {
      d.acc -= h;
      if (d.still > 40 || d.t > 5) continue;
      let mv = 0;
      for (let i = 0; i < 15; i++) {
        const o = i * 3,
          x = P[o]!,
          y = P[o + 1]!,
          z = P[o + 2]!,
          vx = (x - Q[o]!) * 0.985,
          vy = (y - Q[o + 1]!) * 0.985 - 13 * h * h,
          vz = (z - Q[o + 2]!) * 0.985;
        Q[o] = x;
        Q[o + 1] = y;
        Q[o + 2] = z;
        P[o] = x + vx;
        P[o + 1] = y + vy;
        P[o + 2] = z + vz;
        mv = Math.max(mv, Math.abs(vx) + Math.abs(vy) + Math.abs(vz));
      }
      for (let it = 0; it < 5; it++) {
        PIV.forEach(([a, b], i) => {
          const A = a * 3,
            B = b * 3,
            x = P[B]! - P[A]!,
            y = P[B + 1]! - P[A + 1]!,
            z = P[B + 2]! - P[A + 2]!,
            l = Math.hypot(x, y, z) || 1e-6,
            e = ((l - d.len[i]!) / l) * 0.5;
          P[A]! += x * e;
          P[A + 1]! += y * e;
          P[A + 2]! += z * e;
          P[B]! -= x * e;
          P[B + 1]! -= y * e;
          P[B + 2]! -= z * e;
        });
        for (const [a, b, m] of FAR) {
          const A = a * 3,
            B = b * 3,
            x = P[B]! - P[A]!,
            y = P[B + 1]! - P[A + 1]!,
            z = P[B + 2]! - P[A + 2]!,
            l = Math.hypot(x, y, z) || 1e-6;
          if (l >= m) continue;
          const e = ((l - m) / l) * 0.4;
          P[A]! += x * e;
          P[A + 1]! += y * e;
          P[A + 2]! += z * e;
          P[B]! -= x * e;
          P[B + 1]! -= y * e;
          P[B + 2]! -= z * e;
        }
      }
      for (let i = 0; i < 15; i++) {
        const o = i * 3,
          r = i === 0 || i === 1 ? 0.1 : i === 2 ? 0.09 : 0.05,
          H = this.hit;
        for (let c = 0; c < 2; c++) {
          const dx = P[o]! - Q[o]!,
            dy = P[o + 1]! - Q[o + 1]!,
            dz = P[o + 2]! - Q[o + 2]!;
          w.trace(Q[o]!, Q[o + 1]!, Q[o + 2]!, dx, dy, dz, r, r, r, F_ALL, H);
          if (H.startSolid) {
            P[o] = Q[o]!;
            P[o + 1] = Q[o + 1]! + 0.004;
            P[o + 2] = Q[o + 2]!;
            break;
          }
          if (H.t >= 1) break;
          const hx = Q[o]! + dx * H.t,
            hy = Q[o + 1]! + dy * H.t,
            hz = Q[o + 2]! + dz * H.t,
            rx = P[o]! - hx,
            ry = P[o + 1]! - hy,
            rz = P[o + 2]! - hz,
            n = rx * H.nx + ry * H.ny + rz * H.nz,
            fr = 0.42;
          P[o] = hx + (rx - n * H.nx) * fr;
          P[o + 1] = hy + (ry - n * H.ny) * fr;
          P[o + 2] = hz + (rz - n * H.nz) * fr;
          const kx = P[o]! - Q[o]!,
            ky = P[o + 1]! - Q[o + 1]!,
            kz = P[o + 2]! - Q[o + 2]!,
            nn = kx * H.nx + ky * H.ny + kz * H.nz;
          if (nn < 0) {
            P[o]! -= nn * H.nx;
            P[o + 1]! -= nn * H.ny;
            P[o + 2]! -= nn * H.nz;
          }
        }
      }
      d.still = mv < 0.004 ? d.still + 1 : 0;
    }
    const g = (i: number): V3 => [P[i * 3]!, P[i * 3 + 1]!, P[i * 3 + 2]!],
      J = p.J,
      M = p.M,
      frame = (o: V3, x: V3, up: V3, j: V3): M34 => {
        const u = unit(up),
          z = unit(cross(x, u)),
          X = cross(u, z);
        return mul([X[0], u[0], z[0], o[0], X[1], u[1], z[1], o[1], X[2], u[2], z[2], o[2]], move(-j[0], -j[1], -j[2]));
      },
      sx = sub(g(4), g(3)),
      hx = sub(g(10), g(9)),
      up = sub(g(1), g(0));
    M[0] = frame(g(0), hx, up, J[0]!);
    const mid = addS(g(0), up, 0.27);
    M[1] = frame(mid, [(hx[0] + sx[0]) / 2, (hx[1] + sx[1]) / 2, (hx[2] + sx[2]) / 2], up, J[1]!);
    M[2] = frame(addS(g(0), up, 0.57), sx, up, J[2]!);
    M[3] = frame(addS(g(1), sub(g(2), g(1)), 0.35), sx, sub(g(2), g(1)), J[3]!);
    const front = unit(cross(up, sx));
    for (const s of [-1, 1] as const) {
      const [a, b, c] = s < 0 ? [3, 5, 7] : [4, 6, 8],
        ai = s < 0 ? 4 : 7,
        A = g(a!),
        B = g(b!),
        C = g(c!),
        out: V3 = [sx[0] * s - front[0] * 0.3, sx[1] * s - front[1] * 0.3, sx[2] * s - front[2] * 0.3],
        n0: V3 = [0.784 * s, 0.62, 0];
      M[ai] = aimBone(A, sub(B, A), out, sub(J[ai + 1]!, J[ai]!), n0, J[ai]!);
      M[ai + 1] = aimBone(B, sub(C, B), out, sub(J[ai + 2]!, J[ai + 1]!), n0, J[ai + 1]!);
      M[ai + 2] = aimBone(C, sub(C, B), out, [0.62 * s, -0.784, 0], n0, J[ai + 2]!);
      const [e, f, h2] = s < 0 ? [9, 11, 13] : [10, 12, 14],
        li = s < 0 ? 10 : 13,
        E = g(e!),
        F = g(f!),
        K = g(h2!),
        Z: V3 = [0, 0, -1];
      M[li] = aimBone(E, sub(F, E), front, sub(J[li + 1]!, J[li]!), Z, J[li]!);
      M[li + 1] = aimBone(F, sub(K, F), front, sub(J[li + 2]!, J[li + 1]!), Z, J[li + 1]!);
      M[li + 2] = aimBone(K, sub(K, F), front, [0, -1, 0], Z, J[li + 2]!);
    }
    for (let i = 0; i < 16; i++) put(p.body.bones, i, M[i]!);
    p.body.visible = true;
    const c = g(0);
    this.e.ambientAt(c[0], c[1] + 0.2, c[2], p.body.amb);
    return true;
  }
  /** Head positions for name tags and markers. */
  tag(id: number): V3 | null {
    const p = this.all.get(id);
    return p && p.alive && p.g ? [p.g.x, p.g.y + lerp(RIG.headStand, RIG.headCrouch, p.g.crouch) + 0.34, p.g.z] : null;
  }
}
const HIDE: M34 = [0, 0, 0, 0, 0, 0, 0, -999, 0, 0, 0, 0];
