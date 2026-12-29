// Contact sheet of models. node tools/modelshots.cjs out.png w h "name:yaw,pitch,dist" ...
const { chromium } = require('playwright'),
  http = require('http'),
  fs = require('fs'),
  path = require('path');
(async () => {
  const [, , out, W, H, ...at] = process.argv,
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
  await p.goto(
    `http://127.0.0.1:${s.address().port}/view.html?q=high&${at[0].startsWith('vm:') ? 'vm=1' : 'model=' + at[0].split(':')[0]}`,
  );
  await p.waitForFunction('window.ready', null, { timeout: 90000 });
  const err = await p.evaluate('window.error');
  if (err) log.push(err);
  const files = [];
  for (let i = 0; i < at.length && !err; i++) {
    const [n, v] = at[i].split(':');
    const url = await p.evaluate(
      ([n, v]) => {
        if (n !== 'vm') window.model(n);
        window.shot(...v);
        return document.querySelector('canvas').toDataURL('image/png');
      },
      [n, v.split(',').map(Number)],
    );
    const f = out.replace('.png', `-${i}.png`);
    fs.writeFileSync(f, Buffer.from(url.split(',')[1], 'base64'));
    files.push(f);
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
    require('child_process').execFileSync('montage', [...files, '-tile', `${cols}x`, '-geometry', '+0+0', out]);
    files.forEach((f) => fs.unlinkSync(f));
  }
})();
