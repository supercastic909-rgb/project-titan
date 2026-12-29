import { World, newHit, F_MOVE } from '../collision.ts';
import { Nav } from '../nav.ts';
import { buildCradle } from './cradle.ts';
import { buildRange } from './range.ts';
import type { MapBuilder } from './kit.ts';

export type MapId = 'cradle' | 'range';
export interface LoadedMap {
  id: MapId;
  def: MapBuilder;
  world: World;
  nav: Nav;
}
const cache = new Map<MapId, MapBuilder>();
const settled = new Set<MapId>();

/** Every match gets its own World because gates and deployed walls are per-match state. */
export function loadMap(id: MapId, withNav = true): LoadedMap {
  let def = cache.get(id);
  if (!def) {
    def = id === 'range' ? buildRange() : buildCradle();
    cache.set(id, def);
  }
  const world = new World(def.colliders());
  if (!settled.has(id)) {
    // Drop spawns and AI spots onto whatever floor is actually there.
    settled.add(id);
    const h = newHit(),
      drop = (x: number, y: number, z: number) => {
        world.trace(x, y, z, 0, -4, 0, 0, 0, 0, F_MOVE, h);
        return y - 4 * h.t;
      };
    for (const l of Object.values(def.spawns)) for (const p of l) p.y = drop(p.x, p.y + 2, p.z);
    for (const p of def.spots) p.y = drop(p.x, (p.y ?? 0) + (p.y ? 0.6 : 2), p.z);
  }
  const nav = withNav ? navFor(id, def, world) : null!;
  return { id, def, world, nav };
}
const navCache = new Map<MapId, Nav>();
function navFor(id: MapId, def: MapBuilder, world: World): Nav {
  let n = navCache.get(id);
  if (!n) {
    n = new Nav(world, def, [...def.spawns.att, ...def.spawns.def]);
    navCache.set(id, n);
  }
  return n;
}
