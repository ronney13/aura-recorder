#!/usr/bin/env node
// Generates the Aura Recorder icon set (PNG + ICO) with no external deps.
// A rounded violet glass tile, a luminous gradient ring and a record dot.

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BUILD = path.join(ROOT, 'build');
const ICONS = path.join(BUILD, 'icons');

const clamp = (value, min = 0, max = 1) => Math.min(max, Math.max(min, value));
const mix = (a, b, t) => a.map((value, index) => value + (b[index] - value) * t);

function gradient3(t, a, b, c) {
  t = clamp(t);
  if (t < 0.5) return mix(a, b, t / 0.5);
  return mix(b, c, (t - 0.5) / 0.5);
}

function sdRoundBox(px, py, halfW, halfH, radius) {
  const qx = Math.abs(px) - halfW + radius;
  const qy = Math.abs(py) - halfH + radius;
  return Math.min(Math.max(qx, qy), 0) + Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) - radius;
}

// Returns [r, g, b, alpha] in 0..1 for one sample.
function shade(px, py, size) {
  const half = size / 2;
  const sdf = sdRoundBox(px - half, py - half, size * 0.46, size * 0.46, size * 0.215);
  const coverage = clamp(0.5 - sdf, 0, 1);
  if (coverage <= 0) return [0, 0, 0, 0];

  const u = px / size;
  const v = py / size;
  const t = clamp((u + v) / 2);

  // Deep glass tile.
  let color = mix([0x1b / 255, 0x10 / 255, 0x33 / 255], [0x07 / 255, 0x07 / 255, 0x0e / 255], t);

  // Violet glow in the upper left.
  const glow = Math.max(0, 1 - Math.hypot(u - 0.3, v - 0.18) / 0.62) ** 2;
  color = color.map((value, index) => value + [0x7c / 255, 0x5c / 255, 0xff / 255][index] * glow * 0.5);

  // Cyan breath at the bottom right.
  const breath = Math.max(0, 1 - Math.hypot(u - 0.74, v - 0.88) / 0.5) ** 2;
  color = color.map((value, index) => value + [0x22 / 255, 0xd3 / 255, 0xee / 255][index] * breath * 0.22);

  // Specular sheen.
  const sheen = Math.max(0, 1 - Math.hypot(u - 0.3, v - 0.14) / 0.42) ** 3;
  color = color.map((value) => value + sheen * 0.22);

  const cx = px - half;
  const cy = py - half;
  const radius = Math.hypot(cx, cy);

  // Ring.
  const ringRadius = size * 0.285;
  const ringHalf = size * 0.026;
  const ringDist = Math.abs(radius - ringRadius) - ringHalf;
  const ringAlpha = clamp(0.5 - ringDist, 0, 1) * 0.95;
  if (ringAlpha > 0) {
    const angle = (Math.atan2(cy, cx) + Math.PI) / (Math.PI * 2);
    const ringColor = gradient3(angle, [0x8b / 255, 0x5c / 255, 0xf6 / 255], [0x22 / 255, 0xd3 / 255, 0xee / 255], [0xf4 / 255, 0x72 / 255, 0xb6 / 255]);
    color = color.map((value, index) => value * (1 - ringAlpha) + ringColor[index] * ringAlpha);
  }

  // Record dot with a warm halo.
  const dotRadius = size * 0.132;
  const dotDist = radius - dotRadius;
  const dotAlpha = clamp(0.5 - dotDist, 0, 1);
  const halo = Math.max(0, 1 - Math.abs(radius - dotRadius * 1.25) / (dotRadius * 1.1)) ** 2 * 0.32;
  color = color.map((value, index) => value + [0xff / 255, 0x40 / 255, 0x60 / 255][index] * halo);
  if (dotAlpha > 0) {
    const dotColor = mix([0xff / 255, 0x9d / 255, 0xb0 / 255], [0xff / 255, 0x2d / 255, 0x55 / 255], clamp(radius / dotRadius));
    color = color.map((value, index) => value * (1 - dotAlpha) + dotColor[index] * dotAlpha);
  }

  return [clamp(color[0]), clamp(color[1]), clamp(color[2]), coverage];
}

function render(size) {
  const ss = 3;
  const width = size * ss;
  const accum = new Float64Array(size * size * 4);

  for (let y = 0; y < width; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [r, g, b, a] = shade((x + 0.5) / ss, (y + 0.5) / ss, size);
      const index = (Math.floor(y / ss) * size + Math.floor(x / ss)) * 4;
      accum[index] += r * a;
      accum[index + 1] += g * a;
      accum[index + 2] += b * a;
      accum[index + 3] += a;
    }
  }

  const samples = ss * ss;
  const output = new Uint8Array(size * size * 4);
  for (let index = 0; index < size * size; index += 1) {
    const alpha = accum[index * 4 + 3] / samples;
    output[index * 4 + 3] = Math.round(alpha * 255);
    if (alpha > 0) {
      output[index * 4] = Math.round(clamp(accum[index * 4] / samples / alpha) * 255);
      output[index * 4 + 1] = Math.round(clamp(accum[index * 4 + 1] / samples / alpha) * 255);
      output[index * 4 + 2] = Math.round(clamp(accum[index * 4 + 2] / samples / alpha) * 255);
    }
  }
  return output;
}

/* PNG --------------------------------------------------------------------- */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const typeBuffer = Buffer.from(type, 'ascii');
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 0);
  return Buffer.concat([length, typeBuffer, data, crc]);
}

function encodePng(rgba, width, height) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0;
    Buffer.from(rgba.buffer, rgba.byteOffset + y * stride, stride).copy(raw, y * (stride + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/* ICO --------------------------------------------------------------------- */

function encodeIco(entries) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(entries.length, 4);

  let offset = 6 + entries.length * 16;
  const dir = [];
  for (const { size, data } of entries) {
    const entry = Buffer.alloc(16);
    entry[0] = size >= 256 ? 0 : size;
    entry[1] = size >= 256 ? 0 : size;
    entry[2] = 0;
    entry[3] = 0;
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(data.length, 8);
    entry.writeUInt32LE(offset, 12);
    dir.push(entry);
    offset += data.length;
  }
  return Buffer.concat([header, ...dir, ...entries.map((entry) => entry.data)]);
}

/* Main -------------------------------------------------------------------- */

const SIZES = [16, 24, 32, 48, 64, 128, 256, 512];
fs.mkdirSync(ICONS, { recursive: true });

const pngs = new Map();
for (const size of SIZES) {
  const png = encodePng(render(size), size, size);
  pngs.set(size, png);
  fs.writeFileSync(path.join(ICONS, `${size}x${size}.png`), png);
  console.log(`icons: ${size}x${size}.png`);
}

fs.writeFileSync(path.join(BUILD, 'icon.png'), pngs.get(512));
fs.writeFileSync(path.join(BUILD, 'icon.ico'), encodeIco(
  [16, 24, 32, 48, 64, 128, 256].map((size) => ({ size, data: pngs.get(size) })),
));
console.log('icons: icon.png (512) and icon.ico written');
