// Characters and effects in the real map. node tools/stageshots.cjs out.png w h scenes.json [scale]
const { chromium } = require('playwright'),
  http = require('http'),
  fs = require('fs'),
  path = require('path');
(async () => {
  const [, , out, W, H, file, map = 'cradle', q = 'high'] = process.argv,
    root = path.join(__dirname, '../dist-dev/client'),
    T = {
      '.html': 'text/html',
      '.js': 'text/javascript',
      '.json': 'application/json',
      '.webp': 'image/webp',
      '.png': 'image/png',
    },
    scenes = JSON.parse(fs.readFileSync(file, 'utf8'));
  const s = http
    .createServer((r, a) => {
      fs.readFile(path.join(root, decodeURIComponent(r.url.split('?')[0])), (e, b) => {
        if (e) {
          a.statusCode = 404;
          a.end();
        } else {
          a.setHeader('Content-Type', T[path.extname(r.url.split('?')[0])] || 'application/octet-stream');
          a.end(b);
        }
      });
    })
    .listen(0);
  const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] }),
    p = await b.newPage({ viewport: { width: +W, height: +H } }),
    log = [];
  p.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') log.push(m.text().slice(0, 1800));
  });
  p.on('pageerror', (e) => log.push('PAGE ' + e.stack));
  await p.goto(`http://127.0.0.1:${s.address().port}/view.html?q=${q}&map=${map}&stage=1`);
  await p.waitForFunction('window.ready', null, { timeout: 90000 });
  const err = await p.evaluate('window.error');
  if (err) log.push(err);
  const files = [];
  for (let i = 0; i < scenes.length && !err; i++) {
    try {
      const url = await p.evaluate((sc) => {
        window.stage(sc);
        return document.querySelector('canvas').toDataURL('image/png');
      }, scenes[i]);
      const f = out.replace('.png', `-${i}.png`);
      fs.writeFileSync(f, Buffer.from(url.split(',')[1], 'base64'));
      files.push(f);
    } catch (e) {
      log.push('SCENE ' + i + ' ' + e.message.slice(0, 900));
    }
  }
  if (log.length)
    console.log(
      [...new Set(log)]
        .filter((l) => !/ReadPixels/.test(l))
        .slice(0, 6)
        .join('\n'),
    );
  await b.close();
  s.close();
  if (files.length) {
    const cols = files.length > 4 ? 3 : files.length > 1 ? 2 : 1;
    require('child_process').execFileSync('montage', [...files, '-tile', `${cols}x`, '-geometry', '+2+2', out]);
    files.forEach((f) => fs.unlinkSync(f));
  }
})();
