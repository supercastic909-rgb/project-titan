// The match. Everything that matters competitively is decided here and only here: positions, ammunition, hits,
// health, money, score. It runs inside the dedicated server, inside a Worker for offline play, and inside tests.
import { World, newHit, F_ALL, F_MOVE, F_SHOT, F_SIGHT, hullBrush, boxBrush, type Hit } from './collision.ts';
import { loadMap, type LoadedMap, type MapId } from './map/load.ts';
import { MATS } from './map/materials.ts';
import { DT, MOVE, B, newMove, simulateMove, eyeHeight, type MoveState, type Cmd } from './movement.ts';
import { newCombat, giveWeapon, refill, selectSlot, type Combat, type CombatHooks } from './combat.ts';
import { stepCore, type FeetHooks } from './core.ts';
import { WEAPONS, W, rangeMul, applyPlate, PLATE, MELEE_RANGE, type Weapon } from './weapons.ts';
import {
  AGENTS,
  newKit,
  SMOKE_R,
  SMOKE_TIME,
  FLARE_FUSE,
  FLARE_MAX,
  PING_R,
  REVEAL,
  WALL_HP,
  WALL_TIME,
  MIMIC_TIME,
  type Kit,
  type KitHooks,
  type Ability,
} from './agents.ts';
import { pose, newCapsules, rayCapsules, lastPart, HEAD, BODY, LIMB, type Pose } from './hitbox.ts';
import { Rng, clamp, lerp, lerpAngle, dirFromAngles, smoothstep, v3 } from './math.ts';

export type ModeId = 'ignition' | 'tdm' | 'range';
export type Phase = 'buy' | 'live' | 'planted' | 'end' | 'over';
export const PHASES: Phase[] = ['buy', 'live', 'planted', 'end', 'over'];

export const RULES = {
  toWin: 7,
  half: 6,
  buy: 24,
  buyFirst: 32,
  live: 100,
  fuse: 40,
  plant: 3.4,
  defuse: 6.4,
  end: 5.5,
  startMoney: 900,
  maxMoney: 9000,
  win: 3000,
  loss: [1900, 2400, 2900],
  kill: 200,
  plantBonus: 300,
  gatePick: 10,
  tdmKills: 75,
  tdmTime: 540,
  tdmRespawn: 2.6,
  tdmGate: 70,
  protect: 1.6,
};
export const MAX_REWIND = 13; // ticks (203 ms): beyond this the shooter must lead, not the victim suffer
const HIST = 64;

export interface Stats {
  k: number;
  d: number;
  a: number;
  dmg: number;
  hs: number;
  shots: number;
  hits: number;
  plants: number;
  defuses: number;
}
export interface Brain {
  think(match: Match, p: Player): Cmd;
  onRound?(match: Match, p: Player): void;
  onHeard?(match: Match, p: Player, n: Noise): void;
}
export interface Noise {
  kind: 'step' | 'shot' | 'util' | 'bomb';
  x: number;
  y: number;
  z: number;
  r: number;
  team: number;
  pid: number;
}

export interface Player {
  id: number;
  name: string;
  team: number;
  agent: number;
  nextAgent: number;
  brain: Brain | null;
  dummy: number; // dummy: 0 no, 1 still, 2 strafing
  alive: boolean;
  hp: number;
  plate: number;
  plateMax: number;
  m: MoveState;
  c: Combat;
  k: Kit;
  yaw: number;
  pitch: number;
  money: number;
  loadout: { prim: number; side: number; plate: number };
  blind: number;
  blindMax: number;
  reveal: number; // reveal: match time until which enemies see an outline
  use: 0 | 1 | 2;
  useT: number; // 1 planting, 2 defusing
  respawn: number;
  protect: number;
  ready: boolean;
  connected: boolean;
  dealt: Map<number, number>;
  st: Stats;
  stride: number;
  gait: number;
  buttons: number;
  view: number;
  spent: { id: string; price: number }[];
  hx: Float32Array;
  hy: Float32Array;
  hz: Float32Array;
  hyaw: Float32Array;
  hpit: Float32Array;
  hcr: Float32Array;
  hvx: Float32Array;
  hvz: Float32Array;
  hga: Float32Array;
  hfl: Uint8Array;
  hal: Uint8Array;
  idle: number;
  home: { x: number; z: number };
}

/** Where the legs are, for hit volumes. */
const feet = (m: MoveState) => (m.ground ? 1 : 0) | (m.slide > 0 ? 2 : 0);
export type EntKind = 'flare' | 'dart' | 'mimic' | 'shroud' | 'smoke' | 'wall' | 'drop';
export const ENT_KINDS: EntKind[] = ['flare', 'dart', 'mimic', 'shroud', 'smoke', 'wall', 'drop'];
export interface Ent {
  id: number;
  kind: EntKind;
  owner: number;
  team: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  t: number;
  life: number;
  hp: number;
  stuck: boolean;
  n: number;
  dyn: number;
  w: number;
  ammo: number;
  res: number;
}

/** Events are facts the server announces. `to` limits who may know (-1 everyone, else player id). */
export type Ev =
  | { t: 'shot'; pid: number; w: number; x: number; y: number; z: number; p: { yaw: number; pit: number; d: number }[] }
  | {
      t: 'hit';
      a: number;
      v: number;
      dmg: number;
      part: number;
      dead: boolean;
      plate: boolean;
      x: number;
      y: number;
      z: number;
      ax: number;
      az: number;
    }
  | { t: 'kill'; a: number; v: number; w: number; head: boolean; wall: boolean; as: number }
  | { t: 'step'; pid: number; x: number; y: number; z: number; mat: number; loud: number }
  | { t: 'sfx'; pid: number; id: number; x: number; y: number; z: number }
  | { t: 'phase'; phase: number; round: number; time: number }
  | { t: 'round'; winner: number; why: number; mvp: number }
  | { t: 'gate'; gate: number; by: number }
  | { t: 'spawn'; pid: number }
  | { t: 'pop'; kind: number; x: number; y: number; z: number; team: number }
  | { t: 'blind'; pid: number; dur: number }
  | { t: 'bomb'; what: number; pid: number; x: number; y: number; z: number }
  | { t: 'wallhit'; ent: number; hp: number }
  | { t: 'say'; pid: number; id: number; x: number; y: number; z: number };

/** One-shot sounds others can hear. */
export const SFX = {
  reload: 0,
  reloadEmpty: 1,
  equip: 2,
  dry: 3,
  jump: 4,
  land: 5,
  throw: 6,
  dash: 7,
  melee: 8,
  meleeHit: 9,
  wall: 10,
  ping: 11,
  arm: 12,
  pickup: 13,
  slide: 14,
  insert: 15,
  hiss: 16,
  buy: 17,
} as const;
export const SFX_RANGE = [15, 15, 9, 9, 18, 24, 16, 34, 12, 16, 36, 38, 26, 12, 24, 15, 24, 0];
export const WHY = { elim: 0, blown: 1, defused: 2, time: 3 } as const;
export const BOMB = { plant: 0, defuseStart: 1, defused: 2, blown: 3, drop: 4, pick: 5, plantStart: 6, cancel: 7 } as const;

export interface MatchOpts {
  mode: ModeId;
  map?: MapId;
  seed?: number;
  teamSize?: number;
  infinite?: boolean;
  rules?: Partial<typeof RULES>;
}

const tmpHit = newHit(),
  dir = v3();

/** Collision for a deployed Bulkhead. Clients rebuild it from the network so they collide with the same wall. */
export function wallBrush(x: number, y: number, z: number, yaw: number, hw: number, h: number) {
  const c = Math.cos(yaw),
    s = Math.sin(yaw),
    T = 0.13,
    P = (u: number, yy: number, v: number): [number, number, number] => [x + u * c + v * s, y + yy, z - u * s + v * c];
  const lo = [P(-hw, -0.1, -T), P(hw, -0.1, -T), P(hw, -0.1, T), P(-hw, -0.1, T)],
    hi = [P(-hw, h, -T), P(hw, h, -T), P(hw, h, T), P(-hw, h, T)];
  return hullBrush(
    [
      lo,
      hi,
      [lo[0]!, lo[1]!, hi[1]!, hi[0]!],
      [lo[1]!, lo[2]!, hi[2]!, hi[1]!],
      [lo[2]!, lo[3]!, hi[3]!, hi[2]!],
      [lo[3]!, lo[0]!, hi[0]!, hi[3]!],
    ],
    3,
    F_ALL,
  );
}

export class Match {
  opts: MatchOpts;
  mode: ModeId;
  rules: typeof RULES;
  map: LoadedMap;
  world: World;
  rng: Rng;
  tick = 0;
  players: Player[] = [];
  ents: Ent[] = [];
  events: Ev[] = [];
  noises: Noise[] = [];
  phase: Phase = 'buy';
  clock = 0;
  round = 0;
  score = [0, 0];
  attack = 0; // attack = team currently attacking
  streak = [0, 0];
  lastLoser = -1;
  gate = -1;
  gateIds: number[] = [];
  barIds: number[] = [];
  gateTimer = 0;
  gateLocked = false;
  bomb = { state: 0, pid: -1, x: 0, y: 0, z: 0, t: 0, site: -1, prog: 0, by: -1 }; // 0 none 1 carried 2 dropped 3 planted 4 defused 5 blown
  private nextEnt = 1;
  private rosterId = 1;
  winner = -1;
  firstBlood = false;
  private caps = newCapsules();
  private alivePose: Pose = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, crouch: 0, flags: 1, vx: 0, vz: 0, gait: 0 };

  constructor(o: MatchOpts) {
    this.opts = o;
    this.mode = o.mode;
    this.rules = { ...RULES, ...o.rules };
    this.map = loadMap(o.map ?? (o.mode === 'range' ? 'range' : 'cradle'));
    this.world = this.map.world;
    this.rng = new Rng(o.seed ?? 12345);
    for (const g of this.map.def.gates) this.gateIds.push(this.world.addDynamic(boxBrush(...g.box, 10, F_ALL), false));
    for (const b of this.map.def.barriers)
      this.barIds.push(this.world.addDynamic(boxBrush(...b.box, 15, F_MOVE | F_SHOT), false));
    this.world.dynamic.forEach((d) => {
      d.def.tag = 'static';
    });
    if (this.mode === 'tdm') {
      this.phase = 'live';
      this.clock = this.rules.tdmTime;
      this.sealGate(this.rng.int(3), -1);
      this.gateTimer = this.rules.tdmGate;
    }
    if (this.mode === 'range') {
      this.phase = 'live';
      this.clock = 0;
      this.setRange(true, 0);
    }
  }
  get time() {
    return this.tick * DT;
  }

  /** Last callout a person made to each team. Bots listen to these. */
  orders: ({ id: number; t: number; x: number; z: number; pid: number } | null)[] = [null, null];

  // ---- Roster ---------------------------------------------------------------------------------
  addPlayer(name: string, team: number, agent: number, brain: Brain | null = null, dummy = 0): Player {
    const p: Player = {
      id: this.rosterId++,
      name,
      team,
      agent,
      nextAgent: agent,
      brain,
      dummy,
      alive: false,
      hp: 0,
      plate: 0,
      plateMax: 0,
      m: newMove(),
      c: newCombat(),
      k: newKit(),
      yaw: 0,
      pitch: 0,
      money: this.rules.startMoney,
      loadout: { prim: W.TEMPER, side: W.RIVET, plate: 2 },
      blind: 0,
      blindMax: 0,
      reveal: 0,
      use: 0,
      useT: 0,
      respawn: 0,
      protect: 0,
      ready: false,
      connected: true,
      dealt: new Map(),
      st: { k: 0, d: 0, a: 0, dmg: 0, hs: 0, shots: 0, hits: 0, plants: 0, defuses: 0 },
      stride: 0,
      gait: 0,
      buttons: 0,
      view: 0,
      spent: [],
      hx: new Float32Array(HIST),
      hy: new Float32Array(HIST),
      hz: new Float32Array(HIST),
      hyaw: new Float32Array(HIST),
      hpit: new Float32Array(HIST),
      hcr: new Float32Array(HIST),
      hvx: new Float32Array(HIST),
      hvz: new Float32Array(HIST),
      hga: new Float32Array(HIST),
      hfl: new Uint8Array(HIST),
      hal: new Uint8Array(HIST),
      idle: 0,
      home: { x: 0, z: 0 },
    };
    this.players.push(p);
    if (this.mode === 'tdm') this.spawnTdm(p);
    if (this.mode === 'range' && !dummy) {
      const s = this.map.def.spawns.att[0]!;
      this.place(p, s.x, s.y, s.z, s.yaw);
      giveWeapon(p.c, W.RIVET, false);
      giveWeapon(p.c, W.TEMPER);
      p.k.c1 = p.k.c2 = 9;
    }
    return p;
  }
  removePlayer(id: number) {
    const i = this.players.findIndex((p) => p.id === id);
    if (i < 0) return;
    const p = this.players[i]!;
    if (p.alive) this.dropBomb(p);
    this.players.splice(i, 1);
  }
  get(id: number): Player | undefined {
    for (const p of this.players) if (p.id === id) return p;
    return undefined;
  }
  teamAlive(t: number) {
    let n = 0;
    for (const p of this.players) if (p.team === t && p.alive && !p.dummy) n++;
    return n;
  }

  private place(p: Player, x: number, y: number, z: number, yaw: number) {
    p.m = newMove(x, y + 0.02, z);
    p.yaw = yaw;
    p.pitch = 0;
    p.alive = true;
    p.hp = 100;
    p.dealt.clear();
    p.blind = 0;
    p.reveal = 0;
    p.use = 0;
    p.useT = 0;
    p.k.cast = 0;
    p.idle = 0;
    p.c.px = p.c.py = 0;
    p.c.heat = 0;
    p.c.ads = 0;
    p.c.reload = 0;
    p.c.equip = 0.4;
    p.home = { x, z };
    for (let i = 0; i < HIST; i++) p.hal[i] = 0;
    this.emit({ t: 'spawn', pid: p.id });
  }

  // ---- Rounds (Ignition) ----------------------------------------------------------------------
  start() {
    if (this.mode === 'ignition' && this.round === 0) this.startRound();
  }

  private startRound() {
    this.round++;
    if (this.round === this.rules.half + 1) {
      // sides swap, economy resets
      this.attack = 1 - this.attack;
      this.streak = [0, 0];
      this.lastLoser = -1;
      for (const p of this.players) {
        p.money = this.rules.startMoney;
        p.alive = false;
      }
    }
    this.phase = 'buy';
    this.clock = this.round === 1 || this.round === this.rules.half + 1 ? this.rules.buyFirst : this.rules.buy;
    this.firstBlood = false;
    this.clearEnts();
    for (const id of this.barIds) this.world.setDynamic(id, true);
    this.openGate();
    this.gateLocked = false;
    this.gateTimer = this.rules.gatePick;
    const d = this.map.def,
      at = this.rng.shuffle([...d.spawns.att]),
      df = this.rng.shuffle([...d.spawns.def]);
    let a = 0,
      b = 0;
    for (const p of this.players) {
      const survived = p.alive,
        s = p.team === this.attack ? at[a++ % at.length]! : df[b++ % df.length]!;
      const plate = survived ? p.plate : 0;
      if (!survived) {
        p.c = newCombat();
        giveWeapon(p.c, W.RIVET);
        p.k = newKit();
      } else refill(p.c);
      this.place(p, s.x, s.y, s.z, s.yaw);
      p.plate = plate;
      p.plateMax = Math.max(plate, 0);
      p.ready = false;
      p.spent = [];
      const ag = AGENTS[p.agent]!;
      p.k.c1 = Math.max(p.k.c1, ag.a[0].free);
      p.k.c2 = Math.max(p.k.c2, ag.a[1].free);
      if (p.c.prim) selectSlot(p.c, 1, true);
      else selectSlot(p.c, 2, true);
    }
    const atk = this.players.filter((p) => p.team === this.attack);
    if (atk.length) {
      const c = this.rng.pick(atk);
      this.bomb = { state: 1, pid: c.id, x: 0, y: 0, z: 0, t: 0, site: -1, prog: 0, by: -1 };
    }
    this.emit({ t: 'phase', phase: 0, round: this.round, time: this.clock });
    for (const p of this.players) p.brain?.onRound?.(this, p);
  }

  private endRound(winner: number, why: number) {
    if (this.phase === 'end' || this.phase === 'over') return;
    const R = this.rules,
      loser = 1 - winner;
    this.score[winner]!++;
    this.phase = 'end';
    this.clock = R.end;
    this.streak[winner] = 0;
    this.streak[loser] = Math.min(3, this.streak[loser]! + 1);
    this.lastLoser = loser;
    let mvp = -1,
      best = -1;
    for (const p of this.players) {
      const v = [...p.dealt.values()].reduce((s, x) => s + x, 0) + (p.team === winner ? 40 : 0);
      if (v > best) {
        best = v;
        mvp = p.id;
      }
      p.money = Math.min(
        R.maxMoney,
        p.money +
          (p.team === winner ? R.win : R.loss[this.streak[loser]! - 1]!) +
          (this.bomb.site >= 0 && p.team === this.attack ? R.plantBonus : 0),
      );
    }
    this.emit({ t: 'round', winner, why, mvp });
    this.emit({ t: 'phase', phase: 3, round: this.round, time: this.clock });
    if (this.score[winner]! >= R.toWin) {
      this.winner = winner;
      this.clock = R.end + 1;
    }
  }

  // ---- The SHIFT ------------------------------------------------------------------------------
  /** Team allowed to choose the sealed gate this round, or -1 for "the Titan decides". */
  get gateChooser() {
    return this.mode === 'ignition' && this.phase === 'buy' && !this.gateLocked ? this.lastLoser : -1;
  }
  pickGate(p: Player, g: number) {
    if (p.team === this.gateChooser && g >= 0 && g < 3) this.sealGate(g, p.id);
  }
  private openGate() {
    for (const id of this.gateIds) this.world.setDynamic(id, false);
    this.gate = -1;
  }
  sealGate(g: number, by: number) {
    this.openGate();
    this.gate = g;
    this.gateLocked = true;
    this.world.setDynamic(this.gateIds[g]!, true);
    // Never crush anyone: whoever is in the doorway is nudged to the nearer side.
    const [x0, , z0, x1, , z1] = this.map.def.gates[g]!.box,
      r = MOVE.halfWidth + 0.02,
      ax = this.map.def.gates[g]!.axis;
    for (const p of this.players)
      if (p.alive && p.m.x > x0 - r && p.m.x < x1 + r && p.m.z > z0 - r && p.m.z < z1 + r) {
        if (ax === 'x') p.m.x = p.m.x < (x0 + x1) / 2 ? x0 - r : x1 + r;
        else p.m.z = p.m.z < (z0 + z1) / 2 ? z0 - r : z1 + r;
      }
    this.emit({ t: 'gate', gate: g, by });
  }
  get sealedMask() {
    return this.gate >= 0 ? 1 << this.gate : 0;
  }

  // ---- Buying ---------------------------------------------------------------------------------
  canBuy(p: Player) {
    return this.mode === 'range' || this.mode === 'tdm' || (this.phase === 'buy' && p.alive);
  }
  buy(p: Player, id: string): boolean {
    if (!this.canBuy(p)) return false;
    const free = this.mode !== 'ignition';
    const pay = (price: number, key: string) => {
      if (free) return true;
      if (p.money < price) return false;
      p.money -= price;
      p.spent.push({ id: key, price });
      return true;
    };
    const w = WEAPONS.find((x) => x && x.key === id);
    if (w && w.slot !== 3) {
      if (free) {
        if (w.slot === 1) p.loadout.prim = w.id;
        else p.loadout.side = w.id;
        if (this.mode === 'tdm' && p.alive && this.time > p.protect + 6) return true;
      }
      if ((w.slot === 1 ? p.c.prim : p.c.side) === w.id && !free) return false;
      const old = w.slot === 1 ? p.c.prim : p.c.side;
      const back = p.spent.findIndex((s) => s.id === WEAPONS[old]?.key),
        refund = back >= 0 ? p.spent[back]!.price : 0;
      if (!free && p.money + refund < w.price) return false;
      if (back >= 0) {
        p.money += refund;
        p.spent.splice(back, 1);
      }
      if (!pay(w.price, w.key)) return false;
      giveWeapon(p.c, w.id);
    } else if (id === 'plate1' || id === 'plate2') {
      const pl = PLATE[id === 'plate1' ? 1 : 2]!;
      if (p.plate >= pl.hp || !pay(pl.price, id)) return false;
      p.plate = p.plateMax = pl.hp;
    } else if (id === 'ab1' || id === 'ab2') {
      const i = id === 'ab1' ? 0 : 1,
        ab = AGENTS[p.agent]!.a[i]!,
        n = i ? p.k.c2 : p.k.c1;
      if (n >= ab.max || !pay(ab.price, id)) return false;
      if (i) p.k.c2++;
      else p.k.c1++;
    } else return false;
    this.emit({ t: 'sfx', pid: p.id, id: SFX.buy, x: p.m.x, y: p.m.y, z: p.m.z });
    return true;
  }
  sell(p: Player, id: string): boolean {
    if (this.mode !== 'ignition' || this.phase !== 'buy') return false;
    const i = p.spent.findIndex((s) => s.id === id);
    if (i < 0) return false;
    p.money += p.spent[i]!.price;
    p.spent.splice(i, 1);
    const w = WEAPONS.find((x) => x && x.key === id);
    if (w) {
      if (w.slot === 1) {
        p.c.prim = 0;
        selectSlot(p.c, 2, true);
      } else giveWeapon(p.c, W.RIVET);
    }
    if (id.startsWith('plate')) p.plate = 0;
    if (id === 'ab1') p.k.c1--;
    if (id === 'ab2') p.k.c2--;
    return true;
  }

  // ---- Tick -----------------------------------------------------------------------------------
  /** Events raised between ticks (buying, joining) wait for the next one, so hosts only ever read `events` after step(). */
  private early: Ev[] = [];
  private stepping = false;
  emit(e: Ev) {
    (this.stepping ? this.events : this.early).push(e);
  }
  noise(kind: Noise['kind'], p: { id: number; team: number }, x: number, y: number, z: number, r: number) {
    this.noises.push({ kind, x, y, z, r, team: p.team, pid: p.id });
  }
  sfx(p: Player, id: number) {
    this.emit({ t: 'sfx', pid: p.id, id, x: p.m.x, y: p.m.y + 1, z: p.m.z });
    const r = SFX_RANGE[id]!;
    if (r) this.noise('util', p, p.m.x, p.m.y + 1, p.m.z, r);
  }

  /** Advance one tick. cmds supplies input for humans; bots think for themselves. Clears last tick's events. */
  step(cmds: Map<number, Cmd[]>) {
    this.events.length = 0;
    this.noises.length = 0;
    this.stepping = true;
    if (this.early.length) {
      this.events.push(...this.early);
      this.early.length = 0;
    }
    this.tick++;
    for (const p of this.players) {
      if (p.dummy) {
        this.stepDummy(p);
        continue;
      }
      if (p.brain) this.applyCmd(p, p.brain.think(this, p));
      else {
        const q = cmds.get(p.id);
        if (q) for (const c of q) this.applyCmd(p, c);
      }
    }
    this.stepEnts();
    if (this.mode === 'ignition') this.stepIgnition();
    else if (this.mode === 'tdm') this.stepTdm();
    for (const n of this.noises)
      for (const p of this.players)
        if (p.brain?.onHeard && p.alive && p.team !== n.team) {
          const d = Math.hypot(n.x - p.m.x, n.y - p.m.y, n.z - p.m.z);
          if (d < n.r) p.brain.onHeard(this, p, n);
        }
    const h = this.tick % HIST;
    for (const p of this.players) {
      p.hx[h] = p.m.x;
      p.hy[h] = p.m.y;
      p.hz[h] = p.m.z;
      p.hyaw[h] = p.yaw;
      p.hpit[h] = p.pitch;
      p.hcr[h] = p.m.crouch;
      p.hvx[h] = p.m.vx;
      p.hvz[h] = p.m.vz;
      p.hga[h] = p.gait;
      p.hfl[h] = feet(p.m);
      p.hal[h] = p.alive ? 1 : 0;
    }
    this.stepping = false;
  }

  private hooks: CombatHooks = {};
  private kitHooks: KitHooks = {};
  private feet: FeetHooks = {};
  private cur!: Player;
  private shotEv: Extract<Ev, { t: 'shot' }> | null = null;

  applyCmd(p: Player, cmd: Cmd) {
    if (!p.alive) {
      p.buttons = cmd.buttons;
      return;
    }
    const dt = DT;
    p.yaw = Number.isFinite(cmd.yaw) ? cmd.yaw % (Math.PI * 2) : p.yaw;
    p.pitch = Number.isFinite(cmd.pitch) ? clamp(cmd.pitch, -1.54, 1.54) : p.pitch;
    p.view = cmd.view;
    if (p.blind > 0) p.blind = Math.max(0, p.blind - dt);
    const btn = cmd.buttons & 0xffff,
      m = p.m;

    this.stepUse(p, btn, dt);
    this.cur = p;
    this.shotEv = null;
    this.hooks.shot ??= (w, yaw, pit) => this.bullet(this.cur, w, yaw, pit);
    this.hooks.fired ??= (w) => {
      const q = this.cur;
      if (this.shotEv) this.emit(this.shotEv);
      q.st.shots++;
      q.protect = 0;
      this.noise('shot', q, q.m.x, q.m.y + 1.5, q.m.z, w.loud);
      this.shotEv = null;
    };
    this.hooks.melee ??= () => this.stab(this.cur);
    this.hooks.dry ??= () => this.sfx(this.cur, SFX.dry);
    this.hooks.reload ??= (_w, empty) => this.sfx(this.cur, empty ? SFX.reloadEmpty : SFX.reload);
    this.hooks.equip ??= () => this.sfx(this.cur, SFX.equip);
    this.feet.step ??= (loud) => {
      const q = this.cur,
        f = q.m;
      this.emit({ t: 'step', pid: q.id, x: f.x, y: f.y, z: f.z, mat: f.floor, loud });
      this.noise('step', q, f.x, f.y, f.z, loud === 0 ? 20 : loud === 1 ? 27 : 24);
    };
    this.feet.jump ??= () => this.sfx(this.cur, SFX.jump);
    this.feet.slide ??= () => this.sfx(this.cur, SFX.slide);
    this.kitHooks.release ??= (ab) => this.cast(this.cur, ab);
    this.kitHooks.start ??= (ab) => {
      if (ab.id !== 'dash') this.sfx(this.cur, SFX.arm);
    };
    stepCore(
      this.world,
      p,
      btn,
      cmd.slot,
      { busy: p.use > 0, over: this.phase === 'over', buy: this.phase === 'buy', range: this.mode === 'range' },
      this.kitHooks,
      this.hooks,
      this.feet,
    );
    if (this.mode === 'range') p.hp = 100;

    if (btn & B.USE && !(p.buttons & B.USE) && p.use === 0) this.tryPickup(p);
    p.buttons = btn;
    if (m.y < -20) this.damage(p, null, 999, 0, BODY, false, m.x, m.y, m.z);
  }

  // ---- Shooting -------------------------------------------------------------------------------
  /** Put a player's hit volumes where the shooter saw them. */
  private rewound(q: Player, view: number): boolean {
    const o = this.alivePose,
      lo = this.tick - MAX_REWIND,
      t = clamp(view, Math.max(lo, 1), this.tick);
    if (t >= this.tick - 0.001) {
      o.x = q.m.x;
      o.y = q.m.y;
      o.z = q.m.z;
      o.yaw = q.yaw;
      o.pitch = q.pitch;
      o.crouch = q.m.crouch;
      o.flags = feet(q.m);
      o.vx = q.m.vx;
      o.vz = q.m.vz;
      o.gait = q.gait;
      return q.alive;
    }
    const i = Math.floor(t),
      f = t - i,
      a = i % HIST,
      b = i + 1 >= this.tick ? -1 : (i + 1) % HIST;
    if (!q.hal[a]) return false;
    o.flags = q.hfl[a]!;
    o.vx = q.hvx[a]!;
    o.vz = q.hvz[a]!;
    o.gait = lerpAngle(q.hga[a]!, b < 0 ? q.gait : q.hga[b]!, f);
    if (b < 0) {
      o.x = lerp(q.hx[a]!, q.m.x, f);
      o.y = lerp(q.hy[a]!, q.m.y, f);
      o.z = lerp(q.hz[a]!, q.m.z, f);
      o.yaw = lerpAngle(q.hyaw[a]!, q.yaw, f);
      o.pitch = lerp(q.hpit[a]!, q.pitch, f);
      o.crouch = lerp(q.hcr[a]!, q.m.crouch, f);
    } else {
      o.x = lerp(q.hx[a]!, q.hx[b]!, f);
      o.y = lerp(q.hy[a]!, q.hy[b]!, f);
      o.z = lerp(q.hz[a]!, q.hz[b]!, f);
      o.yaw = lerpAngle(q.hyaw[a]!, q.hyaw[b]!, f);
      o.pitch = lerp(q.hpit[a]!, q.hpit[b]!, f);
      o.crouch = lerp(q.hcr[a]!, q.hcr[b]!, f);
    }
    return q.alive;
  }

  private bullet(p: Player, w: Weapon, yaw: number, pit: number) {
    dirFromAngles(yaw, pit, dir);
    const dx = dir.x,
      dy = dir.y,
      dz = dir.z,
      view = p.brain ? this.tick : p.view;
    let ox = p.m.x,
      oy = p.m.y + eyeHeight(p.m.crouch),
      oz = p.m.z,
      gone = 0,
      power = 1,
      wall = false;
    const sx = ox,
      sy = oy,
      sz = oz,
      MAX = 140,
      ignore = new Set<number>([p.id]);
    for (let seg = 0; seg < 6 && power > 0.1; seg++) {
      const left = MAX - gone;
      const h = this.world.trace(ox, oy, oz, dx * left, dy * left, dz * left, 0, 0, 0, F_SHOT, tmpHit);
      const reach = h.t * left,
        exit = h.exit * left,
        mat = h.mat,
        id = h.brush,
        hit = h.t < 1 || h.startSolid;
      // Nearest player inside this segment.
      let bd = reach,
        bp: Player | null = null,
        part = BODY;
      for (const q of this.players) {
        if (ignore.has(q.id) || !q.alive || q.team === p.team) continue;
        if (!this.rewound(q, view)) continue;
        const a = this.alivePose,
          cx = a.x - ox,
          cy = a.y + 0.9 - oy,
          cz = a.z - oz,
          along = cx * dx + cy * dy + cz * dz;
        if (along < -1.3 || cx * cx + cy * cy + cz * cz - along * along > 1.69) continue;
        const d = rayCapsules(ox, oy, oz, dx, dy, dz, bd, pose(a, this.caps));
        if (d >= 0) {
          bd = d;
          bp = q;
          part = lastPart;
        }
      }
      if (bp) {
        const dist = gone + bd,
          mul = part === HEAD ? w.head : part === LIMB ? w.leg : 1;
        const dmg = Math.round(w.dmg * mul * rangeMul(w, dist) * power);
        p.st.hits++;
        this.damage(bp, p, dmg, w.id, part, wall, ox + dx * bd, oy + dy * bd, oz + dz * bd);
        gone += bd;
        if (w.pen < 2) break; // only the AWL passes through bodies
        ignore.add(bp.id);
        power *= 0.6;
        ox += dx * (bd + 0.02);
        oy += dy * (bd + 0.02);
        oz += dz * (bd + 0.02);
        gone += 0.02;
        continue;
      }
      // Enemy gadgets can be shot out.
      for (const e of [...this.ents])
        if ((e.kind === 'dart' || e.kind === 'mimic') && e.team !== p.team) {
          const cx = e.x - ox,
            cy = e.y + 0.05 - oy,
            cz = e.z - oz,
            along = cx * dx + cy * dy + cz * dz;
          if (along > 0 && along < reach + 0.2 && cx * cx + cy * cy + cz * cz - along * along < 0.04) this.killEnt(e, true);
        }
      if (!hit) {
        gone = MAX;
        break;
      }
      gone += reach;
      if (id >= 100000) this.hitDynamic(id - 100000, w.dmg * rangeMul(w, gone) * power);
      const pen = MATS[mat]!.pen;
      if (!pen || w.pen <= 0) break;
      const thick = exit - (h.startSolid ? 0 : reach),
        cost = thick / (pen * w.pen);
      if (cost >= power - 0.1 || exit > left) break;
      power -= cost;
      wall = true;
      ox += dx * (exit + 0.004);
      oy += dy * (exit + 0.004);
      oz += dz * (exit + 0.004);
      gone += thick + 0.004;
    }
    this.shotEv ??= { t: 'shot', pid: p.id, w: w.id, x: sx, y: sy, z: sz, p: [] };
    this.shotEv.p.push({ yaw, pit, d: gone });
  }

  private hitDynamic(id: number, dmg: number) {
    const e = this.ents.find((q) => q.kind === 'wall' && q.dyn === id);
    if (!e) return;
    e.hp -= dmg;
    this.emit({ t: 'wallhit', ent: e.id, hp: Math.max(0, e.hp) });
    if (e.hp <= 0) this.killEnt(e, true);
  }

  private stab(p: Player) {
    this.sfx(p, SFX.melee);
    const eye = p.m.y + eyeHeight(p.m.crouch);
    let best: Player | null = null,
      bd = MELEE_RANGE,
      bx = 0,
      by = 0,
      bz = 0;
    for (const [oy, op] of [
      [0, 0],
      [0.12, 0],
      [-0.12, 0],
      [0, -0.16],
      [0, 0.12],
    ] as const) {
      dirFromAngles(p.yaw + oy, p.pitch + op, dir);
      const wall = this.world.trace(p.m.x, eye, p.m.z, dir.x * bd, dir.y * bd, dir.z * bd, 0, 0, 0, F_SHOT, tmpHit).t * bd;
      for (const q of this.players) {
        if (q === p || !q.alive || q.team === p.team || !this.rewound(q, p.brain ? this.tick : p.view)) continue;
        const d = rayCapsules(p.m.x, eye, p.m.z, dir.x, dir.y, dir.z, Math.min(wall, bd), pose(this.alivePose, this.caps));
        if (d >= 0) {
          bd = d;
          best = q;
          bx = p.m.x + dir.x * d;
          by = eye + dir.y * d;
          bz = p.m.z + dir.z * d;
        }
      }
    }
    if (!best) return;
    const facing = Math.cos(best.yaw - p.yaw); // 1 = looking the same way = you are behind them
    this.damage(best, p, facing > 0.55 ? 165 : WEAPONS[W.TINE]!.dmg, W.TINE, BODY, false, bx, by, bz);
    this.sfx(p, SFX.meleeHit);
  }

  damage(v: Player, a: Player | null, dmg: number, w: number, part: number, wall: boolean, x: number, y: number, z: number) {
    if (!v.alive || dmg <= 0 || this.time < v.protect || this.phase === 'over' || (this.mode === 'range' && !v.dummy)) return;
    if (a && a !== v && a.team === v.team) return;
    if (this.phase === 'buy') return;
    const r = applyPlate(dmg, v.plate),
      real = Math.min(v.hp, Math.ceil(r.hp));
    v.plate = Math.max(0, v.plate - Math.floor(r.plate));
    v.hp -= real;
    const total = real + Math.floor(r.plate);
    if (a) {
      a.st.dmg += total;
      if (part === HEAD) a.st.hs++;
      v.dealt.set(-a.id, (v.dealt.get(-a.id) ?? 0) + total);
      a.dealt.set(v.id, (a.dealt.get(v.id) ?? 0) + total);
    }
    const dead = v.hp <= 0;
    this.emit({
      t: 'hit',
      a: a?.id ?? 0,
      v: v.id,
      dmg: total,
      part,
      dead,
      plate: r.plate > 0,
      x,
      y,
      z,
      ax: a?.m.x ?? x,
      az: a?.m.z ?? z,
    });
    if (dead) this.kill(v, a, w, part === HEAD, wall);
  }

  private kill(v: Player, a: Player | null, w: number, head: boolean, wall: boolean) {
    v.alive = false;
    v.hp = 0;
    v.use = 0;
    v.useT = 0;
    v.st.d++;
    let as = 0,
      ad = 39;
    for (const [k, d] of v.dealt)
      if (k < 0 && -k !== a?.id && d > ad) {
        ad = d;
        as = -k;
      }
    if (a && a !== v) {
      a.st.k++;
      if (this.mode === 'ignition') a.money = Math.min(this.rules.maxMoney, a.money + this.rules.kill);
    }
    const h = as ? this.get(as) : undefined;
    if (h) h.st.a++;
    this.emit({ t: 'kill', a: a?.id ?? 0, v: v.id, w, head, wall, as });
    this.dropBomb(v);
    if (this.mode === 'ignition') {
      const id = v.c.prim || (v.c.side !== W.RIVET ? v.c.side : 0);
      if (id)
        this.spawnEnt('drop', v, v.m.x, v.m.y + 0.9, v.m.z, v.m.vx * 0.5, 1.5, v.m.vz * 0.5, {
          w: id,
          ammo: id === v.c.prim ? v.c.a1 : v.c.a2,
          res: id === v.c.prim ? v.c.r1 : v.c.r2,
          life: 1e9,
          yaw: v.yaw,
        });
    }
    if (this.mode === 'tdm') {
      v.respawn = this.time + this.rules.tdmRespawn;
      if (a && a !== v) this.score[a.team]!++;
    }
    if (v.dummy) v.respawn = this.time + 1.1;
  }

  // ---- Bomb: "the Igniter" --------------------------------------------------------------------
  private dropBomb(p: Player) {
    const b = this.bomb;
    if (b.state !== 1 || b.pid !== p.id) return;
    const h = this.world.trace(p.m.x, p.m.y + 0.6, p.m.z, 0, -6, 0, 0.1, 0.05, 0.1, F_MOVE, tmpHit);
    b.state = 2;
    b.pid = -1;
    b.x = p.m.x;
    b.y = p.m.y + 0.6 - 6 * h.t;
    b.z = p.m.z;
    this.emit({ t: 'bomb', what: BOMB.drop, pid: p.id, x: b.x, y: b.y, z: b.z });
  }
  siteAt(x: number, y: number, z: number): number {
    return this.map.def.sites.findIndex((s) => x > s.x0 && x < s.x1 && z > s.z0 && z < s.z1 && Math.abs(y - s.y) < 0.5);
  }

  private stepUse(p: Player, btn: number, dt: number) {
    if (this.mode !== 'ignition') return;
    const b = this.bomb,
      m = p.m,
      hold = (btn & B.USE) !== 0;
    const canPlant = this.phase === 'live' && b.state === 1 && b.pid === p.id && m.ground && this.siteAt(m.x, m.y, m.z) >= 0;
    const canDefuse =
      this.phase === 'planted' &&
      b.state === 3 &&
      p.team !== this.attack &&
      Math.hypot(m.x - b.x, m.z - b.z) < 1.7 &&
      Math.abs(m.y - b.y) < 1.4;
    const want: 0 | 1 | 2 = hold && canPlant ? 1 : hold && canDefuse && (b.by < 0 || b.by === p.id) ? 2 : 0;
    if (want !== p.use) {
      if (p.use && !want) {
        this.emit({ t: 'bomb', what: BOMB.cancel, pid: p.id, x: m.x, y: m.y, z: m.z });
        if (p.use === 2) {
          b.prog = b.prog >= this.rules.defuse / 2 ? this.rules.defuse / 2 : 0;
          b.by = -1;
        }
      }
      p.use = want;
      p.useT = 0;
      if (want === 1) {
        this.emit({ t: 'bomb', what: BOMB.plantStart, pid: p.id, x: m.x, y: m.y, z: m.z });
        this.noise('util', p, m.x, m.y, m.z, 22);
        p.c.reload = 0;
        p.c.ads = 0;
      }
      if (want === 2) {
        b.by = p.id;
        p.useT = b.prog;
        this.emit({ t: 'bomb', what: BOMB.defuseStart, pid: p.id, x: b.x, y: b.y, z: b.z });
        this.noise('util', p, m.x, m.y, m.z, 22);
        p.c.reload = 0;
        p.c.ads = 0;
      }
    }
    if (!p.use) return;
    p.useT += dt;
    if (p.use === 1 && p.useT >= this.rules.plant) {
      p.use = 0;
      p.useT = 0;
      dirFromAngles(p.yaw, 0, dir);
      Object.assign(b, {
        state: 3,
        pid: p.id,
        x: m.x + dir.x * 0.45,
        y: m.y,
        z: m.z + dir.z * 0.45,
        t: this.time,
        site: this.siteAt(m.x, m.y, m.z),
        prog: 0,
        by: -1,
      });
      p.st.plants++;
      this.phase = 'planted';
      this.clock = this.rules.fuse;
      this.emit({ t: 'bomb', what: BOMB.plant, pid: p.id, x: b.x, y: b.y, z: b.z });
      this.emit({ t: 'phase', phase: 2, round: this.round, time: this.clock });
      this.noise('bomb', p, b.x, b.y, b.z, 200);
    }
    if (p.use === 2) {
      b.prog = p.useT;
      if (p.useT >= this.rules.defuse) {
        p.use = 0;
        p.useT = 0;
        p.st.defuses++;
        b.state = 4;
        this.emit({ t: 'bomb', what: BOMB.defused, pid: p.id, x: b.x, y: b.y, z: b.z });
        this.endRound(1 - this.attack, WHY.defused);
      }
    }
  }

  private stepIgnition() {
    if (this.round === 0) return;
    const b = this.bomb;
    if (this.phase === 'buy') {
      if (!this.gateLocked) {
        this.gateTimer -= DT;
        if (this.gateTimer <= 0) this.sealGate(this.rng.int(3), -1);
      }
      const humans = this.players.filter((p) => !p.brain && p.connected);
      if (humans.length && humans.every((p) => p.ready) && this.clock > 3) {
        if (!this.gateLocked) this.sealGate(this.rng.int(3), -1);
        this.clock = 3;
      }
    }
    this.clock = Math.max(0, this.clock - DT);
    if (b.state === 2 && (this.phase === 'live' || this.phase === 'buy'))
      for (const p of this.players)
        if (p.alive && p.team === this.attack && Math.hypot(p.m.x - b.x, p.m.z - b.z) < 0.9 && Math.abs(p.m.y - b.y) < 1.5) {
          b.state = 1;
          b.pid = p.id;
          this.emit({ t: 'bomb', what: BOMB.pick, pid: p.id, x: b.x, y: b.y, z: b.z });
          break;
        }
    if (this.phase === 'live' || this.phase === 'planted') {
      const a = this.teamAlive(this.attack),
        d = this.teamAlive(1 - this.attack);
      if (d === 0) this.endRound(this.attack, WHY.elim);
      else if (a === 0 && this.phase === 'live') this.endRound(1 - this.attack, WHY.elim);
    }
    if (this.clock > 0) return;
    if (this.phase === 'buy') {
      this.phase = 'live';
      this.clock = this.rules.live;
      for (const id of this.barIds) this.world.setDynamic(id, false);
      this.emit({ t: 'phase', phase: 1, round: this.round, time: this.clock });
    } else if (this.phase === 'live') {
      if (this.players.some((p) => p.use === 1)) return; // a plant in progress may finish at zero
      this.endRound(1 - this.attack, WHY.time);
    } else if (this.phase === 'planted') {
      b.state = 5;
      this.emit({ t: 'bomb', what: BOMB.blown, pid: -1, x: b.x, y: b.y, z: b.z });
      for (const p of this.players)
        if (p.alive) {
          const q = Math.hypot(p.m.x - b.x, p.m.z - b.z);
          if (q < 16) {
            p.protect = 0;
            this.damage(p, null, Math.round(260 * (1 - q / 17)), 0, BODY, false, b.x, b.y, b.z);
          }
        }
      this.endRound(this.attack, WHY.blown);
    } else if (this.phase === 'end') {
      if (this.winner >= 0) {
        this.phase = 'over';
        this.clock = 20;
        this.emit({ t: 'phase', phase: 4, round: this.round, time: this.clock });
      } else this.startRound();
    }
  }

  // ---- Team Deathmatch ------------------------------------------------------------------------
  private stepTdm() {
    if (this.phase === 'over') {
      this.clock = Math.max(0, this.clock - DT);
      return;
    }
    this.clock = Math.max(0, this.clock - DT);
    this.gateTimer -= DT;
    if (this.gateTimer <= 0) {
      this.gateTimer = this.rules.tdmGate;
      this.sealGate((this.gate + 1 + this.rng.int(2)) % 3, -1);
    }
    for (const p of this.players) if (!p.alive && this.time >= p.respawn) this.spawnTdm(p);
    if (this.clock <= 0 || this.score[0]! >= this.rules.tdmKills || this.score[1]! >= this.rules.tdmKills) {
      this.winner = this.score[0] === this.score[1] ? 2 : this.score[0]! > this.score[1]! ? 0 : 1;
      this.phase = 'over';
      this.clock = 15;
      this.emit({ t: 'phase', phase: 4, round: 0, time: this.clock });
    }
  }
  private spawnTdm(p: Player) {
    let best = this.map.def.spawns.dm[0]!,
      bs = -1e9;
    for (const s of this.map.def.spawns.dm) {
      let v = this.rng.range(0, 6);
      for (const q of this.players)
        if (q.alive && q !== p) {
          const d = Math.hypot(q.m.x - s.x, q.m.z - s.z);
          if (q.team !== p.team) {
            v += Math.min(d, 34);
            if (d < 26 && !this.world.blocked(q.m.x, q.m.y + 1.6, q.m.z, s.x, s.y + 1.5, s.z, F_SIGHT)) v -= 60;
            if (d < 9) v -= 80;
          } else {
            v += Math.max(0, 14 - Math.abs(d - 12)) * 0.6;
            if (d < 1.2) v -= 200;
          }
        }
      if (v > bs) {
        bs = v;
        best = s;
      }
    }
    p.agent = p.nextAgent;
    p.c = newCombat();
    giveWeapon(p.c, p.loadout.side || W.RIVET, false);
    if (p.loadout.prim) giveWeapon(p.c, p.loadout.prim);
    this.place(p, best.x, best.y, best.z, best.yaw);
    p.plate = p.plateMax = PLATE[p.loadout.plate]!.hp;
    p.protect = this.time + this.rules.protect;
    const ag = AGENTS[p.agent]!;
    p.k = newKit();
    p.k.c1 = Math.max(1, ag.a[0].free);
    p.k.c2 = 1;
    p.brain?.onRound?.(this, p);
  }

  // ---- Range dummies --------------------------------------------------------------------------
  /** Default practice line-up: still targets by distance, movers behind them. */
  private rangeMove = false;
  private rangePlate = 0;
  setRange(move?: boolean, plate?: number, reset = false) {
    if (move !== undefined) this.rangeMove = move;
    if (plate === 0 || plate === 25 || plate === 50) this.rangePlate = plate;
    this.players = this.players.filter((p) => !p.dummy);
    const lanes: [number, number, boolean][] = [
      [-15, -9, false],
      [-15, -19, false],
      [-15, -29, false],
      [-15, -39, false],
      [-9, -12, true],
      [-9, -24, true],
      [-9, -36, true],
      [-3, -9, false],
      [-3, -19, true],
      [-3, -29, false],
      [3, -14, true],
      [3, -24, false],
      [3, -34, true],
      [12.5, -12, true],
      [15.5, -20, false],
      [12, -38, false],
    ];
    for (const [x, z, mv] of lanes) this.addDummy(x, z, Math.PI, this.rangeMove && mv, this.rangePlate);
    if (reset)
      for (const p of this.players)
        if (!p.dummy) {
          p.st = { k: 0, d: 0, a: 0, dmg: 0, hs: 0, shots: 0, hits: 0, plants: 0, defuses: 0 };
        }
  }
  addDummy(x: number, z: number, yaw: number, moving: boolean, plate = 0) {
    const p = this.addPlayer('Target', 1, this.rosterId % 3, null, moving ? 2 : 1);
    this.place(p, x, this.map.id === 'range' && x > 7 && z < -35 ? 1.8 : 0, z, yaw);
    p.home.x = x;
    p.home.z = z;
    p.plate = p.plateMax = plate;
    p.c.slot = 2;
    return p;
  }
  private stepDummy(p: Player) {
    if (!p.alive) {
      if (this.time >= p.respawn) {
        const pl = p.plateMax;
        this.place(p, p.home.x, this.map.id === 'range' && p.home.x > 7 && p.home.z < -35 ? 1.8 : 0, p.home.z, p.yaw);
        p.plate = pl;
      }
      return;
    }
    if (p.dummy === 2) {
      p.idle += DT;
      const t = p.idle * 0.9 + p.id * 1.7,
        phase = Math.floor(t) % 4,
        dirn = phase < 2 ? 1 : -1;
      const near = Math.abs(p.m.x - p.home.x) > 2.4 ? -Math.sign(p.m.x - p.home.x) : dirn * (p.id % 2 ? 1 : -1);
      simulateMove(this.world, p.m, (near > 0 ? B.LEFT : B.RIGHT) | (phase === 3 ? B.CROUCH : 0), Math.PI, DT, {
        speed: 0.85,
        frozen: false,
        canSprint: false,
        ads: 0,
        adsSpeed: 1,
      });
    } else simulateMove(this.world, p.m, 0, p.yaw, DT, { speed: 1, frozen: true, canSprint: false, ads: 0, adsSpeed: 1 });
  }

  // ---- Abilities and entities -----------------------------------------------------------------
  private spawnEnt(
    kind: EntKind,
    p: { id: number; team: number },
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    ex: Partial<Ent> = {},
  ): Ent {
    const e: Ent = {
      id: this.nextEnt,
      kind,
      owner: p.id,
      team: p.team,
      x,
      y,
      z,
      vx,
      vy,
      vz,
      yaw: 0,
      t: 0,
      life: 8,
      hp: 1,
      stuck: false,
      n: 0,
      dyn: 0,
      w: 0,
      ammo: 0,
      res: 0,
      ...ex,
    };
    this.nextEnt = (this.nextEnt % 60000) + 1;
    this.ents.push(e);
    return e;
  }
  private killEnt(e: Ent, broken = false) {
    const i = this.ents.indexOf(e);
    if (i >= 0) this.ents.splice(i, 1);
    if (e.dyn) this.world.removeDynamic(e.dyn);
    if (broken) this.emit({ t: 'pop', kind: ENT_KINDS.indexOf(e.kind), x: e.x, y: e.y, z: e.z, team: 9 });
  }
  private clearEnts() {
    for (const e of [...this.ents]) this.killEnt(e);
  }

  private cast(p: Player, ab: Ability) {
    const eye = p.m.y + eyeHeight(p.m.crouch);
    if (ab.id === 'dash') {
      this.sfx(p, SFX.dash);
      return;
    }
    if (ab.id === 'bulkhead') {
      if (!this.raiseWall(p)) {
        p.k.c2++;
      }
      return;
    }
    this.sfx(p, SFX.throw);
    dirFromAngles(p.yaw, clamp(p.pitch + 0.1, -1.5, 1.5), dir);
    const v = ab.id === 'sounding' ? 26 : ab.id === 'shroud' ? 17 : 15.5;
    const h =
      this.world.trace(p.m.x, eye, p.m.z, dir.x * 0.5, dir.y * 0.5, dir.z * 0.5, 0.07, 0.07, 0.07, F_MOVE, tmpHit).t * 0.5;
    const kind: EntKind = ab.id === 'flare' ? 'flare' : ab.id === 'sounding' ? 'dart' : ab.id === 'mimic' ? 'mimic' : 'shroud';
    this.spawnEnt(
      kind,
      p,
      p.m.x + dir.x * h,
      eye + dir.y * h,
      p.m.z + dir.z * h,
      dir.x * v + p.m.vx * 0.3,
      dir.y * v,
      dir.z * v + p.m.vz * 0.3,
      { yaw: p.yaw, life: kind === 'mimic' ? MIMIC_TIME + 1 : 9 },
    );
  }

  private raiseWall(p: Player): boolean {
    const m = p.m,
      c = Math.cos(p.yaw),
      s = Math.sin(p.yaw),
      HX = 2.0,
      H = 2.3;
    for (const d of [2.3, 1.7, 1.2]) {
      const x = m.x - s * d,
        z = m.z - c * d;
      const g = this.world.trace(x, m.y + 1, z, 0, -2.4, 0, 0, 0, 0, F_MOVE, tmpHit);
      if (g.t >= 1 || g.startSolid) continue;
      const y = m.y + 1 - 2.4 * g.t;
      // Fit the wall between whatever is on either side.
      const half = (sg: number) =>
        this.world.trace(x, y + 1.1, z, sg * c * HX, 0, -sg * s * HX, 0.02, 0.4, 0.02, F_ALL, tmpHit).t * HX;
      const r = half(1),
        l = half(-1);
      if (r + l < 0.9) continue;
      const cx = (r - l) / 2,
        def = wallBrush(x + cx * c, y, z - cx * s, p.yaw, (r + l) / 2, H);
      const id = this.world.addDynamic(def);
      const clash = this.players.some(
        (q) =>
          q.alive &&
          this.world.trace(q.m.x, q.m.y + 0.9, q.m.z, 0, 0, 0, 0.33, 0.9, 0.33, F_ALL, tmpHit).startSolid &&
          this.insideDyn(def, q),
      );
      if (clash) {
        this.world.removeDynamic(id);
        continue;
      }
      this.spawnEnt('wall', p, x + cx * c, y, z - cx * s, (r + l) / 2, H, 0, {
        yaw: p.yaw,
        life: WALL_TIME,
        hp: WALL_HP,
        dyn: id,
        stuck: true,
      });
      this.sfx(p, SFX.wall);
      return true;
    }
    return false;
  }
  private insideDyn(def: { planes: number[] }, q: Player): boolean {
    const y = q.m.y + 0.9;
    for (let i = 0; i < def.planes.length; i += 4) {
      const nx = def.planes[i]!,
        ny = def.planes[i + 1]!,
        nz = def.planes[i + 2]!;
      if (
        nx * q.m.x + ny * y + nz * q.m.z - def.planes[i + 3]! - Math.abs(nx) * 0.33 - Math.abs(ny) * 0.9 - Math.abs(nz) * 0.33 >
        0
      )
        return false;
    }
    return true;
  }

  private stepEnts() {
    for (const e of [...this.ents]) {
      e.t += DT;
      if (e.t > e.life) {
        this.killEnt(e, e.kind === 'wall');
        continue;
      }
      const free =
        !e.stuck && (e.kind === 'flare' || e.kind === 'dart' || e.kind === 'mimic' || e.kind === 'shroud' || e.kind === 'drop');
      if (free) this.fly(e);
      if (e.kind === 'flare' && e.n === 0 && e.t > 0.3) {
        e.n = 1;
        this.emit({ t: 'sfx', pid: 0, id: SFX.hiss, x: e.x, y: e.y, z: e.z });
      }
      if (e.kind === 'flare' && e.t >= FLARE_FUSE) {
        this.flash(e);
        this.killEnt(e);
      }
      if (e.kind === 'shroud' && (e.stuck || e.t > 1.7)) {
        const o = { id: e.owner, team: e.team };
        this.killEnt(e);
        const g = this.world.trace(e.x, e.y + 0.1, e.z, 0, -6, 0, 0, 0, 0, F_MOVE, tmpHit).t * 6;
        const s = this.spawnEnt('smoke', o, e.x, e.y + 0.1 - g + 1.3, e.z, SMOKE_R, 0, 0, { life: SMOKE_TIME, stuck: true });
        this.emit({ t: 'pop', kind: 3, x: s.x, y: s.y, z: s.z, team: e.team });
      }
      if (e.kind === 'dart' && e.stuck) {
        e.w += DT;
        if ((e.n === 0 && e.w > 0.75) || (e.n === 1 && e.w > 2.35)) {
          e.n++;
          this.ping(e);
        }
        if (e.w > 2.7) this.killEnt(e);
      }
      if (e.kind === 'mimic' && e.stuck) this.mimic(e);
      if (e.kind === 'wall' && e.t > 0.2) continue;
    }
  }

  private fly(e: Ent) {
    e.vy -= 15 * DT;
    const r = e.kind === 'drop' ? 0.12 : 0.06;
    let left = DT;
    for (let i = 0; i < 3 && left > 0; i++) {
      const h: Hit = this.world.trace(e.x, e.y, e.z, e.vx * left, e.vy * left, e.vz * left, r, r, r, F_MOVE, tmpHit);
      e.x += e.vx * left * h.t;
      e.y += e.vy * left * h.t;
      e.z += e.vz * left * h.t;
      if (h.t >= 1) break;
      left *= 1 - h.t;
      if (e.kind === 'dart') {
        e.stuck = true;
        e.vx = h.nx;
        e.vy = h.ny;
        e.vz = h.nz;
        return;
      }
      const d = e.vx * h.nx + e.vy * h.ny + e.vz * h.nz,
        k = e.kind === 'flare' ? 1.5 : e.kind === 'shroud' ? 1.35 : 1.25;
      e.vx = (e.vx - h.nx * d * k) * 0.72;
      e.vy = (e.vy - h.ny * d * k) * 0.8;
      e.vz = (e.vz - h.nz * d * k) * 0.72;
      if (h.ny > 0.7 && (e.kind === 'shroud' || Math.hypot(e.vx, e.vy, e.vz) < 1.3) && e.kind !== 'flare') {
        e.stuck = true;
        e.vx = e.vy = e.vz = 0;
        return;
      }
    }
    if (e.y < -10) e.t = e.life;
  }

  /** Metres of smoke between two points. */
  smokeBetween(ax: number, ay: number, az: number, bx: number, by: number, bz: number): number {
    let s = 0;
    for (const e of this.ents)
      if (e.kind === 'smoke' && e.t > 0.25) {
        const dx = bx - ax,
          dy = by - ay,
          dz = bz - az,
          L = Math.hypot(dx, dy, dz) || 1,
          ux = dx / L,
          uy = dy / L,
          uz = dz / L;
        const cx = e.x - ax,
          cy = e.y - ay,
          cz = e.z - az,
          t = cx * ux + cy * uy + cz * uz,
          d2 = cx * cx + cy * cy + cz * cz - t * t,
          r2 = SMOKE_R * SMOKE_R;
        if (d2 < r2) {
          const h = Math.sqrt(r2 - d2);
          s += Math.max(0, Math.min(L, t + h) - Math.max(0, t - h));
        }
      }
    return s;
  }
  /** Line of sight between a viewer's eye and a point, including smoke. */
  sees(ax: number, ay: number, az: number, bx: number, by: number, bz: number): boolean {
    return !this.world.blocked(ax, ay, az, bx, by, bz, F_SIGHT) && this.smokeBetween(ax, ay, az, bx, by, bz) < 0.9;
  }

  private flash(e: Ent) {
    this.emit({ t: 'pop', kind: 0, x: e.x, y: e.y, z: e.z, team: e.team });
    for (const p of this.players) {
      if (!p.alive || p.dummy) continue;
      const ey = p.m.y + eyeHeight(p.m.crouch),
        dx = e.x - p.m.x,
        dy = e.y - ey,
        dz = e.z - p.m.z,
        d = Math.hypot(dx, dy, dz);
      if (d > 38 || !this.sees(p.m.x, ey, p.m.z, e.x, e.y, e.z)) continue;
      dirFromAngles(p.yaw, p.pitch, dir);
      const facing = (dir.x * dx + dir.y * dy + dir.z * dz) / (d || 1);
      const s =
        smoothstep(-0.25, 0.62, facing) * (1 - 0.45 * smoothstep(12, 38, d)) * (p.team === e.team && p.id !== e.owner ? 0.6 : 1);
      if (s < 0.08) continue;
      p.blind = Math.max(p.blind, FLARE_MAX * s);
      p.blindMax = p.blind;
      this.emit({ t: 'blind', pid: p.id, dur: p.blind });
    }
  }
  private ping(e: Ent) {
    this.emit({ t: 'sfx', pid: 0, id: SFX.ping, x: e.x, y: e.y, z: e.z });
    this.emit({ t: 'pop', kind: 1, x: e.x, y: e.y, z: e.z, team: e.team });
    for (const p of this.players)
      if (p.alive && p.team !== e.team && Math.hypot(p.m.x - e.x, p.m.y + 0.9 - e.y, p.m.z - e.z) < PING_R) {
        p.reveal = this.time + REVEAL;
        for (const q of this.players)
          if (q.brain?.onHeard && q.alive && q.team === e.team)
            q.brain.onHeard(this, q, { kind: 'util', x: p.m.x, y: p.m.y, z: p.m.z, r: 99, team: p.team, pid: p.id });
      }
  }
  private mimic(e: Ent) {
    e.w += DT;
    if (e.w > MIMIC_TIME) {
      this.killEnt(e, true);
      return;
    }
    const ghost = { id: 200 + (e.id % 50), team: e.team };
    // A loop of running steps with two rifle bursts. Convincing once, suspicious twice.
    const every = (gap: number) => Math.floor(e.w / gap) !== Math.floor((e.w - DT) / gap),
      c = e.w % 4.5;
    if ((c > 2.6 && c < 3.0) || (c > 3.35 && c < 3.6)) {
      if (every(60 / 640)) {
        this.emit({ t: 'shot', pid: ghost.id, w: W.TEMPER, x: e.x, y: e.y + 1.2, z: e.z, p: [] });
        this.noise('shot', ghost, e.x, e.y + 1.2, e.z, 66);
      }
    } else if (c < 2.4 && every(0.35)) {
      const a = e.w * 1.4,
        x = e.x + Math.cos(a) * 1.6,
        z = e.z + Math.sin(a) * 1.6;
      this.emit({ t: 'step', pid: ghost.id, x, y: e.y, z, mat: 1, loud: 0 });
      this.noise('step', ghost, x, e.y, z, 20);
    }
  }
  private tryPickup(p: Player) {
    let best: Ent | null = null,
      bd = 1.7;
    for (const e of this.ents)
      if (e.kind === 'drop' && e.t > 0.3) {
        const d = Math.hypot(e.x - p.m.x, e.y - p.m.y - 0.5, e.z - p.m.z);
        if (d < bd) {
          bd = d;
          best = e;
        }
      }
    if (!best) return;
    const w = WEAPONS[best.w]!,
      had = w.slot === 1 ? p.c.prim : p.c.side,
      a = w.slot === 1 ? p.c.a1 : p.c.a2,
      r = w.slot === 1 ? p.c.r1 : p.c.r2;
    giveWeapon(p.c, best.w);
    if (w.slot === 1) {
      p.c.a1 = best.ammo;
      p.c.r1 = best.res;
    } else {
      p.c.a2 = best.ammo;
      p.c.r2 = best.res;
    }
    this.killEnt(best);
    if (had && had !== W.RIVET)
      this.spawnEnt('drop', p, p.m.x, p.m.y + 1, p.m.z, -Math.sin(p.yaw) * 2, 1.5, -Math.cos(p.yaw) * 2, {
        w: had,
        ammo: a,
        res: r,
        life: 1e9,
        yaw: p.yaw,
      });
    this.sfx(p, SFX.pickup);
  }
}
