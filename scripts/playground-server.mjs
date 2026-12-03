import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = join(__dirname, '..');
const playgroundDir = join(rootDir, 'playground');
const playgroundDistDir = join(rootDir, 'playground-dist');
const distDir = join(rootDir, 'dist');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

async function bundlePolyfill() {
  mkdirSync(playgroundDistDir, { recursive: true });
  await esbuild.build({
    entryPoints: [join(playgroundDir, 'polyfill.ts')],
    outfile: join(playgroundDistDir, 'playground-polyfill.js'),
    bundle: true,
    format: 'iife',
    target: ['chrome120'],
    legalComments: 'none',
  });
}

function listenOnAvailablePort(server, preferredPort) {
  return new Promise((resolve, reject) => {
    server.once('error', (err) => {
      if (err && err.code === 'EADDRINUSE' && preferredPort !== 0) {
        server.listen(0, '127.0.0.1', () => resolve(server.address()));
        return;
      }
      reject(err);
    });
    server.listen(preferredPort, '127.0.0.1', () => resolve(server.address()));
  });
}

await bundlePolyfill();

const server = createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];

  if (urlPath === '/' || urlPath === '/index.html') {
    const html = readFileSync(join(playgroundDir, 'index.html'));
    res.writeHead(200, { 'Content-Type': MIME_TYPES['.html'] });
    res.end(html);
    return;
  }

  if (urlPath === '/playground-polyfill.js') {
    const js = readFileSync(join(playgroundDistDir, 'playground-polyfill.js'));
    res.writeHead(200, { 'Content-Type': MIME_TYPES['.js'] });
    res.end(js);
    return;
  }

  if (urlPath.startsWith('/dist/')) {
    const rel = normalize(urlPath.slice('/dist/'.length)).replace(/^(\.\.(\/|\\|$))+/, '');
    const filePath = join(distDir, rel);
    if (filePath.startsWith(distDir) && existsSync(filePath)) {
      const ext = extname(filePath);
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
      res.end(readFileSync(filePath));
      return;
    }
  }

  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Not found');
});

const addr = await listenOnAvailablePort(server, 4173);
const port = typeof addr === 'object' && addr ? addr.port : 4173;
console.log(`Playground ready at http://127.0.0.1:${port}/`);
