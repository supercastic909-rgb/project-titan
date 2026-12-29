// Animation timing, shared by the first-person view and by audio so that a sound always lands on its motion.
export type Track = [number, number][];
export const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x),
  ease = (x: number) => {
    const t = clamp01(x);
    return t * t * (3 - 2 * t);
  };
/** Eased value of a keyframe track. */
export function key(tr: Track, t: number): number {
  if (t <= tr[0]![0]) return tr[0]![1];
  for (let i = 1; i < tr.length; i++) {
    const a = tr[i - 1]!,
      b = tr[i]!;
    if (t <= b[0]) return a[1] + (b[1] - a[1]) * ease((t - a[0]) / Math.max(1e-6, b[0] - a[0]));
  }
  return tr[tr.length - 1]![1];
}
export class Spring {
  x = 0;
  v = 0;
  k: number;
  c: number;
  constructor(k: number, c: number) {
    this.k = k;
    this.c = c;
  }
  step(dt: number, to = 0) {
    const n = Math.max(1, Math.min(10, Math.ceil(dt / 0.006))),
      h = dt / n;
    for (let i = 0; i < n; i++) {
      this.v += (this.k * (to - this.x) - this.c * this.v) * h;
      this.x += this.v * h;
    }
    return this.x;
  }
  reset() {
    this.x = this.v = 0;
  }
}
/** Sound cues as [fraction of the action, sound name]. */
export const CUES: Record<string, { reload: [number, string][]; empty: [number, string][]; equip: [number, string][] }> = {
  rivet: {
    reload: [
      [0.17, 'magOutS'],
      [0.6, 'magInS'],
    ],
    empty: [
      [0.1, 'magOutS'],
      [0.6, 'magInS'],
      [0.8, 'slide'],
    ],
    equip: [
      [0.15, 'cloth'],
      [0.55, 'slideS'],
    ],
  },
  anvil: {
    reload: [
      [0.12, 'cylOut'],
      [0.28, 'shellsOut'],
      [0.66, 'cylIn'],
      [0.84, 'cylShut'],
    ],
    empty: [
      [0.12, 'cylOut'],
      [0.28, 'shellsOut'],
      [0.66, 'cylIn'],
      [0.84, 'cylShut'],
    ],
    equip: [
      [0.15, 'cloth'],
      [0.5, 'cylShut'],
    ],
  },
  sinter: {
    reload: [
      [0.17, 'magOut'],
      [0.59, 'magIn'],
    ],
    empty: [
      [0.14, 'magOut'],
      [0.59, 'magIn'],
      [0.8, 'bolt'],
    ],
    equip: [
      [0.1, 'cloth'],
      [0.5, 'boltS'],
    ],
  },
  slag: {
    reload: [[0.48, 'shellIn']],
    empty: [[0.48, 'shellIn']],
    equip: [
      [0.1, 'cloth'],
      [0.48, 'pump'],
    ],
  },
  temper: {
    reload: [
      [0.17, 'magOut'],
      [0.59, 'magIn'],
    ],
    empty: [
      [0.14, 'magOut'],
      [0.59, 'magIn'],
      [0.83, 'bolt'],
    ],
    equip: [
      [0.1, 'cloth'],
      [0.55, 'boltS'],
    ],
  },
  ingot: {
    reload: [
      [0.08, 'cover'],
      [0.24, 'boxOut'],
      [0.68, 'boxIn'],
      [0.82, 'coverShut'],
    ],
    empty: [
      [0.08, 'cover'],
      [0.24, 'boxOut'],
      [0.68, 'boxIn'],
      [0.8, 'coverShut'],
      [0.91, 'bolt'],
    ],
    equip: [
      [0.1, 'cloth'],
      [0.6, 'bolt'],
    ],
  },
  awl: {
    reload: [
      [0.17, 'magOut'],
      [0.6, 'magIn'],
    ],
    empty: [
      [0.14, 'magOut'],
      [0.6, 'magIn'],
      [0.76, 'boltUp'],
      [0.88, 'boltDown'],
    ],
    equip: [
      [0.1, 'cloth'],
      [0.5, 'boltDown'],
    ],
  },
  tine: { reload: [], empty: [], equip: [[0.2, 'blade']] },
};
/** Seconds after a shot at which the action is worked by hand. */
export const PUMP: Track = [
    [0.16, 0],
    [0.3, 1],
    [0.36, 1],
    [0.52, 0],
  ],
  PUMP_CUE = 0.18;
export const BOLT_LIFT: Track = [
    [0.26, 0],
    [0.4, 1],
    [0.86, 1],
    [1.0, 0],
  ],
  BOLT_PULL: Track = [
    [0.42, 0],
    [0.56, 1],
    [0.64, 1],
    [0.84, 0],
  ],
  BOLT_HAND: Track = [
    [0.1, 0],
    [0.27, 1],
    [1.0, 1],
    [1.2, 0],
  ],
  BOLT_CUES: [number, string][] = [
    [0.28, 'boltUp'],
    [0.8, 'boltDown'],
  ];
