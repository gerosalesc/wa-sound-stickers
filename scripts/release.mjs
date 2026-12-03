import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = join(__dirname, '..');

function run(cmd, args, opts = {}) {
  return execFileSync(cmd, args, {
    cwd: rootDir,
    stdio: opts.capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    encoding: 'utf8',
  });
}

function readPackageVersion() {
  return JSON.parse(readFileSync(join(rootDir, 'package.json'), 'utf8')).version;
}

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const shouldPush = args.includes('--push');
const bump = args.find((a) => a === 'patch' || a === 'minor' || a === 'major');

if (!dryRun && !bump) {
  console.error('Uso: node scripts/release.mjs [--dry-run | patch | minor | major] [--push]');
  process.exit(1);
}

if (dryRun) {
  console.log('==> Ejecutando preflight de release (dry-run)...');
  run('npm', ['run', 'typecheck']);
  run('npm', ['test']);
  run('npm', ['run', 'package']);
  const ver = readPackageVersion();
  const sha = readFileSync(join(rootDir, 'release', `wa-sound-stickers-v${ver}.zip.sha256`), 'utf8').trim();
  console.log(`\nPreflight OK para v${ver}`);
  console.log(`Zip: release/wa-sound-stickers-v${ver}.zip`);
  console.log(`SHA-256: ${sha}`);
  process.exit(0);
}

const branch = run('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { capture: true }).trim();
if (branch !== 'main') {
  console.error(`Error: debes estar en la rama 'main' para liberar (rama actual: '${branch}').`);
  process.exit(1);
}

const dirty = run('git', ['status', '--porcelain'], { capture: true }).trim();
if (dirty.length > 0) {
  console.error('Error: el árbol de trabajo tiene cambios sin commit. Haz commit o stash primero.');
  process.exit(1);
}

console.log('==> 1/4 Preflight (typecheck, tests, package + CWS validation)...');
run('npm', ['run', 'typecheck']);
run('npm', ['test']);
run('npm', ['run', 'package']);

console.log(`==> 2/4 Incrementando versión (${bump}) y creando tag...`);
run('npm', ['version', bump, '-m', 'chore(release): v%s']);
const newVer = readPackageVersion();

console.log(`==> 3/4 Empaquetando v${newVer}...`);
run('npm', ['run', 'package']);

if (shouldPush) {
  console.log(`==> 4/4 Haciendo push de main y tag v${newVer} a origin...`);
  run('git', ['push', 'origin', 'main', '--follow-tags']);
} else {
  console.log(`\n==> Release local v${newVer} listo.`);
  console.log('Ejecuta este comando para disparar el workflow de GitHub Release y CWS:');
  console.log('  git push origin main --follow-tags');
}
