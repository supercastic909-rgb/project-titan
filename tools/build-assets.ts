// Rebuilds every picture, model, light map and sound from source. Nothing is downloaded: it is all computed here.
//   node tools/build-assets.ts                 everything, about 6 minutes on four cores
//   node tools/build-assets.ts sounds icons    only these steps
// Needs python3 with numpy, scipy and Pillow, a C++20 compiler (g++), ffmpeg, and Playwright for the portraits.
// The results are part of the repository, so you only need this after changing something under tools/assets, native,
// or src/shared/map.
import { execFileSync, spawn } from 'node:child_process';
interface Step {
  name: string;
  about: string;
  run: [string, string[]][];
  after?: string[];
}
const py = (f: string, ...a: string[]): [string, string[]] => ['python3', [`tools/assets/${f}.py`, ...a]],
  js = (f: string, ...a: string[]): [string, string[]] => [process.execPath, [`tools/${f}`, ...a]];
const STEPS: Step[] = [
  { name: 'textures', about: 'surface materials (color, relief, roughness)', run: [py('textures')] },
  { name: 'decals', about: 'stencil lettering and wear', run: [py('decals')] },
  {
    name: 'models',
    about: 'weapons, characters, props, with baked shading and simpler versions for distance',
    run: [js('assets/models.ts')],
  },
  { name: 'icons', about: 'weapon and ability icons, drawn from the models', run: [py('icons')], after: ['models'] },
  { name: 'minimap', about: 'map pictures, drawn from the collision geometry', run: [js('assets/minimap.ts')] },
  { name: 'sounds', about: 'all sounds, synthesised', run: [py('sounds')] },
  {
    name: 'world',
    about: 'map geometry and path-traced light (the slow one)',
    run: [js('assets/world.ts', 'all')],
    after: ['textures', 'decals', 'models'],
  },
  {
    name: 'portraits',
    about: 'agent portraits and the page icon',
    run: [js('build.ts', '--dev'), js('assets/portraits.cjs')],
    after: ['textures', 'models', 'world'],
  },
];
const want = process.argv.slice(2),
  bad = want.filter((w) => !STEPS.some((s) => s.name === w));
if (bad.length) {
  console.error(`Unknown step: ${bad.join(', ')}. Steps: ${STEPS.map((s) => s.name).join(', ')}`);
  process.exit(1);
}
const todo = STEPS.filter((s) => !want.length || want.includes(s.name));
for (const [tool, args, why] of [
  ['python3', ['-c', 'import numpy, scipy, PIL'], 'python3 with numpy, scipy and Pillow (pip install numpy scipy pillow)'],
  ['g++', ['--version'], 'a C++20 compiler (g++)'],
  ['ffmpeg', ['-version'], 'ffmpeg'],
] as const)
  try {
    execFileSync(tool, [...args], { stdio: 'ignore' });
  } catch {
    console.error(`Missing: ${why}`);
    process.exit(1);
  }
const start = (c: [string, string[]]) =>
  new Promise<void>((ok, no) => {
    let out = '';
    const p = spawn(c[0], c[1]);
    p.stdout.on('data', (d) => {
      out += d;
    });
    p.stderr.on('data', (d) => {
      out += d;
    });
    p.on('error', no);
    p.on('exit', (code) => (code ? no(new Error(`${c[1].join(' ')} failed:\n${out.slice(-1500)}`)) : ok()));
  });
// One step at a time: each of them already uses every core.
for (const s of todo) {
  const t = Date.now();
  process.stdout.write(`${s.name.padEnd(10)} ${s.about} … `);
  try {
    for (const c of s.run) await start(c);
  } catch (e) {
    console.error(`\n${(e as Error).message}`);
    process.exit(1);
  }
  console.log(`${((Date.now() - t) / 1000).toFixed(0)} s`);
}
console.log('Done. Run "npm run build" to put the results into the game.');
