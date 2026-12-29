// Agent portraits, shot from the real models on black and on white; the difference gives a clean cut-out. Needs `node tools/build.ts --dev` first.
const { chromium } = require('playwright'),
  http = require('http'),
  fs = require('fs'),
  path = require('path'),
  { execFileSync } = require('child_process');
(async () => {
  const root = path.join(__dirname, '../../dist-dev/client'),
    T = {
      '.html': 'text/html',
      '.js': 'text/javascript',
      '.json': 'application/json',
      '.webp': 'image/webp',
      '.png': 'image/png',
    },
    tmp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'titan-'));
  const s = http
    .createServer((r, a) =>
      fs.readFile(path.join(root, decodeURIComponent(r.url.split('?')[0])), (e, b) => {
        if (e) {
          a.statusCode = 404;
          a.end();
        } else {
          a.setHeader('Content-Type', T[path.extname(r.url.split('?')[0])] || 'application/octet-stream');
          a.end(b);
        }
      }),
    )
    .listen(0);
  const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] }),
    p = await b.newPage({ viewport: { width: 512, height: 512 } });
  await p.goto(`http://127.0.0.1:${s.address().port}/view.html?q=high&model=okoro`);
  await p.waitForFunction('window.ready', null, { timeout: 90000 });
  await p.evaluate(async () => {
    const e = window.engine;
    await e.apply({ ...e.gfx, post: 1, ao: 0, aa: 4, scale: 1.5 });
  });
  const POSE = { okoro: [0.1, 0.05, 1.5, 0.63], vesna: [0.1, 0.05, 1.5, 0.63], halden: [0.1, 0.05, 1.5, 0.63] };
  for (const [n, v] of Object.entries(POSE))
    for (const bg of [0, 1]) {
      const url = await p.evaluate(
        ([n, v, bg]) => {
          const e = window.engine;
          if (!bg) window.model(n, Math.PI + 0.5);
          window.shot(0, 0, 3);
          const c = e.cam,
            tgt = e.scene.children.filter((m) => m.isMesh).pop();
          for (const m of e.scene.children) m.visible = m === tgt;
          const f = c.position.clone();
          f.z -= 3 * window.modelRadius;
          f.y += v[3];
          c.fov = 23;
          c.updateProjectionMatrix();
          c.position.set(f.x + Math.sin(v[0]) * v[2], f.y + v[1], f.z + Math.cos(v[0]) * v[2]);
          c.lookAt(f);
          e.gl.setClearColor(bg ? 0xffffff : 0x000000, 1);
          e.render(3, f);
          return document.querySelector('canvas').toDataURL('image/png');
        },
        [n, v, bg],
      );
      fs.writeFileSync(path.join(tmp, `${n}${bg}.png`), Buffer.from(url.split(',')[1], 'base64'));
    }
  await b.close();
  s.close();
  execFileSync(
    'python3',
    [
      '-c',
      `
import sys, numpy as np
from PIL import Image
t = sys.argv[1]
for n in ('okoro', 'vesna', 'halden'):
    a, b = [np.asarray(Image.open(f'{t}/{n}{i}.png').convert('RGB'), float) for i in (0, 1)]
    k, w = a[2, 2], b[2, 2]; al = np.clip(1 - ((b - a) / np.maximum(1, w - k)).mean(2), 0, 1); al[al > .97] = 1; al[al < .03] = 0
    rgb = np.clip((a - k * (1 - al[..., None])) / np.maximum(al[..., None], .05), 0, 255); im = Image.fromarray(np.dstack([rgb, al * 255]).astype('uint8'), 'RGBA').resize((256, 256), Image.LANCZOS); im.save(f'public/assets/ui/p_{n}.webp', quality=88, method=6)
m = Image.open('public/assets/ui/i_igniter.webp').split()[3].resize((44, 44), Image.LANCZOS); ic = Image.new('RGBA', (64, 64), (31, 130, 120, 255)); q = Image.new('RGBA', (64, 64), (0, 0, 0, 0))
from PIL import ImageDraw
d = ImageDraw.Draw(ic); d.rectangle((4, 4, 59, 59), outline=(236, 231, 218, 255), width=2); ic.paste((236, 231, 218, 255), (10, 10), m); r = Image.new('L', (64, 64), 0); ImageDraw.Draw(r).rounded_rectangle((0, 0, 63, 63), 9, fill=255); ic.putalpha(r); ic.save('public/assets/ui/icon.png')
`,
      tmp,
    ],
    { stdio: 'inherit' },
  );
  fs.rmSync(tmp, { recursive: true });
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
