const CHUNK_SIZE = 0x8000; // 32 KB chunks avoid call-stack limits in String.fromCharCode

/**
 * Encodes a Uint8Array to a standard Base64 string without exceeding JS argument stack limits.
 */
export function uint8ToBase64(bytes: Uint8Array): string {
  if (bytes.length === 0) return '';
  const chunks: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += CHUNK_SIZE) {
    const slice = bytes.subarray(offset, offset + CHUNK_SIZE);
    chunks.push(String.fromCharCode(...slice));
  }
  return btoa(chunks.join(''));
}

/**
 * Decodes a Base64 string (optionally stripping a data URL prefix) into a Uint8Array.
 */
export function base64ToUint8(base64: string): Uint8Array {
  if (!base64) return new Uint8Array(0);
  const commaIdx = base64.indexOf(',');
  const clean = commaIdx >= 0 ? base64.slice(commaIdx + 1) : base64;
  const binary = atob(clean);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

/**
 * Reads a Blob into a Base64 string.
 */
export async function blobToBase64(blob: Blob): Promise<string> {
  const buffer = await blob.arrayBuffer();
  return uint8ToBase64(new Uint8Array(buffer));
}

/**
 * Reconstructs a Blob from a Base64 string and MIME type.
 */
export function base64ToBlob(base64: string, mimeType: string): Blob {
  const bytes = base64ToUint8(base64);
  const copy = new Uint8Array(bytes.length);
  copy.set(bytes);
  return new Blob([copy.buffer], { type: mimeType });
}
