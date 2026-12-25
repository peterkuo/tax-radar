// Original TaxRadar icon: deep teal tile with rounded receipt outline, dual QR corners, and amber radar line.
import { deflateSync, crc32 } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';

function u32(n) {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n >>> 0);
  return b;
}

function chunk(type, data) {
  const input = Buffer.concat([Buffer.from(type), data]);
  return Buffer.concat([u32(data.length), input, u32(crc32(input))]);
}

function insideRoundRect(x, y, rx, ry, rw, rh, rad) {
  if (x < rx || x > rx + rw || y < ry || y > ry + rh) return false;
  const cx = x < rx + rad ? rx + rad : x > rx + rw - rad ? rx + rw - rad : x;
  const cy = y < ry + rad ? ry + rad : y > ry + rh - rad ? ry + rh - rad : y;
  return (x - cx) ** 2 + (y - cy) ** 2 <= rad * rad;
}

function isFinderPixel(px, py, ox, oy, size) {
  const x = (px - ox) / size;
  const y = (py - oy) / size;
  if (x < 0 || x > 1 || y < 0 || y > 1) return false;
  const edge = Math.min(x, 1 - x, y, 1 - y);
  if (edge < 0.145) return true;
  if (x > 0.28 && x < 0.72 && y > 0.28 && y < 0.72) return true;
  return false;
}

function pixelColor(u, v) {
  // Subtle diagonal gradient background (forest teal)
  const bgR = Math.round(24 + 14 * (1 - v) + 6 * u);
  const bgG = Math.round(78 + 20 * (1 - v));
  const bgB = Math.round(66 + 14 * (1 - v));
  let r = bgR, g = bgG, b = bgB;

  // Warm paper card inside
  const card = insideRoundRect(u, v, 0.17, 0.20, 0.66, 0.60, 0.08);
  if (card) {
    r = 245; g = 242; b = 234;
    // Left and right mini QR blocks representing Taiwan dual-QR e-invoice
    const leftFinder = isFinderPixel(u, v, 0.25, 0.37, 0.21);
    const rightFinder = isFinderPixel(u, v, 0.54, 0.37, 0.21);
    if (leftFinder || rightFinder) {
      r = 29; g = 91; b = 76;
    }
    // Tiny top invoice title bars
    if ((u > 0.25 && u < 0.58 && v > 0.27 && v < 0.305) ||
        (u > 0.25 && u < 0.45 && v > 0.32 && v < 0.34) ||
        (u > 0.25 && u < 0.75 && v > 0.65 && v < 0.675)) {
      r = 165; g = 176; b = 170;
    }
    // Bottom check dot strip
    if (u > 0.63 && u < 0.75 && v > 0.265 && v < 0.33) {
      r = 31; g = 122; b = 83;
    }
  }

  // Amber-coral radar scan line across the dual QR codes
  if (u > 0.11 && u < 0.89 && Math.abs(v - 0.475) < 0.022) {
    r = 217; g = 119; b = 36;
  }
  // Corner reticle brackets
  const inCorner = (cx, cy, sx, sy) => {
    const dx = (u - cx) * sx;
    const dy = (v - cy) * sy;
    if (dx < 0 || dy < 0 || dx > 0.13 || dy > 0.13) return false;
    return dx < 0.032 || dy < 0.032;
  };
  if (inCorner(0.11, 0.13, 1, 1) || inCorner(0.89, 0.13, -1, 1) ||
      inCorner(0.11, 0.87, 1, -1) || inCorner(0.89, 0.87, -1, -1)) {
    r = 236; g = 244; b = 240;
  }

  return [r, g, b];
}

mkdirSync('icons', { recursive: true });
for (const n of [180, 192, 512]) {
  const data = Buffer.alloc((n * 3 + 1) * n);
  for (let y = 0; y < n; y++) {
    const row = y * (n * 3 + 1);
    data[row] = 0;
    for (let x = 0; x < n; x++) {
      const [r, g, b] = pixelColor((x + 0.5) / n, (y + 0.5) / n);
      const idx = row + 1 + x * 3;
      data[idx] = r;
      data[idx + 1] = g;
      data[idx + 2] = b;
    }
  }
  const png = Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', Buffer.concat([u32(n), u32(n), Buffer.from([8, 2, 0, 0, 0])])),
    chunk('IDAT', deflateSync(data)),
    chunk('IEND', Buffer.alloc(0))
  ]);
  writeFileSync('icons/app-' + n + '.png', png);
}
console.log('Generated icons/app-180.png, app-192.png, app-512.png');
