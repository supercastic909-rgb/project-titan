// Map construction kit. A map is code: gameplay solids, visuals, lights and AI hints come from one description,
// so what you see, what you collide with, what the server validates and what the lighting baker traces never disagree.
import { boxBrush, columnBrush, hullBrush, F_ALL, F_CLIP, F_MOVE, F_SHOT, F_SIGHT, type BrushDef } from '../collision.ts';
import { M } from './materials.ts';

export type P3 = [number, number, number];
export interface Face {
  v: P3[]; // outward, counter-clockwise
  n: P3;
  mat: number;
  tint: number; // 0xRRGGBB multiplier
  sn?: P3[]; // smooth normals
  dens: number; // lightmap density multiplier (0 = unlit/emissive)
  edge: boolean; // draw a worn bevel along quad edges
  glow: number; // emissive strength
}
export interface MapBrush {
  col: BrushDef | null;
  faces: Face[];
  tag?: string;
  pts?: P3[];
}
export interface Opt {
  flags?: number; // collision contents, 0 = visual only
  vis?: boolean; // false = invisible collider
  tint?: number;
  top?: number; // material override for upward faces
  topTint?: number;
  dens?: number;
  edge?: boolean;
  glow?: number;
  tag?: string;
  skip?: string; // faces to drop: any of 'udnsew' (up, down, north -z, south +z, east +x, west -x)
}
export interface Prop {
  model: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  s: number;
  tint?: number;
  tint2?: number;
  rx?: number;
  rz?: number;
}
export interface Lamp {
  x: number;
  y: number;
  z: number;
  r: number;
  color: number;
  power: number;
  dx?: number;
  dy?: number;
  dz?: number;
  cone?: number;
}
export interface Zone {
  name: string;
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  y0?: number;
  y1?: number;
}
export interface Spawn {
  x: number;
  y: number;
  z: number;
  yaw: number;
}
export interface Gate {
  id: number;
  name: string;
  box: [number, number, number, number, number, number];
  axis: 'x' | 'z';
}
export interface Barrier {
  team: number;
  box: [number, number, number, number, number, number];
}
/** AI knowledge a level designer would hand-place: where to stand, what to watch. */
export interface Spot {
  x: number;
  z: number;
  y?: number;
  lx: number;
  lz: number;
  use: string;
  crouch?: boolean;
}
/** Stencil on a surface. w 0 = keep the atlas proportions. up = which way the top of the text points (default: world up). */
export interface Decal {
  text: string;
  x: number;
  y: number;
  z: number;
  n: P3;
  w: number;
  h: number;
  tint: number;
  up?: P3;
}

export const rgb = (h: number): P3 => [((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255];

export class MapBuilder {
  name: string;
  brushes: MapBrush[] = [];
  props: Prop[] = [];
  lamps: Lamp[] = [];
  zones: Zone[] = [];
  gates: Gate[] = [];
  barriers: Barrier[] = [];
  spots: Spot[] = [];
  decals: Decal[] = [];
  /** Brushes before this index are architecture (walls, floors, roofs). */
  archEnd = 0;
  spawns: { att: Spawn[]; def: Spawn[]; dm: Spawn[] } = { att: [], def: [], dm: [] };
  sites: { id: string; x0: number; z0: number; x1: number; z1: number; y: number }[] = [];
  bounds = { x0: -40, z0: -40, x1: 40, z1: 40 };
  sun = { az: 0, el: 0 };
  constructor(name: string) {
    this.name = name;
  }

  private face(v: P3[], n: P3, mat: number, o: Opt, sn?: P3[], edge = o.edge ?? false): Face {
    const up = n[1] > 0.9;
    return {
      v,
      n,
      mat: up && o.top !== undefined ? o.top : mat,
      tint: (up ? (o.topTint ?? o.tint) : o.tint) ?? 0xffffff,
      sn,
      dens: o.dens ?? 1,
      edge,
      glow: o.glow ?? 0,
    };
  }

  box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, mat: number, o: Opt = {}): MapBrush {
    if (x0 > x1) [x0, x1] = [x1, x0];
    if (y0 > y1) [y0, y1] = [y1, y0];
    if (z0 > z1) [z0, z1] = [z1, z0];
    const fl = o.flags ?? F_ALL,
      faces: Face[] = [],
      sk = o.skip ?? '';
    if (o.vis !== false) {
      const add = (k: string, n: P3, v: P3[]) => {
        if (!sk.includes(k)) faces.push(this.face(v, n, mat, o));
      };
      add(
        'e',
        [1, 0, 0],
        [
          [x1, y0, z1],
          [x1, y0, z0],
          [x1, y1, z0],
          [x1, y1, z1],
        ],
      );
      add(
        'w',
        [-1, 0, 0],
        [
          [x0, y0, z0],
          [x0, y0, z1],
          [x0, y1, z1],
          [x0, y1, z0],
        ],
      );
      add(
        'u',
        [0, 1, 0],
        [
          [x0, y1, z1],
          [x1, y1, z1],
          [x1, y1, z0],
          [x0, y1, z0],
        ],
      );
      add(
        'd',
        [0, -1, 0],
        [
          [x0, y0, z0],
          [x1, y0, z0],
          [x1, y0, z1],
          [x0, y0, z1],
        ],
      );
      add(
        's',
        [0, 0, 1],
        [
          [x0, y0, z1],
          [x1, y0, z1],
          [x1, y1, z1],
          [x0, y1, z1],
        ],
      );
      add(
        'n',
        [0, 0, -1],
        [
          [x1, y0, z0],
          [x0, y0, z0],
          [x0, y1, z0],
          [x1, y1, z0],
        ],
      );
    }
    const b: MapBrush = { col: fl ? boxBrush(x0, y0, z0, x1, y1, z1, mat, fl, o.tag) : null, faces, tag: o.tag };
    this.brushes.push(b);
    return b;
  }

  /** Convex solid from vertex loops; loops are re-oriented outward automatically. sn gives optional smooth normals per loop. */
  hull(loops: P3[][], mat: number, o: Opt = {}, smooth?: (P3[] | undefined)[]): MapBrush {
    const mid: P3 = [0, 0, 0];
    let k = 0;
    for (const l of loops)
      for (const v of l) {
        mid[0] += v[0];
        mid[1] += v[1];
        mid[2] += v[2];
        k++;
      }
    mid[0] /= k;
    mid[1] /= k;
    mid[2] /= k;
    const faces: Face[] = [];
    loops.forEach((l, i) => {
      let v = l,
        sn = smooth?.[i];
      const nrm = (q: P3[]): P3 => {
        let x = 0,
          y = 0,
          z = 0;
        for (let a = 0; a < q.length; a++) {
          const p = q[a]!,
            r = q[(a + 1) % q.length]!;
          x += (p[1] - r[1]) * (p[2] + r[2]);
          y += (p[2] - r[2]) * (p[0] + r[0]);
          z += (p[0] - r[0]) * (p[1] + r[1]);
        }
        const s = Math.hypot(x, y, z) || 1;
        return [x / s, y / s, z / s];
      };
      let n = nrm(v);
      if (n[0] * (v[0]![0] - mid[0]) + n[1] * (v[0]![1] - mid[1]) + n[2] * (v[0]![2] - mid[2]) < 0) {
        v = [...v].reverse();
        if (sn) sn = [...sn].reverse();
        n = nrm(v);
      }
      if (o.vis !== false) faces.push(this.face(v, n, mat, o, sn, v.length === 4 && !sn && (o.edge ?? false)));
    });
    const fl = o.flags ?? F_ALL;
    const b: MapBrush = {
      col: fl ? hullBrush(loops, mat, fl, o.tag) : null,
      faces,
      tag: o.tag,
      pts: fl & F_MOVE ? loops.flat() : undefined,
    };
    this.brushes.push(b);
    return b;
  }

  /** Box with independent rotations (radians), applied X then Z then Y. */
  obox(
    cx: number,
    cy: number,
    cz: number,
    hx: number,
    hy: number,
    hz: number,
    rx: number,
    ry: number,
    rz: number,
    mat: number,
    o: Opt = {},
  ): MapBrush {
    const t = rot(rx, ry, rz);
    const p = (a: number, b: number, c: number): P3 => {
      const q = t(a * hx, b * hy, c * hz);
      return [cx + q[0], cy + q[1], cz + q[2]];
    };
    const c = [p(-1, -1, -1), p(1, -1, -1), p(1, -1, 1), p(-1, -1, 1), p(-1, 1, -1), p(1, 1, -1), p(1, 1, 1), p(-1, 1, 1)];
    const q = (a: number, b: number, d: number, e: number) => [c[a]!, c[b]!, c[d]!, c[e]!];
    return this.hull([q(4, 5, 6, 7), q(0, 1, 2, 3), q(0, 1, 5, 4), q(1, 2, 6, 5), q(2, 3, 7, 6), q(3, 0, 4, 7)], mat, o);
  }

  /** Extrude a convex polygon. axis 'x': poly is [z,y]; 'y': [x,z]; 'z': [x,y]. */
  prism(
    axis: 'x' | 'y' | 'z',
    poly: [number, number][],
    a: number,
    b: number,
    mat: number,
    o: Opt = {},
    smooth = false,
  ): MapBrush {
    const at = (u: number, v: number, w: number): P3 => (axis === 'x' ? [w, v, u] : axis === 'y' ? [u, w, v] : [u, v, w]);
    const lo = poly.map(([u, v]) => at(u, v, a)),
      hi = poly.map(([u, v]) => at(u, v, b));
    const loops: P3[][] = [lo, hi],
      sn: (P3[] | undefined)[] = [undefined, undefined];
    let mu = 0,
      mv = 0;
    for (const [u, v] of poly) {
      mu += u / poly.length;
      mv += v / poly.length;
    }
    const dir = (i: number): P3 => {
      const u = poly[i]![0] - mu,
        v = poly[i]![1] - mv,
        l = Math.hypot(u, v) || 1;
      return at(u / l, v / l, 0);
    };
    for (let i = 0; i < poly.length; i++) {
      const j = (i + 1) % poly.length;
      loops.push([lo[i]!, lo[j]!, hi[j]!, hi[i]!]);
      sn.push(smooth ? [dir(i), dir(j), dir(j), dir(i)] : undefined);
    }
    return this.hull(loops, mat, o, sn);
  }

  cyl(
    axis: 'x' | 'y' | 'z',
    c1: number,
    c2: number,
    r: number,
    a: number,
    b: number,
    mat: number,
    o: Opt = {},
    sides = 12,
    squash = 1,
  ): MapBrush {
    const poly: [number, number][] = [];
    for (let i = 0; i < sides; i++) {
      const t = ((i + 0.5) / sides) * Math.PI * 2;
      poly.push([c1 + Math.cos(t) * r, c2 + Math.sin(t) * r * squash]);
    }
    return this.prism(axis, poly, a, b, mat, o, true);
  }

  /** Straight wall with rectangular openings. Openings are measured along the wall from its start. */
  wall(
    x0: number,
    z0: number,
    x1: number,
    z1: number,
    h: number,
    th = 0.6,
    open: { a: number; b: number; top?: number; sill?: number }[] = [],
    mat: number = M.concrete,
    o: Opt = {},
  ): void {
    const alongX = Math.abs(x1 - x0) > Math.abs(z1 - z0),
      len = alongX ? x1 - x0 : z1 - z0,
      y0 = 0;
    const seg = (a: number, b: number, ya: number, yb: number, opt: Opt = {}) => {
      if (b - a < 0.01 || yb - ya < 0.01) return;
      if (alongX) this.box(x0 + a, ya, z0 - th / 2, x0 + b, yb, z0 + th / 2, mat, { ...o, ...opt });
      else this.box(x0 - th / 2, ya, z0 + a, x0 + th / 2, yb, z0 + b, mat, { ...o, ...opt });
    };
    let at = 0;
    for (const w of [...open].sort((p, q) => p.a - q.a)) {
      seg(at, w.a, y0, h);
      if (w.sill) seg(w.a, w.b, y0, w.sill);
      if (w.top && w.top < h) seg(w.a, w.b, w.top, h);
      at = w.b;
    }
    seg(at, len, y0, h);
  }

  /** Visual steps, but movement uses a smooth ramp so nobody's aim bounces while climbing. dir = direction of ascent. */
  stairs(
    x0: number,
    z0: number,
    x1: number,
    z1: number,
    y0: number,
    y1: number,
    dir: 'n' | 's' | 'e' | 'w',
    mat: number,
    o: Opt = {},
  ): void {
    const n = Math.max(1, Math.round((y1 - y0) / 0.18)),
      rise = (y1 - y0) / n;
    for (let i = 0; i < n; i++) {
      const top = y0 + rise * (i + 1),
        a = i / n;
      const f = F_SHOT | F_SIGHT;
      if (dir === 'n') this.box(x0, y0, z0, x1, top, z1 - (z1 - z0) * a, mat, { ...o, flags: f, edge: true, skip: 'dn' });
      if (dir === 's') this.box(x0, y0, z0 + (z1 - z0) * a, x1, top, z1, mat, { ...o, flags: f, edge: true, skip: 'ds' });
      if (dir === 'e') this.box(x0 + (x1 - x0) * a, y0, z0, x1, top, z1, mat, { ...o, flags: f, edge: true, skip: 'de' });
      if (dir === 'w') this.box(x0, y0, z0, x1 - (x1 - x0) * a, top, z1, mat, { ...o, flags: f, edge: true, skip: 'dw' });
    }
    // The ramp runs through the step noses, so feet rest on the visible treads.
    const o2: Opt = { vis: false, flags: F_MOVE, tag: 'walk' },
      tz = (z1 - z0) / n,
      tx = (x1 - x0) / n;
    if (dir === 'n')
      this.prism(
        'x',
        [
          [z1 + tz, y0],
          [z0, y0],
          [z0, y1],
          [z0 + tz, y1],
        ],
        x0,
        x1,
        mat,
        o2,
      );
    if (dir === 's')
      this.prism(
        'x',
        [
          [z0 - tz, y0],
          [z1, y0],
          [z1, y1],
          [z1 - tz, y1],
        ],
        x0,
        x1,
        mat,
        o2,
      );
    if (dir === 'e')
      this.prism(
        'z',
        [
          [x0 - tx, y0],
          [x1, y0],
          [x1, y1],
          [x1 - tx, y1],
        ],
        z0,
        z1,
        mat,
        o2,
      );
    if (dir === 'w')
      this.prism(
        'z',
        [
          [x1 + tx, y0],
          [x0, y0],
          [x0, y1],
          [x0 + tx, y1],
        ],
        z0,
        z1,
        mat,
        o2,
      );
  }

  ramp(
    x0: number,
    z0: number,
    x1: number,
    z1: number,
    y0: number,
    y1: number,
    dir: 'n' | 's' | 'e' | 'w',
    mat: number,
    o: Opt = {},
  ): void {
    if (dir === 'n')
      this.prism(
        'x',
        [
          [z1, y0],
          [z0, y0],
          [z0, y1],
        ],
        x0,
        x1,
        mat,
        o,
      );
    if (dir === 's')
      this.prism(
        'x',
        [
          [z0, y0],
          [z1, y0],
          [z1, y1],
        ],
        x0,
        x1,
        mat,
        o,
      );
    if (dir === 'e')
      this.prism(
        'z',
        [
          [x0, y0],
          [x1, y0],
          [x1, y1],
        ],
        z0,
        z1,
        mat,
        o,
      );
    if (dir === 'w')
      this.prism(
        'z',
        [
          [x1, y0],
          [x0, y0],
          [x0, y1],
        ],
        z0,
        z1,
        mat,
        o,
      );
  }

  /** Railing: stops players; bullets, sight and thrown things pass between the bars. */
  rail(x0: number, z0: number, x1: number, z1: number, y: number, tint = 0x9a9a92): void {
    const alongX = Math.abs(x1 - x0) > Math.abs(z1 - z0),
      len = Math.abs(alongX ? x1 - x0 : z1 - z0),
      n = Math.max(1, Math.round(len / 1.5)),
      v = { flags: 0, tint };
    for (let i = 0; i <= n; i++) {
      const x = x0 + ((x1 - x0) * i) / n,
        z = z0 + ((z1 - z0) * i) / n;
      this.box(x - 0.025, y, z - 0.025, x + 0.025, y + 1.05, z + 0.025, M.paint, { ...v, skip: 'd' });
    }
    for (const h of [0.55, 1.05]) {
      if (alongX) this.box(Math.min(x0, x1), y + h - 0.025, z0 - 0.03, Math.max(x0, x1), y + h + 0.025, z0 + 0.03, M.paint, v);
      else this.box(x0 - 0.03, y + h - 0.025, Math.min(z0, z1), x0 + 0.03, y + h + 0.025, Math.max(z0, z1), M.paint, v);
    }
    if (alongX)
      this.box(Math.min(x0, x1), y, z0 - 0.05, Math.max(x0, x1), y + 1.1, z0 + 0.05, M.steel, {
        vis: false,
        flags: F_CLIP,
        tag: 'rail',
      });
    else
      this.box(x0 - 0.05, y, Math.min(z0, z1), x0 + 0.05, y + 1.1, Math.max(z0, z1), M.steel, {
        vis: false,
        flags: F_CLIP,
        tag: 'rail',
      });
  }

  clip(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) {
    this.box(x0, y0, z0, x1, y1, z1, M.concrete, { vis: false, flags: F_MOVE });
  }
  prop(model: string, x: number, y: number, z: number, yaw = 0, s = 1, extra: Partial<Prop> = {}) {
    this.props.push({ model, x, y, z, yaw, s, ...extra });
  }
  /** Collider for a prop: rotated box standing on y. */
  solid(x: number, y: number, z: number, hx: number, h: number, hz: number, yaw: number, mat: number, flags = F_ALL) {
    this.obox(x, y + h / 2, z, hx, h / 2, hz, 0, yaw, 0, mat, { vis: false, flags });
  }
  zone(name: string, x0: number, z0: number, x1: number, z1: number, y0?: number, y1?: number) {
    this.zones.push({ name, x0, z0, x1, z1, y0, y1 });
  }
  spot(use: string, x: number, z: number, lx: number, lz: number, y?: number, crouch?: boolean) {
    this.spots.push({ use, x, z, lx, lz, y, crouch });
  }
  lamp(x: number, y: number, z: number, color: number, power: number, r = 0.12, extra: Partial<Lamp> = {}) {
    this.lamps.push({ x, y, z, r, color, power, ...extra });
  }
  /**
   * Nobody stands on walls, roofs or machinery: every solid taller than `limit` gets an invisible column above it that
   * stops bodies only, so thrown utility still flies over. Surfaces tagged 'walk' (catwalks, stairs) and their headroom stay free.
   */
  seal(limit: number, top: number, headroom = 2.2): void {
    const walks = this.brushes.filter((b) => b.tag === 'walk' && b.col && b.col.max[1] > 1.5).map((b) => b.col!),
      hit = (a: BrushDef, w: BrushDef) =>
        a.max[0] > w.min[0] &&
        a.min[0] < w.max[0] &&
        a.max[2] > w.min[2] &&
        a.min[2] < w.max[2] &&
        a.min[1] < w.max[1] + headroom;
    const caps: BrushDef[] = [];
    for (const b of this.brushes) {
      const c = b.col;
      if (!c || !(c.flags & F_MOVE) || b.tag === 'walk' || c.max[1] <= limit || c.max[1] >= top) continue;
      if (walks.some((w) => hit(c, w))) continue;
      caps.push(
        b.pts
          ? columnBrush(c, b.pts, top)
          : { ...boxBrush(c.min[0], c.min[1], c.min[2], c.max[0], top, c.max[2], c.mat, F_CLIP), tag: 'cap' },
      );
    }
    // A column wholly inside a bigger straight-sided one adds nothing but cost.
    const box = (c: BrushDef) => c.planes.length === 24,
      inside = (a: BrushDef, o: BrushDef) =>
        a.min[0] >= o.min[0] && a.max[0] <= o.max[0] && a.min[2] >= o.min[2] && a.max[2] <= o.max[2] && a.min[1] >= o.min[1];
    caps.forEach((c, i) => {
      if (!caps.some((o, j) => j !== i && box(o) && inside(c, o) && (j < i || !(box(c) && inside(o, c)))))
        this.brushes.push({ col: c, faces: [], tag: 'cap' });
    });
  }

  colliders(): BrushDef[] {
    return this.brushes.filter((b) => b.col).map((b) => b.col!);
  }
}

/** Rotation X, then Z, then Y. */
export function rot(rx: number, ry: number, rz: number): (x: number, y: number, z: number) => P3 {
  const cx = Math.cos(rx),
    sx = Math.sin(rx),
    cy = Math.cos(ry),
    sy = Math.sin(ry),
    cz = Math.cos(rz),
    sz = Math.sin(rz);
  return (x, y, z) => {
    const y1 = y * cx - z * sx,
      z1 = y * sx + z * cx;
    const x2 = x * cz - y1 * sz,
      y2 = x * sz + y1 * cz;
    return [x2 * cy + z1 * sy, y2, -x2 * sy + z1 * cy];
  };
}
