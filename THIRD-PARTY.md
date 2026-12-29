# Third-party components

Everything else in this repository (code, map, models, textures, sounds, icons, interface) was made for this project. No asset
packs, no recordings, no material from other games.

## In the game

| Component | Use | License |
|---|---|---|
| [three.js](https://threejs.org) 0.188.0 | Drawing | MIT |
| [ws](https://github.com/websockets/ws) 8.23.4 | Network, server only | MIT |
| Barlow | Text | SIL Open Font License 1.1, `public/assets/fonts/OFL-Barlow.txt` |
| Big Shoulders | Headings and stencil | SIL Open Font License 1.1, `public/assets/fonts/OFL-BigShoulders.txt` |
| [Inter](https://github.com/rsms/inter) | Lettering painted on walls, as pictures | SIL Open Font License 1.1 |

The build writes the full license texts to `licenses.txt`. Players can read them under Settings, Game, Open-source licenses.

## Only for building and testing

| Component | License |
|---|---|
| esbuild 0.28.2, meshoptimizer 1.3.0, Prettier 3.10.3, type definitions | MIT |
| TypeScript 7.1.2, Playwright | Apache 2.0 |
| NumPy, SciPy (asset pipeline) | BSD 3-Clause |
| Pillow (asset pipeline) | MIT-CMU |
| FFmpeg, g++ (asset pipeline, called as programs) | LGPL/GPL, GPL |
