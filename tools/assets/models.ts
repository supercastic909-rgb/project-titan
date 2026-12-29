// Builds every model, bakes vertex occlusion, optimises, makes LODs and packs them into public/assets/models/*.json.
// Usage: node tools/assets/models.ts [names,...]
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import type { Mesh } from './models/kit.ts';
import { GUNS } from './models/guns.ts';
import * as body from './models/bodies.ts';
import { grasp, GRASP, samples, type Spec } from './grasp.ts';
import { poseHand, type Grip, type V3 } from '../../src/client/render/hand.ts';

await MeshoptSimplifier.ready;
await MeshoptEncoder.ready;
const exe = 'build/bake/baker';
mkdirSync('build/bake', { recursive: true });
mkdirSync('public/assets/models', { recursive: true });
if (!existsSync(exe) || statSync(exe).mtimeMs < statSync('native/baker.cpp').mtimeMs)
  execFileSync('g++', ['-O3', '-march=native', '-ffast-math', '-std=c++20', '-pthread', '-o', exe, 'native/baker.cpp'], {
    stdio: 'inherit',
  });

let flipped = 0;
function weld(m: Mesh) {
  // merge identical vertices
  const map = new Map<string, number>(),
    re = new Uint32Array(m.verts);
  let n = 0;
  const keep: number[] = [];
  for (let i = 0; i < m.verts; i++) {
    const k =
      [m.pos[i * 3]!, m.pos[i * 3 + 1]!, m.pos[i * 3 + 2]!].map((v) => Math.round(v * 1e5)).join() +
      '|' +
      [m.nrm[i * 3]!, m.nrm[i * 3 + 1]!, m.nrm[i * 3 + 2]!].map((v) => Math.round(v * 60)).join() +
      '|' +
      [m.uv[i * 2]!, m.uv[i * 2 + 1]!].map((v) => Math.round(v * 200)).join() +
      '|' +
      m.mat[i] +
      '|' +
      m.tint[i] +
      '|' +
      m.skin[i * 4] +
      ',' +
      m.skin[i * 4 + 2];
    let j = map.get(k);
    if (j === undefined) {
      j = n++;
      map.set(k, j);
      keep.push(i);
    }
    re[i] = j;
  }
  const pick = (a: number[], s: number) => keep.flatMap((i) => a.slice(i * s, i * s + s)),
    idx: number[] = [];
  for (let t = 0; t < m.idx.length; t += 3) {
    const a = re[m.idx[t]!]!,
      b = re[m.idx[t + 1]!]!,
      c = re[m.idx[t + 2]!]!;
    if (a === b || b === c || a === c) continue; // Wind every triangle to match its normals, so back-face culling and outlines are right.
    const P = (i: number, k: number) => m.pos[keep[i]! * 3 + k]!,
      N = (k: number) => m.nrm[keep[a]! * 3 + k]! + m.nrm[keep[b]! * 3 + k]! + m.nrm[keep[c]! * 3 + k]!,
      ux = P(b, 0) - P(a, 0),
      uy = P(b, 1) - P(a, 1),
      uz = P(b, 2) - P(a, 2),
      vx = P(c, 0) - P(a, 0),
      vy = P(c, 1) - P(a, 1),
      vz = P(c, 2) - P(a, 2);
    if ((uy * vz - uz * vy) * N(0) + (uz * vx - ux * vz) * N(1) + (ux * vy - uy * vx) * N(2) < 0) {
      idx.push(a, c, b);
      flipped++;
    } else idx.push(a, b, c);
  }
  m.pos = pick(m.pos, 3);
  m.nrm = pick(m.nrm, 3);
  m.uv = pick(m.uv, 2);
  m.mat = pick(m.mat, 1);
  m.tint = pick(m.tint, 1);
  m.skin = pick(m.skin, 4);
  m.idx = idx;
  m.ao = m.pos.filter((_, i) => i % 3 === 0).map(() => 1);
}
function occlusion(m: Mesh, name: string, r: number, only?: (bone: number) => boolean) {
  const tr = m.idx.length / 3,
    b = Buffer.alloc(12 + tr * 36 + m.verts * 24);
  let o = b.writeInt32LE(tr, 0);
  o = b.writeInt32LE(m.verts, o);
  o = b.writeFloatLE(r, o);
  void only;
  for (const i of m.idx) for (let k = 0; k < 3; k++) o = b.writeFloatLE(m.pos[i * 3 + k]!, o);
  for (const a of [m.pos, m.nrm]) for (const v of a) o = b.writeFloatLE(v, o);
  writeFileSync(`build/bake/${name}.aoin`, b);
  execFileSync(exe, ['ao', `build/bake/${name}.aoin`, `build/bake/${name}.ao`]);
  m.ao = [...new Float32Array(readFileSync(`build/bake/${name}.ao`).buffer.slice(0))].slice(0, m.verts);
}
/** 28 bytes: position f32x3 | normal i8x3, layer u8 | uv i16x2 (1/1024) | tint u8x3, occlusion u8 | bones u8x2, weights u8x2 */
function pack(m: Mesh, lods: Uint32Array[]) {
  const n = m.verts,
    b = new DataView(new ArrayBuffer(n * 28));
  let lo = [1e9, 1e9, 1e9],
    hi = [-1e9, -1e9, -1e9];
  const wrap = (v: number) => Math.max(-32767, Math.min(32767, Math.round(v * 1024)));
  for (let i = 0; i < n; i++) {
    const a = i * 28;
    for (let k = 0; k < 3; k++) {
      const v = m.pos[i * 3 + k]!;
      b.setFloat32(a + k * 4, v, true);
      lo[k] = Math.min(lo[k]!, v);
      hi[k] = Math.max(hi[k]!, v);
      b.setInt8(a + 12 + k, Math.round(m.nrm[i * 3 + k]! * 127));
    }
    b.setUint8(a + 15, m.mat[i]!);
    b.setInt16(a + 16, wrap(m.uv[i * 2]!), true);
    b.setInt16(a + 18, wrap(m.uv[i * 2 + 1]!), true);
    const t = m.tint[i]!;
    b.setUint8(a + 20, (t >> 16) & 255);
    b.setUint8(a + 21, (t >> 8) & 255);
    b.setUint8(a + 22, t & 255);
    b.setUint8(a + 23, Math.round(Math.max(0, Math.min(1, m.ao[i]!)) * 255));
    for (let k = 0; k < 4; k++) b.setUint8(a + 24 + k, m.skin[i * 4 + k]!);
  }
  const ix = lods.flatMap((l) => [...l]),
    big = n > 65535,
    ib = big ? Buffer.from(new Uint32Array(ix).buffer) : Buffer.from(new Uint16Array(ix).buffer);
  let f = 0;
  const L = lods.map((l) => {
    const r = [f, l.length];
    f += l.length;
    return r;
  });
  return {
    nv: n,
    big,
    vb: Buffer.from(b.buffer).toString('base64'),
    ib: ib.toString('base64'),
    lods: L,
    bones: m.bones,
    meta: m.meta,
    min: lo.map((v) => +v.toFixed(4)),
    max: hi.map((v) => +v.toFixed(4)),
  };
}
export function finish(m: Mesh, name: string, o: { ao: number; lods: number[]; first?: number }) {
  weld(m);
  let idx = new Uint32Array(m.idx);
  const P = new Float32Array(m.pos),
    at = new Float32Array(m.verts * 7);
  for (let i = 0; i < m.verts; i++) {
    for (let k = 0; k < 3; k++) at[i * 7 + k] = m.nrm[i * 3 + k]!;
    at[i * 7 + 3] = m.mat[i]! * 4;
    at[i * 7 + 4] = ((m.tint[i]! >> 16) & 255) / 255;
    at[i * 7 + 5] = ((m.tint[i]! >> 8) & 255) / 255;
    at[i * 7 + 6] = m.skin[i * 4]! * 4;
  }
  const simp = (src: Uint32Array, k: number, err: number, flags: string[] = []) =>
    MeshoptSimplifier.simplifyWithAttributes(
      src,
      P,
      3,
      at,
      7,
      [0.4, 0.4, 0.4, 1, 0.5, 0.5, 1],
      null,
      Math.max(3, Math.floor((src.length * k) / 3) * 3),
      err,
      flags as never,
    )[0];
  if (o.first && o.first * 3 < idx.length) idx = simp(idx, (o.first * 3) / idx.length, 0.02) as Uint32Array<ArrayBuffer>;
  m.idx = [...idx];
  occlusion(m, name, o.ao);
  const lods = [idx, ...o.lods.map((k) => simp(idx, k, 0.1, ['Permissive', 'Prune']))];
  // Drop vertices nothing uses, then order for the vertex cache.
  // Each LOD is ordered on its own: ordering them together would mix their triangles across the draw ranges.
  const order = (l: Uint32Array) => {
    const c = l.slice(),
      [re] = MeshoptEncoder.reorderMesh(c, true, false),
      back = new Uint32Array(re.length);
    re.forEach((r, i) => {
      if (r !== 0xffffffff) back[r] = i;
    });
    return c.map((i) => back[i]!);
  };
  const all = new Uint32Array(lods.reduce((s, l) => s + l.length, 0));
  let q = 0;
  for (const l of lods) {
    all.set(order(l as Uint32Array), q);
    q += l.length;
  }
  const seen = new Map<number, number>(),
    used: number[] = [];
  for (let i = 0; i < all.length; i++) {
    const v = all[i]!;
    let r = seen.get(v);
    if (r === undefined) {
      r = used.length;
      seen.set(v, r);
      used.push(v);
    }
    all[i] = r;
  }
  const pick = (a: number[], s: number) => used.flatMap((i) => a.slice(i * s, i * s + s));
  m.pos = pick(m.pos, 3);
  m.nrm = pick(m.nrm, 3);
  m.uv = pick(m.uv, 2);
  m.mat = pick(m.mat, 1);
  m.tint = pick(m.tint, 1);
  m.skin = pick(m.skin, 4);
  m.ao = pick(m.ao, 1);
  const out: Uint32Array[] = [];
  q = 0;
  for (const l of lods) {
    out.push(all.slice(q, q + l.length));
    q += l.length;
  }
  console.log(
    `${name.padEnd(9)} ${out.map((l) => l.length / 3).join(' / ')} tris, ${m.verts} vertices${flipped ? `, ${flipped} rewound` : ''}`,
  );
  flipped = 0;
  return pack(m, out);
}
const only = process.argv[2]?.split(','),
  want = (n: string) => !only || only.includes(n),
  write = (f: string, add: Record<string, unknown>) => {
    const p = `public/assets/models/${f}.json`,
      old = existsSync(p) ? (JSON.parse(readFileSync(p, 'utf8')) as object) : {};
    writeFileSync(p, JSON.stringify({ ...old, ...add }));
    console.log(p, (statSync(p).size / 1e6).toFixed(2), 'MB');
  };
/** Points on the right hand in a given grip, so the left hand can wrap around it. */
function rightHand(g: Grip): V3[] {
  const rig = body.handRig(1),
    M = poseHand(rig, 1, g, null),
    out: V3[] = [],
    ring = (a: V3, b: V3, r: number, bone: number) => {
      const J = rig.joints[bone]!,
        T = M[bone]!;
      for (let i = 0; i <= 4; i++)
        for (let q = 0; q < 8; q++) {
          const p = [0, 1, 2].map((k) => a[k]! + ((b[k]! - a[k]!) * i) / 4 - J[k]!) as V3,
            c = Math.cos(q * 0.785) * r,
            s = Math.sin(q * 0.785) * r,
            v: V3 = [p[0] + c, p[1] + s, p[2]];
          out.push([0, 4, 8].map((o) => T[o]! * v[0] + T[o + 1]! * v[1] + T[o + 2]! * v[2] + T[o + 3]!) as V3);
        }
    };
  for (const b of body.handPalm(1)) ring(b.a, b.b, (b.ra + b.rb) / 2, 1);
  for (let f = 0; f < 5; f++)
    for (let k = 0; k < 3; k++) {
      const b = 2 + f * 3 + k;
      ring(rig.joints[b]!, k < 2 ? rig.joints[b + 1]! : rig.tips[f]!, body.handRadii[f]![k]!, b);
    }
  return out;
}
function hold(name: string, m: Mesh) {
  const spec = GRASP[name === 'flare' || name === 'shroud' || name === 'mimic' || name === 'dart' ? 'can' : name];
  if (!spec) return;
  const all = samples(m),
    hands: Record<string, Grip> = {};
  const id = createHash('sha1')
      .update(JSON.stringify([all.map((p) => p.map((v) => +v.toFixed(4))), spec, body.handRig(1).joints]))
      .digest('hex')
      .slice(0, 16),
    file = `build/bake/grasp-${id}.json`;
  if (existsSync(file)) {
    (m.meta as { hands?: unknown }).hands = JSON.parse(readFileSync(file, 'utf8'));
    return;
  } // solving a grip is slow, so remember it
  for (const [k, s] of Object.entries(spec) as [string, Spec][]) {
    const pts = s.parts
      ? samples(m, s.parts)
      : k === 'L' && (name === 'rivet' || name === 'anvil')
        ? [...all, ...rightHand(hands.R!)]
        : all;
    hands[k] = grasp(pts, s);
  }
  (m.meta as { hands?: unknown }).hands = hands;
  writeFileSync(file, JSON.stringify(hands));
}
const guns: Record<string, unknown> = {};
for (const [k, f] of Object.entries(GUNS))
  if (want(k)) {
    const g = f();
    hold(k, g);
    guns[k] = finish(g, k, {
      ao: k === 'bulkhead' || k.startsWith('gate') ? 0.4 : k === 'igniter' ? 0.12 : 0.045,
      lods: ['casing', 'hull', 'flare', 'shroud', 'dart', 'mimic'].includes(k) ? [] : [0.35, 0.12],
    });
  }
if (Object.keys(guns).length) write('guns', guns);
const bodies: Record<string, unknown> = {};
for (const [k, f] of Object.entries(body.BODIES))
  if (want(k)) {
    const m = f();
    bodies[k] = finish(m, k, {
      ao: k.startsWith('arm') ? 0.05 : 0.22,
      lods: k.startsWith('arm') ? [] : [0.38, 0.12],
      first: body.FIRST[k] ?? 0,
    });
  }
if (Object.keys(bodies).length) write('bodies', bodies);
