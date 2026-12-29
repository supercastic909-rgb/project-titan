// The mixer. Positions sounds with HRTF, muffles them through real map geometry, and measures the space around the
// listener with rays to decide how much room, hall or open yard you hear.
import { F_SIGHT, newHit, type World } from '../../shared/collision.ts';

export const BUSES = ['master', 'music', 'weapons', 'environment', 'footsteps', 'voice', 'interface'] as const;
export type Bus = (typeof BUSES)[number];
export type Volumes = Record<Bus, number>;
export const defaultVolumes = (): Volumes => ({
  master: 0.8,
  music: 0.45,
  weapons: 0.85,
  environment: 0.8,
  footsteps: 1,
  voice: 0.8,
  interface: 0.7,
});
interface Clip {
  b: AudioBuffer;
  g: number;
  at: number;
  l: number;
}
interface Voice {
  src: AudioBufferSourceNode;
  g: GainNode;
  end: number;
  loud: number;
}
export interface Spot {
  gain?: number;
  ref?: number;
  range: number;
  rate?: number;
  delay?: number;
  send?: number;
  solid?: boolean;
}
const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x),
  smooth = (a: number, b: number, x: number) => {
    const t = clamp01((x - a) / (b - a));
    return t * t * (3 - 2 * t);
  };

export class Mixer {
  ctx: AudioContext;
  bus = {} as Record<Bus, GainNode>;
  private wet = {} as Record<Bus, GainNode>;
  private clips = new Map<string, Clip>();
  private voices: Voice[] = [];
  private rev: { in: GainNode; node: ConvolverNode }[] = [];
  private revIn: GainNode;
  private muffle: BiquadFilterNode;
  readonly out: DynamicsCompressorNode;
  readonly ceiling: WaveShaperNode;
  private hit = newHit();
  world: World | null = null;
  x = 0;
  y = 0;
  z = 0;
  yaw = 0;
  hrtf = true;
  ready = false;
  private rays = new Float32Array(24);
  private rayI = 0;
  private dirs: [number, number, number][] = [];
  open = 1;
  size = 20;
  private loops = new Map<string, { name: string; g: GainNode; next: number; bus: Bus; src: AudioBufferSourceNode[] }>();
  private last = new Map<string, number>();
  private deafUntil = 0;
  plays = 0;
  constructor() {
    const c = (this.ctx = new AudioContext({ latencyHint: 'interactive' }));
    this.out = c.createDynamicsCompressor();
    Object.assign(this.out.threshold, { value: -9 });
    this.out.knee.value = 6;
    this.out.ratio.value = 14;
    this.out.attack.value = 0.002;
    this.out.release.value = 0.14;
    this.muffle = c.createBiquadFilter();
    this.muffle.type = 'lowpass';
    this.muffle.frequency.value = 21000;
    this.muffle.Q.value = 0.4;
    this.muffle.connect(this.out);
    // Whatever slips past the compressor bends over smoothly below full level instead of clipping.
    this.ceiling = c.createWaveShaper();
    this.ceiling.curve = Float32Array.from({ length: 2049 }, (_, i) => {
      const x = i / 1024 - 1,
        a = Math.abs(x);
      return a <= 0.8 ? x : Math.sign(x) * (0.8 + 0.18 * Math.tanh((a - 0.8) / 0.18));
    });
    this.out.connect(this.ceiling);
    this.ceiling.connect(c.destination);
    for (const b of BUSES) {
      this.bus[b] = c.createGain();
      this.bus[b].connect(b === 'master' ? this.muffle : b === 'interface' || b === 'music' ? this.out : this.bus.master);
    } // the ringing after a flash should not hide the interface
    this.bus.interface.disconnect();
    this.bus.music.disconnect();
    const flat = c.createGain();
    flat.connect(this.out);
    this.flat = flat;
    this.bus.interface.connect(flat);
    this.bus.music.connect(flat);
    this.revIn = c.createGain();
    this.revIn.gain.value = 1;
    for (const b of BUSES) {
      this.wet[b] = c.createGain();
      this.wet[b].connect(this.revIn);
    } // echoes follow the volume of whatever made them
    for (const [d, tau, slap, bright] of [
      [0.55, 0.11, 0, 5200],
      [1.5, 0.34, 0.05, 3600],
      [2.1, 0.42, 0.16, 2600],
    ] as const) {
      const g = c.createGain(),
        n = c.createConvolver();
      n.normalize = true;
      n.buffer = this.impulse(d, tau, slap, bright);
      this.revIn.connect(g);
      g.connect(n);
      n.connect(this.bus.master);
      g.gain.value = 0;
      this.rev.push({ in: g, node: n });
    }
    for (let i = 0; i < 24; i++) {
      const y = 1 - ((i + 0.5) / 24) * 1.35,
        r = Math.sqrt(Math.max(0, 1 - y * y)),
        a = i * 2.39996;
      this.dirs.push([Math.cos(a) * r, y, Math.sin(a) * r]);
    }
    this.rays.fill(40);
  }
  private flat: GainNode;
  private impulse(d: number, tau: number, slap: number, bright: number): AudioBuffer {
    const sr = this.ctx.sampleRate,
      n = Math.floor(d * sr),
      b = this.ctx.createBuffer(2, n, sr);
    for (let c = 0; c < 2; c++) {
      const a = b.getChannelData(c);
      let lp = 0;
      for (let i = 0; i < n; i++) {
        const t = i / sr,
          k = Math.exp((-2 * Math.PI * (bright * Math.exp(-t * 2.2) + 300)) / sr);
        lp = lp * k + (Math.random() * 2 - 1) * (1 - k);
        a[i] = lp * Math.exp(-t / tau) * Math.min(1, t / 0.006);
      }
      if (slap)
        for (let e = 0; e < 5; e++) {
          const at = Math.floor((slap * (e + 1) + (c ? 0.011 : 0) * (e + 1)) * sr);
          for (let i = 0; i < 700 && at + i < n; i++)
            a[at + i]! += (Math.random() * 2 - 1) * Math.exp(-i / 160) * 0.16 * 0.6 ** e;
        }
    }
    return b;
  }
  /** Decode the pack. Works before the first click; sound starts once the browser allows it. */
  async load(url: string, tick: (f: number) => void = () => {}) {
    const pack = (await (await fetch(url)).json()) as Record<string, { d: string; g: number; l: number }>,
      names = Object.keys(pack);
    let done = 0;
    await Promise.all(
      names.map(async (n) => {
        const p = pack[n]!,
          s = atob(p.d),
          a = new Uint8Array(s.length);
        for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i);
        try {
          const b = await this.ctx.decodeAudioData(a.buffer),
            ch = b.getChannelData(0);
          let pk = 0;
          for (let i = 0; i < Math.min(ch.length, 60000); i++) pk = Math.max(pk, Math.abs(ch[i]!));
          let at = 0;
          if (!p.l) while (at < 4000 && Math.abs(ch[at]!) < pk * 0.004) at++;
          this.clips.set(n, { b, g: p.g, at: Math.max(0, at - 8) / b.sampleRate, l: p.l });
        } catch {
          /* one bad clip must not stop the game */
        }
        tick(++done / names.length);
      }),
    );
    this.ready = this.clips.size > 0;
  }
  get count() {
    return this.clips.size;
  }
  has(n: string) {
    return this.clips.has(n);
  }
  resume() {
    if (this.ctx.state !== 'running') void this.ctx.resume().catch(() => {});
  }
  setVolumes(v: Volumes) {
    const t = this.ctx.currentTime;
    for (const b of BUSES) {
      this.bus[b].gain.setTargetAtTime(v[b] * v[b], t, 0.02);
      if (b !== 'master') this.wet[b].gain.setTargetAtTime(v[b] * v[b], t, 0.02);
    }
    this.flat.gain.setTargetAtTime(v.master * v.master, t, 0.02);
  }

  private start(name: string, dest: AudioNode, gain: number, rate: number, when: number): Voice | null {
    const c = this.clips.get(name);
    if (!c || this.ctx.state !== 'running') return null;
    const now = this.ctx.currentTime,
      loud = gain * c.g;
    for (let i = this.voices.length - 1; i >= 0; i--) if (this.voices[i]!.end < now) this.voices.splice(i, 1);
    if (this.voices.length > 46) {
      let q = 0;
      this.voices.forEach((v, i) => {
        if (v.loud < this.voices[q]!.loud) q = i;
      });
      if (this.voices[q]!.loud > loud) return null;
      try {
        this.voices[q]!.src.stop();
      } catch {
        /* already over */
      }
      this.voices.splice(q, 1);
    }
    const src = this.ctx.createBufferSource(),
      g = this.ctx.createGain();
    src.buffer = c.b;
    src.playbackRate.value = rate;
    g.gain.value = loud;
    src.connect(g);
    g.connect(dest);
    src.start(now + when, c.at);
    const v = { src, g, end: now + when + c.b.duration / rate, loud };
    this.voices.push(v);
    src.onended = () => {
      g.disconnect();
    };
    this.plays++;
    return v;
  }
  /** Not positioned: your own weapon, the interface. */
  play(name: string, bus: Bus = 'interface', gain = 1, rate = 1, when = 0, pan = 0, send = 0): Voice | null {
    let d: AudioNode = this.bus[bus];
    if (pan) {
      const p = this.ctx.createStereoPanner();
      p.pan.value = pan;
      p.connect(d);
      d = p;
    }
    const v = this.start(name, d, gain, rate, when);
    if (v && send > 0) {
      const s = this.ctx.createGain();
      s.gain.value = send;
      v.g.connect(s);
      s.connect(this.wet[bus]);
    }
    return v;
  }
  /** How much solid level lies between the ears and a point: 0 clear, 1 fully behind walls. Bends round edges. */
  occlusion(x: number, y: number, z: number): number {
    const w = this.world;
    if (!w) return 0;
    const dx = x - this.x,
      dy = y - this.y,
      dz = z - this.z,
      d = Math.hypot(dx, dz) || 1;
    if (Math.hypot(dx, dy, dz) < 0.8) return 0;
    const px = -dz / d,
      pz = dx / d;
    let n = w.blocked(this.x, this.y, this.z, x, y, z, F_SIGHT) ? 1 : 0;
    if (!n) return 0;
    for (const [s, u] of [
      [1.6, 0],
      [-1.6, 0],
      [0, 1.5],
      [3.2, 0.4],
      [-3.2, 0.4],
    ] as const) {
      const mx = this.x + dx * 0.5 + px * s,
        my = this.y + dy * 0.5 + u,
        mz = this.z + dz * 0.5 + pz * s;
      if (w.blocked(this.x, this.y, this.z, mx, my, mz, F_SIGHT) || w.blocked(mx, my, mz, x, y, z, F_SIGHT)) n++;
    }
    return n / 6;
  }
  /** A sound in the world. */
  at(name: string, bus: Bus, x: number, y: number, z: number, o: Spot): Voice | null {
    const d = Math.hypot(x - this.x, y - this.y, z - this.z);
    if (d > o.range) return null;
    const occ = o.solid === false ? 0 : this.occlusion(x, y, z),
      ref = o.ref ?? 5,
      fall = Math.pow(1 - d / o.range, 0.8) / (1 + Math.max(0, d - ref) / (ref * 2.4)),
      gain = (o.gain ?? 1) * fall * (1 - 0.52 * occ),
      c = this.ctx;
    if (gain < 0.004) return null;
    const p = c.createPanner();
    p.panningModel = this.hrtf && d < 34 ? 'HRTF' : 'equalpower';
    p.distanceModel = 'linear';
    p.rolloffFactor = 0;
    if (p.positionX) {
      p.positionX.value = x;
      p.positionY.value = y;
      p.positionZ.value = z;
    } else p.setPosition(x, y, z);
    p.connect(this.bus[bus]);
    const cut = Math.min(20000, (21000 * Math.pow(1 - occ * 0.94, 2.1)) / (1 + d / 90));
    let head: AudioNode = p;
    if (cut < 16000) {
      const f = c.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = Math.max(420, cut);
      f.Q.value = 0.3;
      f.connect(p);
      head = f;
    }
    const v = this.start(name, head, gain, o.rate ?? 1, (o.delay ?? 0) + (d / 343) * 0.6);
    if (!v) return null;
    const s = c.createGain();
    s.gain.value = (o.send ?? 0.35) * (0.6 + 0.8 * occ + Math.min(0.9, d / 40));
    v.g.connect(s);
    s.connect(this.wet[bus]);
    return v;
  }
  /** One of several takes, never the same twice in a row. */
  pick(base: string, n: number): string {
    const was = this.last.get(base) ?? -1;
    let i = Math.floor(Math.random() * (was < 0 ? n : n - 1));
    if (was >= 0 && i >= was) i++;
    this.last.set(base, i);
    return base + i;
  }

  // ---- Composite sounds
  shotOwn(key: string, size: 'S' | 'M' | 'L') {
    const v = this.play(this.pick(key, 3), 'weapons', 1, 0.985 + Math.random() * 0.03, 0, 0, 0.1);
    this.tail(size, 1);
    return v;
  }
  private tails: (Voice | null)[] = [null, null];
  private tail(size: 'S' | 'M' | 'L', g: number) {
    const t = this.ctx.currentTime,
      out = this.open;
    for (const v of this.tails)
      if (v) {
        try {
          v.g.gain.cancelScheduledValues(t);
          v.g.gain.setTargetAtTime(0, t, 0.05);
        } catch {
          /* finished */
        }
      }
    this.tails = [
      out > 0.05 ? this.play(`tail${size}_out`, 'weapons', g * Math.sqrt(out), 1, 0.012) : null,
      out < 0.95
        ? this.play(`tail${size}_in`, 'weapons', g * Math.sqrt(1 - out), 1.05 - 0.18 * smooth(5, 16, this.size), 0.008)
        : null,
    ];
  }
  shotAt(key: string, x: number, y: number, z: number, loud: number, size: 'S' | 'M' | 'L') {
    const d = Math.hypot(x - this.x, y - this.y, z - this.z),
      near = 1 - smooth(16, 46, d),
      far = smooth(12, 38, d),
      r = 0.98 + Math.random() * 0.04,
      k = size === 'L' ? 1.15 : size === 'M' ? 1 : 0.85;
    if (near > 0.02)
      this.at(this.pick(key, 3), 'weapons', x, y, z, { range: loud, ref: 9, gain: near * 0.95 * k, rate: r, send: 0.5 });
    if (far > 0.02)
      this.at('far_' + key, 'weapons', x, y, z, { range: loud * 1.05, ref: 22, gain: far * 1.5 * k, rate: r, send: 0.4 });
  }
  step(mat: string, x: number, y: number, z: number, vol: number, own: boolean, land = false) {
    const n = land ? `land_${mat}` : this.pick(`step_${mat}`, 4),
      r = 0.94 + Math.random() * 0.12;
    if (own) this.play(n, 'footsteps', vol * 0.42, r, 0, (Math.random() - 0.5) * 0.2, 0.25);
    else this.at(n, 'footsteps', x, y, z, { range: land ? 26 : 23, ref: 4.5, gain: vol * 1.75, rate: r, send: 0.45 });
  }
  /** Loops overlap by the second they share, so there is no seam. */
  loop(id: string, name: string | null, bus: Bus, gain: number, fade = 1.2) {
    const now = this.ctx.currentTime,
      cur = this.loops.get(id);
    if (cur && cur.name !== name) {
      cur.g.gain.setTargetAtTime(0, now, fade / 3);
      const s = cur.src;
      setTimeout(
        () =>
          s.forEach((q) => {
            try {
              q.stop();
            } catch {
              /* over */
            }
          }),
        fade * 1500,
      );
      this.loops.delete(id);
    }
    if (!name || !this.clips.has(name) || this.ctx.state !== 'running') return;
    const l = this.loops.get(id);
    if (l) {
      l.g.gain.setTargetAtTime(gain * this.clips.get(name)!.g, now, 0.4);
      return;
    }
    const g = this.ctx.createGain();
    g.gain.value = 0;
    g.gain.setTargetAtTime(gain * this.clips.get(name)!.g, now, fade / 3);
    g.connect(this.bus[bus]);
    this.loops.set(id, { name, g, next: now + 0.05, bus, src: [] });
  }
  flash(dur: number) {
    const t = this.ctx.currentTime;
    this.deafUntil = Math.max(this.deafUntil, t + dur);
    this.muffle.frequency.cancelScheduledValues(t);
    this.muffle.frequency.setValueAtTime(520, t);
    this.muffle.frequency.setValueAtTime(520, t + dur * 0.35);
    this.muffle.frequency.exponentialRampToValueAtTime(21000, t + dur * 1.2);
    this.play('ring', 'environment', Math.min(1, dur / 1.4), 1);
  }

  /** Every frame: move the ears, sample the room, keep loops alive. */
  tick(x: number, y: number, z: number, yaw: number, pitch: number) {
    this.x = x;
    this.y = y;
    this.z = z;
    this.yaw = yaw;
    const L = this.ctx.listener,
      t = this.ctx.currentTime,
      cp = Math.cos(pitch),
      fx = -Math.sin(yaw) * cp,
      fy = Math.sin(pitch),
      fz = -Math.cos(yaw) * cp,
      ux = Math.sin(yaw) * Math.sin(pitch),
      uy = cp,
      uz = Math.cos(yaw) * Math.sin(pitch);
    if (L.positionX) {
      L.positionX.value = x;
      L.positionY.value = y;
      L.positionZ.value = z;
      L.forwardX.value = fx;
      L.forwardY.value = fy;
      L.forwardZ.value = fz;
      L.upX.value = ux;
      L.upY.value = uy;
      L.upZ.value = uz;
    } else {
      L.setPosition(x, y, z);
      L.setOrientation(fx, fy, fz, ux, uy, uz);
    }
    if (this.world) {
      for (let i = 0; i < 2; i++) {
        const k = (this.rayI = (this.rayI + 1) % 24),
          d = this.dirs[k]!;
        this.world.trace(x, y, z, d[0] * 60, d[1] * 60, d[2] * 60, 0, 0, 0, F_SIGHT, this.hit);
        this.rays[k] = this.hit.t * 60;
      }
      let up = 0,
        un = 0,
        s = 0,
        sn = 0;
      for (let i = 0; i < 24; i++) {
        const d = this.dirs[i]!;
        if (d[1] > 0.25) {
          un++;
          if (this.rays[i]! > 55) up++;
        }
        if (Math.abs(d[1]) < 0.5) {
          s += Math.min(40, this.rays[i]!);
          sn++;
        }
      }
      const o = up / un,
        z2 = s / sn;
      this.open += (o - this.open) * 0.06;
      this.size += (z2 - this.size) * 0.06;
    }
    const o = this.open,
      hall = (1 - o) * smooth(4, 11, this.size),
      room = (1 - o) * (1 - smooth(4, 11, this.size));
    [room * 0.62, hall * 0.72, o * 0.34].forEach((v, i) => this.rev[i]!.in.gain.setTargetAtTime(v, t, 0.15));
    for (const l of this.loops.values())
      if (t > l.next - 1.4) {
        const c = this.clips.get(l.name)!,
          s = this.ctx.createBufferSource(),
          g = this.ctx.createGain(),
          at = Math.max(t, l.next);
        s.buffer = c.b;
        g.gain.setValueAtTime(l.src.length ? 0 : 1, at);
        if (l.src.length) g.gain.linearRampToValueAtTime(1, at + 1);
        g.gain.setValueAtTime(1, at + c.l);
        g.gain.linearRampToValueAtTime(0, at + c.l + 1);
        s.connect(g);
        g.connect(l.g);
        s.start(at);
        s.stop(at + c.l + 1.05);
        l.src.push(s);
        if (l.src.length > 3) l.src.shift();
        l.next = at + c.l;
      }
  }
  /** Ambient bed follows how open the sky is. */
  ambience(on: boolean) {
    this.loop('airOut', on ? 'air_out' : null, 'environment', 0.25 + 0.75 * this.open);
    this.loop('airIn', on ? 'air_in' : null, 'environment', 1.0 * (1 - this.open));
  }
}
