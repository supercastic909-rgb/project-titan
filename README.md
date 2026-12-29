# Project Titan (working title)

A tactical first-person shooter that runs in the browser: five against five, one life per round, learnable recoil, abilities, and a
drydock around a dismantled Titan. The team that lost the last round decides which door is welded shut in the next one.

This is a **playable milestone, not a finished game**. What is tested, what is not and what is missing: [docs/4-status.md](docs/4-status.md).

## Start

You need [Node.js](https://nodejs.org) 22.18 or newer.

```bash
npm ci
```

```bash
npm run build
```

```bash
npm start
```

Open <http://localhost:8080>. That is the full game **with online play**: people in the same network can join at your computer's
address, for example `http://192.168.1.20:8080`. For friends elsewhere see [docs/6-deployment.md](docs/6-deployment.md).

**Without a server:** put the folder `dist/client` on any web host. Everything works except playing with other people.

## Controls

All keys can be changed under Settings, Controls. Every action takes two keys.

| Action | Key | Action | Key |
|---|---|---|---|
| Move | W A S D or arrows | First ability | Q or 4 |
| Sprint | Left Shift | Second ability | F |
| Jump | Space | Plant, defuse, interact | E |
| Crouch, slide while sprinting | C or Left Ctrl | Buy menu | B |
| Fire | Left mouse button | Scoreboard | Tab |
| Aim | Right mouse button | Callouts | Z |
| Reload | R | Ready | G |
| Primary, sidearm, blade | 1, 2, 3 | Inspect weapon | Y |
| Last weapon | X | Menu | Esc |
| Next, previous weapon | Mouse wheel | | |

Mouse sensitivity 1.0 turns the view by 0.07° per count.

**Play in fullscreen** (the button at the top of the menu, or in the pause menu). In Chrome and Edge it keeps Ctrl+W and similar shortcuts from
closing the page.

**Three habits that win fights:** stop before you shoot, fire short bursts, and pull down as the recoil climbs. The Proving hall has a wall
to learn the patterns on.

## Graphics

Start with **Settings, Video, Test this computer**. It takes about 16 seconds and suggests a preset.

| Setting | Low | Medium | High | Ultra |
|---|---|---|---|---|
| Render scale | 80% | 100% | 100% | 100% |
| Textures | Low | Medium | High | High |
| Texture filtering | Off | 4× | 8× | 16× |
| Surfaces | Flat | Bumps | Bumps and reflections | Bumps and reflections |
| Shadows | Low | Medium | High | High |
| Ambient occlusion | Off | Off | On | High |
| Edge smoothing | Off | FXAA | MSAA 2× | MSAA 4× |
| Effects | Low | Medium | High | High |
| View distance | Arena | Near skyline | Full skyline | Full skyline |
| Finishing | Off | Color | Color and glow | Color and glow |

Independent of the preset: resolution, automatic render scale ("Protect the frame rate"), frame-rate limit, low-latency canvas, field of
view, fullscreen. Browsers have no V-Sync switch; the low-latency canvas is the closest thing.

Too slow? Lower render scale, then resolution, then ambient occlusion and shadows. No setting gives an advantage: smoke hides the same
amount on every preset.

## Hardware

| | Minimum to try | Aim for |
|---|---|---|
| Processor | Two cores from about 2016 | Four cores |
| Graphics | WebGL 2, for example Intel HD 620 | GTX 1660 class |
| Memory | 8 GB | 16 GB |
| Browser | Current Chrome or Edge | The same. Firefox and Safari have not been tested |
| Input | Mouse and keyboard | |

**These are estimates.** No graphics card was available during development, so no frame rate has been verified.
[docs/5-performance.md](docs/5-performance.md) shows what was measured and how to check a computer.

## For developers

| Command | Does |
|---|---|
| `npm run dev` | Readable build on port 8080, rebuilt on every change |
| `npm run check` | Types and all rule, movement, bot and network tests, about 20 seconds |
| `npm run test:e2e` | The browser tests, about three and a half minutes. Needs Playwright: `npm install --no-save playwright && npx playwright install chromium` |
| `npm run report:perf` | Cost of a frame for each preset, loading times |
| `npm run report:load` | How many matches a server core carries |
| `npm run report:map` | Travel times and sightlines |
| `npm run report:balance` | Bot matches: win rates by side and by weapon |
| `npm run assets` | Rebuilds every model, texture, sound and light map from code, about 6 minutes. Needs Python with NumPy, SciPy and Pillow, g++, ffmpeg, Playwright and the font Inter (Debian and Ubuntu: `fonts-inter`) |
| `npm run format` | Formats the code |

| Folder | Holds |
|---|---|
| `src/shared` | The game itself, used by server, client and bots |
| `src/server` | The dedicated server |
| `src/client` | Drawing, sound, interface, input, prediction |
| `public` | Page, styles and generated assets |
| `tools`, `native` | Asset generators, light baker, measuring tools |
| `tests` | Automatic tests |

Start reading at [docs/2-architecture.md](docs/2-architecture.md). Its last section says how to add a weapon, an ability, a map or a mode.

## Documents

| What you asked for | Where |
|---|---|
| Working game, source code | This folder |
| Project structure | [docs/2-architecture.md](docs/2-architecture.md) |
| Installation, build and launch | Start, above |
| Controls guide, graphics guide, minimum hardware | Above |
| Performance test report | [docs/5-performance.md](docs/5-performance.md) |
| Known bugs and limitations | [docs/4-status.md](docs/4-status.md) |
| Multiplayer deployment | [docs/6-deployment.md](docs/6-deployment.md) |
| Publishing readiness, next phase | [docs/9-release-readiness.md](docs/9-release-readiness.md) |
| Audit and engine decision | [docs/1-audit.md](docs/1-audit.md) |
| Game design: weapons, agents, map, rules | [docs/3-game-design.md](docs/3-game-design.md) |
| Fair play, security, privacy | [docs/7-security-and-privacy.md](docs/7-security-and-privacy.md) |
| Business plan | [docs/8-commercial-plan.md](docs/8-commercial-plan.md) |

## License

Not chosen yet, so all rights stay with the owner of this repository. Parts by others are listed in [THIRD-PARTY.md](THIRD-PARTY.md).
