// The maps themselves: nobody can stand where they should not, climb out, or be blocked by something they cannot see.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadMap } from '../src/shared/map/load.ts';
import { F_BODY, F_MOVE, F_SHOT, F_SIGHT, newHit } from '../src/shared/collision.ts';
import { explore } from '../tools/explore-map.ts';

const W = 0.33,
  H = 0.925; // half a standing player
for (const id of ['cradle', 'range'] as const) {
  test(`${id}: no resting place above container height except the marked catwalks`, () => {
    const roof = id === 'cradle' ? 13 : 4.4; // start under the ceiling
    const { def, world } = loadMap(id, false),
      bd = def.bounds,
      h = newHit(),
      bad: string[] = [],
      walks = def.brushes.filter((b) => b.tag === 'walk' && b.col).map((b) => b.col!);
    let rests = 0;
    for (let x = bd.x0 + 0.0137; x <= bd.x1; x += 0.2911)
      for (let z = bd.z0 + 0.0171; z <= bd.z1; z += 0.2911)
        for (let y = roof; y > 2.9;) {
          if (world.overlaps(x, y + H, z, W, H, W, F_BODY)) {
            y -= 0.35;
            continue;
          }
          world.trace(x, y + H, z, 0, -y - 1, 0, W, H, W, F_BODY, h);
          if (h.t >= 1) break;
          const top = y - (y + 1) * h.t;
          if (top < 2.9) break;
          rests++;
          if (
            h.ny > 0.7 &&
            !walks.some((w) => x > w.min[0] - 0.5 && x < w.max[0] + 0.5 && z > w.min[2] - 0.5 && z < w.max[2] + 0.5)
          )
            bad.push(`${x.toFixed(1)}, ${top.toFixed(2)}, ${z.toFixed(1)}`);
          y = top - 0.4;
        }
    assert.deepEqual(bad.slice(0, 8), [], `${bad.length} of ${rests} resting places`);
  });
  test(`${id}: hours of jumping, dashing and boosting never leave the map`, () => {
    for (const seed of [11, 12]) {
      const r = explore(id, { tries: 9000, dash: true, walls: true, seed });
      assert.deepEqual(r.bad, []);
      assert.ok(r.cells > 1500, `${r.cells} places visited`);
    }
  });
}
test('invisible blocks stop bodies only: thrown utility, bullets and eyes pass over walls', () => {
  const { def, world } = loadMap('cradle', false),
    h = newHit(),
    caps = def.brushes.filter((b) => b.tag === 'cap');
  assert.ok(caps.length > 100);
  // Over the container stack at the Wrist choke, at 7 m.
  const over = (mask: number) => world.trace(-26.1, 7, 15.5, 0, 0, -6, 0.06, 0.06, 0.06, mask, h).t;
  assert.ok(over(F_BODY) < 1);
  for (const m of [F_MOVE, F_SHOT, F_SIGHT]) assert.equal(over(m), 1);
});
test('walking, spawning and planting never touch an invisible block', () => {
  for (const id of ['cradle', 'range'] as const) {
    const { def, world, nav } = loadMap(id);
    for (let i = 0; i < nav.n; i++)
      assert.equal(
        world.overlaps(nav.px[i]!, nav.py[i]! + H + 0.01, nav.pz[i]!, 0.3, H - 0.01, 0.3, F_BODY & ~F_MOVE),
        false,
        `node ${nav.px[i]}, ${nav.py[i]}, ${nav.pz[i]}`,
      );
    for (const l of Object.values(def.spawns))
      for (const p of l) assert.equal(world.overlaps(p.x, p.y + H + 0.01, p.z, W, H, W, F_BODY), false);
  }
});
