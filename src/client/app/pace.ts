// Frame pacing: honest measurements, and the automatic render scale. No DOM and no graphics here, so tests can run it.
export class Perf {
  // straight from the display callback
  buf = new Float32Array(4096);
  n = 0;
  i = 0;
  cpu = 0;
  add(ms: number, cpu: number) {
    this.buf[this.i] = ms;
    this.i = (this.i + 1) % this.buf.length;
    this.n = Math.min(this.buf.length, this.n + 1);
    this.cpu += (cpu - this.cpu) * 0.05;
  }
  clear() {
    this.n = this.i = 0;
  }
  /** `low1` is the average of the slowest 1% of frames, written as a frame rate. */
  stats(last = this.n) {
    const k = Math.min(last, this.n),
      a: number[] = [];
    for (let q = 1; q <= k; q++) a.push(this.buf[(this.i - q + this.buf.length) % this.buf.length]!);
    if (!a.length) return { avg: 0, low1: 0, worst: 0, ms: 0, late: 0, n: 0 };
    const sum = a.reduce((x, y) => x + y, 0);
    a.sort((x, y) => y - x);
    const w = a.slice(0, Math.max(1, Math.ceil(a.length / 100))),
      med = a[a.length >> 1]!;
    return {
      avg: (1000 * a.length) / sum,
      low1: (1000 * w.length) / w.reduce((x, y) => x + y, 0),
      worst: a[0]!,
      ms: sum / a.length,
      late: a.filter((x) => x > med * 1.5).length / a.length,
      n: a.length,
    };
  }
}

/**
 * Lowers the render scale when frames run late for a while and raises it again when there is room.
 * If two steps down make nothing faster, the limit is the display or the processor, not the number of pixels:
 * the full picture comes back and it stops trying until something changes. Every attempt to go up that fails
 * doubles the wait before the next one, so the picture does not keep changing during a match.
 */
export class AutoScale {
  scale = 1;
  private base = 1;
  private slow = 0;
  private calm = 0;
  private ms = 0;
  private before: number[] = [];
  private wait = 25;
  private since = 1e9;
  off = false;
  reset(base: number) {
    this.base = this.scale = base;
    this.slow = this.calm = 0;
    this.before = [];
    this.off = false;
    this.ms = 0;
    this.wait = 25;
    this.since = 1e9;
  }
  /** Returns true when `scale` has just changed. */
  step(ms: number, cap: number): boolean {
    if (this.off || ms > 1000) return false;
    const dt = ms / 1000;
    this.since += dt;
    const goal = cap ? Math.min(cap, 60) : 60,
      late = ms > (1000 / goal) * 1.12;
    this.ms = this.ms ? this.ms + (ms - this.ms) * Math.min(1, dt * 2.5) : ms;
    this.slow = Math.max(0, this.slow + (late ? dt : -dt * 1.5));
    this.calm = late ? Math.max(0, this.calm - dt * 3) : this.calm + dt;
    if (this.slow > 1.6 && this.scale > 0.52) {
      if (this.before.length >= 2 && this.ms > this.before[this.before.length - 2]! * 0.95) {
        const was = this.scale;
        this.scale = this.base;
        this.off = true;
        return was !== this.base;
      }
      this.before.push(this.ms);
      this.scale = Math.max(0.5, Math.round((this.scale - 0.1) * 100) / 100);
      this.slow = 0;
      this.calm = 0;
      if (this.since < 20) {
        this.wait = Math.min(400, this.wait * 2);
        this.since = 1e9;
      }
      return true;
    }
    if (this.calm > this.wait && this.scale < this.base - 0.01) {
      this.scale = Math.min(this.base, Math.round((this.scale + 0.1) * 100) / 100);
      this.before = [];
      this.slow = 0;
      this.calm = 0;
      this.since = 0;
      return true;
    }
    return false;
  }
}
