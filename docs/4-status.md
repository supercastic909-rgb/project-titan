# 4. Status: what is real, what is not

Four groups, as the brief asks. "Tested" means an automatic test or a measuring tool in this repository checks it, and it passed on
the version you received. Nothing in the first group is a claim about fun, balance between people or frame rate on your computer.

## Implemented and tested

| Area | What works | Evidence |
|---|---|---|
| Movement | Run, sprint, jump, crouch, slide, steps, ramps; quick stops; no bunny-hopping | `movement.test.ts`, including 400,000 random moves without a single escape or stuck player |
| Gunplay | Seven firearms and a blade; fixed recoil patterns; spread by stance; aiming; reloading with cancel points; damage by distance and body part; bullets through thin material; plates | `sim.test.ts` |
| Hit registration | 14 hit volumes on the drawn skeleton, legs included | `hitbox.test.ts`; `tools/hitfit.ts` compares them with the drawn picture |
| Abilities | Kickstart, Flare, Sounding, Mimic, Shroud, Bulkhead | Unit tests and a browser case |
| Modes | Ignition with economy, sides and Shift; team deathmatch; practice range; private matches with codes | Unit tests and browser cases through to the result screen |
| Map | Cradle, with navigation for bots | `map.test.ts`; 126 hours of simulated climbing found no way out |
| Bots | Four levels, perception by sight and sound only, team roles, planting, defusing, abilities, callouts | `bots.test.ts`: complete matches |
| Online play | Authoritative server, prediction, lag compensation, hidden enemies withheld, quick play, lobbies, reconnecting, limits | Simulated bad networks; ten clients on real sockets; two real browsers; 80 simulated players |
| Hosting | Docker image, HTTPS through a proxy, health check, metrics | The image was built and two browsers played a match through Caddy with HTTPS in front of it |
| Graphics options | Four presets and 16 separate options; automatic render scale | Browser cases compare pictures pixel by pixel: the ten options that affect a still picture each change it |
| Interface | Menus, HUD, shop, scoreboard, results, profile, crosshair editor, key rebinding, hints | Every control on every settings tab is operated by a test; no overlap or overflow from 360 to 2,560 pixels wide; the shop fits small windows; fullscreen survives a pause |
| Sound | 173 sounds, positions, walls, echo, volume groups | Mix measured with ten guns firing: no clipping; every slider silences its group |
| Faults | No WebGL, no storage, no workers, missing files, damaged saves, lost graphics device, server restart | One browser case each |
| Progression | XP, levels, mastery, achievements, daily challenges, finishes, kept in the browser | Browser case |

## Implemented but not fully tested

| What | Why it is open | How to close it |
|---|---|---|
| Frame rate and input latency on real hardware | No graphics card here | Settings, Video, **Test this computer**, on three or more machines |
| How it sounds | No loudspeakers; sounds were checked by measurement only | An hour with a sound designer and good headphones |
| How it feels in the hand | Nobody has played it with a mouse yet | Your first session |
| Play over the internet with people | Simulated networks and local sockets only | A hosted server and ten friends |
| Balance between people | Bots only. Attackers win 40 to 44% of rounds between Regular bots and 54 to 68% between Veterans | Statistics from real matches |
| Whether Shift is fun | Bots have no opinion | Ask players after three matches |
| Firefox and Safari; Windows and macOS | Only Chromium on Linux was available | One smoke test each |
| Servers running for days | Longest run here: 12 minutes with 40 players | A week on a test server while watching `/metrics` |

## Planned but not implemented

| What | Note |
|---|---|
| Accounts and server-side progression | Needed before ranked, bans or a shop mean anything |
| Skill-based matchmaking and ranked | Pointless below a few hundred simultaneous players. Quick play fills matches in order today |
| Voice chat | Settings say so openly. Callouts exist. Needs a relay server, moderation and privacy work |
| Text chat, mute, report, kicking idle players | Required before strangers play together |
| Handing weapons to teammates | The input exists, the rule does not |
| More maps, a second look for each agent, finishes visible to others | After players return for the first map |
| UDP-style transport (WebTransport) | The biggest gain for people on poor connections |
| Several server processes behind one address; finishing matches before a restart | See [6-deployment.md](6-deployment.md) |
| Controller, touch, other languages, replays, spectators from outside | |

## Blocked by technical limitations

| What | Why | Realistic alternative |
|---|---|---|
| Kernel-level anti-cheat | A web page cannot inspect the computer | Server rules, statistics, later a native client |
| A true V-Sync switch and exclusive fullscreen | Browsers do not offer them | The low-latency canvas option; a desktop wrapper later |
| Blocking Ctrl+W and similar shortcuts in a window | Reserved by the browser | In fullscreen, Chrome and Edge hand most of them to the game. C crouches as well as Ctrl |
| Online play from the published link | That page may not open network connections | Host the server; it serves the same game with online play |
| Unreal, Unity or Godot in this environment | Not installed, downloads refused | Move later, on your own computers |

## Known problems

1. Worn equipment such as backpacks and air tanks cannot be hit. Averaged over 63 views, 7% of the drawn body is not covered by a
   hit volume and 10% of the hit volume is empty air. Heads: 11% and 6%, mostly helmet edges.
2. When somebody turns on the spot, the drawn hips follow a moment later than the hit volumes. Legs can be up to about 0.1 m off.
3. Trousers stretch slightly between the legs when strafing.
4. On a very poor connection (220 ms, 2% loss) only a quarter to a third of the shots at a strafing target count. Compensation stops at
   203 ms on purpose, so that the people being shot at do not pay for it.
5. A lost packet delays the following ones, because WebSocket uses TCP.
6. Progress lives in the browser. Anyone can edit it, and clearing site data removes it.
7. Bots repeat themselves after some hours of play.
8. The graphics preset on first start is guessed from the name of the graphics card and can be wrong. The built-in test corrects it.
