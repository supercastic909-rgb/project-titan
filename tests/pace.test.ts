// The automatic render scale: does it settle, does it recover, and does it know when to stop?
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AutoScale, Perf } from '../src/client/app/pace.ts';
/** Runs `secs` of play on a pretend computer whose frame time depends on the render scale. */
function play(a: AutoScale, secs: number, ms: (scale: number, t: number) => number, cap = 0) {
  let changes = 0,
    t = 0;
  const seen: number[] = [];
  while (t < secs) {
    const m = ms(a.scale, t);
    t += m / 1000;
    if (a.step(m, cap)) {
      changes++;
      seen.push(a.scale);
    }
  }
  return { changes, seen };
}
const gpu = (full: number) => (s: number) => Math.max(1000 / 60, full * s * s); // cost follows the number of pixels
test('a graphics card that is a bit too slow settles at 60 frames and stays there', () => {
  const a = new AutoScale();
  a.reset(1);
  play(a, 25, gpu(26));
  const s = a.scale;
  assert.ok(gpu(26)(s) <= (1000 / 60) * 1.12, `still slow at ${s}`);
  assert.ok(s >= 0.7, `went too far: ${s}`);
  const more = play(a, 120, gpu(26));
  assert.ok(more.changes <= 4, `keeps hunting: ${more.seen.join()}`);
});
test('a 30 Hz screen or a slow processor gets its full picture back', () => {
  const a = new AutoScale();
  a.reset(1);
  play(a, 30, () => 33.3);
  assert.equal(a.scale, 1);
  assert.equal(a.off, true);
  assert.equal(play(a, 120, () => 33.3).changes, 0);
});
test('a passing hitch changes nothing', () => {
  const a = new AutoScale();
  a.reset(1);
  assert.equal(play(a, 60, (_, t) => (t % 10 < 0.4 ? 40 : 16.7)).changes, 0);
});
test('it comes back up when the load is gone', () => {
  const a = new AutoScale();
  a.reset(1);
  play(a, 12, gpu(30));
  assert.ok(a.scale < 0.95);
  play(a, 400, () => 16.7);
  assert.equal(a.scale, 1);
});
test('it never goes under half and respects a frame cap', () => {
  const a = new AutoScale();
  a.reset(1);
  play(a, 60, (s) => 120 * s * s);
  assert.ok(a.scale >= 0.5);
  const b = new AutoScale();
  b.reset(1);
  assert.equal(play(b, 60, () => 33.3, 30).changes, 0);
});
test('the 1% low is worse than the average when frames spike', () => {
  const p = new Perf();
  for (let i = 0; i < 1000; i++) p.add(i % 100 ? 10 : 50, 2);
  const s = p.stats();
  assert.ok(Math.abs(s.avg - 1000 / 10.4) < 0.5);
  assert.ok(Math.abs(s.low1 - 20) < 0.01);
  assert.equal(s.worst, 50);
});
