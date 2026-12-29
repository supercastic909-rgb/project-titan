// Screenshots of the map viewer. node tools/shots.cjs out.png map quality w h "x,y,z,yaw,pitch" ["..."]
const { chromium } = require('playwright'),
  http = require('http'),
  fs = require('fs'),
  path = require('path');
(async () => {
  const [, , out, map, q, W, H, ...at] = process.argv,
    root = path.join(__dirname, '../dist-dev/client'),
    T = {
      '.html': 'text/html',
      '.js': 'text/javascript',
      '.json': 'application/json',
      '.webp': 'image/webp',
      '.png': 'image/png',
    };
  const s = http
    .createServer((r, a) => {
      const f = path.join(root, decodeURIComponent(r.url.split('?')[0]));
      fs.readFile(f, (e, b) => {
        if (e) {
          a.statusCode = 404;
          a.end();
        } else {
          a.setHeader('Content-Type', T[path.extname(f)] || 'application/octet-stream');
          a.end(b);
        }
      });
    })
    .listen(0);
  const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] }),
    p = await b.newPage({ viewport: { width: +W, height: +H } });
  const log = [];
  p.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') log.push(m.text().slice(0, 1500));
  });
  p.on('pageerror', (e) => log.push('PAGE ' + e.stack));
  const t0 = Date.now();
  await p.goto(`http://127.0.0.1:${s.address().port}/view.html?map=${map}&q=${q}`);
  await p.waitForFunction('window.ready', null, { timeout: 90000 });
  const err = await p.evaluate('window.error');
  if (err) log.push(err);
  console.log('loaded', Date.now() - t0, 'ms');
  for (let i = 0; i < at.length && !err; i++) {
    const t = Date.now();
    const url = await p.evaluate((v) => {
      window.shot(...v);
      return document.querySelector('canvas').toDataURL('image/png');
    }, at[i].split(',').map(Number));
    fs.writeFileSync(out.replace('.png', at.length > 1 ? `-${i}.png` : '.png'), Buffer.from(url.split(',')[1], 'base64'));
    console.log('shot', i, Date.now() - t, 'ms', await p.evaluate('window.engine.draws+" draws "+window.engine.tris+" tris"'));
  }
  if (log.length) console.log([...new Set(log)].slice(0, 6).join('\n'));
  await b.close();
  s.close();
})();
