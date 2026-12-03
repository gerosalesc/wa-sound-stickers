import type { StickerExifMeta } from './types';

export interface ParsedStillWebp {
  width: number;
  height: number;
  alphaChunk?: Uint8Array;
  bitstreamFourCC: 'VP8 ' | 'VP8L';
  bitstreamData: Uint8Array;
  hasAlpha: boolean;
}

export interface AnimatedWebpFrameInput {
  webpBytes: Uint8Array;
  durationMs: number;
}

export interface MuxAnimatedWebpOptions {
  width?: number;
  height?: number;
  loopCount?: number;
  backgroundColor?: number;
  exif?: StickerExifMeta;
}

const textEncoder = new TextEncoder();

function readFourCC(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(
    bytes[offset],
    bytes[offset + 1],
    bytes[offset + 2],
    bytes[offset + 3],
  );
}

function writeFourCC(target: Uint8Array, offset: number, fourCC: string): void {
  for (let i = 0; i < 4; i++) {
    target[offset + i] = fourCC.charCodeAt(i);
  }
}

function readUint24LE(bytes: Uint8Array, offset: number): number {
  return bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16);
}

function writeUint24LE(target: Uint8Array, offset: number, value: number): void {
  const v = Math.max(0, Math.floor(value));
  target[offset] = v & 0xff;
  target[offset + 1] = (v >>> 8) & 0xff;
  target[offset + 2] = (v >>> 16) & 0xff;
}

function readUint32LE(bytes: Uint8Array, offset: number): number {
  return (
    (bytes[offset] |
      (bytes[offset + 1] << 8) |
      (bytes[offset + 2] << 16) |
      (bytes[offset + 3] << 24)) >>>
    0
  );
}

function writeUint32LE(target: Uint8Array, offset: number, value: number): void {
  const v = value >>> 0;
  target[offset] = v & 0xff;
  target[offset + 1] = (v >>> 8) & 0xff;
  target[offset + 2] = (v >>> 16) & 0xff;
  target[offset + 3] = (v >>> 24) & 0xff;
}

function writeUint16LE(target: Uint8Array, offset: number, value: number): void {
  const v = value & 0xffff;
  target[offset] = v & 0xff;
  target[offset + 1] = (v >>> 8) & 0xff;
}

function buildChunk(fourCC: string, payload: Uint8Array): Uint8Array {
  const pad = payload.length % 2;
  const chunk = new Uint8Array(8 + payload.length + pad);
  writeFourCC(chunk, 0, fourCC);
  writeUint32LE(chunk, 4, payload.length);
  chunk.set(payload, 8);
  return chunk;
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const part of parts) total += part.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/**
 * Parses a single-frame RIFF WEBP buffer into elementary ALPH + VP8/VP8L chunks.
 */
export function parseStillWebpPayload(webpBytes: Uint8Array): ParsedStillWebp {
  if (webpBytes.length < 20) {
    throw new Error('Invalid WebP data: file too short');
  }
  if (readFourCC(webpBytes, 0) !== 'RIFF' || readFourCC(webpBytes, 8) !== 'WEBP') {
    throw new Error('Invalid WebP data: missing RIFF/WEBP header');
  }

  let width = 0;
  let height = 0;
  let alphaChunk: Uint8Array | undefined;
  let bitstreamFourCC: 'VP8 ' | 'VP8L' | undefined;
  let bitstreamData: Uint8Array | undefined;
  let hasAlpha = false;

  let offset = 12;
  while (offset + 8 <= webpBytes.length) {
    const fourCC = readFourCC(webpBytes, offset);
    const size = readUint32LE(webpBytes, offset + 4);
    const payloadStart = offset + 8;
    const payloadEnd = payloadStart + size;
    if (payloadEnd > webpBytes.length) {
      throw new Error(`Invalid WebP chunk "${fourCC}": truncated payload`);
    }
    const payload = webpBytes.subarray(payloadStart, payloadEnd);

    if (fourCC === 'VP8X' && payload.length >= 10) {
      hasAlpha = (payload[0] & 0x10) !== 0;
      width = readUint24LE(payload, 4) + 1;
      height = readUint24LE(payload, 7) + 1;
    } else if (fourCC === 'ALPH') {
      alphaChunk = payload.slice();
      hasAlpha = true;
    } else if (fourCC === 'VP8 ') {
      bitstreamFourCC = 'VP8 ';
      bitstreamData = payload.slice();
      if (width === 0 && payload.length >= 10) {
        if (payload[3] === 0x9d && payload[4] === 0x01 && payload[5] === 0x2a) {
          width = (payload[6] | (payload[7] << 8)) & 0x3fff;
          height = (payload[8] | (payload[9] << 8)) & 0x3fff;
        }
      }
    } else if (fourCC === 'VP8L') {
      bitstreamFourCC = 'VP8L';
      bitstreamData = payload.slice();
      if (payload.length >= 5 && payload[0] === 0x2f) {
        const bits = readUint32LE(payload, 1);
        if (width === 0) {
          width = (bits & 0x3fff) + 1;
          height = ((bits >>> 14) & 0x3fff) + 1;
        }
        if ((payload[4] & 0x10) !== 0) {
          hasAlpha = true;
        }
      }
    }

    offset = payloadEnd + (size % 2);
  }

  if (!bitstreamFourCC || !bitstreamData || width <= 0 || height <= 0) {
    throw new Error('Invalid WebP data: missing VP8/VP8L bitstream or dimensions');
  }

  return {
    width,
    height,
    alphaChunk,
    bitstreamFourCC,
    bitstreamData,
    hasAlpha,
  };
}

/**
 * Builds the 22-byte little-endian TIFF/EXIF header + JSON metadata chunk WhatsApp uses for sticker packs.
 */
export function buildWhatsAppExifPayload(meta: StickerExifMeta): Uint8Array {
  const jsonPayload = JSON.stringify({
    'sticker-pack-id': meta.packId,
    'sticker-pack-name': meta.packName,
    'sticker-pack-publisher': meta.publisher,
    emojis: meta.emojis.length > 0 ? meta.emojis : ['🔊'],
    'animated-sticker-pack': 1,
  });
  const jsonBytes = textEncoder.encode(jsonPayload);

  // Little-endian TIFF header + 1 IFD entry with custom WhatsApp tag 0x5741 ('AW')
  const header = new Uint8Array(22);
  header[0] = 0x49; // 'I'
  header[1] = 0x49; // 'I'
  writeUint16LE(header, 2, 0x002a);
  writeUint32LE(header, 4, 0x00000008); // IFD0 offset
  writeUint16LE(header, 8, 0x0001); // 1 tag entry
  writeUint16LE(header, 10, 0x5741); // WhatsApp tag
  writeUint16LE(header, 12, 0x0007); // Type: UNDEFINED
  writeUint32LE(header, 14, jsonBytes.length);
  writeUint32LE(header, 18, 0x00000016); // Value offset = 22

  return concatBytes([header, jsonBytes]);
}

/**
 * Muxes multiple still WebP frames into a spec-compliant RIFF animated WebP file.
 */
export function muxAnimatedWebp(
  frames: AnimatedWebpFrameInput[],
  options: MuxAnimatedWebpOptions = {},
): Uint8Array {
  if (frames.length === 0) {
    throw new Error('Cannot mux animated WebP with zero frames');
  }

  const parsedFrames = frames.map((frame) => ({
    parsed: parseStillWebpPayload(frame.webpBytes),
    durationMs: Math.max(8, Math.round(frame.durationMs)),
  }));

  const width = options.width ?? parsedFrames[0].parsed.width;
  const height = options.height ?? parsedFrames[0].parsed.height;
  const anyAlpha = parsedFrames.some((f) => f.parsed.hasAlpha);

  const vp8xPayload = new Uint8Array(10);
  let flags = 0x02; // Animation bit
  if (options.exif) flags |= 0x08; // EXIF metadata bit
  if (anyAlpha) flags |= 0x10; // Alpha bit
  vp8xPayload[0] = flags;
  writeUint24LE(vp8xPayload, 4, width - 1);
  writeUint24LE(vp8xPayload, 7, height - 1);

  const animPayload = new Uint8Array(6);
  writeUint32LE(animPayload, 0, options.backgroundColor ?? 0x00000000);
  writeUint16LE(animPayload, 4, options.loopCount ?? 0);

  const chunks: Uint8Array[] = [
    buildChunk('VP8X', vp8xPayload),
    buildChunk('ANIM', animPayload),
  ];

  for (const { parsed, durationMs } of parsedFrames) {
    const anmfHeader = new Uint8Array(16);
    // X = 0, Y = 0
    writeUint24LE(anmfHeader, 6, parsed.width - 1);
    writeUint24LE(anmfHeader, 9, parsed.height - 1);
    writeUint24LE(anmfHeader, 12, durationMs);
    anmfHeader[15] = 0x03; // Dispose to background + overwrite (no alpha blend ghosting)

    const subChunks: Uint8Array[] = [];
    if (parsed.alphaChunk) {
      subChunks.push(buildChunk('ALPH', parsed.alphaChunk));
    }
    subChunks.push(buildChunk(parsed.bitstreamFourCC, parsed.bitstreamData));

    const anmfPayload = concatBytes([anmfHeader, ...subChunks]);
    chunks.push(buildChunk('ANMF', anmfPayload));
  }

  if (options.exif) {
    chunks.push(buildChunk('EXIF', buildWhatsAppExifPayload(options.exif)));
  }

  const body = concatBytes(chunks);
  const riffHeader = new Uint8Array(12);
  writeFourCC(riffHeader, 0, 'RIFF');
  writeUint32LE(riffHeader, 4, 4 + body.length);
  writeFourCC(riffHeader, 8, 'WEBP');

  return concatBytes([riffHeader, body]);
}
