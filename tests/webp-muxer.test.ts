import { describe, expect, it } from 'vitest';
import {
  buildWhatsAppExifPayload,
  muxAnimatedWebp,
  parseStillWebpPayload,
} from '../src/core/webp-muxer';

function makeSyntheticVp8Webp(width: number, height: number, extraLen = 0): Uint8Array {
  // Minimum 10-byte VP8 keyframe payload: 3-byte tag + 0x9D 0x01 0x2A + w16 + h16
  const vp8Payload = new Uint8Array(10 + extraLen);
  vp8Payload[0] = 0x10;
  vp8Payload[3] = 0x9d;
  vp8Payload[4] = 0x01;
  vp8Payload[5] = 0x2a;
  vp8Payload[6] = width & 0xff;
  vp8Payload[7] = (width >>> 8) & 0x3f;
  vp8Payload[8] = height & 0xff;
  vp8Payload[9] = (height >>> 8) & 0x3f;

  const pad = vp8Payload.length % 2;
  const out = new Uint8Array(12 + 8 + vp8Payload.length + pad);
  const view = new DataView(out.buffer);
  out.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
  view.setUint32(4, out.length - 8, true);
  out.set([0x57, 0x45, 0x42, 0x50], 8); // WEBP
  out.set([0x56, 0x50, 0x38, 0x20], 12); // "VP8 "
  view.setUint32(16, vp8Payload.length, true);
  out.set(vp8Payload, 20);
  return out;
}

function makeSyntheticVp8lWebp(width: number, height: number, withAlpha = false): Uint8Array {
  const payload = new Uint8Array(7); // Odd length tests RIFF even padding
  payload[0] = 0x2f;
  const packed = ((width - 1) & 0x3fff) | (((height - 1) & 0x3fff) << 14) | (withAlpha ? 1 << 28 : 0);
  new DataView(payload.buffer).setUint32(1, packed, true);

  const out = new Uint8Array(12 + 8 + payload.length + 1);
  const view = new DataView(out.buffer);
  out.set([0x52, 0x49, 0x46, 0x46], 0);
  view.setUint32(4, out.length - 8, true);
  out.set([0x57, 0x45, 0x42, 0x50], 8);
  out.set([0x56, 0x50, 0x38, 0x4c], 12); // "VP8L"
  view.setUint32(16, payload.length, true);
  out.set(payload, 20);
  return out;
}

function listTopChunks(webp: Uint8Array): Array<{ fourCC: string; size: number; payload: Uint8Array }> {
  const view = new DataView(webp.buffer, webp.byteOffset, webp.byteLength);
  const chunks: Array<{ fourCC: string; size: number; payload: Uint8Array }> = [];
  let offset = 12;
  while (offset + 8 <= webp.length) {
    const fourCC = String.fromCharCode(
      webp[offset],
      webp[offset + 1],
      webp[offset + 2],
      webp[offset + 3],
    );
    const size = view.getUint32(offset + 4, true);
    const payload = webp.subarray(offset + 8, offset + 8 + size);
    chunks.push({ fourCC, size, payload });
    offset += 8 + size + (size % 2);
  }
  return chunks;
}

describe('webp-muxer', () => {
  it('parses VP8 and VP8L still WebP payloads accurately', () => {
    const vp8 = makeSyntheticVp8Webp(512, 512, 1); // 11-byte odd payload
    const parsedVp8 = parseStillWebpPayload(vp8);
    expect(parsedVp8.width).toBe(512);
    expect(parsedVp8.height).toBe(512);
    expect(parsedVp8.bitstreamFourCC).toBe('VP8 ');
    expect(parsedVp8.bitstreamData.length).toBe(11);

    const vp8l = makeSyntheticVp8lWebp(512, 512, true);
    const parsedVp8l = parseStillWebpPayload(vp8l);
    expect(parsedVp8l.width).toBe(512);
    expect(parsedVp8l.height).toBe(512);
    expect(parsedVp8l.bitstreamFourCC).toBe('VP8L');
    expect(parsedVp8l.hasAlpha).toBe(true);
  });

  it('builds a valid WhatsApp EXIF chunk with TIFF header and UTF-8 JSON', () => {
    const exif = buildWhatsAppExifPayload({
      packId: 'test-pack',
      packName: 'Demo Sound Pack',
      publisher: 'WA Studio',
      emojis: ['🔊', '😂'],
    });
    expect(String.fromCharCode(exif[0], exif[1])).toBe('II');
    const view = new DataView(exif.buffer, exif.byteOffset, exif.byteLength);
    expect(view.getUint16(10, true)).toBe(0x5741);
    const jsonLen = view.getUint32(14, true);
    const jsonStr = new TextDecoder().decode(exif.subarray(22, 22 + jsonLen));
    const parsed = JSON.parse(jsonStr);
    expect(parsed['sticker-pack-id']).toBe('test-pack');
    expect(parsed['sticker-pack-name']).toBe('Demo Sound Pack');
    expect(parsed['animated-sticker-pack']).toBe(1);
    expect(parsed.emojis).toEqual(['🔊', '😂']);
  });

  it('muxes multi-frame 512x512 animated WebP with valid RIFF sizes and min 8ms frame duration', () => {
    const frame1 = makeSyntheticVp8Webp(512, 512, 3);
    const frame2 = makeSyntheticVp8lWebp(512, 512, false);

    const muxed = muxAnimatedWebp(
      [
        { webpBytes: frame1, durationMs: 3 }, // Clamped to >= 8ms
        { webpBytes: frame2, durationMs: 120 },
      ],
      {
        width: 512,
        height: 512,
        loopCount: 0,
        exif: {
          packId: 'p1',
          packName: 'Pack 1',
          publisher: 'Pub',
          emojis: ['🔊'],
        },
      },
    );

    const view = new DataView(muxed.buffer, muxed.byteOffset, muxed.byteLength);
    expect(String.fromCharCode(...muxed.subarray(0, 4))).toBe('RIFF');
    expect(view.getUint32(4, true)).toBe(muxed.length - 8);
    expect(String.fromCharCode(...muxed.subarray(8, 12))).toBe('WEBP');

    const chunks = listTopChunks(muxed);
    expect(chunks.map((c) => c.fourCC)).toEqual(['VP8X', 'ANIM', 'ANMF', 'ANMF', 'EXIF']);

    const vp8x = chunks[0].payload;
    expect((vp8x[0] & 0x02) !== 0).toBe(true); // Animation bit
    expect((vp8x[0] & 0x08) !== 0).toBe(true); // EXIF bit
    const canvasW = (vp8x[4] | (vp8x[5] << 8) | (vp8x[6] << 16)) + 1;
    const canvasH = (vp8x[7] | (vp8x[8] << 8) | (vp8x[9] << 16)) + 1;
    expect(canvasW).toBe(512);
    expect(canvasH).toBe(512);

    const anmf1 = chunks[2].payload;
    const dur1 = anmf1[12] | (anmf1[13] << 8) | (anmf1[14] << 16);
    expect(dur1).toBe(8);

    const anmf2 = chunks[3].payload;
    const dur2 = anmf2[12] | (anmf2[13] << 8) | (anmf2[14] << 16);
    expect(dur2).toBe(120);
  });
});
