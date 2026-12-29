// Lighting constants shared by the offline baker, the sky shader and dynamic objects, so they always agree.
// Values are linear radiance; 1.0 is roughly "white card in open shade".
export const LIGHT = {
  sun: [2.95, 2.5, 1.95] as const, // irradiance / pi, facing the sun
  sunSize: 0.012, // angular radius used for baked penumbra, radians
  zenith: [0.215, 0.43, 0.74] as const,
  horizon: [0.9, 0.93, 0.93] as const,
  ground: [0.3, 0.27, 0.23] as const,
  glow: [0.95, 0.62, 0.32] as const, // haze around the sun
  fog: [0.7, 0.77, 0.8] as const,
  fogDensity: 0.0042,
  lmRange: 4,
  reflRange: 8, // stored as sqrt(L / range) in 8 bits
};
export const sunDir = (s: { az: number; el: number }): [number, number, number] => [
  Math.sin(s.az) * Math.cos(s.el),
  Math.sin(s.el),
  -Math.cos(s.az) * Math.cos(s.el),
];
export const PROBE = { step: 2, ys: [0.5, 1.6, 3.0, 5.2] };
