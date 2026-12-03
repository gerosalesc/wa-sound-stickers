const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

const OGG_CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let r = i << 24;
    for (let j = 0; j < 8; j++) {
      r = (r & 0x80000000) !== 0 ? ((r << 1) ^ 0x04c11db7) >>> 0 : (r << 1) >>> 0;
    }
    table[i] = r >>> 0;
  }
  return table;
})();

const SEGMENT_CHILD_IDS = new Set([
  0x18538067, // Segment (nested/concatenated)
  0x114d9b74, // SeekHead
  0x1549a966, // Info
  0x1654ae6b, // Tracks
  0x1f43b675, // Cluster
  0x1c53bb6b, // Cues
  0x1941a469, // Attachments
  0x1043a770, // Chapters
  0x1254c367, // Tags
]);

const ID_EBML = 0x1a45dfa3;
const ID_SEGMENT = 0x18538067;
const ID_TRACKS = 0x1654ae6b;
const ID_TRACK_ENTRY = 0xae;
const ID_TRACK_NUMBER = 0xd7;
const ID_CODEC_ID = 0x86;
const ID_CODEC_PRIVATE = 0x63a2;
const ID_AUDIO = 0xe1;
const ID_CHANNELS = 0x9f;
const ID_CLUSTER = 0x1f43b675;
const ID_BLOCK_GROUP = 0xa0;
const ID_BLOCK = 0xa1;
const ID_SIMPLE_BLOCK = 0xa3;

/**
 * Computes standard RFC 3533 Ogg CRC-32 (polynomial 0x04c11db7, MSB-first, init 0,
 * with checksum bytes at offset 22..25 treated as zero).
 */
export function oggCrc32(page: Uint8Array): number {
  let crc = 0;
  for (let i = 0; i < page.length; i++) {
    const byte = i >= 22 && i <= 25 ? 0 : page[i];
    crc = ((crc << 8) ^ OGG_CRC_TABLE[((crc >>> 24) ^ byte) & 0xff]) >>> 0;
  }
  return crc >>> 0;
}

/**
 * Computes the 48 kHz sample duration of an Opus packet from its RFC 6716 TOC byte.
 */
export function opusPacketSamples48k(packet: Uint8Array): number {
  if (packet.length === 0) return 0;
  const b0 = packet[0];
  const config = (b0 >>> 3) & 0x1f;
  const code = b0 & 0x03;

  let frameSamples: number;
  if (config < 12) {
    frameSamples = [480, 960, 1920, 2880][config & 0x03];
  } else if (config < 16) {
    frameSamples = [480, 960][config & 0x01];
  } else {
    frameSamples = [120, 240, 480, 960][config & 0x03];
  }

  let frameCount: number;
  if (code === 0) {
    frameCount = 1;
  } else if (code === 1 || code === 2) {
    frameCount = 2;
  } else {
    frameCount = packet.length >= 2 ? Math.max(1, packet[1] & 0x3f) : 1;
  }

  return frameSamples * frameCount;
}

interface EbmlHeader {
  id: number;
  size: number;
  unknownSize: boolean;
  dataOffset: number;
}

function readEbmlId(bytes: Uint8Array, offset: number): { id: number; nextOffset: number } | null {
  if (offset >= bytes.length) return null;
  const first = bytes[offset];
  if (first === 0) return null;

  let len = 1;
  let mask = 0x80;
  while (len <= 4 && (first & mask) === 0) {
    mask >>>= 1;
    len++;
  }
  if (len > 4 || offset + len > bytes.length) return null;

  let id = 0;
  for (let i = 0; i < len; i++) {
    id = id * 256 + bytes[offset + i];
  }
  return { id, nextOffset: offset + len };
}

function readEbmlVint(
  bytes: Uint8Array,
  offset: number,
  allowUnknownSize: boolean,
): { value: number; unknown: boolean; nextOffset: number } | null {
  if (offset >= bytes.length) return null;
  const first = bytes[offset];
  if (first === 0) return null;

  let len = 1;
  let mask = 0x80;
  while (len <= 8 && (first & mask) === 0) {
    mask >>>= 1;
    len++;
  }
  if (len > 8 || offset + len > bytes.length) return null;

  let value = first & (mask - 1);
  let allOnes = value === mask - 1;
  for (let i = 1; i < len; i++) {
    const b = bytes[offset + i];
    if (b !== 0xff) allOnes = false;
    value = value * 256 + b;
  }

  if (allowUnknownSize && allOnes) {
    return { value: -1, unknown: true, nextOffset: offset + len };
  }
  return { value, unknown: false, nextOffset: offset + len };
}

function readEbmlHeader(bytes: Uint8Array, offset: number, limit: number): EbmlHeader | null {
  if (offset >= limit) return null;
  const idRes = readEbmlId(bytes, offset);
  if (!idRes || idRes.nextOffset > limit) return null;

  const sizeRes = readEbmlVint(bytes, idRes.nextOffset, true);
  if (!sizeRes || sizeRes.nextOffset > limit) return null;

  return {
    id: idRes.id,
    size: sizeRes.value,
    unknownSize: sizeRes.unknown,
    dataOffset: sizeRes.nextOffset,
  };
}

function readUnsignedInt(bytes: Uint8Array, start: number, end: number): number {
  let value = 0;
  for (let i = start; i < end; i++) {
    value = value * 256 + bytes[i];
  }
  return value;
}

interface OpusTrackInfo {
  trackNumber?: number;
  codecPrivate?: Uint8Array;
  channels: number;
}

interface ParsedWebmOpus {
  opusTrack: OpusTrackInfo | null;
  trackCount: number;
  hasNonOpusTrack: boolean;
  packets: Uint8Array[];
}

function parseTrackEntry(
  bytes: Uint8Array,
  start: number,
  end: number,
): { trackNumber?: number; codecId?: string; codecPrivate?: Uint8Array; channels: number } {
  let trackNumber: number | undefined;
  let codecId: string | undefined;
  let codecPrivate: Uint8Array | undefined;
  let channels = 1;

  let pos = start;
  while (pos < end) {
    const hdr = readEbmlHeader(bytes, pos, end);
    if (!hdr || hdr.unknownSize) break;
    const elemEnd = Math.min(end, hdr.dataOffset + hdr.size);

    if (hdr.id === ID_TRACK_NUMBER) {
      trackNumber = readUnsignedInt(bytes, hdr.dataOffset, elemEnd);
    } else if (hdr.id === ID_CODEC_ID) {
      codecId = textDecoder.decode(bytes.subarray(hdr.dataOffset, elemEnd)).replace(/\0+$/g, '');
    } else if (hdr.id === ID_CODEC_PRIVATE) {
      codecPrivate = bytes.slice(hdr.dataOffset, elemEnd);
    } else if (hdr.id === ID_AUDIO) {
      let aPos = hdr.dataOffset;
      while (aPos < elemEnd) {
        const aHdr = readEbmlHeader(bytes, aPos, elemEnd);
        if (!aHdr || aHdr.unknownSize) break;
        const aEnd = Math.min(elemEnd, aHdr.dataOffset + aHdr.size);
        if (aHdr.id === ID_CHANNELS) {
          channels = Math.max(1, readUnsignedInt(bytes, aHdr.dataOffset, aEnd));
        }
        aPos = aEnd;
      }
    }

    pos = elemEnd;
  }

  return { trackNumber, codecId, codecPrivate, channels };
}

function extractPacketsFromBlock(
  bytes: Uint8Array,
  start: number,
  end: number,
  state: ParsedWebmOpus,
): void {
  const trackVint = readEbmlVint(bytes, start, false);
  if (!trackVint) return;

  const headerEnd = trackVint.nextOffset + 3; // 2-byte int16 timecode + 1-byte flags
  if (headerEnd > end) return;

  const trackNum = trackVint.value;
  if (state.opusTrack?.trackNumber !== undefined) {
    if (trackNum !== state.opusTrack.trackNumber) return;
  } else if (state.hasNonOpusTrack || state.trackCount > 1) {
    return;
  }

  const flags = bytes[trackVint.nextOffset + 2];
  const lacing = (flags >>> 1) & 0x03;

  if (lacing === 0) {
    if (headerEnd < end) {
      state.packets.push(bytes.slice(headerEnd, end));
    }
    return;
  }

  // Handle Matroska/WebM laced blocks if encountered
  if (headerEnd >= end) return;
  const frameCount = bytes[headerEnd] + 1;
  let pos = headerEnd + 1;

  if (lacing === 2) {
    // Fixed-size lacing
    const remaining = end - pos;
    if (remaining <= 0 || frameCount <= 0 || remaining % frameCount !== 0) return;
    const frameSize = remaining / frameCount;
    for (let i = 0; i < frameCount; i++) {
      state.packets.push(bytes.slice(pos, pos + frameSize));
      pos += frameSize;
    }
    return;
  }

  const sizes: number[] = [];
  if (lacing === 1) {
    // Xiph lacing
    for (let i = 0; i < frameCount - 1; i++) {
      let len = 0;
      while (pos < end) {
        const b = bytes[pos++];
        len += b;
        if (b !== 255) break;
      }
      sizes.push(len);
    }
  } else if (lacing === 3) {
    // EBML lacing
    const firstSize = readEbmlVint(bytes, pos, false);
    if (!firstSize) return;
    pos = firstSize.nextOffset;
    let prev = firstSize.value;
    sizes.push(prev);

    for (let i = 1; i < frameCount - 1; i++) {
      const deltaVint = readEbmlVint(bytes, pos, false);
      if (!deltaVint) return;
      const lenBytes = deltaVint.nextOffset - pos;
      const bias = (1 << (7 * lenBytes - 1)) - 1;
      prev += deltaVint.value - bias;
      sizes.push(prev);
      pos = deltaVint.nextOffset;
    }
  }

  for (const size of sizes) {
    if (size < 0 || pos + size > end) return;
    state.packets.push(bytes.slice(pos, pos + size));
    pos += size;
  }
  if (pos < end) {
    state.packets.push(bytes.slice(pos, end));
  }
}

function parseCluster(
  bytes: Uint8Array,
  start: number,
  end: number,
  unknownSize: boolean,
  state: ParsedWebmOpus,
): number {
  let pos = start;
  while (pos < end) {
    const hdr = readEbmlHeader(bytes, pos, end);
    if (!hdr) break;

    if (unknownSize && SEGMENT_CHILD_IDS.has(hdr.id)) {
      return pos;
    }
    if (hdr.unknownSize) break;

    const elemEnd = Math.min(end, hdr.dataOffset + hdr.size);
    if (hdr.id === ID_SIMPLE_BLOCK) {
      extractPacketsFromBlock(bytes, hdr.dataOffset, elemEnd, state);
    } else if (hdr.id === ID_BLOCK_GROUP) {
      let bgPos = hdr.dataOffset;
      while (bgPos < elemEnd) {
        const bgHdr = readEbmlHeader(bytes, bgPos, elemEnd);
        if (!bgHdr || bgHdr.unknownSize) break;
        const bgEnd = Math.min(elemEnd, bgHdr.dataOffset + bgHdr.size);
        if (bgHdr.id === ID_BLOCK) {
          extractPacketsFromBlock(bytes, bgHdr.dataOffset, bgEnd, state);
        }
        bgPos = bgEnd;
      }
    }
    pos = elemEnd;
  }
  return pos;
}

function parseWebmOpus(bytes: Uint8Array): ParsedWebmOpus | null {
  if (
    bytes.length < 4 ||
    bytes[0] !== 0x1a ||
    bytes[1] !== 0x45 ||
    bytes[2] !== 0xdf ||
    bytes[3] !== 0xa3
  ) {
    return null;
  }

  const state: ParsedWebmOpus = {
    opusTrack: null,
    trackCount: 0,
    hasNonOpusTrack: false,
    packets: [],
  };

  let pos = 0;
  while (pos < bytes.length) {
    const topHdr = readEbmlHeader(bytes, pos, bytes.length);
    if (!topHdr) break;

    const topEnd = topHdr.unknownSize
      ? bytes.length
      : Math.min(bytes.length, topHdr.dataOffset + topHdr.size);

    if (topHdr.id === ID_EBML) {
      pos = topEnd;
      continue;
    }

    if (topHdr.id === ID_SEGMENT) {
      let segPos = topHdr.dataOffset;
      while (segPos < topEnd) {
        const segHdr = readEbmlHeader(bytes, segPos, topEnd);
        if (!segHdr) break;

        if (segHdr.id === ID_CLUSTER) {
          const clusterEnd = segHdr.unknownSize
            ? topEnd
            : Math.min(topEnd, segHdr.dataOffset + segHdr.size);
          const nextPos = parseCluster(
            bytes,
            segHdr.dataOffset,
            clusterEnd,
            segHdr.unknownSize,
            state,
          );
          segPos = segHdr.unknownSize ? nextPos : clusterEnd;
          continue;
        }

        if (segHdr.unknownSize) break;
        const childEnd = Math.min(topEnd, segHdr.dataOffset + segHdr.size);

        if (segHdr.id === ID_TRACKS) {
          let tPos = segHdr.dataOffset;
          while (tPos < childEnd) {
            const tHdr = readEbmlHeader(bytes, tPos, childEnd);
            if (!tHdr || tHdr.unknownSize) break;
            const entryEnd = Math.min(childEnd, tHdr.dataOffset + tHdr.size);
            if (tHdr.id === ID_TRACK_ENTRY) {
              state.trackCount++;
              const entry = parseTrackEntry(bytes, tHdr.dataOffset, entryEnd);
              if (entry.codecId === 'A_OPUS') {
                state.opusTrack = {
                  trackNumber: entry.trackNumber,
                  codecPrivate: entry.codecPrivate,
                  channels: entry.channels,
                };
              } else if (entry.codecId) {
                state.hasNonOpusTrack = true;
              }
            }
            tPos = entryEnd;
          }
        }

        segPos = childEnd;
      }
      pos = topEnd;
      continue;
    }

    if (topHdr.unknownSize) break;
    pos = topEnd;
  }

  return state;
}

function buildOggPage(
  headerType: number,
  granulePosition: bigint,
  serialNumber: number,
  pageSequence: number,
  packets: Uint8Array[],
): Uint8Array {
  const segments: number[] = [];
  let payloadLength = 0;

  for (const pkt of packets) {
    payloadLength += pkt.length;
    let remaining = pkt.length;
    while (remaining >= 255) {
      segments.push(255);
      remaining -= 255;
    }
    segments.push(remaining);
  }

  const headerSize = 27 + segments.length;
  const page = new Uint8Array(headerSize + payloadLength);
  const view = new DataView(page.buffer);

  page[0] = 0x4f; // 'O'
  page[1] = 0x67; // 'g'
  page[2] = 0x67; // 'g'
  page[3] = 0x53; // 'S'
  page[4] = 0x00; // Version
  page[5] = headerType & 0xff;
  view.setBigUint64(6, granulePosition, true);
  view.setUint32(14, serialNumber >>> 0, true);
  view.setUint32(18, pageSequence >>> 0, true);
  view.setUint32(22, 0, true); // CRC placeholder
  page[26] = segments.length;

  for (let i = 0; i < segments.length; i++) {
    page[27 + i] = segments[i];
  }

  let offset = headerSize;
  for (const pkt of packets) {
    page.set(pkt, offset);
    offset += pkt.length;
  }

  const crc = oggCrc32(page);
  view.setUint32(22, crc, true);
  return page;
}

function buildOpusHead(channels: number): Uint8Array {
  const head = new Uint8Array(19);
  head.set(textEncoder.encode('OpusHead'), 0);
  head[8] = 1; // Version
  head[9] = Math.max(1, Math.min(255, channels || 1));
  const view = new DataView(head.buffer);
  view.setUint16(10, 312, true); // Standard 48 kHz pre-skip
  view.setUint32(12, 48000, true); // Input sample rate
  view.setInt16(16, 0, true); // Output gain
  head[18] = 0; // Channel mapping family 0
  return head;
}

function buildOpusTags(): Uint8Array {
  const vendor = textEncoder.encode('wa-sound-stickers');
  const tags = new Uint8Array(8 + 4 + vendor.length + 4);
  tags.set(textEncoder.encode('OpusTags'), 0);
  const view = new DataView(tags.buffer);
  view.setUint32(8, vendor.length, true);
  tags.set(vendor, 12);
  view.setUint32(12 + vendor.length, 0, true); // 0 user comments
  return tags;
}

function randomSerial(): number {
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const arr = new Uint32Array(1);
    crypto.getRandomValues(arr);
    return arr[0] || 0x57415353;
  }
  return (Math.floor(Math.random() * 0xffffffff) >>> 0) || 0x57415353;
}

function countPacketSegments(packetLength: number): number {
  return Math.floor(packetLength / 255) + 1;
}

/**
 * Remuxes a WebM/Matroska container holding an Opus audio track into an RFC 7845
 * Ogg Opus stream without re-encoding. Returns null if the input is not valid
 * WebM or contains no Opus packets.
 */
export function remuxWebmOpusToOgg(webmBytes: Uint8Array): Uint8Array | null {
  const parsed = parseWebmOpus(webmBytes);
  if (!parsed || parsed.packets.length === 0) {
    return null;
  }

  let opusHead: Uint8Array;
  const cp = parsed.opusTrack?.codecPrivate;
  if (
    cp &&
    cp.length >= 19 &&
    textDecoder.decode(cp.subarray(0, 8)) === 'OpusHead'
  ) {
    opusHead = cp.slice();
  } else {
    opusHead = buildOpusHead(parsed.opusTrack?.channels ?? 1);
  }

  const headView = new DataView(opusHead.buffer, opusHead.byteOffset, opusHead.byteLength);
  const preSkip = headView.getUint16(10, true);
  const opusTags = buildOpusTags();
  const serial = randomSerial();

  const pages: Uint8Array[] = [];
  let pageSeq = 0;

  // Page 0: BOS OpusHead
  pages.push(buildOggPage(0x02, 0n, serial, pageSeq++, [opusHead]));
  // Page 1: OpusTags
  pages.push(buildOggPage(0x00, 0n, serial, pageSeq++, [opusTags]));

  let runningGranule = BigInt(preSkip);
  let batch: Uint8Array[] = [];
  let batchSegments = 0;

  for (let i = 0; i < parsed.packets.length; i++) {
    const pkt = parsed.packets[i];
    const pktSegs = countPacketSegments(pkt.length);

    if (
      batch.length > 0 &&
      (batchSegments + pktSegs > 200 || batch.length >= 20)
    ) {
      pages.push(buildOggPage(0x00, runningGranule, serial, pageSeq++, batch));
      batch = [];
      batchSegments = 0;
    }

    batch.push(pkt);
    batchSegments += pktSegs;
    runningGranule += BigInt(opusPacketSamples48k(pkt));
  }

  if (batch.length > 0) {
    pages.push(buildOggPage(0x04, runningGranule, serial, pageSeq++, batch));
  }

  let totalBytes = 0;
  for (const p of pages) totalBytes += p.length;
  const out = new Uint8Array(totalBytes);
  let offset = 0;
  for (const p of pages) {
    out.set(p, offset);
    offset += p.length;
  }

  return out;
}
