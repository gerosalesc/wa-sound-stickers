import { describe, expect, it } from 'vitest';
import { base64ToUint8, uint8ToBase64 } from '../src/core/base64';

describe('base64 chunked helpers', () => {
  it('handles empty buffers and data URL prefixes', () => {
    expect(uint8ToBase64(new Uint8Array(0))).toBe('');
    expect(base64ToUint8('')).toEqual(new Uint8Array(0));

    const sample = new Uint8Array([1, 2, 3, 250, 254, 255]);
    const b64 = uint8ToBase64(sample);
    expect(base64ToUint8(`data:image/webp;base64,${b64}`)).toEqual(sample);
  });

  it('round-trips large buffers (> 120 KB) across multiple 32 KB slices', () => {
    const size = 128 * 1024 + 17;
    const src = new Uint8Array(size);
    for (let i = 0; i < size; i++) {
      src[i] = (i * 31 + 7) & 0xff;
    }

    const encoded = uint8ToBase64(src);
    const decoded = base64ToUint8(encoded);
    expect(decoded.length).toBe(src.length);
    expect(decoded).toEqual(src);
  });
});
