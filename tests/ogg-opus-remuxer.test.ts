import { describe, expect, it } from 'vitest';
import {
  oggCrc32,
  opusPacketSamples48k,
  remuxWebmOpusToOgg,
} from '../src/core/ogg-opus-remuxer';

const enc = new TextEncoder();
const dec = new TextDecoder();

function ebmlIdBytes(id: number): Uint8Array {
  if (id <= 0xff) return new Uint8Array([id]);
  if (id <= 0xffff) return new Uint8Array([(id >>> 8) & 0xff, id & 0xff]);
  if (id <= 0xffffff) return new Uint8Array([(id >>> 16) & 0xff, (id >>> 8) & 0xff, id & 0xff]);
  return new Uint8Array([(id >>> 24) & 0xff, (id >>> 16) & 0xff, (id >>> 8) & 0xff, id & 0xff]);
}

function ebmlSizeVint(size: number): Uint8Array {
  if (size < 0x7f) return new Uint8Array([0x80 | size]);
  if (size < 0x3fff) return new Uint8Array([0x40 | (size >>> 8), size & 0xff]);
  return new Uint8Array([0x20 | (size >>> 16), (size >>> 8) & 0xff, size & 0xff]);
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((acc, p) => acc + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

function ebmlElem(id: number, payload: Uint8Array): Uint8Array {
  return concat(ebmlIdBytes(id), ebmlSizeVint(payload.length), payload);
}

function ebmlUnknownElem(id: number, payload: Uint8Array): Uint8Array {
  const unknownVint = new Uint8Array([0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]);
  return concat(ebmlIdBytes(id), unknownVint, payload);
}

function makeSimpleBlock(trackNum: number, timecodeMs: number, packet: Uint8Array): Uint8Array {
  const hdr = new Uint8Array(4);
  hdr[0] = 0x80 | trackNum;
  hdr[1] = (timecodeMs >>> 8) & 0xff;
  hdr[2] = timecodeMs & 0xff;
  hdr[3] = 0x80; // Keyframe flag, no lacing
  return ebmlElem(0xa3, concat(hdr, packet));
}

function makeBlockGroup(trackNum: number, timecodeMs: number, packet: Uint8Array): Uint8Array {
  const hdr = new Uint8Array(4);
  hdr[0] = 0x80 | trackNum;
  hdr[1] = (timecodeMs >>> 8) & 0xff;
  hdr[2] = timecodeMs & 0xff;
  hdr[3] = 0x00;
  return ebmlElem(0xa0, ebmlElem(0xa1, concat(hdr, packet)));
}

function makeOpusHead(channels = 1, preSkip = 312): Uint8Array {
  const head = new Uint8Array(19);
  head.set(enc.encode('OpusHead'), 0);
  head[8] = 1;
  head[9] = channels;
  const view = new DataView(head.buffer);
  view.setUint16(10, preSkip, true);
  view.setUint32(12, 48000, true);
  view.setInt16(16, 0, true);
  head[18] = 0;
  return head;
}

interface ParsedOggPage {
  headerType: number;
  granule: bigint;
  serial: number;
  sequence: number;
  storedCrc: number;
  computedCrc: number;
  lacing: number[];
  packets: Uint8Array[];
}

function parseOggPages(ogg: Uint8Array): ParsedOggPage[] {
  const pages: ParsedOggPage[] = [];
  const view = new DataView(ogg.buffer, ogg.byteOffset, ogg.byteLength);
  let pos = 0;

  while (pos < ogg.length) {
    expect(dec.decode(ogg.subarray(pos, pos + 4))).toBe('OggS');
    expect(ogg[pos + 4]).toBe(0);
    const headerType = ogg[pos + 5];
    const granule = view.getBigUint64(pos + 6, true);
    const serial = view.getUint32(pos + 14, true);
    const sequence = view.getUint32(pos + 18, true);
    const storedCrc = view.getUint32(pos + 22, true);
    const segCount = ogg[pos + 26];

    const lacing: number[] = [];
    let bodyLen = 0;
    for (let i = 0; i < segCount; i++) {
      const val = ogg[pos + 27 + i];
      lacing.push(val);
      bodyLen += val;
    }

    const bodyStart = pos + 27 + segCount;
    const pageEnd = bodyStart + bodyLen;
    const pageSlice = ogg.subarray(pos, pageEnd);
    const computedCrc = oggCrc32(pageSlice);

    const packets: Uint8Array[] = [];
    let pktOffset = bodyStart;
    let currentSize = 0;
    for (const seg of lacing) {
      currentSize += seg;
      if (seg < 255) {
        packets.push(ogg.slice(pktOffset, pktOffset + currentSize));
        pktOffset += currentSize;
        currentSize = 0;
      }
    }

    pages.push({
      headerType,
      granule,
      serial,
      sequence,
      storedCrc,
      computedCrc,
      lacing,
      packets,
    });

    pos = pageEnd;
  }

  return pages;
}

describe('ogg-opus-remuxer', () => {
  it('computes valid Ogg CRC-32 with zeroed checksum field', () => {
    const page = new Uint8Array(40);
    page.set(enc.encode('OggS'), 0);
    page[26] = 1;
    page[27] = 12;
    for (let i = 28; i < 40; i++) page[i] = i;

    const crc1 = oggCrc32(page);
    expect(crc1).not.toBe(0);

    // Mutating bytes 22..25 (stored CRC field) must not change computed CRC
    const withStoredCrc = page.slice();
    new DataView(withStoredCrc.buffer).setUint32(22, crc1, true);
    expect(oggCrc32(withStoredCrc)).toBe(crc1);

    // Mutating payload byte must change CRC
    const mutated = withStoredCrc.slice();
    mutated[30] ^= 0x01;
    expect(oggCrc32(mutated)).not.toBe(crc1);
  });

  it('calculates 48 kHz packet durations across SILK, Hybrid, and CELT TOC configs', () => {
    expect(opusPacketSamples48k(new Uint8Array(0))).toBe(0);

    // SILK NB/MB/WB configs 0..11
    expect(opusPacketSamples48k(new Uint8Array([(0 << 3) | 0]))).toBe(480); // 10ms x1
    expect(opusPacketSamples48k(new Uint8Array([(1 << 3) | 1]))).toBe(1920); // 20ms x2
    expect(opusPacketSamples48k(new Uint8Array([(2 << 3) | 2]))).toBe(3840); // 40ms x2
    expect(opusPacketSamples48k(new Uint8Array([(3 << 3) | 0]))).toBe(2880); // 60ms x1
    expect(opusPacketSamples48k(new Uint8Array([(8 << 3) | 3, 4]))).toBe(1920); // 10ms x4
    expect(opusPacketSamples48k(new Uint8Array([(9 << 3) | 3, 4]))).toBe(3840); // 20ms x4

    // Hybrid SWB/FB configs 12..15
    expect(opusPacketSamples48k(new Uint8Array([(12 << 3) | 0]))).toBe(480); // 10ms x1
    expect(opusPacketSamples48k(new Uint8Array([(15 << 3) | 1]))).toBe(1920); // 20ms x2

    // CELT configs 16..31
    expect(opusPacketSamples48k(new Uint8Array([(16 << 3) | 0]))).toBe(120); // 2.5ms x1
    expect(opusPacketSamples48k(new Uint8Array([(17 << 3) | 0]))).toBe(240); // 5ms x1
    expect(opusPacketSamples48k(new Uint8Array([(28 << 3) | 3, 0x83]))).toBe(360); // 2.5ms x3
    expect(opusPacketSamples48k(new Uint8Array([(31 << 3) | 0]))).toBe(960); // 20ms x1
  });

  it('remuxes Chrome-style unknown-size WebM Opus into RFC 7845 Ogg Opus pages', () => {
    const pkt1 = new Uint8Array(40).fill(0x11);
    pkt1[0] = (9 << 3) | 0; // SILK WB 20ms = 960 samples

    const pkt2 = new Uint8Array(310).fill(0x22); // >255 bytes -> [255, 55] lacing
    pkt2[0] = (31 << 3) | 0; // CELT FB 20ms = 960 samples

    const pkt3 = new Uint8Array(255).fill(0x33); // Exact 255 bytes -> [255, 0] lacing
    pkt3[0] = (12 << 3) | 1; // Hybrid SWB 10ms x2 = 960 samples

    const pkt4 = new Uint8Array(25).fill(0x44);
    pkt4[0] = (3 << 3) | 0; // SILK 60ms = 2880 samples

    const ebmlHeader = ebmlElem(0x1a45dfa3, ebmlElem(0x4282, enc.encode('webm')));
    const trackEntry = ebmlElem(
      0xae,
      concat(
        ebmlElem(0xd7, new Uint8Array([1])),
        ebmlElem(0x86, enc.encode('A_OPUS')),
        ebmlElem(0x63a2, makeOpusHead(1, 312)),
        ebmlElem(0xe1, ebmlElem(0x9f, new Uint8Array([1]))),
      ),
    );
    const tracks = ebmlElem(0x1654ae6b, trackEntry);
    const cluster1 = ebmlUnknownElem(
      0x1f43b675,
      concat(
        ebmlElem(0xe7, new Uint8Array([0])),
        makeSimpleBlock(1, 0, pkt1),
        makeSimpleBlock(1, 20, pkt2),
      ),
    );
    const cluster2 = ebmlUnknownElem(
      0x1f43b675,
      concat(
        ebmlElem(0xe7, new Uint8Array([40])),
        makeSimpleBlock(1, 0, pkt3),
        makeBlockGroup(1, 20, pkt4),
      ),
    );
    const segment = ebmlUnknownElem(0x18538067, concat(tracks, cluster1, cluster2));
    const webm = concat(ebmlHeader, segment);

    const ogg = remuxWebmOpusToOgg(webm);
    expect(ogg).not.toBeNull();

    const pages = parseOggPages(ogg!);
    expect(pages.length).toBe(3);

    // Every page has valid CRC-32, sequential page number, and consistent stream serial
    const serial = pages[0].serial;
    pages.forEach((p, idx) => {
      expect(p.serial).toBe(serial);
      expect(p.sequence).toBe(idx);
      expect(p.storedCrc).toBe(p.computedCrc);
    });

    // Page 0: BOS OpusHead
    expect(pages[0].headerType).toBe(0x02);
    expect(pages[0].granule).toBe(0n);
    expect(dec.decode(pages[0].packets[0].subarray(0, 8))).toBe('OpusHead');

    // Page 1: OpusTags
    expect(pages[1].headerType).toBe(0x00);
    expect(pages[1].granule).toBe(0n);
    expect(dec.decode(pages[1].packets[0].subarray(0, 8))).toBe('OpusTags');

    // Page 2: EOS audio page with all 4 packets intact and cumulative 48kHz granule
    expect(pages[2].headerType).toBe(0x04);
    expect(pages[2].lacing).toEqual([40, 255, 55, 255, 0, 25]);
    expect(pages[2].packets).toEqual([pkt1, pkt2, pkt3, pkt4]);
    expect(pages[2].granule).toBe(BigInt(312 + 960 + 960 + 960 + 2880));
  });

  it('returns null for invalid, non-WebM, or packetless inputs', () => {
    expect(remuxWebmOpusToOgg(new Uint8Array(0))).toBeNull();
    expect(remuxWebmOpusToOgg(enc.encode('not a webm file'))).toBeNull();

    // Valid EBML header with non-Opus track and no Opus packets
    const ebmlHeader = ebmlElem(0x1a45dfa3, ebmlElem(0x4282, enc.encode('webm')));
    const videoTrack = ebmlElem(
      0xae,
      concat(ebmlElem(0xd7, new Uint8Array([1])), ebmlElem(0x86, enc.encode('V_VP8'))),
    );
    const segment = ebmlElem(
      0x18538067,
      concat(
        ebmlElem(0x1654ae6b, videoTrack),
        ebmlElem(0x1f43b675, makeSimpleBlock(1, 0, new Uint8Array([1, 2, 3, 4]))),
      ),
    );
    expect(remuxWebmOpusToOgg(concat(ebmlHeader, segment))).toBeNull();
  });
});
