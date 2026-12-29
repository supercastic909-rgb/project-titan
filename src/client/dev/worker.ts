// Test builds only: the offline worker plus a hook that lets automated tests set up a situation (teleport, plant, end a round).
import '../net/worker.ts';
import type { Lobby } from '../../shared/net/room.ts';
const g = globalThis as unknown as { lobby: Lobby; onmessage: (e: MessageEvent) => void },
  inner = g.onmessage;
g.onmessage = (e) => {
  if (typeof e.data !== 'string' || !e.data.startsWith('dev:')) {
    inner(e);
    return;
  }
  const room = [...g.lobby.rooms.values()][0],
    M = room?.host?.match,
    P = M?.players.find((p) => !p.brain && !p.dummy);
  let out: unknown;
  try {
    out = (new Function('room', 'M', 'P', e.data.slice(4)) as (...a: unknown[]) => unknown)(room, M, P);
  } catch (err) {
    out = `ERROR ${(err as Error).message}`;
  }
  postMessage(JSON.stringify({ t: 'note', text: 'dev ' + JSON.stringify(out ?? null) }));
};
