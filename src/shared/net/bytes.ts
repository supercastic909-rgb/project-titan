// Minimal binary reader/writer. The reader never throws on short input: it returns zeros and sets `bad`,
// so a malformed or hostile packet can always be rejected in one place.
export class Writer {
  private buf: Uint8Array;
  private v: DataView;
  n = 0;
  constructor(size = 1024) {
    this.buf = new Uint8Array(size);
    this.v = new DataView(this.buf.buffer);
  }
  private need(k: number) {
    if (this.n + k <= this.buf.length) return;
    const b = new Uint8Array(Math.max(this.buf.length * 2, this.n + k));
    b.set(this.buf);
    this.buf = b;
    this.v = new DataView(b.buffer);
  }
  reset() {
    this.n = 0;
    return this;
  }
  u8(x: number) {
    this.need(1);
    this.v.setUint8(this.n, x & 255);
    this.n += 1;
  }
  i8(x: number) {
    this.need(1);
    this.v.setInt8(this.n, Math.max(-128, Math.min(127, Math.round(x))));
    this.n += 1;
  }
  u16(x: number) {
    this.need(2);
    this.v.setUint16(this.n, x & 65535, true);
    this.n += 2;
  }
  i16(x: number) {
    this.need(2);
    this.v.setInt16(this.n, Math.max(-32768, Math.min(32767, Math.round(x))), true);
    this.n += 2;
  }
  u32(x: number) {
    this.need(4);
    this.v.setUint32(this.n, x >>> 0, true);
    this.n += 4;
  }
  f32(x: number) {
    this.need(4);
    this.v.setFloat32(this.n, x, true);
    this.n += 4;
  }
  f64(x: number) {
    this.need(8);
    this.v.setFloat64(this.n, x, true);
    this.n += 8;
  }
  /** Position component: 5 mm steps, +-163 m. */
  pos(x: number) {
    this.i16(x * 200);
  }
  /** Angle: full circle in 65536 steps (0.0055 degrees). */
  ang(x: number) {
    this.u16(Math.round((x / (Math.PI * 2)) * 65536));
  }
  patchU8(at: number, x: number) {
    this.v.setUint8(at, x & 255);
  }
  done(): Uint8Array {
    return this.buf.slice(0, this.n);
  }
}

export class Reader {
  private v: DataView;
  n = 0;
  bad = false;
  constructor(b: ArrayBuffer | Uint8Array) {
    this.v = b instanceof Uint8Array ? new DataView(b.buffer, b.byteOffset, b.byteLength) : new DataView(b);
  }
  get left() {
    return this.v.byteLength - this.n;
  }
  private ok(k: number) {
    if (this.n + k > this.v.byteLength) {
      this.bad = true;
      return false;
    }
    return true;
  }
  u8() {
    if (!this.ok(1)) return 0;
    return this.v.getUint8(this.n++);
  }
  i8() {
    if (!this.ok(1)) return 0;
    return this.v.getInt8(this.n++);
  }
  u16() {
    if (!this.ok(2)) return 0;
    const x = this.v.getUint16(this.n, true);
    this.n += 2;
    return x;
  }
  i16() {
    if (!this.ok(2)) return 0;
    const x = this.v.getInt16(this.n, true);
    this.n += 2;
    return x;
  }
  u32() {
    if (!this.ok(4)) return 0;
    const x = this.v.getUint32(this.n, true);
    this.n += 4;
    return x;
  }
  f32() {
    if (!this.ok(4)) return 0;
    const x = this.v.getFloat32(this.n, true);
    this.n += 4;
    return x;
  }
  f64() {
    if (!this.ok(8)) return 0;
    const x = this.v.getFloat64(this.n, true);
    this.n += 8;
    return x;
  }
  pos() {
    return this.i16() / 200;
  }
  ang() {
    return (this.u16() / 65536) * Math.PI * 2;
  }
}
