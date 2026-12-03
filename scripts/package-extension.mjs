import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { zipSync } from 'fflate';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = join(__dirname, '..');
const distDir = join(rootDir, 'dist');
const releaseDir = join(rootDir, 'release');

const pkg = JSON.parse(readFileSync(join(rootDir, 'package.json'), 'utf8'));
const zipName = `wa-sound-stickers-v${pkg.version}.zip`;
const zipPath = join(releaseDir, zipName);
const shaPath = `${zipPath}.sha256`;

function collectFiles(dir, entries = {}) {
  for (const name of readdirSync(dir)) {
    if (name === '.DS_Store' || name.endsWith('.map')) {
      continue;
    }
    const full = join(dir, name);
    const stats = statSync(full);
    if (stats.isDirectory()) {
      collectFiles(full, entries);
    } else {
      const rel = relative(distDir, full).replace(/\\/g, '/');
      entries[rel] = new Uint8Array(readFileSync(full));
    }
  }
  return entries;
}

mkdirSync(releaseDir, { recursive: true });
const files = collectFiles(distDir);
if (Object.keys(files).length === 0) {
  throw new Error('dist/ is empty; run npm run build first');
}

const zipped = zipSync(files, { level: 9 });
writeFileSync(zipPath, zipped);

const sha256 = createHash('sha256').update(zipped).digest('hex');
writeFileSync(shaPath, `${sha256}  ${zipName}\n`, 'utf8');

console.log(`Packaged ${zipPath} (${zipped.length} bytes)`);
console.log(`SHA-256: ${sha256}`);
