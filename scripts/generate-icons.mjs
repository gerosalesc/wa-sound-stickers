import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ICONS_DIR = join(__dirname, '..', 'src', 'icons');
const STORE_ASSETS_DIR = join(__dirname, '..', 'store', 'assets');
const SIZES = [16, 32, 48, 128];

const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.allocUnsafe(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.allocUnsafe(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePngRgba(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdr = Buffer.allocUnsafe(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4 + 1;
  const raw = Buffer.allocUnsafe(stride * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * stride;
    raw[rowStart] = 0; // filter None
    rgba.copy(raw, rowStart + 1, y * width * 4, (y + 1) * width * 4);
  }

  const compressed = deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function sdRoundedBox(px, py, bx, by, r) {
  const dx = Math.abs(px) - bx + r;
  const dy = Math.abs(py) - by + r;
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - r;
}

function blendPixel(buf, idx, r, g, b, alpha) {
  const a = clamp(alpha, 0, 1);
  const inv = 1 - a;
  const prevA = buf[idx + 3] / 255;
  const outA = a + prevA * inv;
  if (outA <= 0) {
    buf[idx] = buf[idx + 1] = buf[idx + 2] = buf[idx + 3] = 0;
    return;
  }
  buf[idx] = Math.round((r * a + buf[idx] * prevA * inv) / outA);
  buf[idx + 1] = Math.round((g * a + buf[idx + 1] * prevA * inv) / outA);
  buf[idx + 2] = Math.round((b * a + buf[idx + 2] * prevA * inv) / outA);
  buf[idx + 3] = Math.round(outA * 255);
}

function renderIcon(size) {
  const buf = Buffer.alloc(size * size * 4, 0);
  const aa = 1.4 / size;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // Normalized coordinates in [-1, 1]
      const nx = ((x + 0.5) / size) * 2 - 1;
      const ny = ((y + 0.5) / size) * 2 - 1;
      const idx = (y * size + x) * 4;

      // Outer rounded sticker badge
      const badgeDist = sdRoundedBox(nx, ny, 0.88, 0.88, 0.34);
      const badgeAlpha = 1 - smoothstep(-aa, aa, badgeDist);
      if (badgeAlpha <= 0) continue;

      // Diagonal emerald/teal gradient
      const gradT = clamp((nx + ny + 2) / 4, 0, 1);
      const bgR = Math.round(0 * (1 - gradT) + 0 * gradT);
      const bgG = Math.round(188 * (1 - gradT) + 128 * gradT);
      const bgB = Math.round(145 * (1 - gradT) + 105 * gradT);
      blendPixel(buf, idx, bgR, bgG, bgB, badgeAlpha);

      // Folded bottom-right sticker corner highlight
      const foldLine = nx + ny - 1.18;
      if (foldLine > 0) {
        const foldAlpha = smoothstep(0, aa * 1.5, foldLine) * badgeAlpha * 0.28;
        blendPixel(buf, idx, 255, 255, 255, foldAlpha);
      }

      // Speaker icon (left side, white)
      const inSpeakerCone =
        nx >= -0.46 &&
        nx <= -0.10 &&
        Math.abs(ny) <=
          (nx < -0.28
            ? 0.20
            : 0.20 + ((-0.28 - nx) * -0.24) / 0.18);
      // Simpler exact polygon for speaker box + cone
      const boxDist = sdRoundedBox(nx + 0.36, ny, 0.13, 0.17, 0.04);
      let speakerAlpha = 1 - smoothstep(-aa, aa, boxDist);

      if (nx >= -0.32 && nx <= -0.06) {
        const t = (nx + 0.32) / 0.26;
        const halfH = 0.17 + t * 0.23;
        const coneDist = Math.abs(ny) - halfH;
        const edgeLeft = -0.32 - nx;
        const edgeRight = nx - -0.06;
        const dCone = Math.max(coneDist, edgeLeft, edgeRight);
        speakerAlpha = Math.max(speakerAlpha, 1 - smoothstep(-aa, aa, dCone));
      }
      if (speakerAlpha > 0) {
        blendPixel(buf, idx, 255, 255, 255, speakerAlpha * badgeAlpha);
      }

      // Sound waves (right of speaker, crisp white arcs)
      const cx = -0.08;
      const distFromOrigin = Math.hypot(nx - cx, ny);
      const angle = Math.abs(Math.atan2(ny, nx - cx));
      if (nx > cx + 0.04 && angle < 0.78) {
        const halfStroke = size <= 16 ? 0.055 : 0.045;
        for (const radius of [0.28, 0.48, 0.68]) {
          const ringDist = Math.abs(distFromOrigin - radius) - halfStroke;
          const capDist = (angle - 0.72) * radius;
          const waveDist = Math.max(ringDist, capDist);
          const waveAlpha = 1 - smoothstep(-aa, aa, waveDist);
          if (waveAlpha > 0) {
            blendPixel(buf, idx, 232, 255, 248, waveAlpha * badgeAlpha);
          }
        }
      }
    }
  }

  return encodePngRgba(size, size, buf);
}

mkdirSync(ICONS_DIR, { recursive: true });
for (const size of SIZES) {
  const png = renderIcon(size);
  const outPath = join(ICONS_DIR, `icon-${size}.png`);
  writeFileSync(outPath, png);
  console.log(`Generated ${outPath} (${png.length} bytes)`);
}

mkdirSync(STORE_ASSETS_DIR, { recursive: true });
const edgeLogoPng = renderIcon(300);
const edgeLogoPath = join(STORE_ASSETS_DIR, 'edge-logo-300.png');
writeFileSync(edgeLogoPath, edgeLogoPng);
console.log(`Generated ${edgeLogoPath} (${edgeLogoPng.length} bytes)`);
