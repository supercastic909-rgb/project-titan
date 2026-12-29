// Surface library. One table drives rendering (texture layer), footsteps, impact effects and bullet penetration.
export type Step = 'concrete' | 'metal' | 'grate' | 'gravel' | 'wood' | 'enamel' | 'rubber';
export type Impact = 'concrete' | 'metal' | 'gravel' | 'wood' | 'enamel' | 'glass' | 'energy';
export interface Mat {
  name: string;
  layer: number;
  step: Step;
  impact: Impact;
  pen: number;
  tile: number;
}

// pen: metres of this material that cost a full-power rifle round all of its damage. 0 = never penetrates.
const m = (name: string, layer: number, step: Step, impact: Impact, pen: number, tile = 3): Mat => ({
  name,
  layer,
  step,
  impact,
  pen,
  tile,
});
export const MATS: Mat[] = [
  m('concrete', 0, 'concrete', 'concrete', 0.35, 3),
  m('floor', 1, 'concrete', 'concrete', 0, 4),
  m('enamel', 2, 'enamel', 'enamel', 0.5, 3),
  m('steel', 3, 'metal', 'metal', 0.14, 2),
  m('tread', 4, 'grate', 'metal', 0.14, 1.2),
  m('bronze', 5, 'metal', 'metal', 0.2, 2),
  m('corrugate', 6, 'metal', 'metal', 0.9, 2.4),
  m('rubber', 7, 'rubber', 'wood', 0.6, 1.5),
  m('wood', 8, 'wood', 'wood', 1.3, 1.5),
  m('ceramic', 9, 'enamel', 'enamel', 0.4, 2),
  m('hazard', 10, 'metal', 'metal', 0.2, 1.6),
  m('gravel', 11, 'gravel', 'gravel', 0, 4),
  m('glass', 12, 'metal', 'glass', 4, 3),
  m('glow', 13, 'metal', 'glass', 0.3, 1),
  m('paint', 14, 'metal', 'metal', 0.2, 2),
  m('energy', 15, 'metal', 'energy', 0, 1),
];
export const M = {
  concrete: 0,
  floor: 1,
  enamel: 2,
  steel: 3,
  tread: 4,
  bronze: 5,
  corrugate: 6,
  rubber: 7,
  wood: 8,
  ceramic: 9,
  hazard: 10,
  gravel: 11,
  glass: 12,
  glow: 13,
  paint: 14,
  energy: 15,
} as const;
