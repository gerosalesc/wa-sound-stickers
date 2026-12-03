import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

export const EDGE_API_BASE = 'https://api.addons.microsoftedge.microsoft.com/v1';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = join(__dirname, '..');

/**
 * Extracts the operation ID from an Edge API v1.1 `Location` header
 * (accepts bare IDs, relative paths, or full URLs with optional trailing slashes).
 */
export function extractOperationId(locationHeader) {
  if (typeof locationHeader !== 'string') {
    throw new Error('Edge API response missing Location header with operation ID.');
  }
  const trimmed = locationHeader.trim().replace(/\/+$/, '');
  if (!trimmed) {
    throw new Error('Edge API response returned an empty Location header.');
  }
  const segments = trimmed.split('/');
  const opId = segments[segments.length - 1]?.trim();
  if (!opId) {
    throw new Error(`Unable to parse operation ID from Location header: "${locationHeader}"`);
  }
  return opId;
}

/**
 * Builds standard Edge Partner Center API v1.1 authentication headers.
 */
export function buildEdgeHeaders(clientId, apiKey, extra = {}) {
  return {
    Authorization: `ApiKey ${apiKey}`,
    'X-ClientID': clientId,
    ...extra,
  };
}

function formatOperationFailure(label, data) {
  const parts = [`Edge ${label} failed`];
  if (data?.errorCode) {
    parts.push(`code=${data.errorCode}`);
  }
  if (data?.message) {
    parts.push(data.message);
  }
  if (Array.isArray(data?.errors) && data.errors.length > 0) {
    const details = data.errors
      .map((err) => (typeof err === 'string' ? err : JSON.stringify(err)))
      .join('; ');
    parts.push(`details=[${details}]`);
  }
  return parts.join(': ');
}

/**
 * Polls an asynchronous Edge Add-ons operation until `Succeeded` or `Failed`.
 */
export async function pollEdgeOperation({
  url,
  headers,
  fetchImpl = fetch,
  sleepImpl = (ms) => delay(ms),
  timeoutMs = 300_000,
  intervalMs = 5_000,
  label = 'operation',
}) {
  const deadline = Date.now() + timeoutMs;

  while (true) {
    const res = await fetchImpl(url, { method: 'GET', headers });
    const bodyText = await res.text();
    if (!res.ok) {
      throw new Error(`Edge ${label} status check failed (HTTP ${res.status}): ${bodyText || res.statusText}`);
    }

    let data = {};
    if (bodyText.trim()) {
      try {
        data = JSON.parse(bodyText);
      } catch {
        throw new Error(`Edge ${label} status returned invalid JSON: ${bodyText.slice(0, 200)}`);
      }
    }

    const status = String(data?.status ?? '').toLowerCase();
    if (status === 'succeeded') {
      return data;
    }
    if (status === 'failed') {
      throw new Error(formatOperationFailure(label, data));
    }

    if (Date.now() >= deadline) {
      throw new Error(`Timed out waiting for Edge ${label} after ${timeoutMs}ms (last status: ${data?.status ?? 'unknown'})`);
    }

    const remaining = Math.max(0, deadline - Date.now());
    await sleepImpl(Math.min(intervalMs, remaining));
  }
}

/**
 * Uploads an extension zip package to Microsoft Edge Add-ons and optionally submits it for certification.
 */
export async function publishToEdgeAddons({
  productId,
  clientId,
  apiKey,
  zipPath,
  uploadOnly = false,
  notes = '',
  fetchImpl = fetch,
  sleepImpl = (ms) => delay(ms),
  pollIntervalMs = 5_000,
  pollTimeoutMs = 300_000,
}) {
  if (!productId || !String(productId).trim()) {
    throw new Error('Missing EDGE_PRODUCT_ID.');
  }
  if (!clientId || !String(clientId).trim()) {
    throw new Error('Missing EDGE_CLIENT_ID.');
  }
  if (!apiKey || !String(apiKey).trim()) {
    throw new Error('Missing EDGE_API_KEY.');
  }
  if (!zipPath || !existsSync(zipPath)) {
    throw new Error(`Extension zip package not found: ${zipPath ?? '(empty path)'}`);
  }

  const encodedProductId = encodeURIComponent(String(productId).trim());
  const cleanClientId = String(clientId).trim();
  const cleanApiKey = String(apiKey).trim();
  const zipBytes = readFileSync(zipPath);

  // 1. Upload draft package
  const uploadUrl = `${EDGE_API_BASE}/products/${encodedProductId}/submissions/draft/package`;
  const uploadRes = await fetchImpl(uploadUrl, {
    method: 'POST',
    headers: buildEdgeHeaders(cleanClientId, cleanApiKey, { 'Content-Type': 'application/zip' }),
    body: zipBytes,
  });

  if (!uploadRes.ok) {
    const errText = await uploadRes.text();
    throw new Error(`Edge draft upload failed (HTTP ${uploadRes.status}): ${errText || uploadRes.statusText}`);
  }

  const uploadOperationId = extractOperationId(uploadRes.headers.get('location'));

  // 2. Wait for package validation/upload operation
  await pollEdgeOperation({
    url: `${EDGE_API_BASE}/products/${encodedProductId}/submissions/draft/package/operations/${encodeURIComponent(uploadOperationId)}`,
    headers: buildEdgeHeaders(cleanClientId, cleanApiKey),
    fetchImpl,
    sleepImpl,
    intervalMs: pollIntervalMs,
    timeoutMs: pollTimeoutMs,
    label: 'package upload',
  });

  if (uploadOnly) {
    return {
      uploaded: true,
      published: false,
      uploadOperationId,
    };
  }

  // 3. Submit draft for review / publication
  const publishUrl = `${EDGE_API_BASE}/products/${encodedProductId}/submissions`;
  const publishRes = await fetchImpl(publishUrl, {
    method: 'POST',
    headers: buildEdgeHeaders(cleanClientId, cleanApiKey, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ notes: notes ?? '' }),
  });

  if (!publishRes.ok) {
    const errText = await publishRes.text();
    throw new Error(`Edge submission publish failed (HTTP ${publishRes.status}): ${errText || publishRes.statusText}`);
  }

  const publishOperationId = extractOperationId(publishRes.headers.get('location'));

  // 4. Wait for publish operation
  await pollEdgeOperation({
    url: `${EDGE_API_BASE}/products/${encodedProductId}/submissions/operations/${encodeURIComponent(publishOperationId)}`,
    headers: buildEdgeHeaders(cleanClientId, cleanApiKey),
    fetchImpl,
    sleepImpl,
    intervalMs: pollIntervalMs,
    timeoutMs: pollTimeoutMs,
    label: 'submission publish',
  });

  return {
    uploaded: true,
    published: true,
    uploadOperationId,
    publishOperationId,
  };
}

function parseCliArgs(argv) {
  let source;
  let uploadOnly = false;
  let notes;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--upload-only') {
      uploadOnly = true;
    } else if (arg === '--source') {
      source = argv[++i];
      if (!source) throw new Error('--source requires a path argument.');
    } else if (arg.startsWith('--source=')) {
      source = arg.slice('--source='.length);
    } else if (arg === '--notes') {
      notes = argv[++i];
      if (notes === undefined) throw new Error('--notes requires a text argument.');
    } else if (arg.startsWith('--notes=')) {
      notes = arg.slice('--notes='.length);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return { source, uploadOnly, notes };
}

async function runCli() {
  const pkg = JSON.parse(readFileSync(join(rootDir, 'package.json'), 'utf8'));
  const { source, uploadOnly, notes } = parseCliArgs(process.argv.slice(2));
  const zipPath = resolve(rootDir, source ?? join('release', `wa-sound-stickers-v${pkg.version}.zip`));
  const effectiveNotes = notes ?? `Release v${pkg.version} — automated submission via GitHub Actions.`;

  console.log(`Uploading ${zipPath} to Microsoft Edge Add-ons (${uploadOnly ? 'upload-only' : 'upload + publish'})...`);

  const result = await publishToEdgeAddons({
    productId: process.env.EDGE_PRODUCT_ID,
    clientId: process.env.EDGE_CLIENT_ID,
    apiKey: process.env.EDGE_API_KEY,
    zipPath,
    uploadOnly,
    notes: effectiveNotes,
  });

  if (result.published) {
    console.log(
      `Edge Add-ons submission accepted (uploadOp=${result.uploadOperationId}, publishOp=${result.publishOperationId}).`,
    );
  } else {
    console.log(`Edge Add-ons draft uploaded (uploadOp=${result.uploadOperationId}).`);
  }
}

const isDirectEntry =
  Boolean(process.argv[1]) && resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1]);

if (isDirectEntry) {
  runCli().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
