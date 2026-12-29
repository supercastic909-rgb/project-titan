// Practice range: a covered test hall with distance lanes, moving targets, a recoil wall and a movement course.
import { MapBuilder } from './kit.ts';
import { M } from './materials.ts';
import { TINT, crate, barrier } from './cradle.ts';

export function buildRange(): MapBuilder {
  const b = new MapBuilder('PROVING HALL');
  b.bounds = { x0: -21, z0: -47, x1: 21, z1: 13 };
  b.sun = { az: (235 * Math.PI) / 180, el: (48 * Math.PI) / 180 };
  const W = TINT.wall,
    W2 = TINT.wall2;
  b.box(-20, -0.6, -46, 20, 0, 12, M.floor, { tint: TINT.floor, skip: 'dnsew' });
  b.box(-21, 0, -46, -20, 7, 12, M.concrete, { tint: W });
  b.box(20, 0, -46, 21, 7, 12, M.concrete, { tint: W });
  b.box(-21, 0, 12, 21, 7, 13, M.concrete, { tint: W });
  b.box(-21, 0, -47, 21, 7, -46, M.concrete, { tint: W });
  // Roof with long skylights
  for (const x of [-20, -8.5, 3.5, 15]) b.box(x, 7, -46, x + (x === -20 ? 6 : 5), 7.6, 12, M.concrete, { tint: W2 });
  for (let z = -44; z < 12; z += 7) b.box(-20, 6.4, z - 0.25, 20, 7, z + 0.25, M.steel, { tint: TINT.gun, edge: true });
  // Firing line bench
  for (const x of [-15, -9, -3, 3]) {
    b.box(x - 2.4, 0, 1.0, x + 2.4, 1.0, 1.35, M.wood);
    b.box(x - 2.42, 0.94, 0.98, x + 2.42, 1.01, 1.37, M.steel, { flags: 0, tint: TINT.gun, edge: true });
  }
  // Lane dividers and distance bars
  for (const x of [-18, -12, -6, 0, 6]) b.box(x - 0.06, 0, -44, x + 0.06, 0.12, 0, M.steel, { tint: TINT.gun });
  for (const d of [10, 20, 30, 40]) b.box(-18, 0, 1 - d - 0.06, 6, 0.012, 1 - d + 0.06, M.hazard, { flags: 0, skip: 'd' });
  b.box(-19.5, 0, -45.4, 6.5, 4.2, -44.6, M.rubber, { tint: 0x8a8781 }); // bullet trap
  // Recoil wall: bare plaster eight metres out, on the east side
  b.box(8.5, 0, -7.6, 15.5, 4.4, -7.0, M.concrete, { tint: 0xf0ebdf });
  b.box(8.2, 0, -7.7, 8.5, 4.6, -6.9, M.steel, { tint: TINT.b, edge: true });
  b.box(15.5, 0, -7.7, 15.8, 4.6, -6.9, M.steel, { tint: TINT.b, edge: true });
  // Movement course behind the recoil wall
  crate(b, 11, -14, 1.6, 0.95, 1.6, 0);
  crate(b, 14.5, -17, 1.8, 1.35, 1.8, 0.3);
  crate(b, 9.5, -20, 1.6, 1.9, 1.6, 0.1);
  barrier(b, 15, -23, 3, 0.2);
  crate(b, 10.5, -26.5, 1.6, 0.95, 1.6, -0.2);
  b.stairs(8, -36, 11, -31, 0, 1.8, 'n', M.steel, { tint: TINT.steel });
  b.box(8, 0, -40, 17, 1.8, -36, M.concrete, { tint: W2, edge: true });
  b.ramp(14, -36, 17, -30, 0, 1.8, 'n', M.tread, { tint: TINT.steel });
  b.clip(-22, 6.3, -48, 22, 9, 14);
  b.seal(2.75, 6.5);
  for (const x of [0, -2, 2, -4, 4]) {
    b.spawns.att.push({ x, y: 0, z: 7, yaw: 0 });
    b.spawns.def.push({ x: x - 9, y: 0, z: -20, yaw: Math.PI });
    b.spawns.dm.push({ x, y: 0, z: 7, yaw: 0 });
  }
  b.zone('Firing Line', -21, -1, 21, 13);
  b.zone('Lanes', -21, -47, 7, -1);
  b.zone('Recoil Wall', 7, -8, 21, -1);
  b.zone('Course', 7, -47, 21, -8);
  for (let x = -16; x <= 12; x += 7) for (const z of [-40, -28, -16, -4, 8]) b.lamp(x, 6.2, z, 0xfff0d8, 9, 0.2);
  return b;
}
