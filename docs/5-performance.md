# 5. Performance report

## Read this first

**No frame rate in this project has been verified on a graphics card.** The machine it was built on has none. Everything below that
does not depend on a graphics card was measured. Everything that does is a target, and the game contains a test that turns the
target into a fact on your own computer in about 16 seconds.

Test machine: Intel Xeon at 2.10 GHz, 4 cores, 15 GB, Linux, Chromium, Node 22.24.

## Measured: what one frame costs

`npm run report:perf`. Nine people close to the camera on a flight through the map, which is heavier than a normal moment of play.

| Preset | Processor time per frame: typical / slowest 5% | Draw calls | Triangles | Graphics memory at 1080p, at least | Page memory |
|---|---|---|---|---|---|
| Low | 1.0 / 1.5 ms | 63 to 75 | 212,000 to 218,000 | 50 MB | 57 MB |
| Medium | 1.2 / 2.1 ms | 76 to 88 | 352,000 to 357,000 | 173 MB | 57 MB |
| High | 1.4 / 3.3 ms | 89 to 101 | 353,000 to 359,000 | 456 MB | 57 MB |
| Ultra | 1.4 / 2.4 ms | 89 to 101 | 353,000 to 359,000 | 506 MB | 57 MB |

How to read it: one frame lasts 16.7 ms at 60 frames per second and 4.2 ms at 240. The game's own code leaves room for both on this
processor. The browser and the graphics driver add their share, which this does not include. Whether the **graphics card** keeps up
is the open question.

A real team deathmatch with ten players, on Medium: 1.7 ms of processor time per frame, 3.2 ms in the slowest 5%, 43 draw calls and
139,000 triangles, at most 65 and 228,000. The bots run in a separate worker and are not part of this time. Differences of a few
tenths of a millisecond between runs are normal.

**Memory over time:** page memory went from 56 MB in the menu to 60 MB after nine matches. The number of graphics
objects settled after six matches and did not grow further.

## Measured: loading

| | Sent | Menu after |
|---|---|---|
| First visit, from the game's own server | 9.7 MB (compressed from 17 MB) | About 2 s, plus the download: 0.8 s at 100 Mbit/s, 8 s at 10 Mbit/s |
| Later visits | 0.02 MB | 1.7 s |
| Menu to match, offline | nothing | 1.2 to 1.3 s |

## Measured: network and server

| | Result |
|---|---|
| Per player | 12.7 KB/s down, 1.6 KB/s up |
| Eight full matches, 80 connections | 34 to 39% of one core: 4.2 to 4.9% per match |
| Average time for one tick of all eight matches | 4.2 to 4.7 ms of the 15.6 ms available; worst recent 20 ms; no tick dropped |
| Server memory | 32 to 36 MB in use |
| Twelve minutes without a break: 4 matches, 40 connections, matches ending and starting again | 5.0% of a core per match, 29 MB in use at the end, no tick dropped |

| Simulated connection | Corrections in 40 s | Hits on a strafing target, aiming at the picture | How far in the past others are shown |
|---|---|---|---|
| Good: 30 ms, no loss | 0 | 36 of 36 | 43 ms |
| Typical: 60 ms, 0.2% loss | 0 | 36 of 36 | 50 ms |
| Poor: 110 ms, 0.5% loss | 0 | 36 of 36 | 55 ms |
| Awful: 220 ms, 2% loss | 0 | 9 of 36 | 203 ms |

These ping times are simulated round trips with random variation on top.

## Not measured: frame rate targets

| Hardware | Preset to start with | Target | Verified |
|---|---|---|---|
| Very low end: Intel HD 620 class, 8 GB | Low, 720p | 60 | **No** |
| Entry level: Iris Xe, Vega 8, GTX 1050 class | Medium, 1080p | 60 or more | **No** |
| Middle: GTX 1660 to RTX 3060 class | High, 1080p | 100 to 144 | **No** |
| High end: RTX 4070 class and up | Ultra, 1440p | 144 to 240 | **No** |

The named cards are my judgment of where each preset should fit, not results. Browsers normally draw at the refresh rate of the
screen, so more than 60 needs a screen that shows more than 60.

## Turn a target into a fact

1. Open the game on the computer. Close other tabs. Plug in the charger on a laptop.
2. Settings, Video: choose the preset and fullscreen, set the frame-rate limit to Display.
3. Press **Test this computer**. It reports the average, the slowest 1% and the size drawn, and suggests a preset.
4. Write down: computer, graphics card, browser, screen refresh rate, preset, average, slowest 1%.
5. Play one team deathmatch with bots and look for hitches. The test does not replace this.

**Pass:** the slowest 1% stays above 60 on the chosen preset. An average of 60 with visible hitches is a fail.

Developers with a graphics card can run `HEADED=1 npm run report:perf` for all four presets at once.

## What keeps it fast

| Technique | Here |
|---|---|
| Light baked offline by path tracing | No cost for bounced light at run time |
| World surfaces share texture arrays | A whole view in a few dozen draw calls |
| Three levels of detail for people and weapons, by distance | Yes |
| Leaving out what is outside the view | Yes, per part of the map |
| Instancing | Particles, tracers and marks |
| Automatic render scale | On by default. Drops resolution in small steps when frames run late, returns when they do not |
| Asynchronous loading | All files load in parallel before the menu appears |

**Not done:** texture streaming, because everything fits in memory; leaving out what is hidden behind walls when drawing, because the
map is small enough. A larger map would need both.

## If it is too slow

In this order: preset Low, render scale to 70%, resolution to 720p, ambient occlusion off, shadows Low. If the test then still says
under 60, the computer is below the minimum. Check first that the browser uses the graphics card at all: the settings page shows
its name, and "SwiftShader" or "Basic Render" means it does not.
