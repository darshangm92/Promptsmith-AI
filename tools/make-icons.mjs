// Draws the PromptSmith AI brand mark as PNG icons (16, 24, 32, 48, 128) with no dependencies:
// a rounded gradient tile, two four-point sparkles and a white bar, 4x4 supersampled,
// written as RGBA PNGs with zlib.deflateSync and a hand-rolled CRC32.
// Run with: npm run icons

import { deflateSync } from "node:zlib";
import { writeFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const OUT = join(dirname(fileURLToPath(import.meta.url)), "..", "icons");
const SIZES = [16, 24, 32, 48, 128];
const STOPS = [
  [0, [0x7c, 0x5c, 0xff]],
  [0.55, [0xc0, 0x4b, 0xf2]],
  [1, [0xff, 0x7a, 0x59]],
];
const SS = 4; // supersamples per axis

function gradient(t) {
  for (let i = 1; i < STOPS.length; i++) {
    const [t1, c1] = STOPS[i];
    const [t0, c0] = STOPS[i - 1];
    if (t <= t1) {
      const k = (t - t0) / (t1 - t0);
      return c0.map((v, j) => v + (c1[j] - v) * k);
    }
  }
  return STOPS[STOPS.length - 1][1];
}

/** Inside a rounded square covering the 48-unit grid, corner radius 0.27 of the side. */
function inTile(u, v) {
  const r = 0.27 * 48;
  const cx = Math.min(Math.max(u, r), 48 - r);
  const cy = Math.min(Math.max(v, r), 48 - r);
  return u >= 0 && u <= 48 && v >= 0 && v <= 48 && (u - cx) ** 2 + (v - cy) ** 2 <= r * r;
}

/** Four-point sparkle: |dx|^0.62 + |dy|^0.62 <= r^0.62. */
function inSparkle(u, v, cx, cy, r) {
  const p = 0.62;
  return Math.abs(u - cx) ** p + Math.abs(v - cy) ** p <= r ** p;
}

function inBar(u, v) {
  const x0 = 10, x1 = 28, y0 = 35, y1 = 38.4, rr = 1.7;
  if (u < x0 || u > x1 || v < y0 || v > y1) return false;
  const cx = Math.min(Math.max(u, x0 + rr), x1 - rr);
  const cy = Math.min(Math.max(v, y0 + rr), y1 - rr);
  return (u - cx) ** 2 + (v - cy) ** 2 <= rr * rr;
}

function draw(size) {
  const px = new Uint8Array(size * size * 4);
  const grow = size <= 24 ? 1.18 : 1;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const u = ((x + (sx + 0.5) / SS) * 48) / size;
          const v = ((y + (sy + 0.5) / SS) * 48) / size;
          if (!inTile(u, v)) continue;
          let c = gradient((u + v) / 96);
          let white = 0;
          if (inSparkle(u, v, 22, 19, 9.8 * grow)) white = 1;
          else if (inSparkle(u, v, 34, 30.8, 5.2 * grow)) white = 0.85;
          else if (size > 16 && inBar(u, v)) white = 0.72;
          c = c.map((ch) => ch + (255 - ch) * white);
          r += c[0];
          g += c[1];
          b += c[2];
          a += 1;
        }
      }
      const i = (y * size + x) * 4;
      if (a > 0) {
        px[i] = Math.round(r / a);
        px[i + 1] = Math.round(g / a);
        px[i + 2] = Math.round(b / a);
        px[i + 3] = Math.round((a / (SS * SS)) * 255);
      }
    }
  }
  return px;
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function png(size, rgba) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8; // bit depth
  header[9] = 6; // RGBA
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0; // filter: none
    Buffer.from(rgba.buffer, y * size * 4, size * 4).copy(raw, y * (size * 4 + 1) + 1);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

mkdirSync(OUT, { recursive: true });
for (const size of SIZES) {
  const file = join(OUT, `icon${size}.png`);
  writeFileSync(file, png(size, draw(size)));
  console.log(`wrote icons/icon${size}.png`);
}
