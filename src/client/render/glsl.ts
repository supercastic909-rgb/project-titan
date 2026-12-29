// Shader library. One lighting model for the world, characters, weapons and effects, so everything sits in the same light.
import { LIGHT } from '../../shared/map/light.ts';
const v3 = (a: readonly number[]) => `vec3(${a.map((x) => x.toFixed(4)).join(',')})`;
export const MAX_SMOKE = 6,
  MAX_LIGHTS = 3,
  MAX_ZONES = 26;

/** Shared by every fragment shader that ends up on screen. */
export const COMMON = /* glsl */ `
precision highp float; precision highp int; precision highp sampler2DArray; precision highp sampler3D;
uniform vec3 uCam; uniform float uTime; uniform vec3 uSun;
uniform vec4 uSmoke[${MAX_SMOKE}]; uniform vec4 uSmokeB[${MAX_SMOKE}]; uniform int uSmokeN;
uniform sampler3D tNoise;
uniform float uFogK;
#define SUNC ${v3(LIGHT.sun)}
float lum(vec3 c){ return dot(c, vec3(.2126,.7152,.0722)); }
vec3 skyBase(vec3 d){
  vec3 c; if(d.y>=0.){ float k=pow(1.-d.y,3.2); c=mix(${v3(LIGHT.zenith)},${v3(LIGHT.horizon)},k); } else c=mix(${v3(LIGHT.horizon)},${v3(LIGHT.ground)},min(1.,-d.y*5.));
  float s=max(0.,dot(d,uSun)); return c+${v3(LIGHT.glow)}*(.30*pow(s,6.)+.55*pow(s,48.));
}
/** Height fog, then smoke grenades. Smoke is solved analytically along the view ray, so it looks and blocks the same on every preset.
    gClear is how much of the surface is still visible; post effects use it so that nothing behind smoke can show through. */
float gClear=1.;
vec3 atmosphere(vec3 c, vec3 p, bool sky){
  vec3 v=p-uCam; float L=length(v); vec3 d=v/max(L,1e-4);
  if(!sky && uFogK>0.){ float h=max(0.,(uCam.y+p.y)*.5); float f=1.-exp(-L*uFogK*exp(-h*.045)); float s=max(0.,dot(d,uSun)); c=mix(c,${v3(LIGHT.fog)}+${v3(LIGHT.glow)}*.35*pow(s,5.),f); }
  for(int i=0;i<${MAX_SMOKE};i++){ if(i>=uSmokeN) break;
    // The real sphere (s.w) is what the server treats as cover: it is opaque after 2.5 m on every preset. A thinner, noisy shell outside it is only looks.
    vec4 s=uSmoke[i]; vec3 o=uCam-s.xyz; float b=dot(o,d), c0=dot(o,o), RV=s.w*1.13, H=b*b-c0+RV*RV; if(H<=0.) continue; H=sqrt(H); float far=sky?1e5:L, t0=max(0.,-b-H), t1=min(far,-b+H); if(t1<=t0) continue;
    float hi=b*b-c0+s.w*s.w, path=0.; if(hi>0.){ hi=sqrt(hi); path=max(0.,min(far,-b+hi)-max(0.,-b-hi)); }
    float rim=H/RV, inside=smoothstep(RV,s.w*.96,sqrt(c0)), w=uTime*.03, n=.5, rel=.5; vec3 e=uCam+d*max(t0,-b-RV*rim*rim), en=normalize(e-s.xyz);
    if(inside<1.){ vec3 q=e*.105+vec3(w,-w*1.6,w*.6), k=vec3(w*2.,w*3.1,0.); float n1=texture(tNoise,q).r, n2=texture(tNoise,q*2.63-k).r, n3=texture(tNoise,q*6.7+k).r; n=n1*.56+n2*.31+n3*.13; vec3 g=q+uSun*.034; rel=clamp(.5+(n-(texture(tNoise,g).r*.56+texture(tNoise,g*2.63-k).r*.31+n3*.13))*3.6,0.,1.); }
    float a=mix(clamp(rim*2.6+(n-.52)*4.4-.30,0.,1.),1.,inside)*(1.-exp(-(t1-t0)*1.5)); a=mix(a,1.,smoothstep(1.5,2.45,path));
    float lit=clamp(.45+.65*dot(en,uSun),0.,1.); vec3 sc=uSmokeB[i].rgb*mix(.34+.26*max(0.,en.y)+(.18+.62*lit)*(.30+1.05*rel)*(.55+.75*n), .50, inside);
    a*=uSmokeB[i].w; gClear*=1.-a; c=mix(c,sc,a); }
  return c;
}
`;

/** Output stage. Low preset writes the final image straight to the canvas; others write HDR and finish in post. */
export const OUTPUT = /* glsl */ `
uniform float uExposure;
vec3 tonemap(vec3 x){ // Uchimura curve: a straight middle keeps enemy colours honest, a short shoulder keeps highlights
  const float a=1.02,m=.20,l=.36,c=1.18; float l0=((1.-m)*l)/a, S0=m+l0, S1=m+a*l0, C2=a/(1.-S1);
  vec3 w0=1.-smoothstep(0.,m,x), w2=step(m+l0,x), w1=1.-w0-w2;
  return m*pow(max(x,0.)/m,vec3(c))*w0+(m+a*(x-m))*w1+(1.-(1.-S1)*exp(-C2*(x-S0)))*w2; }
vec3 grade(vec3 c){ float l=lum(c); c=mix(vec3(l),c,1.10); c+=mix(vec3(-.006,.0,.010),vec3(.012,.004,-.010),smoothstep(.1,.8,l)); return clamp(c,0.,1.); }
vec3 srgb(vec3 c){ return mix(12.92*c,1.055*pow(max(c,0.),vec3(1./2.4))-.055,step(.0031308,c)); }
#ifdef DIRECT
vec4 finish(vec3 c,float a){ return vec4(srgb(grade(tonemap(c*uExposure))),a); }
#else
vec4 finish(vec3 c,float a){ return vec4(min(c,vec3(60.)),a); }
#endif
/** Opaque surfaces: alpha carries how clearly the surface is seen. */
#ifdef DIRECT
vec4 solid(vec3 c){ return finish(c,1.); }
#else
vec4 solid(vec3 c){ return finish(c,gClear); }
#endif
`;

/** How much light gets from p to the eye through fog and smoke, for effects that are added on top. */
export const THROUGH = /* glsl */ `
float through(vec3 p){ vec3 v=p-uCam; float L=length(v); vec3 d=v/max(L,1e-4); float k=exp(-L*uFogK); for(int i=0;i<uSmokeN;i++){ vec4 s=uSmoke[i]; vec3 o=uCam-s.xyz; float b=dot(o,d), h=b*b-dot(o,o)+s.w*s.w; if(h<=0.) continue; h=sqrt(h); float path=min(L,-b+h)-max(0.,-b-h); if(path>0.) k*=mix(1.,1.-smoothstep(.3,2.2,path),uSmokeB[i].w); } return k; }`;

export const PBR = /* glsl */ `
uniform sampler2DArray tAlb, tNrm;
#ifdef REFL
uniform sampler2DArray tRefl; uniform vec4 uZa[${MAX_ZONES}]; uniform vec4 uZb[${MAX_ZONES}]; uniform vec3 uZp[${MAX_ZONES}];
vec3 reflection(vec3 p, vec3 r, float rough, int z){
  if(uZa[z].w>0.){ vec3 a=(uZa[z].xyz-p)/r, b=(uZb[z].xyz-p)/r, m=max(a,b); float t=min(min(m.x,m.y),m.z); if(t>0.) r=p+r*t-uZp[z]; }
  r/=abs(r.x)+abs(r.y)+abs(r.z); vec2 u=r.xz; if(r.y<0.) u=(1.-abs(r.zx))*vec2(r.x>=0.?1.:-1.,r.z>=0.?1.:-1.);
  float lod=min(rough*5.,5.); float e=.5/(128./exp2(lod)); vec3 c=textureLod(tRefl,vec3(clamp(u*.5+.5,e,1.-e),float(z)),lod).rgb; return c*c*${LIGHT.reflRange.toFixed(1)}; }
#endif
vec2 envBRDF(float r,float nv){ vec4 q=r*vec4(-1.,-.0275,-.572,.022)+vec4(1.,.0425,1.04,-.04); float a=min(q.x*q.x,exp2(-9.28*nv))*q.x+q.y; return vec2(-1.04,1.04)*a+q.zw; }
float ggx(vec3 n,vec3 v,vec3 l,float rough){ vec3 h=normalize(v+l); float a=max(rough*rough,.012), a2=a*a, nh=max(dot(n,h),0.), nl=max(dot(n,l),0.), nv=max(dot(n,v),.05), lh=max(dot(l,h),.05); float d=nh*nh*(a2-1.)+1.; return min(a2/(4.*d*d*max(lh*lh,.1)*(rough*4.+2.)),30.)*nl; }
uniform vec4 uPL[${MAX_LIGHTS}]; uniform vec3 uPC[${MAX_LIGHTS}]; uniform int uPLN;
vec3 pointLights(vec3 p,vec3 n){ vec3 s=vec3(0.); for(int i=0;i<${MAX_LIGHTS};i++){ if(i>=uPLN) break; vec3 l=uPL[i].xyz-p; float d2=dot(l,l), r=uPL[i].w; if(d2>r*r) continue; float f=1.-d2/(r*r); s+=uPC[i]*(f*f/(1.+d2*2.2))*(max(0.,dot(n,l)/sqrt(d2+.0001))*.85+.15); } return s; }
#ifdef SHADOW
uniform highp sampler2DShadow tShadow; uniform mat4 uShadowM; uniform float uShadowT;
float dynShadow(vec3 p,vec3 n){ vec4 q=uShadowM*vec4(p+n*.03,1.); vec3 c=q.xyz*.5+.5; if(any(lessThan(c.xy,vec2(.002)))||any(greaterThan(c.xy,vec2(.998)))||c.z>1.) return 1.;
  c.z-=.0006; float s=0.;
  #if SHADOW>1
  for(int i=-1;i<=1;i++) for(int j=-1;j<=1;j++) s+=texture(tShadow,vec3(c.xy+vec2(i,j)*uShadowT*1.15,c.z)); s/=9.;
  #else
  s=(texture(tShadow,vec3(c.xy+vec2(-.5,-.5)*uShadowT,c.z))+texture(tShadow,vec3(c.xy+vec2(.5,.5)*uShadowT,c.z)))*.5;
  #endif
  vec2 f=abs(c.xy*2.-1.); return mix(s,1.,smoothstep(.85,1.,max(f.x,f.y))); }
#else
float dynShadow(vec3 p,vec3 n){ return 1.; }
#endif
/** x = metalness, y = edge wear strength, z = specular level */
const vec3 MAT[20]=vec3[20](vec3(0.,.35,.5),vec3(0.,.2,.6),vec3(0.,.8,1.),vec3(.75,.7,1.),vec3(.6,.5,.9),vec3(.45,.9,1.),vec3(.0,.9,.8),vec3(0.,.1,.5),vec3(0.,.5,.4),vec3(0.,.4,1.),vec3(0.,.8,.8),vec3(0.,0.,.3),vec3(0.,.2,1.),vec3(0.,0.,0.),vec3(0.,1.,.9),vec3(0.,0.,0.),vec3(0.,0.,.25),vec3(0.,0.,.35),vec3(0.,.3,.6),vec3(.8,.9,1.));
`;

export const WORLD_VS = /* glsl */ `
in vec3 position; in vec2 uv; in vec2 luv; in vec4 nrm; in vec4 tan4; in vec4 tint; in vec4 edge;
uniform mat4 viewMatrix, projectionMatrix;
out vec3 vP; out vec2 vUv; out vec2 vLm; out vec3 vN; out vec3 vT; flat out int vLayer; flat out int vZone; out vec3 vTint; flat out int vFlags; out vec2 vE; flat out vec2 vES;
void main(){ vP=position;
#ifdef DECAL
vUv=uv/32767.;
#else
vUv=uv/512.;
#endif
 vLm=luv; vN=nrm.xyz/127.; vT=tan4.xyz/127.; vLayer=int(nrm.w+.5); vZone=int(tan4.w+.5); vec3 t=tint.rgb; vTint=pow(t,vec3(2.2)); vFlags=int(tint.a*255.+.5); vE=edge.xy; vES=edge.zw*12.75; gl_Position=projectionMatrix*viewMatrix*vec4(position,1.); }
`;
export const WORLD_FS =
  COMMON +
  OUTPUT +
  PBR +
  /* glsl */ `
uniform sampler2D tLm, tSun, tDir;
#ifdef DECAL
uniform sampler2D tDecal;
#endif
in vec3 vP; in vec2 vUv; in vec2 vLm; in vec3 vN; in vec3 vT; flat in int vLayer; flat in int vZone; in vec3 vTint; flat in int vFlags; in vec2 vE; flat in vec2 vES;
out vec4 o;
void main(){
  vec3 N=normalize(vN), T=normalize(vT-N*dot(N,vT)), B=cross(T,N), V=normalize(uCam-vP); float ly=float(vLayer), al=1.;
  #ifdef DECAL
  vec4 dc=texture(tDecal,vUv); al=dc.a; if(al<.02) discard; vec3 alb=dc.rgb*vTint; vec3 m=vec3(0.,0.,.7);
  #else
  vec3 alb=texture(tAlb,vec3(vUv,ly)).rgb*vTint; vec3 m=MAT[vLayer];
  // A second, much larger sample breaks up visible tiling.
  float mac=texture(tNoise,vP*.043).r*.6+texture(tNoise,vP*.151+.3).r*.4; alb*=mix(.86,1.12,mac);
  #endif
  vec3 n=N; float rough=.65;
  #ifdef NORMALS
  vec4 nr=texture(tNrm,vec3(vUv,ly)); vec3 tn=vec3(nr.xy*2.-1.,0.); tn.xy*=1.15; tn.z=sqrt(max(0.05,1.-dot(tn.xy,tn.xy))); n=normalize(T*tn.x+B*tn.y+N*tn.z); rough=nr.z;
  #endif
  if((vFlags&1)!=0){ // worn bevel: round the normal over the last two centimetres and rub the paint off
    vec2 a=vE*vES, b=(1.-vE)*vES, w=fwidth(a)+1e-5; const float R=.024; vec2 r=max(vec2(R),w*1.4), f=min(vec2(1.),R/(w*1.6));
    vec2 ba=(1.-smoothstep(vec2(0.),r,a))*f, bb=(1.-smoothstep(vec2(0.),r,b))*f; n=normalize(n+T*(bb.x-ba.x)*.75+B*(bb.y-ba.y)*.75);
    float ew=max(max(ba.x,bb.x),max(ba.y,bb.y))*m.y*smoothstep(.36,.62,texture(tNoise,vP*1.7).r+.10); alb=mix(alb,vec3(.50,.49,.47),ew*.62); rough=mix(rough,.42,ew*.6); }
  vec3 irr=texture(tLm,vLm).rgb; irr*=irr*${LIGHT.lmRange.toFixed(1)};
  #ifdef NORMALS
  vec3 dd=texture(tDir,vLm).rgb*2.-1.; irr*=clamp((1.+1.7*dot(dd,n))/max(.3,1.+1.7*dot(dd,N)),.35,1.8);
  #endif
  float sv=texture(tSun,vLm).r; if(sv>.004) sv*=dynShadow(vP,N);
  float nl=max(0.,dot(n,uSun))*smoothstep(-.02,.10,dot(N,uSun));
  vec3 L=irr+SUNC*(nl*sv)+pointLights(vP,n); vec3 c=alb*(1.-m.x*.85)*L;
  #ifdef NORMALS
  vec3 f0=mix(vec3(.045*m.z),alb,m.x); float nv=max(dot(n,V),.02); c+=SUNC*3.14*f0*(ggx(n,V,uSun,max(rough,.16))*sv);
  #ifdef REFL
  vec2 e=envBRDF(rough,nv); float occ=clamp(lum(irr)*2.2+sv*.5,.08,1.); c+=reflection(vP,reflect(-V,n),rough,vZone)*(f0*e.x+e.y*m.z)*occ;
  #else
  c+=f0*irr*(.6+.8*m.x);
  #endif
  #else
  c+=alb*m.x*.6*L;
  #endif
  #ifdef GLOW
  if(vLayer!=13) c=vTint*6.5; else {
  float s1=texture(tAlb,vec3(vUv*.5+vec2(uTime*.013,-uTime*.05),13.)).r, s2=texture(tAlb,vec3(vUv*.31-vec2(uTime*.021,uTime*.031),13.)).r; float g=pow(s1*s2*1.9,1.6); float rim=pow(1.-abs(dot(N,V)),2.); c=vTint*(1.1+4.2*g+1.2*rim)*(1.+.06*sin(uTime*2.1)); }
  #endif
  c=atmosphere(c,vP,false);
  #ifdef DECAL
  o=finish(c,al);
  #else
  o=solid(c);
  #endif
}
`;

export const SKY_VS = /* glsl */ `in vec3 position; uniform mat4 uInvVP; out vec3 vD; uniform vec3 uCam; void main(){ gl_Position=vec4(position.xy,.99999,1.); vec4 p=uInvVP*vec4(position.xy,1.,1.); vD=p.xyz/p.w-uCam; }`;
export const SKY_FS =
  COMMON +
  OUTPUT +
  /* glsl */ `
in vec3 vD; out vec4 o;
float fbm(vec2 p){ float s=0.,a=.5; for(int i=0;i<4;i++){ s+=a*texture(tNoise,vec3(p,float(i)*.17)).r; p=p*2.07+.31; a*=.5; } return s; }
void main(){ vec3 d=normalize(vD); vec3 c=skyBase(d); float s=max(0.,dot(d,uSun));
  c+=vec3(1.,.86,.62)*(smoothstep(.99962,.99985,s)*26.+.9*pow(s,900.));
  #ifdef CLOUDS
  if(d.y>.015){ vec2 p=d.xz/(d.y+.10)*.052+uTime*.00035; float b=fbm(p), k=smoothstep(.47,.70,b)*smoothstep(.015,.16,d.y); float shade=fbm(p+uSun.xz*.012); vec3 cl=mix(vec3(.62,.66,.70),vec3(1.55,1.42,1.22),clamp(.55+(b-shade)*3.2+.35*pow(s,3.),0.,1.)); c=mix(c,cl,k*.72); }
  #endif
  c=atmosphere(c,uCam+d*1000.,true); o=solid(c); }
`;
