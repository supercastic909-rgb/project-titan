// Loading and GPU upload. Texture arrays are created directly in GL so image data never has to pass through JavaScript arrays.
import * as T from 'three';

export const LAYERS = [
  'concrete',
  'floor',
  'enamel',
  'steel',
  'tread',
  'bronze',
  'corrugate',
  'rubber',
  'wood',
  'ceramic',
  'hazard',
  'gravel',
  'glass',
  'glow',
  'paint',
  'energy',
  'fabric',
  'webbing',
  'polymer',
  'gunmetal',
];
export interface MapData {
  id: string;
  hash: string;
  stride: number;
  nv: number;
  ni: number;
  size: number;
  vb: string;
  ib: string;
  chunks: { first: number; count: number; glow: number; min: number[]; max: number[] }[];
  probes: number[][];
  zones: { name: string; x0: number; z0: number; x1: number; z1: number; y0?: number; y1?: number }[];
  grid: { nx: number; nz: number; x0: number; z0: number; step: number; ys: number[] };
}
const b64 = (s: string): Uint8Array<ArrayBuffer> => {
  const b = atob(s),
    a = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) a[i] = b.charCodeAt(i);
  return a;
};
export const decode = b64;

export class Loader {
  base: string;
  total = 0;
  done = 0;
  failed: string[] = [];
  onProgress: (f: number, what: string) => void = () => {};
  constructor(base: string) {
    this.base = base;
  }
  private async get(p: string): Promise<Response> {
    this.total++;
    for (let k = 0; ; k++) {
      try {
        const r = await fetch(this.base + p);
        if (!r.ok) throw new Error(`${r.status}`);
        return r;
      } catch (e) {
        if (k >= 2) {
          this.failed.push(p);
          throw new Error(`Could not load ${p}: ${(e as Error).message}`);
        }
        await new Promise((r) => setTimeout(r, 300 * (k + 1)));
      }
    }
  }
  private tick(p: string) {
    this.done++;
    this.onProgress(this.done / Math.max(1, this.total), p);
  }
  async json<X>(p: string): Promise<X> {
    const r = await this.get(p),
      j = (await r.json()) as X;
    this.tick(p);
    return j;
  }
  async bitmap(p: string, size?: number): Promise<ImageBitmap> {
    const r = await this.get(p),
      b = await r.blob(),
      o: ImageBitmapOptions = { premultiplyAlpha: 'none', colorSpaceConversion: 'none' };
    let m = await createImageBitmap(b, o);
    if (size && m.width !== size) {
      const k = await createImageBitmap(m, {
        ...o,
        resizeWidth: size,
        resizeHeight: Math.round((m.height * size) / m.width),
        resizeQuality: 'high',
      });
      m.close();
      m = k;
    }
    this.tick(p);
    return m;
  }
  async bytes(p: string): Promise<ArrayBuffer> {
    const r = await this.get(p),
      b = await r.arrayBuffer();
    this.tick(p);
    return b;
  }
}

export interface MaterialSet {
  alb: T.ExternalTexture;
  nrm: T.ExternalTexture;
  size: number;
  dispose(): void;
  aniso(n: number): void;
}
export async function loadMaterials(r: T.WebGLRenderer, l: Loader, size: number, normals: boolean): Promise<MaterialSet> {
  const gl = r.getContext() as WebGL2RenderingContext,
    n = LAYERS.length,
    lv = Math.floor(Math.log2(size)) + 1,
    sz = normals ? size : 4;
  const make = (fmt: number, s: number) => {
    const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, t);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, s === size ? lv : 1, fmt, s, s, n);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, s === size ? gl.LINEAR_MIPMAP_LINEAR : gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    return t;
  };
  const a = make(gl.SRGB8_ALPHA8, size),
    b = make(gl.RGBA8, sz);
  r.resetState();
  const put = async (t: WebGLTexture, i: number, file: string) => {
    const m = await l.bitmap(`tex/${file}.webp`, size);
    setup(gl);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, t);
    gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, i, size, size, 1, gl.RGBA, gl.UNSIGNED_BYTE, m);
    m.close();
    r.resetState();
  };
  await Promise.all(LAYERS.flatMap((f, i) => [put(a, i, f + '_a'), ...(normals ? [put(b, i, f + '_n')] : [])]));
  for (const t of normals ? [a, b] : [a]) {
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, t);
    gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
  }
  r.resetState();
  const ext = gl.getExtension('EXT_texture_filter_anisotropic'),
    max = ext ? (gl.getParameter(ext.MAX_TEXTURE_MAX_ANISOTROPY_EXT) as number) : 1;
  return {
    alb: external(a),
    nrm: external(b),
    size,
    dispose: () => {
      gl.deleteTexture(a);
      gl.deleteTexture(b);
    },
    aniso: (k) => {
      if (!ext) return;
      for (const t of [a, b]) {
        gl.bindTexture(gl.TEXTURE_2D_ARRAY, t);
        gl.texParameterf(gl.TEXTURE_2D_ARRAY, ext.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(max, k));
      }
      r.resetState();
    },
  };
}
function setup(gl: WebGL2RenderingContext) {
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
  gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, null);
}
const external = (t: WebGLTexture) => new T.ExternalTexture(t);

/** A 2D image as a raw GL texture: linear filtering, clamped, up to `mips` extra levels. */
export function tex2D(r: T.WebGLRenderer, m: ImageBitmap, mips = 0, gray = false, repeat = false): T.ExternalTexture {
  const gl = r.getContext() as WebGL2RenderingContext,
    t = gl.createTexture()!;
  setup(gl);
  gl.bindTexture(gl.TEXTURE_2D, t);
  const lv = mips < 0 ? Math.floor(Math.log2(Math.max(m.width, m.height))) + 1 : mips + 1;
  gl.texStorage2D(gl.TEXTURE_2D, lv, gray ? gl.R8 : gl.RGBA8, m.width, m.height);
  gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, m.width, m.height, gray ? gl.RED : gl.RGBA, gl.UNSIGNED_BYTE, m);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, lv > 1 ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  const w = repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE;
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, w);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, w);
  if (lv > 1) gl.generateMipmap(gl.TEXTURE_2D);
  r.resetState();
  m.close();
  return external(t);
}
/** Reflection probes: rows of 128 | 64 | 32 | 16 | 8 | 4 texel octahedral maps, uploaded as real mip levels. */
export function reflArray(r: T.WebGLRenderer, m: ImageBitmap, n: number): T.ExternalTexture {
  const gl = r.getContext() as WebGL2RenderingContext,
    c = new OffscreenCanvas(m.width, m.height),
    x = c.getContext('2d', { willReadFrequently: true })!;
  x.drawImage(m, 0, 0);
  m.close();
  const t = gl.createTexture()!;
  setup(gl);
  gl.bindTexture(gl.TEXTURE_2D_ARRAY, t);
  gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 6, gl.RGBA8, 128, 128, n);
  for (let i = 0; i < n; i++) {
    let ox = 0;
    for (let l = 0; l < 6; l++) {
      const w = 128 >> l,
        d = x.getImageData(ox, i * 128, w, w);
      gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, l, 0, 0, i, w, w, 1, gl.RGBA, gl.UNSIGNED_BYTE, d.data);
      ox += w;
    }
  }
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAX_LEVEL, 5);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  for (const w of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D_ARRAY, w, gl.CLAMP_TO_EDGE);
  r.resetState();
  return external(t);
}
/** Tileable 3D value noise with four octaves, used for smoke, clouds, wear and dissolves. */
export function noise3D(size = 32): T.Data3DTexture {
  const d = new Uint8Array(size ** 3),
    h = (x: number, y: number, z: number, s: number) => {
      let n = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 2147483647) ^ Math.imul(s, 1274126177);
      n = Math.imul(n ^ (n >>> 13), 1274126177);
      return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
    },
    v = new Float32Array(size ** 3);
  let lo = 9,
    hi = -9;
  for (let z = 0, i = 0; z < size; z++)
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++, i++) {
        let s = 0,
          a = 0.5;
        for (let f = 4, k = 0; f <= size; f *= 2, k++) {
          const c = size / f,
            X = x / c,
            Y = y / c,
            Z = z / c,
            x0 = Math.floor(X),
            y0 = Math.floor(Y),
            z0 = Math.floor(Z),
            sm = (t: number) => t * t * (3 - 2 * t),
            u = sm(X - x0),
            w = sm(Y - y0),
            q = sm(Z - z0);
          let e = 0;
          for (let j = 0; j < 8; j++)
            e +=
              h((x0 + (j & 1)) % f, (y0 + ((j >> 1) & 1)) % f, (z0 + (j >> 2)) % f, k) *
              (j & 1 ? u : 1 - u) *
              ((j >> 1) & 1 ? w : 1 - w) *
              (j >> 2 ? q : 1 - q);
          s += e * a;
          a *= 0.5;
        }
        v[i] = s;
        lo = Math.min(lo, s);
        hi = Math.max(hi, s);
      }
  for (let i = 0; i < v.length; i++) d[i] = ((v[i]! - lo) / (hi - lo)) * 255;
  const t = new T.Data3DTexture(d, size, size, size);
  t.format = T.RedFormat;
  t.minFilter = t.magFilter = T.LinearFilter;
  t.wrapS = t.wrapT = t.wrapR = T.RepeatWrapping;
  t.unpackAlignment = 1;
  t.needsUpdate = true;
  return t;
}
