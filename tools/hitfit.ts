// Compares what players see with what the server lets them hit: renders each agent alone, then casts one ray per pixel
// against the server's hit capsules.   node tools/hitfit.ts [--pictures]     (needs node tools/build.ts --dev)
//   miss   visible body that no capsule covers (a shot on the body that does nothing); worn gear counts as body here
//   ghost  capsule area where nothing is drawn  (a shot next to the body that still counts)
// The head is measured on its own, from the outline of every mesh point that belongs to the head bone.
import { mkdirSync, writeFileSync } from 'node:fs';
import { files, open } from '../tests/e2e/lib.ts';
import { AGENTS } from '../src/shared/agents.ts';
import { newCapsules, pose, rayCapsules, HEAD, lastPart } from '../src/shared/hitbox.ts';
/* eslint-disable @typescript-eslint/no-explicit-any */
export interface Fit {
  agent: string;
  stance: string;
  view: string;
  miss: number;
  ghost: number;
  headMiss: number;
  headGhost: number;
}
interface Stance {
  name: string;
  crouch: number;
  pitch: number;
  flags: number;
  vx?: number;
  vz: number;
  gait?: number;
  views: string;
}
const STANCES: Stance[] = [
  { name: 'standing', crouch: 0, pitch: 0, flags: 1, vz: 0, views: 'fsb' },
  { name: 'crouched', crouch: 1, pitch: 0, flags: 1, vz: 0, views: 'fsb' },
  { name: 'half crouched', crouch: 0.5, pitch: 0, flags: 1, vz: 0, views: 's' },
  { name: 'looking up', crouch: 0, pitch: 0.6, flags: 1, vz: 0, views: 'fs' },
  { name: 'looking down', crouch: 0, pitch: -0.6, flags: 1, vz: 0, views: 'fs' },
  { name: 'running', crouch: 0, pitch: 0, flags: 1, vz: -5, gait: 0, views: 'fs' },
  { name: 'running, feet passing', crouch: 0, pitch: 0, flags: 1, vz: -5, gait: Math.PI * 0.45, views: 's' },
  { name: 'strafing', crouch: 0, pitch: 0, flags: 1, vx: 4.6, vz: 0, gait: Math.PI * 0.8, views: 'fs' },
  { name: 'crouch walking', crouch: 1, pitch: 0, flags: 1, vz: -2.2, gait: 1, views: 's' },
  { name: 'jumping', crouch: 0, pitch: 0, flags: 0, vz: -4, views: 'fs' },
  { name: 'sliding', crouch: 1, pitch: 0, flags: 3, vz: -7, views: 'fs' },
];
const VIEWS: Record<string, [string, number]> = { f: ['front', 0], s: ['side', Math.PI / 2], b: ['back', Math.PI] };
const W = 300,
  H = 420,
  Y = 40,
  D = 6,
  FOV = 36;

export async function measure(o: { pictures?: boolean; agents?: number[]; stances?: string[] } = {}): Promise<Fit[]> {
  const site = await files('dist-dev/client'),
    out: Fit[] = [],
    caps = newCapsules();
  const T = await open(site.url, { w: W, h: H, query: 'view.html?stage=1&q=low', nowait: true, settings: null });
  await T.p.waitForFunction(() => (globalThis as any).ready && (globalThis as any).stage, null, { timeout: 60000 });
  await T.p.evaluate(async () => {
    const e = (globalThis as any).engine;
    await e.apply({ ...e.gfx, scale: 1, aa: 0, post: 0, ao: 0, shadows: 0 });
    e.world.visible = false;
    e.sky.visible = false;
  });
  // One picture as a string of brightness values, plus the head's mesh points in world space.
  const grab = (who: object | null, cam: number[]) =>
    T.p.evaluate(
      ([a, c]: [object | null, number[]]) => {
        const g = globalThis as any;
        g.stage({ cam: c, people: a ? [a] : [], outline: false, steps: 90, after: 1 });
        const body = [...g.people.all.values()][0];
        for (const p of g.people.all.values()) p.gun.visible = false;
        g.engine.render(3, g.engine.cam.position);
        const k = document.createElement('canvas');
        k.width = innerWidth;
        k.height = innerHeight;
        const x = k.getContext('2d', { willReadFrequently: true })!;
        x.drawImage(document.querySelector('canvas')!, 0, 0, k.width, k.height);
        const d = x.getImageData(0, 0, k.width, k.height).data;
        let s = '';
        for (let i = 0; i < d.length; i += 4) s += String.fromCharCode(33 + ((d[i]! + d[i + 1]! + d[i + 2]!) >> 4));
        const head: number[][] = [];
        if (body) {
          const at = body.body.mesh.geometry.attributes,
            P = at.position,
            B = at.skin,
            M = body.M[3];
          for (let i = 0; i < P.count; i++)
            if (Math.round(B.getX(i)) === 3) {
              const q = [P.getX(i), P.getY(i), P.getZ(i)];
              head.push([0, 4, 8].map((r) => M[r] * q[0]! + M[r + 1] * q[1]! + M[r + 2] * q[2]! + M[r + 3]));
            }
        }
        return { s, head };
      },
      [who, cam] as [object | null, number[]],
    );
  const { pictures = false } = o;
  if (pictures) mkdirSync('build/hitfit', { recursive: true });
  for (const a of AGENTS)
    for (const S of STANCES)
      for (const v of S.views) {
        if ((o.agents && !o.agents.includes(a.id)) || (o.stances && !o.stances.includes(S.name))) continue;
        const [view, side] = VIEWS[v]!,
          cam = [-Math.sin(side) * D, Y + 0.95, -Math.cos(side) * D, side + Math.PI, 0, FOV]; // looking back at the origin
        const who = {
            x: 0,
            y: Y,
            z: 0,
            yaw: 0,
            pitch: S.pitch,
            crouch: S.crouch,
            agent: a.id,
            team: 1,
            w: 4,
            flags: S.flags,
            vx: S.vx ?? 0,
            vz: S.vz,
            gait: S.gait ?? 0,
          },
          seen = await grab(who, cam),
          none = await grab(null, cam);
        pose(
          {
            x: 0,
            y: Y,
            z: 0,
            yaw: 0,
            pitch: S.pitch,
            crouch: S.crouch,
            flags: S.flags,
            vx: S.vx ?? 0,
            vz: S.vz,
            gait: S.gait ?? 0,
          },
          caps,
        );
        const vf = Math.tan(Math.atan((Math.tan((FOV * Math.PI) / 360) * 9) / 16)),
          asp = W / H,
          cy = Math.cos(cam[3]!),
          sy = Math.sin(cam[3]!),
          img = new Uint8Array(W * H * 3);
        const px = (p: number[]): [number, number] => {
          const x = p[0]! - cam[0]!,
            y = p[1]! - cam[1]!,
            z = p[2]! - cam[2]!,
            f = -(x * sy + z * cy),
            r = x * cy - z * sy;
          return [((r / f / (vf * asp) + 1) / 2) * W, ((1 - y / f / vf) / 2) * H];
        };
        const ring = hull(seen.head.map(px));
        let vis = 0,
          miss = 0,
          cap = 0,
          ghost = 0,
          hv = 0,
          hm = 0,
          hc = 0,
          hg = 0;
        for (let j = 0; j < H; j++)
          for (let i = 0; i < W; i++) {
            const k = j * W + i,
              u = (((i + 0.5) / W) * 2 - 1) * vf * asp,
              w = (1 - ((j + 0.5) / H) * 2) * vf,
              l = Math.hypot(u, w, 1),
              t = rayCapsules(cam[0]!, cam[1]!, cam[2]!, (u * cy - sy) / l, w / l, (-u * sy - cy) / l, 50, caps),
              hit = t > 0,
              head = hit && lastPart === HEAD;
            const drawn = seen.s.charCodeAt(k) !== none.s.charCodeAt(k),
              inHead = inside(ring, i + 0.5, j + 0.5);
            if (drawn) vis++;
            if (hit) cap++;
            if (drawn && !hit) miss++;
            if (hit && !drawn) ghost++;
            if (inHead) {
              hv++;
              if (!head) hm++;
            }
            if (head) {
              hc++;
              if (!inHead) hg++;
            }
            img.set(
              inHead && head
                ? [240, 220, 110]
                : inHead
                  ? [255, 140, 60]
                  : head
                    ? [200, 90, 220]
                    : drawn && hit
                      ? [90, 190, 120]
                      : drawn
                        ? [220, 90, 70]
                        : hit
                          ? [80, 110, 230]
                          : [20, 24, 24],
              k * 3,
            );
          }
        out.push({
          agent: a.name,
          stance: S.name,
          view,
          miss: miss / vis,
          ghost: ghost / cap,
          headMiss: hm / Math.max(1, hv),
          headGhost: hg / Math.max(1, hc),
        });
        if (pictures)
          writeFileSync(
            `build/hitfit/${a.name}-${S.name.replace(/\W+/g, '_')}-${view}.ppm`,
            Buffer.concat([Buffer.from(`P6 ${W} ${H} 255\n`), Buffer.from(img)]),
          );
      }
  await T.close();
  site.close();
  return out;
}
type P2 = [number, number];
function hull(p: P2[]): P2[] {
  const s = [...p].sort((a, b) => a[0] - b[0] || a[1] - b[1]),
    half = (l: P2[]) => {
      const h: P2[] = [];
      for (const q of l) {
        while (
          h.length > 1 &&
          (h.at(-1)![0] - h.at(-2)![0]) * (q[1] - h.at(-2)![1]) - (h.at(-1)![1] - h.at(-2)![1]) * (q[0] - h.at(-2)![0]) <= 0
        )
          h.pop();
        h.push(q);
      }
      h.pop();
      return h;
    };
  return [...half(s), ...half(s.reverse())];
}
function inside(r: P2[], x: number, y: number): boolean {
  if (r.length < 3) return false;
  for (let i = 0; i < r.length; i++) {
    const a = r[i]!,
      b = r[(i + 1) % r.length]!;
    if ((b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]) < 0) return false;
  }
  return true;
}

if (process.argv[1]?.endsWith('hitfit.ts')) {
  const r = await measure({ pictures: process.argv.includes('--pictures') }),
    p = (v: number) => (v * 100).toFixed(1).padStart(6) + '%',
    m = (k: 'miss' | 'ghost' | 'headMiss' | 'headGhost') => r.reduce((s, f) => s + f[k], 0) / r.length;
  console.log('agent   stance                 view    body missed   ghost   head missed   ghost');
  for (const f of r)
    console.log(
      `${f.agent.padEnd(7)} ${f.stance.padEnd(22)} ${f.view.padEnd(7)} ${p(f.miss)}   ${p(f.ghost)}     ${p(f.headMiss)}   ${p(f.headGhost)}`,
    );
  console.log(`average${' '.repeat(32)} ${p(m('miss'))}   ${p(m('ghost'))}     ${p(m('headMiss'))}   ${p(m('headGhost'))}`);
}
