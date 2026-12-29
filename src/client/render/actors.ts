// Everything that moves: characters, weapons, arms, devices. One vertex format, one shader, one bone palette per object.
import * as T from 'three';
import { COMMON, MAX_ZONES, OUTPUT, PBR } from './glsl.ts';
import { decode } from './assets.ts';
import { LAYER_CAST, MAX_BONES, newAmbient, type Ambient, type Engine } from './engine.ts';
import { LIGHT } from '../../shared/map/light.ts';

interface Packed {
  nv: number;
  big: boolean;
  vb: string;
  ib: string;
  lods: [number, number][];
  bones: string[];
  meta: Record<string, unknown>;
  min: number[];
  max: number[];
}
export interface Model {
  name: string;
  geo: T.BufferGeometry[];
  bones: string[];
  meta: Record<string, unknown>;
  radius: number;
  min: number[];
  max: number[];
}

const VS = /* glsl */ `
in vec3 position; in vec4 nrm; in vec2 uv; in vec4 tint; in vec4 skin;
uniform mat4 viewMatrix, projectionMatrix, uVm; uniform vec4 uPaint, uFinish; uniform mat4 uBones[${MAX_BONES}]; uniform vec3 uCam;
out vec3 vP; out vec3 vN; out vec2 vUv; out vec3 vTint; out float vAo; flat out int vLayer; out vec3 vL; flat out vec3 vF;
void main(){
  mat4 b=uBones[int(skin.x+.5)]*(skin.z/255.)+uBones[int(skin.y+.5)]*(skin.w/255.); vec4 p=b*vec4(position,1.); vP=p.xyz; vN=mat3(b)*(nrm.xyz/127.); vUv=uv/1024.; vTint=pow(tint.r>.99&&tint.g<.01&&tint.b>.99?uPaint.rgb:(uFinish.w>.5&&nrm.w>13.5&&nrm.w<14.5&&min(tint.r,tint.b)>.62)?uFinish.rgb*(tint.g/.86):tint.rgb,vec3(2.2)); vAo=tint.a; vLayer=int(nrm.w+.5); vL=position; vF=normalize(mat3(b)*vec3(0.,0.,-1.));
  #ifdef OUTLINE
  float d=distance(p.xyz,uCam); p.xyz+=normalize(vN)*clamp(d*.0016,.004,.030);
  #endif
  #ifdef VM
  gl_Position=uVm*vec4(p.xyz,1.); gl_Position.z=-gl_Position.w+.04*(gl_Position.z+gl_Position.w);
  #else
  gl_Position=projectionMatrix*viewMatrix*vec4(p.xyz,1.);
  #endif
}`;
const FS =
  COMMON +
  OUTPUT +
  PBR +
  /* glsl */ `
uniform vec3 uAmb[6]; uniform vec4 uLit; uniform vec4 uRim; uniform int uZone; uniform float uFade, uGlow;
in vec3 vP; in vec3 vN; in vec2 vUv; in vec3 vTint; in float vAo; flat in int vLayer; in vec3 vL; flat in vec3 vF; out vec4 o;
void main(){
  if(uFade>0. && texture(tNoise,vL*3.1).r<uFade*1.05) discard;
  #ifdef OUTLINE
  o=solid(atmosphere(uRim.rgb*(.55+uRim.w),vP,false)); return;
  #endif
  vec3 V=normalize(uCam-vP), N=normalize(vN); float ly=float(vLayer);
  if(vLayer==12 && uLit.w>.5){ // collimated red dot: only the ray parallel to the barrel lights up
    vec3 d=-V; float a=length(cross(d,vF)); float w=fwidth(a); float k=1.-smoothstep(.0011-w*.4,.0011+w*1.2,a); float ring=(1.-smoothstep(.0004,.0004+w*1.5,abs(a-.0085)))*.8; k=max(k,ring); if(k<.05) discard; o=finish(vec3(7.,.5,.22)*k,1.); return; }
  vec3 alb=texture(tAlb,vec3(vUv,ly)).rgb*vTint; vec3 m=MAT[vLayer]; vec3 n=N; float rough=.6;
  #ifdef NORMALS
  vec4 nr=texture(tNrm,vec3(vUv,ly)); rough=nr.z; vec3 q0=dFdx(vP), q1=dFdy(vP); vec2 s0=dFdx(vUv), s1=dFdy(vUv); vec3 a=cross(q1,N), b=cross(N,q0); vec3 T=a*s0.x+b*s1.x, B=a*s0.y+b*s1.y; float dt=max(dot(T,T),dot(B,B)); vec2 t=(nr.xy*2.-1.); if(dt>0.){ float k=inversesqrt(dt); n=normalize(N+(T*k*t.x+B*k*t.y)); }
  #endif
  vec3 e=n*n; vec3 irr=e.x*(n.x>=0.?uAmb[0]:uAmb[1])+e.y*(n.y>=0.?uAmb[2]:uAmb[3])+e.z*(n.z>=0.?uAmb[4]:uAmb[5]); irr=max(irr,vec3(.05))*mix(1.,vAo,.92);
  float sv=mix(uLit.x,uLit.y,clamp((vP.y-uLit.z)/1.5,0.,1.)); 
  #ifndef VM
  sv*=dynShadow(vP,N);
  #endif
  float nl=max(0.,dot(n,uSun))*smoothstep(-.05,.15,dot(N,uSun)); vec3 L=irr+SUNC*(nl*sv*mix(1.,vAo,.5))+pointLights(vP,n);
  if(vLayer==13){ o=solid(atmosphere(vTint*(.4+5.5*uGlow),vP,false)); return; }
  vec3 c=alb*(1.-m.x*.85)*L; float nv=max(dot(n,V),.02);
  #ifdef NORMALS
  vec3 f0=mix(vec3(.045*m.z),alb,m.x); c+=SUNC*3.14*f0*(ggx(n,V,uSun,max(rough,.2))*sv*vAo);
  #ifdef REFL
  vec2 be=envBRDF(rough,nv); float occ=clamp(lum(irr)*2.4+sv*.4,.10,1.)*vAo; c+=reflection(vP,reflect(-V,n),rough,uZone)*(f0*be.x+be.y*m.z)*occ;
  #else
  c+=f0*irr*(.7+1.1*m.x);
  #endif
  #else
  c+=alb*m.x*.7*L;
  #endif
  if(vLayer==12) c=mix(c,vec3(.02,.05,.07)+irr*pow(1.-nv,3.),.7);
  c+=uRim.rgb*(uRim.w*pow(1.-nv,3.)*1.6);
  o=solid(atmosphere(c,vP,false));
}`;

export async function loadModels(e: Engine, file: string): Promise<Map<string, Model>> {
  const d = await e.loader.json<Record<string, Packed>>(`models/${file}.json`),
    out = new Map<string, Model>();
  for (const [name, p] of Object.entries(d)) {
    const vb = decode(p.vb),
      dv = new DataView(vb.buffer),
      n = p.nv,
      pos = new Float32Array(n * 3),
      nr = new Int8Array(n * 4),
      uv = new Int16Array(n * 2),
      ti = new Uint8Array(n * 4),
      sk = new Uint8Array(n * 4);
    for (let i = 0; i < n; i++) {
      const a = i * 28;
      for (let k = 0; k < 3; k++) pos[i * 3 + k] = dv.getFloat32(a + k * 4, true);
      for (let k = 0; k < 4; k++) {
        nr[i * 4 + k] = dv.getInt8(a + 12 + k);
        ti[i * 4 + k] = dv.getUint8(a + 20 + k);
        sk[i * 4 + k] = dv.getUint8(a + 24 + k);
      }
      uv[i * 2] = dv.getInt16(a + 16, true);
      uv[i * 2 + 1] = dv.getInt16(a + 18, true);
    }
    const ib = decode(p.ib),
      index = new T.BufferAttribute(p.big ? new Uint32Array(ib.buffer) : new Uint16Array(ib.buffer), 1),
      at: Record<string, T.BufferAttribute> = {
        position: new T.BufferAttribute(pos, 3),
        nrm: new T.BufferAttribute(nr, 4),
        uv: new T.BufferAttribute(uv, 2),
        tint: new T.BufferAttribute(ti, 4, true),
        skin: new T.BufferAttribute(sk, 4),
      };
    const geo = p.lods.map(([f, c]) => {
      const g = new T.BufferGeometry();
      g.setIndex(index);
      for (const [k, a] of Object.entries(at)) g.setAttribute(k, a);
      g.setDrawRange(f, c);
      return g;
    });
    out.set(name, {
      name,
      geo,
      bones: p.bones,
      meta: p.meta,
      radius: Math.hypot(...p.max.map((v, i) => Math.max(Math.abs(v), Math.abs(p.min[i]!)))),
      min: p.min,
      max: p.max,
    });
  }
  return out;
}
export interface Rim {
  r: number;
  g: number;
  b: number;
  k: number;
}

/** Per-engine materials for actors. */
export class ActorKit {
  world: T.RawShaderMaterial;
  vm: T.RawShaderMaterial;
  line: T.RawShaderMaterial;
  e: Engine;
  constructor(e: Engine) {
    this.e = e;
    const u = () => ({
      uBones: { value: new Float32Array(16 * MAX_BONES) },
      uAmb: { value: new Float32Array(18) },
      uLit: { value: new T.Vector4(1, 1, 0, 0) },
      uRim: { value: new T.Vector4() },
      uZone: { value: 0 },
      uFade: { value: 0 },
      uGlow: { value: 1 },
      uPaint: { value: new T.Vector4() },
      uFinish: { value: new T.Vector4() },
      uVm: e.U.uVm,
    });
    this.world = e.material(VS, FS, { uniforms: u() });
    this.vm = e.material(VS, FS, { uniforms: u(), extra: { VM: '' } });
    this.line = e.material(VS, FS, { uniforms: u(), extra: { OUTLINE: '' }, side: T.BackSide });
    void MAX_ZONES;
    void LIGHT;
  }
}
export class Actor {
  mesh: T.Mesh;
  outline: T.Mesh | null = null;
  model: Model;
  bones: Float32Array;
  amb: Ambient = newAmbient();
  rim: Rim = { r: 0, g: 0, b: 0, k: 0 };
  sunFeet = 1;
  sunHead = 1;
  footY = 0;
  fade = 0;
  glow = 1;
  dot = false;
  lod = 0;
  finish: readonly [number, number, number] | null = null;
  paint = 0xe08a3c;
  private kit: ActorKit;
  constructor(kit: ActorKit, model: Model, o: { vm?: boolean; cast?: boolean; outline?: boolean } = {}) {
    this.kit = kit;
    this.model = model;
    this.bones = new Float32Array(16 * MAX_BONES);
    for (let i = 0; i < MAX_BONES; i++) new T.Matrix4().toArray(this.bones, i * 16);
    this.mesh = new T.Mesh(model.geo[0], o.vm ? kit.vm : kit.world);
    this.wire(this.mesh);
    if (o.cast) this.mesh.layers.enable(LAYER_CAST);
    if (o.vm) this.mesh.renderOrder = -10;
    if (o.outline) {
      this.outline = new T.Mesh(model.geo[0], kit.line);
      this.wire(this.outline);
      this.outline.visible = false;
    }
  }
  private wire(m: T.Mesh) {
    m.frustumCulled = false;
    m.matrixAutoUpdate = false;
    m.onBeforeRender = (_r, _s, _c, _g, mat) => {
      const u = (mat as T.RawShaderMaterial).uniforms;
      u.uBones!.value = this.bones;
      if (u.uSkin) u.uSkin.value = 1;
      if (u.uAmb) {
        u.uAmb.value = this.amb.cube;
        (u.uLit!.value as T.Vector4).set(this.sunFeet, this.sunHead, this.footY, this.dot ? 1 : 0);
        (u.uRim!.value as T.Vector4).set(this.rim.r, this.rim.g, this.rim.b, this.rim.k);
        u.uZone!.value = this.amb.zone;
        u.uFade!.value = this.fade;
        u.uGlow!.value = this.glow;
        {
          const f = this.finish,
            q = u.uFinish!.value as T.Vector4;
          if (f) q.set(f[0], f[1], f[2], 1);
          else q.w = 0;
        }
        (u.uPaint!.value as T.Vector4).set(
          ((this.paint >> 16) & 255) / 255,
          ((this.paint >> 8) & 255) / 255,
          (this.paint & 255) / 255,
          1,
        );
      }
      (mat as T.RawShaderMaterial).uniformsNeedUpdate = true;
    };
  }
  add(s: T.Object3D) {
    s.add(this.mesh);
    if (this.outline) s.add(this.outline);
    return this;
  }
  remove() {
    this.mesh.removeFromParent();
    this.outline?.removeFromParent();
  }
  setModel(m: Model) {
    if (m === this.model) return;
    this.model = m;
    this.lod = 0;
    this.mesh.geometry = m.geo[0]!;
    if (this.outline) this.outline.geometry = m.geo[0]!;
  }
  setLod(l: number) {
    const k = Math.min(l, this.model.geo.length - 1);
    if (k !== this.lod) {
      this.lod = k;
      this.mesh.geometry = this.model.geo[k]!;
      if (this.outline) this.outline.geometry = this.model.geo[k]!;
    }
  }
  set visible(v: boolean) {
    this.mesh.visible = v;
    if (!v && this.outline) this.outline.visible = false;
  }
  get visible() {
    return this.mesh.visible;
  }
  bone(i: number, m: T.Matrix4) {
    m.toArray(this.bones, i * 16);
  }
  /** Same matrix for every part: for rigid objects. */
  all(m: T.Matrix4) {
    for (let i = 0; i < this.model.bones.length || i === 0; i++) m.toArray(this.bones, i * 16);
  }
  void() {
    void this.kit;
  }
}
