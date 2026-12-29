// The game's own files. Each one is read once, compressed once, and answered with "not changed" when the browser already
// has it, so a returning player downloads a few kilobytes instead of the whole game. For a large audience, put the same
// folder on a CDN and let this server handle only the matches.
import { createHash } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { promisify } from 'node:util';
import { brotliCompress, constants, gzip } from 'node:zlib';

const TYPES: Record<string, [type: string, squeeze: boolean]> = {
  '.html': ['text/html; charset=utf-8', true],
  '.js': ['text/javascript; charset=utf-8', true],
  '.css': ['text/css; charset=utf-8', true],
  '.json': ['application/json', true],
  '.txt': ['text/plain; charset=utf-8', true],
  '.map': ['application/json', true],
  '.svg': ['image/svg+xml', true],
  '.webp': ['image/webp', false],
  '.png': ['image/png', false],
  '.jpg': ['image/jpeg', false],
  '.woff2': ['font/woff2', false],
};
type Coding = 'br' | 'gzip' | '';
interface Kept {
  mtime: number;
  size: number;
  tag: string;
  body: Buffer;
  packed: Map<Coding, Promise<Buffer>>;
}
const pack = {
  br: (b: Buffer) =>
    promisify(brotliCompress)(b, {
      params: { [constants.BROTLI_PARAM_QUALITY]: 7, [constants.BROTLI_PARAM_SIZE_HINT]: b.length },
    }),
  gzip: (b: Buffer) => promisify(gzip)(b, { level: 6 }),
};

/** What the page may load and talk to: this server and nothing else. */
const policy = (host: string) => {
  const h = /^[\w.:[\]-]+$/.test(host) ? host : '';
  return [
    "default-src 'self'",
    "script-src 'self'",
    "worker-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    `connect-src 'self'${h ? ` ws://${h} wss://${h}` : ''}`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'self'",
  ].join('; ');
};

export class Files {
  private root: string;
  private kept = new Map<string, Kept>();
  constructor(root: string) {
    this.root = normalize(root).replace(/[/\\]+$/, '');
  }

  private async get(path: string): Promise<Kept | null> {
    const file = join(this.root, path);
    if (!file.startsWith(this.root + sep)) return null;
    const s = await stat(file).catch(() => null);
    if (!s?.isFile()) return null;
    const have = this.kept.get(file);
    if (have && have.mtime === s.mtimeMs && have.size === s.size) return have;
    const body = await readFile(file);
    const k: Kept = {
      mtime: s.mtimeMs,
      size: s.size,
      tag: createHash('sha256').update(body).digest('base64url').slice(0, 22),
      body,
      packed: new Map(),
    };
    this.kept.set(file, k);
    return k;
  }

  async serve(req: IncomingMessage, res: ServerResponse, pathname: string) {
    let path: string;
    try {
      path = normalize(decodeURIComponent(pathname)).replace(/^([/\\]|\.\.)+/, '') || 'index.html';
    } catch {
      path = '\0'; // a malformed escape names nothing
    }
    const [type, squeeze] = TYPES[extname(path)] ?? ['application/octet-stream', false],
      k = path.includes('\0') ? null : await this.get(path);
    if (!k) {
      res.statusCode = 404;
      return void res.end('Not found');
    }
    const accepts = String(req.headers['accept-encoding'] ?? ''),
      coding: Coding = !squeeze || k.size < 1024 ? '' : /\bbr\b/.test(accepts) ? 'br' : /\bgzip\b/.test(accepts) ? 'gzip' : '';
    res.setHeader('Content-Type', type);
    res.setHeader('Cache-Control', 'no-cache'); // keep it, but ask whether it is still current
    res.setHeader('ETag', `"${k.tag}${coding && '-' + coding}"`);
    if (squeeze) res.setHeader('Vary', 'Accept-Encoding');
    if (type.startsWith('text/html')) res.setHeader('Content-Security-Policy', policy(String(req.headers.host ?? '')));
    if (String(req.headers['if-none-match'] ?? '').includes(k.tag)) {
      res.statusCode = 304;
      return void res.end();
    }
    let body = k.body;
    if (coding) {
      let p = k.packed.get(coding);
      if (!p) k.packed.set(coding, (p = pack[coding](k.body)));
      body = await p;
      res.setHeader('Content-Encoding', coding);
    }
    res.setHeader('Content-Length', body.length);
    res.end(req.method === 'HEAD' ? undefined : body);
  }
}
