# 2. Technical architecture

## The one idea

There is **one simulation**. The dedicated server, the client's prediction, the offline game and the bots all run the same code
in `src/shared`. A weapon behaves the same everywhere because there is only one of it.

```
  Browser                                          Server (Node.js)
 ┌──────────────────────────────────┐             ┌──────────────────────────────────┐
 │ input → Session (prediction) ────┼── inputs ──▶│ Room → MatchHost → Match (64 Hz) │
 │   ▲         │ same stepCore()    │             │   bots, rules, hits, money       │
 │   │         ▼                    │◀─ snapshot ─┤ per player: only what they may   │
 │ HUD ◀── Game ──▶ renderer, audio │   (32 Hz)   │ see (line of sight, sound)       │
 └──────────────────────────────────┘             └──────────────────────────────────┘
        Offline: the same Room and MatchHost run in a Web Worker instead of on the server.
```

Nothing in `src/shared` knows about browsers, sockets or graphics. That is why the tests can play whole matches in seconds.

## Folders

| Folder | What it holds |
|---|---|
| `src/shared` | The game itself: movement, collision, combat, weapons, agents, bots, navigation, rules, map |
| `src/shared/net` | Wire format, the authoritative host, rooms, lobbies, quick play, reconnecting |
| `src/server` | HTTP files, WebSocket transport, limits, health and metrics |
| `src/client/net` | Prediction, correction, interpolation; the link to a server or to the offline worker |
| `src/client/render` | World, people, first-person weapons, effects, post-processing, quality presets |
| `src/client/audio` | Mixer: positions, muffling behind walls, room echo, volume groups |
| `src/client/ui`, `src/client/app` | HUD, menus, shop, settings, input, local progression, frame pacing |
| `tools` | Asset generators, map analysis, balance runs, exploit hunter, load test, hit-shape measurement |
| `native` | The path-traced light baker (C++) |
| `tests` | Rules, movement, bots, networking, real sockets, and a browser suite in `tests/e2e` |

## A server tick (every 15.6 ms)

1. Take at most the commands each player may have. Saving up commands gives no speed.
2. For each player: view, abilities, movement, weapon. Shots are traced against where the shooter **saw** the others.
3. Bots decide through the same command interface as people.
4. Projectiles, smoke, walls, the Igniter, round rules, money.
5. Every second tick, one snapshot per player with only what that player may know.

## Networking

| Subject | Design |
|---|---|
| Transport | WebSocket. Binary frames for input and snapshots, JSON for lobby and shop messages |
| Tick and snapshots | 64 Hz simulation, 32 Hz snapshots |
| Own movement | Predicted with the shared code, compared with each snapshot, replayed when different |
| Others | Shown slightly in the past and interpolated; the delay adapts to the connection |
| Hits | The server rewinds targets to the moment the shooter saw, at most 13 ticks (203 ms). Beyond that the shooter has to lead |
| Bodies | 14 capsules on the joints the renderer draws. The leg phase is part of the network state, so running legs are where you see them |
| Hidden information | Enemies you cannot see are not in your packets, except inaccurate sound positions you could hear |
| Leaving | The seat is held for two minutes, a bot plays it, and the same player gets it back |

WebSocket runs over TCP, so one lost packet delays the ones behind it. The game was tuned and tested for that, but UDP-style
transport (WebTransport) is the right next step for poor connections. It is planned, not built.

## Drawing

Forward rendering with one shader family. Light is path traced offline into light maps, so the scene has soft bounced light at
almost no cost per frame. On top come one sun shadow map for people, ambient occlusion, smoke computed per pixel, edge
smoothing, color grading and a restrained glow. World surfaces share texture arrays, which keeps a view at a few dozen draw
calls. Four presets change every one of these; [5-performance.md](5-performance.md) lists them.

## Sound

173 synthesized clips. A gunshot is a mechanical layer and a body plus an indoor or outdoor tail chosen by measuring the space
around the listener with rays. Positions use the browser's head-related filter. Walls muffle by real map geometry. A compressor
and a soft ceiling keep the mix from clipping.

## Assets

`npm run assets` rebuilds every texture, model, icon, sound and light map from code in `tools/assets` and `native`. Nothing is
downloaded. The results are stored in `public/assets`, so a normal build does not need Python or a C++ compiler.

## How to extend it

| To add | Do this |
|---|---|
| A weapon | One entry in `src/shared/weapons.ts` (data only), a model in `tools/assets/models/guns.ts`, a sound recipe in `tools/assets/sounds.py`, then `npm run assets` |
| An ability | An entry in `src/shared/agents.ts`, its effect in `src/shared/sim.ts`, its look in `src/client/render/gadgets.ts` |
| A map | A file next to `src/shared/map/cradle.ts`, registered in `load.ts`. `npm run report:map` prints timings and sightlines; `node tools/explore-map.ts 60 <map>` looks for places players should not reach |
| A mode | Rules in `src/shared/sim.ts`, an entry in the play menu |

Tuning numbers sit in data (`WEAPONS`, `AGENTS`, `RULES`, `MOVE`, `SKILLS`). After changing one, run `npm run check`.
