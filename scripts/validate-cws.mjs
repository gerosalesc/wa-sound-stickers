import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { unzipSync } from 'fflate';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = join(__dirname, '..');
const distDir = join(rootDir, 'dist');
const releaseDir = join(rootDir, 'release');

function assert(cond, msg) {
  if (!cond) {
    throw new Error(`CWS Validation Failed: ${msg}`);
  }
}

function readPngDimensions(buf) {
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  for (let i = 0; i < sig.length; i++) {
    assert(buf[i] === sig[i], 'Invalid PNG signature');
  }
  const ihdrType = buf.subarray(12, 16).toString('ascii');
  assert(ihdrType === 'IHDR', 'Missing PNG IHDR chunk');
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
  };
}

function walkFiles(dir, predicate = () => true, out = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      walkFiles(full, predicate, out);
    } else if (predicate(name, full)) {
      out.push(full);
    }
  }
  return out;
}

const pkg = JSON.parse(readFileSync(join(rootDir, 'package.json'), 'utf8'));
const manifestPath = join(distDir, 'manifest.json');
assert(existsSync(manifestPath), 'dist/manifest.json missing');

const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
assert(manifest.manifest_version === 3, 'manifest_version must be 3');
assert(manifest.version === pkg.version, `manifest version (${manifest.version}) != package.json (${pkg.version})`);
assert(/^\d+\.\d+\.\d+(\.\d+)?$/.test(manifest.version), 'manifest.version must be numeric Chrome semver');

const versionSegments = manifest.version.split('.').map(Number);
assert(
  versionSegments.length >= 1 &&
    versionSegments.length <= 4 &&
    versionSegments.every((seg) => Number.isInteger(seg) && seg >= 0 && seg <= 65535),
  `manifest.version segments must be integers in 0..65535 (got ${manifest.version})`,
);

const perms = manifest.permissions ?? [];
assert(Array.isArray(perms) && perms.length === 1 && perms[0] === 'storage', 'Unexpected permissions list');
assert(
  Array.isArray(manifest.host_permissions) &&
    manifest.host_permissions.length === 1 &&
    manifest.host_permissions[0] === 'https://web.whatsapp.com/*',
  'Unexpected host_permissions list',
);

for (const locale of ['es', 'en']) {
  const msgPath = join(distDir, '_locales', locale, 'messages.json');
  assert(existsSync(msgPath), `Missing locale ${locale}`);
  const msgs = JSON.parse(readFileSync(msgPath, 'utf8'));
  const extName = msgs.extName?.message ?? '';
  assert(extName.length > 0 && extName.length <= 75, `${locale} extName length (${extName.length}) must be 1..75`);
  const desc = msgs.extDescription?.message ?? '';
  assert(desc.length > 0 && desc.length <= 132, `${locale} extDescription length (${desc.length}) must be 1..132`);
}

for (const size of [16, 32, 48, 128]) {
  const iconPath = join(distDir, 'icons', `icon-${size}.png`);
  assert(existsSync(iconPath), `Missing icon-${size}.png`);
  const dims = readPngDimensions(readFileSync(iconPath));
  assert(dims.width === size && dims.height === size, `icon-${size}.png dimensions ${dims.width}x${dims.height} mismatch`);
}

// Verify all files referenced inside dist/manifest.json actually exist in dist/
const referencedPaths = [];
if (manifest.background?.service_worker) {
  referencedPaths.push(manifest.background.service_worker);
}
if (manifest.action?.default_popup) {
  referencedPaths.push(manifest.action.default_popup);
}
for (const iconRel of Object.values(manifest.icons ?? {})) {
  referencedPaths.push(iconRel);
}
for (const iconRel of Object.values(manifest.action?.default_icon ?? {})) {
  referencedPaths.push(iconRel);
}
for (const cs of manifest.content_scripts ?? []) {
  for (const jsRel of cs.js ?? []) {
    referencedPaths.push(jsRel);
  }
}
for (const rel of referencedPaths) {
  assert(existsSync(join(distDir, rel)), `Manifest references missing dist file: ${rel}`);
}

for (const jsFile of walkFiles(distDir, (name) => name.endsWith('.js'))) {
  const code = readFileSync(jsFile, 'utf8');
  assert(!/\beval\s*\(/.test(code), `Forbidden eval() detected in ${jsFile}`);
  assert(!/\bnew\s+Function\s*\(/.test(code), `Forbidden new Function() detected in ${jsFile}`);
  assert(!/https?:\/\/[^\s'"]+\.(js|wasm)/.test(code), `Remote code URL detected in ${jsFile}`);
}

// MAIN world scripts cannot invoke privileged chrome.* extension APIs
const mainBridgePath = join(distDir, 'main-bridge.js');
assert(existsSync(mainBridgePath), 'dist/main-bridge.js missing');
const mainBridgeCode = readFileSync(mainBridgePath, 'utf8');
assert(
  !/\bchrome\.(runtime|storage|tabs|windows|action)\b/.test(mainBridgeCode),
  'MAIN-world script dist/main-bridge.js must not call chrome.* extension APIs',
);

const expectedZip = join(releaseDir, `wa-sound-stickers-v${pkg.version}.zip`);
assert(existsSync(expectedZip), `Missing release zip: ${expectedZip}`);
const zipBytes = readFileSync(expectedZip);
assert(zipBytes.length > 2000, 'Release zip is unexpectedly small');

const zipEntries = unzipSync(new Uint8Array(zipBytes));
const zipKeys = Object.keys(zipEntries);
assert(zipKeys.includes('manifest.json'), 'Release zip must contain manifest.json at archive root');
for (const key of zipKeys) {
  assert(!key.endsWith('.map') && !key.endsWith('.DS_Store'), `Unexpected build/OS artifact in zip: ${key}`);
}

const distFiles = walkFiles(distDir, (name) => name !== '.DS_Store' && !name.endsWith('.map'));
for (const distFile of distFiles) {
  const rel = relative(distDir, distFile).replace(/\\/g, '/');
  assert(Object.prototype.hasOwnProperty.call(zipEntries, rel), `Release zip missing dist file: ${rel}`);
  assert(
    zipEntries[rel].length === statSync(distFile).size,
    `Release zip entry size mismatch for ${rel} (${zipEntries[rel].length} vs ${statSync(distFile).size})`,
  );
}

const expectedShaPath = `${expectedZip}.sha256`;
assert(existsSync(expectedShaPath), `Missing release SHA-256 checksum: ${expectedShaPath}`);
const actualSha256 = createHash('sha256').update(zipBytes).digest('hex');
const shaFileContent = readFileSync(expectedShaPath, 'utf8').trim();
assert(
  shaFileContent.startsWith(actualSha256),
  `SHA-256 mismatch in ${expectedShaPath} (expected prefix ${actualSha256})`,
);

console.log(`CWS validation passed for v${pkg.version} (${expectedZip})`);
