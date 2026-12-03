import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const rootDir = join(__dirname, '..');

describe('Chrome Web Store manifest, locales, and icons', () => {
  it('manifest.json conforms to MV3 and matches package.json version', () => {
    const pkg = JSON.parse(readFileSync(join(rootDir, 'package.json'), 'utf8'));
    const manifest = JSON.parse(readFileSync(join(rootDir, 'src', 'manifest.json'), 'utf8'));

    expect(manifest.manifest_version).toBe(3);
    expect(manifest.version).toBe(pkg.version);
    expect(manifest.permissions).toEqual(['storage']);
    expect(manifest.host_permissions).toEqual(['https://web.whatsapp.com/*']);

    const segments = String(manifest.version).split('.').map(Number);
    expect(segments.length).toBeGreaterThanOrEqual(1);
    expect(segments.length).toBeLessThanOrEqual(4);
    for (const seg of segments) {
      expect(Number.isInteger(seg)).toBe(true);
      expect(seg).toBeGreaterThanOrEqual(0);
      expect(seg).toBeLessThanOrEqual(65535);
    }
  });

  it('locale names and descriptions obey CWS character limits', () => {
    for (const locale of ['es', 'en']) {
      const messages = JSON.parse(
        readFileSync(join(rootDir, 'src', '_locales', locale, 'messages.json'), 'utf8'),
      );
      expect(messages.extName.message.length).toBeGreaterThan(0);
      expect(messages.extName.message.length).toBeLessThanOrEqual(75);
      expect(messages.extDescription.message.length).toBeGreaterThan(0);
      expect(messages.extDescription.message.length).toBeLessThanOrEqual(132);
    }
  });

  it('PNG icons have valid headers and exact required dimensions', () => {
    for (const size of [16, 32, 48, 128]) {
      const buf = readFileSync(join(rootDir, 'src', 'icons', `icon-${size}.png`));
      expect(buf.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
      expect(buf.readUInt32BE(16)).toBe(size);
      expect(buf.readUInt32BE(20)).toBe(size);
    }
  });
});
