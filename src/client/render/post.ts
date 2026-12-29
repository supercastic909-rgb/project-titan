// HDR target, ambient occlusion, bloom, tone mapping and FXAA. Each stage is skipped entirely when its setting is off.
import * as T from 'three';
import { OUTPUT } from './glsl.ts';
import type { Gfx } from './quality.ts';

const VS = `in vec3 position; out vec2 vU; void main(){ vU=position.xy*.5+.5; gl_Position=vec4(position.xy,0.,1.); }`;
const pass = (fs: string, uniforms: Record<string, T.IUniform>, defines: Record<string, string | number> = {}) =>
  new T.RawShaderMaterial({
    glslVersion: T.GLSL3,
    vertexShader: VS,
    fragmentShader: `precision highp float; in vec2 vU; out vec4 o;\n${fs}`,
    uniforms,
    defines,
    depthTest: false,
    depthWrite: false,
  });

export class Post {
  hdr: T.WebGLRenderTarget | null = null;
  private r: T.WebGLRenderer;
  private mips: T.WebGLRenderTarget[] = [];
  private ldr: T.WebGLRenderTarget | null = null;
  private ao: T.WebGLRenderTarget[] = [];
  private tri: T.Mesh;
  private cam = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private scene = new T.Scene();
  private g: Gfx | null = null;
  private down = pass(
    `uniform sampler2D t; uniform vec2 px; uniform float first; float L(vec3 c){return dot(c,vec3(.2126,.7152,.0722));}
    void main(){ vec3 a=texture(t,vU+px*vec2(-1,-1)).rgb,b=texture(t,vU+px*vec2(1,-1)).rgb,c=texture(t,vU+px*vec2(-1,1)).rgb,d=texture(t,vU+px*vec2(1,1)).rgb;
    if(first>.5){ vec4 w=1./(1.+vec4(L(a),L(b),L(c),L(d))); vec3 s=(a*w.x+b*w.y+c*w.z+d*w.w)/(w.x+w.y+w.z+w.w); float l=L(s); o=vec4(min(s*smoothstep(.9,2.4,l),vec3(14.)),1.); } else o=vec4((a+b+c+d)*.25,1.); }`,
    { t: { value: null }, px: { value: new T.Vector2() }, first: { value: 0 } },
  );
  private up = pass(
    `uniform sampler2D t; uniform vec2 px; void main(){ vec3 s=texture(t,vU).rgb*4.; for(int i=-1;i<=1;i++) for(int j=-1;j<=1;j++){ if(i==0&&j==0) continue; s+=texture(t,vU+vec2(i,j)*px).rgb*((i==0||j==0)?2.:1.); } o=vec4(s/16.,1.); }`,
    { t: { value: null }, px: { value: new T.Vector2() } },
  );
  private aoM = pass(
    `uniform sampler2D tD; uniform mat4 uIP; uniform vec2 px; uniform float uR;
    vec3 P(vec2 u){ float z=texture(tD,u).r*2.-1.; vec4 p=uIP*vec4(u*2.-1.,z,1.); return p.xyz/p.w; }
    void main(){ float dz=texture(tD,vU).r; if(dz>=.99999||dz<.05){ o=vec4(1.); return; } vec3 p=P(vU), a=P(vU+vec2(px.x,0.))-p, b=p-P(vU-vec2(px.x,0.)), c=P(vU+vec2(0.,px.y))-p, d=p-P(vU-vec2(0.,px.y)); vec3 n=normalize(cross(abs(a.z)<abs(b.z)?a:b, abs(c.z)<abs(d.z)?c:d));
    float r0=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))*6.2831, s=0.; float rad=uR/max(-p.z,.3);
    for(int i=0;i<N;i++){ float k=(float(i)+.5)/float(N), g=r0+float(i)*2.39996; vec2 u=vU+vec2(cos(g),sin(g))*rad*sqrt(k)*vec2(px.x/px.y,1.); vec3 q=P(u)-p; float l=length(q); s+=max(0.,dot(q,n)/max(l,1e-3)-.08)*smoothstep(.75,.2,l); }
    o=vec4(clamp(1.-s*2.1/float(N),0.,1.)); }`,
    { tD: { value: null }, uIP: { value: new T.Matrix4() }, px: { value: new T.Vector2() }, uR: { value: 0.34 } },
    { N: 8 },
  );
  private blur = pass(
    `uniform sampler2D t,tD; uniform vec2 px; void main(){ float d=texture(tD,vU).r, s=0., w=0.; for(int i=-2;i<=2;i++) for(int j=-2;j<=2;j++){ vec2 u=vU+vec2(i,j)*px; float e=texture(tD,u).r, g=exp(-abs(e-d)*4000.*(1.001-d)*40.); s+=texture(t,u).r*g; w+=g; } o=vec4(s/w); }`,
    { t: { value: null }, tD: { value: null }, px: { value: new T.Vector2() } },
  );
  readonly finalU: Record<string, T.IUniform> = {
    t: { value: null },
    tB: { value: null },
    tA: { value: null },
    uBloom: { value: 0.055 },
    uExposure: { value: 1 },
    uSharp: { value: 0 },
    px: { value: new T.Vector2() },
    uHurt: { value: 0 },
    uFade: { value: 0 },
  };
  private final: T.RawShaderMaterial | null = null;
  private fxaa = pass(
    `uniform sampler2D t; uniform vec2 px; float L(vec3 c){return dot(c,vec3(.299,.587,.114));}
    void main(){ vec3 m=texture(t,vU).rgb; float M=L(m), a=L(texture(t,vU+px*vec2(-1,-1)).rgb), b=L(texture(t,vU+px*vec2(1,-1)).rgb), c=L(texture(t,vU+px*vec2(-1,1)).rgb), d=L(texture(t,vU+px*vec2(1,1)).rgb); float lo=min(M,min(min(a,b),min(c,d))), hi=max(M,max(max(a,b),max(c,d)));
    if(hi-lo<max(.045,hi*.11)){ o=vec4(m,1.); return; } vec2 g=vec2(-((a+b)-(c+d)),((a+c)-(b+d))); float r=max((a+b+c+d)*.03125,.0078); g=clamp(g/(min(abs(g.x),abs(g.y))+r),-8.,8.)*px;
    vec3 A=.5*(texture(t,vU+g*(1./3.-.5)).rgb+texture(t,vU+g*(2./3.-.5)).rgb), B=A*.5+.25*(texture(t,vU-g*.5).rgb+texture(t,vU+g*.5).rgb); float l=L(B); o=vec4(l<lo||l>hi?A:B,1.); }`,
    { t: { value: null }, px: { value: new T.Vector2() } },
  );
  constructor(r: T.WebGLRenderer) {
    this.r = r;
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    this.tri = new T.Mesh(g);
    this.tri.frustumCulled = false;
    this.scene.add(this.tri);
  }
  resize(w: number, h: number, g: Gfx) {
    this.free();
    this.g = g;
    if (!g.post && g.aa !== 1 && !g.ao) return;
    const half = { type: T.HalfFloatType, depthBuffer: false, minFilter: T.LinearFilter, magFilter: T.LinearFilter } as const;
    this.hdr = new T.WebGLRenderTarget(w, h, {
      type: T.HalfFloatType,
      samples: g.aa >= 2 ? g.aa : 0,
      minFilter: T.LinearFilter,
      magFilter: T.LinearFilter,
      depthBuffer: true,
      stencilBuffer: false,
    });
    if (g.ao) {
      this.hdr.depthTexture = new T.DepthTexture(w, h, T.UnsignedIntType);
      this.hdr.depthTexture.format = T.DepthFormat;
    }
    if (g.post >= 2) {
      let x = w,
        y = h;
      for (let i = 0; i < 6; i++) {
        x = Math.max(2, x >> 1);
        y = Math.max(2, y >> 1);
        this.mips.push(new T.WebGLRenderTarget(x, y, half));
      }
    }
    if (g.ao) {
      const s = g.ao > 1 ? 1 : 2,
        o = {
          type: T.UnsignedByteType,
          format: T.RedFormat,
          depthBuffer: false,
          minFilter: T.LinearFilter,
          magFilter: T.LinearFilter,
        } as const;
      for (let i = 0; i < 2; i++) this.ao.push(new T.WebGLRenderTarget(Math.ceil(w / s), Math.ceil(h / s), o));
      this.aoM.defines.N = g.ao > 1 ? 14 : 8;
      this.aoM.needsUpdate = true;
    }
    if (g.aa === 1)
      this.ldr = new T.WebGLRenderTarget(w, h, {
        type: T.UnsignedByteType,
        depthBuffer: false,
        minFilter: T.LinearFilter,
        magFilter: T.LinearFilter,
      });
    const d: Record<string, string> = {};
    if (g.post >= 2) d.BLOOM = '';
    if (g.ao) d.AO = '';
    if (!g.post) d.PLAIN = '';
    this.final?.dispose();
    this.final = pass(
      `#define DIRECT\n${OUTPUT.replace('uniform float uExposure;', 'uniform float uExposure; float lum(vec3 c){ return dot(c, vec3(.2126,.7152,.0722)); }')} uniform sampler2D t,tB,tA; uniform float uBloom,uSharp,uHurt,uFade; uniform vec2 px;
      void main(){ vec4 c4=texture(t,vU); vec3 c=c4.rgb;
      if(uSharp>0.){ vec3 n=texture(t,vU+vec2(0.,px.y)).rgb,s=texture(t,vU-vec2(0.,px.y)).rgb,e=texture(t,vU+vec2(px.x,0.)).rgb,w=texture(t,vU-vec2(px.x,0.)).rgb; vec3 lo=min(c,min(min(n,s),min(e,w))),hi=max(c,max(max(n,s),max(e,w))); c=clamp(c+(c*4.-n-s-e-w)*uSharp*.2,lo,hi); }
      #ifdef AO
      float a=texture(tA,vU).r; float l=lum(c); c*=mix(1.,mix(a,1.,smoothstep(.5,2.2,l)*.75),c4.a); // alpha is 0 behind smoke
      #endif
      #ifdef BLOOM
      c+=texture(tB,vU).rgb*uBloom;
      #endif
      vec3 r=tonemap(c*uExposure); 
      #ifndef PLAIN
      r=grade(r); vec2 q=vU-.5; r*=1.-dot(q,q)*.30;
      #endif
      r=srgb(r); float g=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))-.5; r+=g/255.; vec2 k=abs(vU-.5)*2.; r=mix(r,vec3(.62,.07,.03)*(.25+r),uHurt*smoothstep(.55,1.25,length(k))); o=vec4(mix(r,vec3(0.),uFade),1.); }`,
      this.finalU,
      d,
    );
  }
  private go(m: T.Material, to: T.WebGLRenderTarget | null) {
    this.tri.material = m;
    this.r.setRenderTarget(to);
    this.r.render(this.scene, this.cam);
  }
  finish(cam: T.PerspectiveCamera) {
    const h = this.hdr!,
      g = this.g!,
      f = this.finalU;
    f.t!.value = h.texture;
    (f.px!.value as T.Vector2).set(1 / h.width, 1 / h.height);
    f.uSharp!.value = g.scale < 0.98 ? 0.55 : 0.22;
    if (this.ao.length) {
      const u = this.aoM.uniforms,
        w = this.ao[0]!;
      u.tD!.value = h.depthTexture;
      (u.uIP!.value as T.Matrix4).copy(cam.projectionMatrixInverse);
      (u.px!.value as T.Vector2).set(1 / w.width, 1 / w.height);
      this.go(this.aoM, w);
      const b = this.blur.uniforms;
      b.t!.value = w.texture;
      b.tD!.value = h.depthTexture;
      (b.px!.value as T.Vector2).set(1 / w.width, 1 / w.height);
      this.go(this.blur, this.ao[1]!);
      f.tA!.value = this.ao[1]!.texture;
    }
    if (this.mips.length) {
      let src: T.WebGLRenderTarget = h;
      this.mips.forEach((m, i) => {
        const u = this.down.uniforms;
        u.t!.value = src.texture;
        (u.px!.value as T.Vector2).set(0.5 / src.width, 0.5 / src.height).multiplyScalar(2);
        u.first!.value = i ? 0 : 1;
        this.go(this.down, m);
        src = m;
      });
      this.up.blending = T.CustomBlending;
      this.up.blendSrc = T.OneFactor;
      this.up.blendDst = T.OneFactor;
      this.up.transparent = true;
      const auto = this.r.autoClear;
      this.r.autoClear = false;
      for (let i = this.mips.length - 1; i > 0; i--) {
        const m = this.mips[i]!,
          u = this.up.uniforms;
        u.t!.value = m.texture;
        (u.px!.value as T.Vector2).set(1 / m.width, 1 / m.height);
        this.go(this.up, this.mips[i - 1]!);
      }
      this.r.autoClear = auto;
      f.tB!.value = this.mips[0]!.texture;
    }
    this.go(this.final!, this.ldr);
    if (this.ldr) {
      this.fxaa.uniforms.t!.value = this.ldr.texture;
      (this.fxaa.uniforms.px!.value as T.Vector2).set(1 / this.ldr.width, 1 / this.ldr.height);
      this.go(this.fxaa, null);
    }
  }
  free() {
    this.hdr?.depthTexture?.dispose();
    this.hdr?.dispose();
    this.ldr?.dispose();
    for (const m of [...this.mips, ...this.ao]) m.dispose();
    this.hdr = this.ldr = null;
    this.mips = [];
    this.ao = [];
  }
}
