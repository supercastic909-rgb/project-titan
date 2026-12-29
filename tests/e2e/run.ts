// Browser tests: a real Chromium plays the real build.   node tests/e2e/run.ts [part of a name …] [--jobs=2] [--no-build]
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { cpus } from 'node:os';
import { CASES, files, type Ctx } from './cases.ts';
import { open, type Tab } from './lib.ts';
const args = process.argv.slice(2),
  want = args.filter((a) => !a.startsWith('--')),
  jobs = +(args.find((a) => a.startsWith('--jobs='))?.slice(7) ?? Math.max(1, Math.min(3, cpus().length - 1)));
if (!args.includes('--no-build'))
  for (const a of [[], ['--dev']]) execFileSync(process.execPath, ['tools/build.ts', ...a], { stdio: 'inherit' });
const shots = 'build/e2e';
mkdirSync(shots, { recursive: true });
const site = await files('dist-dev/client'),
  list = CASES.filter((c) => !want.length || want.some((w) => c[0].includes(w))),
  left = [...list],
  bad: string[] = [],
  t0 = Date.now();
if (!list.length) {
  console.error('No such case. There are: ' + CASES.map((c) => c[0]).join(', '));
  process.exit(1);
}
const worker = async () => {
  for (let c = left.shift(); c; c = left.shift()) {
    const [name, about, run] = c,
      tabs: Tab[] = [],
      t = Date.now(),
      x: Ctx = {
        site: site.url,
        shots,
        tab: async (o, url) => {
          const T = await open(url ?? site.url, o);
          tabs.push(T);
          return T;
        },
      };
    let why = '';
    try {
      await Promise.race([
        run(x),
        new Promise((_, no) => setTimeout(() => no(new Error('took longer than 5 minutes')), 300000).unref()),
      ]);
      const e = tabs.flatMap((T) => T.errs);
      if (e.length) throw new Error('console errors: ' + e.slice(0, 3).join(' | '));
    } catch (e) {
      why = String((e as Error).message).slice(0, 700);
      await tabs
        .at(-1)
        ?.shot(`${shots}/FAIL ${name}.png`)
        .catch(() => {});
      const er = tabs.flatMap((T) => T.errs);
      if (er.length && !why.includes('console errors')) why += `\n    console: ${er.slice(0, 2).join(' | ')}`;
    }
    for (const T of tabs) await T.close().catch(() => {});
    if (why) bad.push(name);
    console.log(
      `${why ? 'FAIL' : 'ok  '} ${name.padEnd(17)} ${((Date.now() - t) / 1000).toFixed(0).padStart(3)} s  ${why || about}`,
    );
  }
};
await Promise.all(Array.from({ length: Math.min(jobs, list.length) }, worker));
site.close();
console.log(
  `${list.length - bad.length} of ${list.length} passed in ${((Date.now() - t0) / 1000).toFixed(0)} s.${bad.length ? ` Failed: ${bad.join(', ')}. Pictures are in ${shots}/.` : ''}`,
);
process.exit(bad.length ? 1 : 0);
