// Local-only preview. Do not mount the repository root or forward requests to production.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const assets = [
  'index.html', 'app.mjs', 'app.css', 'design.css', 'ui/design.mjs', 'ui/art.mjs', 'ui/icons.mjs', 'ui/views.mjs',
  'core/routes.mjs', 'core/preview.mjs', 'core/locale.mjs',
  'assets/SpyderSignature-v1.svg', 'assets/spyder-symbol-black.png',
  'assets/spyder-symbol-white.png', 'assets/favicon-48.png', 'assets/founder.webp'
];
const types = {
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8', '.svg': 'image/svg+xml',
  '.webp': 'image/webp', '.png': 'image/png'
};
const files = new Map(assets.map(name => ['/' + name, new URL('../src/' + name, import.meta.url)]));
files.set('/', files.get('/index.html'));
const headers = {
  'Cache-Control': 'no-store',
  'X-Robots-Tag': 'noindex, nofollow',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
};
export function createPreview() {
  return createServer(async (req, res) => {
    function finish(status, content = '', extra = {}) {
      res.writeHead(status, { ...headers, ...extra });
      res.end(req.method === 'HEAD' ? undefined : content);
    }
    const port = req.socket.localPort;
    if (!['127.0.0.1:' + port, 'localhost:' + port].includes(req.headers.host)) return finish(421);
    if (!['GET','HEAD'].includes(req.method)) return finish(405, '', { Allow: 'GET, HEAD' });
    const file = files.get(req.url.split('?')[0]);
    if (!file) return finish(404);
    try {
      const body = await readFile(file);
      finish(200, body, {'Content-Type': types[extname(file.pathname)], 'Content-Length': body.length});
    } catch {
      finish(500, 'Preview asset missing');
    }
  });
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.argv[2] ?? 4173);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Invalid port');
  createPreview().listen(port, '127.0.0.1', () => console.log('Spyder ID preview  http://127.0.0.1:' + port));
}
