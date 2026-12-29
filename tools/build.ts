// Bundles the client, the offline worker and the server.
//   node tools/build.ts            production build in dist/ (this is what you deploy)
//   node tools/build.ts --dev      readable build in dist-dev/, with the map viewer and the test hooks
//   node tools/build.ts --watch    the same as --dev, rebuilt on every change, served on http://localhost:8080
import { build, context, type BuildOptions } from 'esbuild';
import { spawn } from 'node:child_process';
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
const watch = process.argv.includes('--watch'),
  dev = watch || process.argv.includes('--dev'),
  root = dev ? 'dist-dev' : 'dist',
  out = `${root}/client`;
rmSync(root, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
cpSync('public', out, { recursive: true });
const web: BuildOptions = {
  bundle: true,
  format: 'esm',
  target: 'es2022',
  minify: !dev,
  sourcemap: dev,
  legalComments: 'none',
  logLevel: 'warning',
  define: { 'process.env.NODE_ENV': '"production"' },
};
const jobs: BuildOptions[] = [
  { ...web, entryPoints: { app: 'src/client/main.ts', worker: 'src/client/net/worker.ts' }, outdir: out },
  ...(dev
    ? [{ ...web, entryPoints: { view: 'src/client/dev/view.ts', 'worker-dev': 'src/client/dev/worker.ts' }, outdir: out }]
    : []),
  {
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node22',
    entryPoints: { server: 'src/server/index.ts' },
    outdir: root,
    banner: { js: "import{createRequire}from'node:module';const require=createRequire(import.meta.url);" },
    logLevel: 'warning',
  },
];
// The licenses of three.js, ws and the fonts ask to travel with every copy.
const notice = (name: string, file: string) => `${name}\n${'='.repeat(name.length)}\n${readFileSync(file, 'utf8').trim()}\n`;
writeFileSync(
  `${out}/licenses.txt`,
  [
    notice('three.js (drawing)', 'node_modules/three/LICENSE'),
    notice('ws (network, server only)', 'node_modules/ws/LICENSE'),
    notice('Barlow (font)', 'public/assets/fonts/OFL-Barlow.txt'),
    notice('Big Shoulders (font)', 'public/assets/fonts/OFL-BigShoulders.txt'),
    'The lettering painted on the walls was drawn with Inter, copyright 2016-2023 The Inter Project Authors,\nhttps://github.com/rsms/inter, SIL Open Font License 1.1.\n',
  ].join('\n\n'),
);
if (dev)
  writeFileSync(
    `${out}/view.html`,
    '<!DOCTYPE html><title>Map viewer</title><style>html,body{margin:0;height:100%;background:#000}canvas{width:100%;height:100%;display:block}</style><canvas></canvas><script type="module" src="view.js"></script>',
  );
if (watch) {
  for (const j of jobs) {
    const c = await context(j);
    await c.rebuild();
    await c.watch();
  }
  spawn(process.execPath, ['--watch', `${root}/server.js`], { stdio: 'inherit' });
  console.log('Watching for changes. Reload the page after a rebuild. Restart this command after changing files in public/.');
} else {
  await Promise.all(jobs.map((j) => build(j)));
  const size = (d: string): number =>
    readdirSync(d, { withFileTypes: true }).reduce(
      (s, e) => s + (e.isDirectory() ? size(`${d}/${e.name}`) : statSync(`${d}/${e.name}`).size),
      0,
    );
  console.log(`${out} ${(size(out) / 1e6).toFixed(1)} MB`);
}
