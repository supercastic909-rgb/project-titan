// Offline play: the dedicated server's Lobby, running in this browser. Same rules, same fog of war, no network.
import { Lobby } from '../../shared/net/room.ts';
import { TICK_RATE } from '../../shared/movement.ts';
const post = (d: Uint8Array | string) => {
  if (typeof d === 'string') postMessage(d);
  else postMessage(d.buffer, { transfer: [d.buffer as ArrayBuffer] });
};
const step = 1000 / TICK_RATE;
let next = performance.now();
const lobby = new Lobby({ snapEvery: 1, maxRooms: 2, now: () => performance.now(), rand: Math.random }),
  peer = lobby.connect(post, () => {});
let held = false; // single player can really pause
onmessage = (e: MessageEvent) => {
  if (e.data === 'pause' || e.data === 'resume') {
    held = e.data === 'pause';
    next = performance.now();
    return;
  }
  if (typeof e.data === 'string') lobby.text(peer, e.data);
  else lobby.binary(peer, e.data as Uint8Array);
};
setInterval(() => {
  if (held) return;
  const n = performance.now();
  if (n - next > 200) next = n;
  for (let k = 0; n >= next && k < 4; k++) {
    lobby.tick();
    next += step;
  }
}, 4);
(globalThis as unknown as { lobby: Lobby }).lobby = lobby;
postMessage('ready');
