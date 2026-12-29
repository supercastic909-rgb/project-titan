// Owns the WebGL context, shared uniforms, the static world and the frame. Game code only moves cameras and objects.
import * as T from 'three';
import { COMMON, MAX_LIGHTS, MAX_SMOKE, MAX_ZONES, OUTPUT, PBR, SKY_FS, SKY_VS, WORLD_FS, WORLD_VS } from './glsl.ts';
import { decode, Loader, loadMaterials, noise3D, reflArray, tex2D, type MapData, type MaterialSet } from './assets.ts';
import { Post } from './post.ts';
import type { Gfx } from './quality.ts';
import { LIGHT, sunDir } from '../../shared/map/light.ts';
import type { MapBuilder } from '../../shared/map/kit.ts';
import { clamp } from '../../shared/math.ts';

export const LAYER_CAST = 1,
  MAX_BONES = 24;
export interface Ambient {
  cube: Float32Array;
  sun: number;
  zone: number;
}
export const newAmbient = (): Ambient => ({ cube: new Float32Array(18), sun: 1, zone: 0 });

export class Engine {
  gl: T.WebGLRenderer;
  scene = new T.Scene();
  cam = new T.PerspectiveCamera(70, 1, 0.05, 900);
  post: Post;
  gfx: Gfx;
  loader: Loader;
  mats: MaterialSet | null = null;
  map: MapData | null = null;
  def: MapBuilder | null = null;
  gpu = '';
  maxAniso = 1;
  lost = false;
  private world = new T.Group();
  private worldMats: T.RawShaderMaterial[] = [];
  private sky: T.Mesh;
  private probes: Float32Array | null = null;
  private shRT: T.WebGLRenderTarget | null = null;
  private shCam = new T.OrthographicCamera(-24, 24, 24, -24, 1, 160);
  private depthMat: T.RawShaderMaterial;
  private tex: T.ExternalTexture[] = [];
  private decalTex: T.ExternalTexture | null = null;
  private built: { mat: T.RawShaderMaterial; extra: Record<string, string> }[] = [];
  w = 0;
  h = 0;
  pw = 0;
  ph = 0;
  draws = 0;
  tris = 0;
  /** Shared by reference with every material. */
  readonly U = {
    uCam: { value: new T.Vector3() },
    uTime: { value: 0 },
    uSun: { value: new T.Vector3(0, 1, 0) },
    uExposure: { value: 0.92 },
    uFogK: { value: LIGHT.fogDensity as number },
    uSmoke: { value: Array.from({ length: MAX_SMOKE }, () => new T.Vector4()) },
    uSmokeB: { value: Array.from({ length: MAX_SMOKE }, () => new T.Vector4()) },
    uSmokeN: { value: 0 },
    uPL: { value: Array.from({ length: MAX_LIGHTS }, () => new T.Vector4()) },
    uPC: { value: Array.from({ length: MAX_LIGHTS }, () => new T.Vector3()) },
    uPLN: { value: 0 },
    uZa: { value: Array.from({ length: MAX_ZONES }, () => new T.Vector4()) },
    uZb: { value: Array.from({ length: MAX_ZONES }, () => new T.Vector4()) },
    uZp: { value: Array.from({ length: MAX_ZONES }, () => new T.Vector3()) },
    tNoise: { value: null as T.Texture | null },
    tAlb: { value: null as T.Texture | null },
    tNrm: { value: null as T.Texture | null },
    tRefl: { value: null as T.Texture | null },
    tLm: { value: null as T.Texture | null },
    tSun: { value: null as T.Texture | null },
    tDir: { value: null as T.Texture | null },
    tDecal: { value: null as T.Texture | null },
    tShadow: { value: null as T.Texture | null },
    uShadowM: { value: new T.Matrix4() },
    uShadowT: { value: 1 / 2048 },
    uInvVP: { value: new T.Matrix4() },
    uVm: { value: new T.Matrix4() },
  };
  constructor(canvas: HTMLCanvasElement, base: string, gfx: Gfx) {
    this.gfx = gfx;
    this.loader = new Loader(base);
    const ctx = canvas.getContext('webgl2', {
      antialias: !gfx.post && gfx.aa >= 2,
      alpha: false,
      depth: true,
      stencil: false,
      powerPreference: 'high-performance',
      desynchronized: gfx.lowLatency,
      preserveDrawingBuffer: false,
    }) as WebGL2RenderingContext | null;
    if (!ctx) throw new Error('WebGL 2 is not available in this browser');
    this.gl = new T.WebGLRenderer({ canvas, context: ctx });
    this.gl.outputColorSpace = T.LinearSRGBColorSpace;
    this.gl.toneMapping = T.NoToneMapping;
    this.gl.info.autoReset = false;
    this.gl.sortObjects = true;
    this.gl.debug.checkShaderErrors = true;
    const di = ctx.getExtension('WEBGL_debug_renderer_info');
    this.gpu = String(di ? ctx.getParameter(di.UNMASKED_RENDERER_WEBGL) : ctx.getParameter(ctx.RENDERER));
    const ax = ctx.getExtension('EXT_texture_filter_anisotropic');
    this.maxAniso = ax ? (ctx.getParameter(ax.MAX_TEXTURE_MAX_ANISOTROPY_EXT) as number) : 1;
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.lost = true;
    });
    this.post = new Post(this.gl);
    this.post.finalU.uExposure = this.U.uExposure;
    this.U.tNoise.value = noise3D(32);
    this.scene.matrixWorldAutoUpdate = true;
    this.world.matrixAutoUpdate = false;
    this.scene.add(this.world);
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    this.sky = new T.Mesh(g, this.material(SKY_VS, SKY_FS, { extra: { CLOUDS: '' }, depthWrite: false }));
    this.sky.frustumCulled = false;
    this.sky.renderOrder = 50;
    this.scene.add(this.sky);
    this.depthMat = this.material(
      `in vec3 position; in vec4 skin; uniform mat4 modelMatrix, viewMatrix, projectionMatrix; uniform mat4 uBones[${MAX_BONES}]; uniform float uSkin; void main(){ vec4 p=vec4(position,1.); if(uSkin>.5){ p=(uBones[int(skin.x+.5)]*skin.z+uBones[int(skin.y+.5)]*skin.w)*p; p/=p.w; } else p=modelMatrix*p; gl_Position=projectionMatrix*viewMatrix*p; }`,
      `precision highp float; out vec4 o; void main(){ o=vec4(1.); }`,
      { raw: true, uniforms: { uSkin: { value: 0 }, uBones: { value: new Float32Array(16 * MAX_BONES) } } },
    );
    this.sizeTo();
  }
  /** Builds a material that shares the engine uniforms and follows the graphics settings. */
  material(
    vs: string,
    fs: string,
    o: {
      extra?: Record<string, string>;
      uniforms?: Record<string, T.IUniform>;
      transparent?: boolean;
      blending?: T.Blending;
      depthWrite?: boolean;
      depthTest?: boolean;
      side?: T.Side;
      raw?: boolean;
      offset?: number;
    } = {},
  ): T.RawShaderMaterial {
    const extra = o.extra ?? {},
      m = new T.RawShaderMaterial({
        glslVersion: T.GLSL3,
        vertexShader: 'precision highp float; precision highp int;\n' + vs,
        fragmentShader: fs,
        uniforms: { ...(this.U as unknown as Record<string, T.IUniform>), ...o.uniforms },
        defines: this.defines(extra),
        transparent: o.transparent ?? false,
        blending: o.blending ?? (o.transparent ? T.CustomBlending : T.NormalBlending),
        depthWrite: o.depthWrite ?? !o.transparent,
        depthTest: o.depthTest ?? true,
        side: o.side ?? T.FrontSide,
      });
    if (o.transparent && !o.blending) {
      m.blendSrc = T.SrcAlphaFactor;
      m.blendDst = T.OneMinusSrcAlphaFactor;
      m.blendSrcAlpha = T.ZeroFactor;
      m.blendDstAlpha = T.OneFactor;
    } // alpha in the frame buffer means visibility, so overlays leave it alone

    if (o.offset) {
      m.polygonOffset = true;
      m.polygonOffsetFactor = m.polygonOffsetUnits = o.offset;
    }
    this.built.push({ mat: m, extra });
    return m;
  }
  get direct() {
    return !this.gfx.post && this.gfx.aa !== 1 && !this.gfx.ao;
  }
  private defines(x: Record<string, string>): Record<string, string> {
    const g = this.gfx,
      d: Record<string, string> = { ...x };
    if (this.direct) d.DIRECT = '';
    if (g.detail >= 1) d.NORMALS = '';
    if (g.detail >= 2) d.REFL = '';
    if (g.shadows) d.SHADOW = String(g.shadows);
    if (g.view < 1) delete d.CLOUDS;
    return d;
  }

  sizeTo(cssW = this.w || 1280, cssH = this.h || 720) {
    this.w = cssW;
    this.h = cssH;
    const dpr = Math.min(globalThis.devicePixelRatio || 1, 2),
      nat = cssH * dpr,
      base = this.gfx.height ? Math.min(1, this.gfx.height / nat) : 1;
    const k = dpr * base * this.gfx.scale;
    this.pw = Math.max(64, Math.round(cssW * k));
    this.ph = Math.max(36, Math.round(cssH * k));
    this.gl.setPixelRatio(1);
    if (this.direct) this.gl.setSize(this.pw, this.ph, false);
    else
      this.gl.setSize(
        Math.round(cssW * dpr * base * Math.max(1, this.gfx.scale)),
        Math.round(cssH * dpr * base * Math.max(1, this.gfx.scale)),
        false,
      );
    this.post.resize(this.pw, this.ph, this.gfx);
    this.cam.aspect = cssW / cssH;
    this.fov(this.gfx.fov);
  }
  /** Horizontal field of view quoted at 16:9, like most shooters; wider screens see more. */
  fov(h: number) {
    this.cam.fov = (2 * Math.atan((Math.tan((h * Math.PI) / 360) * 9) / 16) * 180) / Math.PI;
    this.cam.updateProjectionMatrix();
  }
  private turn = 0;
  /** Loads first, then switches everything in one go: a frame never sees half of the old settings and half of the new. */
  async apply(g: Gfx) {
    const turn = ++this.turn,
      want = { ...g },
      old = this.gfx,
      m =
        !this.mats || old.tex !== g.tex || old.detail > 0 !== g.detail > 0
          ? await loadMaterials(this.gl, this.loader, g.tex, g.detail > 0)
          : null;
    if (turn !== this.turn) {
      m?.dispose();
      return;
    } // the player has already chosen something else
    this.gfx = want;
    if (m) {
      this.mats?.dispose();
      this.mats = m;
      this.U.tAlb.value = m.alb;
      this.U.tNrm.value = m.nrm;
    }
    this.mats!.aniso(want.aniso);
    g = want;
    for (const b of this.built) {
      b.mat.defines = this.defines(b.extra);
      b.mat.needsUpdate = true;
    }
    this.shRT?.depthTexture?.dispose();
    this.shRT?.dispose();
    this.shRT = null;
    if (g.shadows) {
      const n = g.shadows > 1 ? 2048 : 1024;
      this.shRT = new T.WebGLRenderTarget(n, n, { depthBuffer: true, minFilter: T.NearestFilter, magFilter: T.NearestFilter });
      const d = new T.DepthTexture(n, n, T.UnsignedIntType);
      d.format = T.DepthFormat;
      d.compareFunction = T.LessEqualCompare;
      d.minFilter = d.magFilter = T.LinearFilter;
      this.shRT.depthTexture = d;
      this.U.tShadow.value = d;
      this.U.uShadowT.value = 1 / n;
    }
    if (this.map) for (const c of this.world.children) if (c.userData.far) c.visible = g.view >= (c.userData.far as number);
    this.sizeTo();
  }
  async loadMap(file: string, def: MapBuilder) {
    const l = this.loader,
      [d, lm, dir, sun, refl, pr, dec] = await Promise.all([
        l.json<MapData>(`map/${file}.json`),
        l.bitmap(`map/${file}_lm.webp`),
        l.bitmap(`map/${file}_dir.webp`),
        l.bitmap(`map/${file}_sun.webp`, this.gfx.tex < 512 ? 2048 : undefined),
        l.bitmap(`map/${file}_refl.webp`),
        l.bitmap(`map/${file}_probes.png`),
        l.bitmap('tex/decals.webp').catch(() => null),
      ]);
    this.unloadMap();
    this.map = d;
    this.def = def;
    const s = sunDir(def.sun);
    this.U.uSun.value.set(...s);
    this.tex = [tex2D(this.gl, lm), tex2D(this.gl, dir), tex2D(this.gl, sun, 2, true), reflArray(this.gl, refl, d.probes.length)];
    [this.U.tLm, this.U.tDir, this.U.tSun, this.U.tRefl].forEach((u, i) => {
      u.value = this.tex[i]!;
    });
    if (dec) this.U.tDecal.value = this.decalTex ??= tex2D(this.gl, dec, 6);
    d.zones.forEach((z, i) => {
      const e = 1.0;
      this.U.uZa.value[i]!.set(z.x0 - e, (z.y0 ?? 0) - 0.05, z.z0 - e, 1);
      this.U.uZb.value[i]!.set(z.x1 + e, z.y1 ?? 7, z.z1 + e, 0);
      this.U.uZp.value[i]!.fromArray(d.probes[i]!);
    });
    const c = new OffscreenCanvas(pr.width, pr.height),
      x = c.getContext('2d', { willReadFrequently: true })!;
    x.drawImage(pr, 0, 0);
    const px = x.getImageData(0, 0, pr.width, pr.height).data,
      n = d.grid.nx * d.grid.nz * d.grid.ys.length * 18;
    pr.close();
    this.probes = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const v = px[Math.floor(i / 3) * 4 + (i % 3)]! / 255;
      this.probes[i] = v * v * LIGHT.lmRange;
    }
    this.buildWorld(d);
  }
  private buildWorld(d: MapData) {
    const vb = decode(d.vb),
      dv = new DataView(vb.buffer),
      S = d.stride,
      n = d.nv,
      ix = new Uint32Array(decode(d.ib).buffer),
      f = new Float32Array(n * 3),
      uv = new Int16Array(n * 2),
      lu = new Uint16Array(n * 2),
      nr = new Int8Array(n * 4),
      tn = new Int8Array(n * 4),
      ti = new Uint8Array(n * 4),
      ed = new Uint8Array(n * 4);
    for (let i = 0; i < n; i++) {
      const a = i * S;
      for (let k = 0; k < 3; k++) f[i * 3 + k] = dv.getFloat32(a + k * 4, true);
      for (let k = 0; k < 2; k++) {
        uv[i * 2 + k] = dv.getInt16(a + 12 + k * 2, true);
        lu[i * 2 + k] = dv.getUint16(a + 16 + k * 2, true);
      }
      for (let k = 0; k < 4; k++) {
        nr[i * 4 + k] = dv.getInt8(a + 20 + k);
        tn[i * 4 + k] = dv.getInt8(a + 24 + k);
        ti[i * 4 + k] = dv.getUint8(a + 28 + k);
        ed[i * 4 + k] = dv.getUint8(a + 32 + k);
      }
    }
    const at: Record<string, T.BufferAttribute> = {
        position: new T.BufferAttribute(f, 3),
        uv: new T.BufferAttribute(uv, 2),
        luv: new T.BufferAttribute(lu, 2, true),
        nrm: new T.BufferAttribute(nr, 4),
        tan4: new T.BufferAttribute(tn, 4),
        tint: new T.BufferAttribute(ti, 4, true),
        edge: new T.BufferAttribute(ed, 4, true),
      },
      index = new T.BufferAttribute(ix, 1);
    const mk = (kind: number) =>
      (this.worldMats[kind] ??= this.material(WORLD_VS, WORLD_FS, {
        extra: kind === 1 ? { GLOW: '' } : kind === 2 ? { DECAL: '' } : {},
        transparent: kind === 2,
        depthWrite: kind !== 2,
        offset: kind === 2 ? -2 : 0,
      }));
    for (const c of d.chunks) {
      const g = new T.BufferGeometry();
      for (const [k, a] of Object.entries(at)) g.setAttribute(k, a);
      g.setIndex(index);
      g.setDrawRange(c.first, c.count);
      const lo = new T.Vector3(...(c.min as [number, number, number])),
        hi = new T.Vector3(...(c.max as [number, number, number]));
      g.boundingBox = new T.Box3(lo, hi);
      g.boundingSphere = g.boundingBox.getBoundingSphere(new T.Sphere());
      const m = new T.Mesh(g, mk(c.glow));
      m.matrixAutoUpdate = false;
      m.position.copy(g.boundingSphere.center);
      g.boundingSphere.center.set(0, 0, 0);
      m.updateMatrix();
      m.userData.far = (c as { far?: number }).far ?? 0;
      m.visible = this.gfx.view >= m.userData.far;
      if (c.glow === 2) m.renderOrder = 5;
      this.world.add(m);
    }
  }
  unloadMap() {
    for (const m of [...this.world.children]) {
      (m as T.Mesh).geometry.dispose();
      this.world.remove(m);
    }
    const gl = this.gl.getContext() as WebGL2RenderingContext;
    for (const t of this.tex) gl.deleteTexture(t.sourceTexture as WebGLTexture);
    this.tex = [];
    this.map = null;
  }

  /** Baked light at a point, for anything that moves. The caller fills in sun visibility with a trace. */
  ambientAt(x: number, y: number, z: number, out: Ambient) {
    const m = this.map,
      p = this.probes,
      c = out.cube;
    if (!m || !p) {
      c.fill(0.5);
      return;
    }
    const g = m.grid,
      fx = clamp((x - g.x0) / g.step, 0, g.nx - 1.001),
      fz = clamp((z - g.z0) / g.step, 0, g.nz - 1.001),
      ny = g.ys.length;
    let j = 0;
    while (j < ny - 2 && y > g.ys[j + 1]!) j++;
    const fy = clamp((y - g.ys[j]!) / (g.ys[j + 1]! - g.ys[j]!), 0, 1),
      i0 = Math.floor(fx),
      k0 = Math.floor(fz),
      tx = fx - i0,
      tz = fz - k0;
    c.fill(0);
    for (let q = 0; q < 8; q++) {
      const w = (q & 1 ? tx : 1 - tx) * (q & 2 ? fy : 1 - fy) * (q & 4 ? tz : 1 - tz);
      if (w < 1e-4) continue;
      const o = (((k0 + (q >> 2)) * ny + j + ((q >> 1) & 1)) * g.nx + i0 + (q & 1)) * 18;
      for (let e = 0; e < 18; e++) c[e]! += p[o + e]! * w;
    }
    let best = 0,
      bd = 1e9;
    for (let i = 0; i < m.zones.length; i++) {
      const q = m.zones[i]!,
        dx = Math.max(q.x0 - x, x - q.x1, 0),
        dz = Math.max(q.z0 - z, z - q.z1, 0),
        dy = Math.max((q.y0 ?? 0) - y, y - (q.y1 ?? 9), 0),
        e = dx * dx + dz * dz + dy * dy + (q.x1 - q.x0) * (q.z1 - q.z0) * 1e-5;
      if (e < bd) {
        bd = e;
        best = i;
      }
    }
    out.zone = best;
  }
  /** Renders one frame. focus = where dynamic shadows matter (the viewer). */
  render(time: number, focus: T.Vector3) {
    if (this.lost) return;
    const U = this.U,
      r = this.gl;
    U.uTime.value = time;
    this.cam.updateMatrixWorld();
    U.uCam.value.copy(this.cam.position);
    U.uInvVP.value.multiplyMatrices(this.cam.matrixWorld, this.cam.projectionMatrixInverse);
    r.info.reset();
    if (this.shRT) {
      const c = this.shCam,
        s = U.uSun.value,
        k = 48 / this.shRT.width;
      c.up.set(0, 1, 0);
      c.position.copy(s);
      c.lookAt(0, 0, 0);
      c.updateMatrixWorld(); // move in whole shadow texels, so edges do not crawl when you walk
      const m = c.matrixWorld.elements,
        px = focus.x * m[0]! + focus.y * m[1]! + focus.z * m[2]!,
        py = focus.x * m[4]! + focus.y * m[5]! + focus.z * m[6]!,
        dx = Math.round(px / k) * k - px,
        dy = Math.round(py / k) * k - py;
      c.position.set(
        focus.x + m[0]! * dx + m[4]! * dy + s.x * 70,
        focus.y + m[1]! * dx + m[5]! * dy + s.y * 70,
        focus.z + m[2]! * dx + m[6]! * dy + s.z * 70,
      );
      c.updateMatrixWorld();
      c.updateProjectionMatrix();
      U.uShadowM.value.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse);
      c.layers.set(LAYER_CAST);
      this.scene.overrideMaterial = this.depthMat;
      r.setRenderTarget(this.shRT);
      r.render(this.scene, c);
      this.scene.overrideMaterial = null;
    }
    r.setRenderTarget(this.direct ? null : this.post.hdr);
    r.render(this.scene, this.cam);
    if (!this.direct) this.post.finish(this.cam);
    this.draws = r.info.render.calls;
    this.tris = r.info.render.triangles;
  }
}
export { COMMON, OUTPUT, PBR };
