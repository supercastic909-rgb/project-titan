// Navigation graph sampled from the real collision world, so bots can only plan moves a player can actually make.
import { World, newHit, F_BODY } from './collision.ts';
import { MOVE } from './movement.ts';
import type { MapBuilder, Gate } from './map/kit.ts';

const DX = [1, 1, 0, -1, -1, -1, 0, 1],
  DZ = [0, 1, 1, 1, 0, -1, -1, -1];
export const WALK = 0,
  JUMP = 1,
  DROP = 2;

export class Nav {
  cell = 0.5;
  x0: number;
  z0: number;
  w: number;
  d: number;
  n = 0;
  px: Float32Array;
  py: Float32Array;
  pz: Float32Array;
  link: Int32Array; // 8 per node, -1 = none
  kind: Uint8Array; // 8 per node
  clear: Uint8Array; // distance to nearest wall in cells (0..4), used to keep bots off walls
  gate: Uint8Array; // bit per gate
  private col: Map<number, number[]> = new Map();
  private world: World;
  // A* scratch
  private g: Float32Array;
  private from: Int32Array;
  private mark: Int32Array;
  private closed: Int32Array;
  private stamp = 0;
  private heap: Int32Array;
  private hk: Float32Array;
  private hn = 0;

  constructor(world: World, map: MapBuilder, seeds: { x: number; y: number; z: number }[]) {
    this.world = world;
    const { x0, z0, x1, z1 } = map.bounds,
      c = this.cell;
    this.x0 = x0;
    this.z0 = z0;
    this.w = Math.ceil((x1 - x0) / c);
    this.d = Math.ceil((z1 - z0) / c);
    const X: number[] = [],
      Y: number[] = [],
      Z: number[] = [],
      h = newHit(),
      R = MOVE.halfWidth - 0.01,
      H = MOVE.standHeight;
    for (let iz = 0; iz < this.d; iz++)
      for (let ix = 0; ix < this.w; ix++) {
        const x = x0 + (ix + 0.5) * c,
          z = z0 + (iz + 0.5) * c,
          list: number[] = [];
        let y = 12;
        for (let guard = 0; guard < 80 && y > -0.5; guard++) {
          // Find a height where a standing player fits, then drop them to the floor.
          if (world.overlaps(x, y + H / 2, z, R, H / 2, R, F_BODY)) {
            y -= 0.35;
            continue;
          }
          world.trace(x, y + H / 2, z, 0, -(y + 1), 0, R, H / 2, R, F_BODY, h);
          if (h.t >= 1) break;
          const fy = y - (y + 1) * h.t;
          if (h.ny > 0.7) {
            list.push(X.length);
            X.push(x);
            Y.push(fy);
            Z.push(z);
          }
          y = fy - 0.4;
        }
        if (list.length) this.col.set(iz * this.w + ix, list);
      }
    const total = X.length;
    const link = new Int32Array(total * 8).fill(-1),
      kind = new Uint8Array(total * 8);
    const sweep = (x: number, y: number, z: number, dx: number, dy: number, dz: number, ht = H) =>
      world.trace(x, y + ht / 2, z, dx, dy, dz, R, ht / 2, R, F_BODY, h).t;
    for (let i = 0; i < total; i++) {
      const ix = Math.floor((X[i]! - x0) / c),
        iz = Math.floor((Z[i]! - z0) / c);
      for (let k = 0; k < 8; k++) {
        const jx = ix + DX[k]!,
          jz = iz + DZ[k]!;
        const cand = this.col.get(jz * this.w + jx);
        if (!cand || jx < 0 || jx >= this.w) continue;
        let best = -1,
          bk = WALK,
          bd = 1e9;
        for (const j of cand) {
          const dy = Y[j]! - Y[i]!,
            dx = X[j]! - X[i]!,
            dz = Z[j]! - Z[i]!;
          if (Math.abs(dy) <= MOVE.step * 0.98) {
            const up = Math.max(0, dy) + 0.02;
            if (sweep(X[i]!, Y[i]!, Z[i]!, 0, up, 0) >= 1 && sweep(X[i]!, Y[i]! + up, Z[i]!, dx, 0, dz) >= 1) {
              if (Math.abs(dy) < bd) {
                best = j;
                bk = WALK;
                bd = Math.abs(dy);
              }
            }
          } else if (dy > 0 && dy < 0.97) {
            if (
              sweep(X[i]!, Y[i]!, Z[i]!, 0, dy + 0.02, 0) >= 1 &&
              sweep(X[i]!, Y[i]! + dy + 0.02, Z[i]!, dx, 0, dz) >= 1 &&
              best < 0
            ) {
              best = j;
              bk = JUMP;
            }
          } else if (dy < 0 && dy > -4.2) {
            if (sweep(X[i]!, Y[i]! + 0.02, Z[i]!, dx, 0, dz) >= 1 && best < 0) {
              best = j;
              bk = DROP;
            }
          }
        }
        if (best >= 0) {
          link[i * 8 + k] = best;
          kind[i * 8 + k] = bk;
        }
      }
    }
    // Keep only what is reachable from the seeds.
    const id = new Int32Array(total).fill(-1),
      q: number[] = [];
    for (const s of seeds) {
      const k = this.nearestRaw(X, Y, Z, s.x, s.y, s.z);
      if (k >= 0 && id[k]! < 0) {
        id[k] = 0;
        q.push(k);
      }
    }
    for (let a = 0; a < q.length; a++)
      for (let k = 0; k < 8; k++) {
        const j = link[q[a]! * 8 + k]!;
        if (j >= 0 && id[j]! < 0) {
          id[j] = 0;
          q.push(j);
        }
      }
    q.sort((a, b) => a - b);
    q.forEach((o, i) => {
      id[o] = i;
    });
    const n = (this.n = q.length);
    this.px = new Float32Array(n);
    this.py = new Float32Array(n);
    this.pz = new Float32Array(n);
    this.link = new Int32Array(n * 8).fill(-1);
    this.kind = new Uint8Array(n * 8);
    this.clear = new Uint8Array(n).fill(4);
    this.gate = new Uint8Array(n);
    this.col.clear();
    q.forEach((o, i) => {
      this.px[i] = X[o]!;
      this.py[i] = Y[o]!;
      this.pz[i] = Z[o]!;
      const key = Math.floor((Z[o]! - z0) / c) * this.w + Math.floor((X[o]! - x0) / c);
      const l = this.col.get(key);
      if (l) l.push(i);
      else this.col.set(key, [i]);
      for (let k = 0; k < 8; k++) {
        const j = link[o * 8 + k]!;
        if (j >= 0) {
          this.link[i * 8 + k] = id[j]!;
          this.kind[i * 8 + k] = kind[o * 8 + k]!;
        }
      }
    });
    // Clearance by BFS from nodes missing a walkable neighbour.
    let ring: number[] = [];
    for (let i = 0; i < n; i++)
      for (let k = 0; k < 8; k++)
        if (this.link[i * 8 + k]! < 0 || this.kind[i * 8 + k] !== WALK) {
          this.clear[i] = 0;
          ring.push(i);
          break;
        }
    for (let r = 1; r < 4; r++) {
      const next: number[] = [];
      for (const i of ring)
        for (let k = 0; k < 8; k++) {
          const j = this.link[i * 8 + k]!;
          if (j >= 0 && this.clear[j]! > r) {
            this.clear[j] = r;
            next.push(j);
          }
        }
      ring = next;
    }
    map.gates.forEach((gt: Gate, gi) => {
      const [ax, , az, bx, , bz] = gt.box,
        m = MOVE.halfWidth + 0.05;
      for (let i = 0; i < n; i++)
        if (this.px[i]! > ax - m && this.px[i]! < bx + m && this.pz[i]! > az - m && this.pz[i]! < bz + m && this.py[i]! < 3)
          this.gate[i]! |= 1 << gi;
    });
    this.g = new Float32Array(n);
    this.from = new Int32Array(n);
    this.mark = new Int32Array(n);
    this.closed = new Int32Array(n);
    this.heap = new Int32Array(n * 4 + 16);
    this.hk = new Float32Array(n * 4 + 16);
  }

  private nearestRaw(X: number[], Y: number[], Z: number[], x: number, y: number, z: number): number {
    let b = -1,
      bd = 9;
    for (let i = 0; i < X.length; i++) {
      const d = (X[i]! - x) ** 2 + (Y[i]! - y) ** 2 * 4 + (Z[i]! - z) ** 2;
      if (d < bd) {
        bd = d;
        b = i;
      }
    }
    return b;
  }

  /** Nearest node to a point, preferring the same floor level. */
  near(x: number, y: number, z: number, reach = 4): number {
    const cx = Math.floor((x - this.x0) / this.cell),
      cz = Math.floor((z - this.z0) / this.cell);
    let b = -1,
      bd = 1e9;
    for (let r = 0; r <= reach && b < 0; r++)
      for (let iz = cz - r; iz <= cz + r; iz++)
        for (let ix = cx - r; ix <= cx + r; ix++) {
          if (r && Math.max(Math.abs(ix - cx), Math.abs(iz - cz)) !== r) continue;
          if (ix < 0 || ix >= this.w) continue;
          const l = this.col.get(iz * this.w + ix);
          if (!l) continue;
          for (const i of l) {
            const dy = this.py[i]! - y,
              d = (this.px[i]! - x) ** 2 + (this.pz[i]! - z) ** 2 + dy * dy * (dy > 0.6 ? 12 : 3);
            if (d < bd) {
              bd = d;
              b = i;
            }
          }
        }
    return b;
  }

  private push(i: number, k: number) {
    let a = this.hn++;
    const H = this.heap,
      K = this.hk;
    while (a > 0) {
      const p = (a - 1) >> 1;
      if (K[p]! <= k) break;
      H[a] = H[p]!;
      K[a] = K[p]!;
      a = p;
    }
    H[a] = i;
    K[a] = k;
  }
  private pop(): number {
    const H = this.heap,
      K = this.hk,
      r = H[0]!,
      n = --this.hn;
    if (n > 0) {
      const i = H[n]!,
        k = K[n]!;
      let a = 0;
      for (;;) {
        let c = a * 2 + 1;
        if (c >= n) break;
        if (c + 1 < n && K[c + 1]! < K[c]!) c++;
        if (K[c]! >= k) break;
        H[a] = H[c]!;
        K[a] = K[c]!;
        a = c;
      }
      H[a] = i;
      K[a] = k;
    }
    return r;
  }

  /**
   * A* path as node indices (start..goal) or null. closedGates is a bitmask of sealed gates.
   * danger lets bots avoid places where teammates just died.
   */
  path(a: number, b: number, closedGates = 0, danger?: (x: number, z: number) => number, maxIter = 40000): number[] | null {
    if (a < 0 || b < 0) return null;
    const S = ++this.stamp,
      gx = this.px[b]!,
      gz = this.pz[b]!;
    this.hn = 0;
    this.g[a] = 0;
    this.mark[a] = S;
    this.from[a] = -1;
    this.push(a, 0);
    let iter = 0;
    while (this.hn && iter++ < maxIter) {
      const i = this.pop();
      if (this.closed[i] === S) continue;
      this.closed[i] = S;
      if (i === b) {
        const out: number[] = [];
        for (let k = b; k >= 0; k = this.from[k]!) out.push(k);
        return out.reverse();
      }
      for (let k = 0; k < 8; k++) {
        const j = this.link[i * 8 + k]!;
        if (j < 0 || this.closed[j] === S || this.gate[j]! & closedGates) continue;
        const kd = this.kind[i * 8 + k]!;
        let c = (k & 1 ? 0.7071 : 0.5) * (1 + (4 - this.clear[j]!) * 0.09) + (kd === JUMP ? 1.2 : kd === DROP ? 0.6 : 0);
        if (danger) c += danger(this.px[j]!, this.pz[j]!) * 0.5;
        const g = this.g[i]! + c;
        if (this.mark[j] !== S || g < this.g[j]!) {
          this.g[j] = g;
          this.mark[j] = S;
          this.from[j] = i;
          const dx = Math.abs(this.px[j]! - gx),
            dz = Math.abs(this.pz[j]! - gz);
          this.push(j, g + Math.max(dx, dz) + 0.41421 * Math.min(dx, dz));
        }
      }
    }
    return null;
  }

  length(p: number[]): number {
    let l = 0;
    for (let i = 1; i < p.length; i++)
      l += Math.hypot(this.px[p[i]!]! - this.px[p[i - 1]!]!, this.pz[p[i]!]! - this.pz[p[i - 1]!]!);
    return l;
  }

  private h2 = newHit();
  /** Can a player walk straight between two nodes on the same level? */
  direct(a: number, b: number): boolean {
    const dy = this.py[b]! - this.py[a]!;
    if (Math.abs(dy) > 0.05) return false;
    const R = MOVE.halfWidth + 0.04,
      h = 1.2,
      y = Math.max(this.py[a]!, this.py[b]!) + 0.06;
    return (
      this.world.trace(
        this.px[a]!,
        y + h / 2,
        this.pz[a]!,
        this.px[b]! - this.px[a]!,
        0,
        this.pz[b]! - this.pz[a]!,
        R,
        h / 2,
        R,
        F_BODY,
        this.h2,
      ).t >= 1
    );
  }

  /** String-pull a node path into sparse waypoints; keeps every jump, drop and ramp node. */
  smooth(p: number[]): number[] {
    const out = [p[0]!];
    let i = 0;
    while (i < p.length - 1) {
      let j = Math.min(p.length - 1, i + 24);
      for (; j > i + 1; j--) {
        let flat = true;
        for (let k = i; k < j; k++)
          if (Math.abs(this.py[p[k + 1]!]! - this.py[p[k]!]!) > 0.05) {
            flat = false;
            break;
          }
        if (flat && this.direct(p[i]!, p[j]!)) break;
      }
      out.push(p[j]!);
      i = j;
    }
    return out;
  }
}
