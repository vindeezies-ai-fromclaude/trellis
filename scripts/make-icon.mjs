// Rasterises build/icon.svg to build/icon.png at 1024x1024.
//
// electron-builder needs a bitmap for macOS (converted to .icns) and for the
// Linux .deb/.AppImage icon set, but committing a binary and hand-editing it
// is no way to keep a mark consistent. So the geometry is drawn here with the
// same numbers as the SVG, using nothing but node:zlib — no dependencies, and
// the same result on any machine or CI runner.

import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SIZE = 1024;
const SUPERSAMPLE = 4; // samples per axis, per pixel

// ---------------------------------------------------------------- geometry
// Keep these in step with build/icon.svg.

const SQUARE = { x0: 32, y0: 32, x1: 992, y1: 992, radius: 224 };
const STROKE = 58;
const RAILS_X = [344, 680];
const RUNGS_Y = [344, 512, 680];
const SPAN_FROM = 344;
const SPAN_TO = 680;
const BEAD = { x: 512, y: 512, radius: 82 };
const LATTICE_BOX = { x0: 300, y0: 300, x1: 724, y1: 724 };

// ---------------------------------------------------------------- colour

const rgb = (hex) => [
  Number.parseInt(hex.slice(1, 3), 16),
  Number.parseInt(hex.slice(3, 5), 16),
  Number.parseInt(hex.slice(5, 7), 16),
];

const BACKGROUND_TOP = rgb('#33684a');
const BACKGROUND_BOTTOM = rgb('#1a3a28');
const LATTICE = rgb('#f4efe2');
const BEAD_COLOUR = rgb('#e0a851');

const clamp01 = (value) => Math.min(1, Math.max(0, value));

function mix(from, to, amount) {
  const t = clamp01(amount);
  return [
    from[0] + (to[0] - from[0]) * t,
    from[1] + (to[1] - from[1]) * t,
    from[2] + (to[2] - from[2]) * t,
  ];
}

// ---------------------------------------------------------------- shapes

function insideRoundedRect(x, y) {
  const nearestX = Math.min(Math.max(x, SQUARE.x0 + SQUARE.radius), SQUARE.x1 - SQUARE.radius);
  const nearestY = Math.min(Math.max(y, SQUARE.y0 + SQUARE.radius), SQUARE.y1 - SQUARE.radius);
  const dx = x - nearestX;
  const dy = y - nearestY;
  return dx * dx + dy * dy <= SQUARE.radius * SQUARE.radius;
}

function distanceToSegment(x, y, ax, ay, bx, by) {
  const abx = bx - ax;
  const aby = by - ay;
  const lengthSquared = abx * abx + aby * aby || 1;
  let t = ((x - ax) * abx + (y - ay) * aby) / lengthSquared;
  t = Math.min(1, Math.max(0, t));
  const dx = x - (ax + abx * t);
  const dy = y - (ay + aby * t);
  return Math.hypot(dx, dy);
}

function onLattice(x, y) {
  if (x < LATTICE_BOX.x0 || x > LATTICE_BOX.x1 || y < LATTICE_BOX.y0 || y > LATTICE_BOX.y1) {
    return false;
  }
  const half = STROKE / 2;
  for (const railX of RAILS_X) {
    if (distanceToSegment(x, y, railX, SPAN_FROM, railX, SPAN_TO) <= half) return true;
  }
  for (const rungY of RUNGS_Y) {
    if (distanceToSegment(x, y, SPAN_FROM, rungY, SPAN_TO, rungY) <= half) return true;
  }
  return false;
}

// Returns null for a point outside the mark, or an [r, g, b] triple.
function sample(x, y) {
  if (!insideRoundedRect(x, y)) return null;

  let colour = mix(
    BACKGROUND_TOP,
    BACKGROUND_BOTTOM,
    (y - SQUARE.y0) / (SQUARE.y1 - SQUARE.y0)
  );

  if (onLattice(x, y)) colour = LATTICE;
  if (Math.hypot(x - BEAD.x, y - BEAD.y) <= BEAD.radius) colour = BEAD_COLOUR;

  return colour;
}

// ---------------------------------------------------------------- png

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
  for (let i = 0; i < buffer.length; i += 1) {
    crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([length, body, crc]);
}

function encodePng() {
  const stride = 1 + SIZE * 4;
  const raw = Buffer.alloc(SIZE * stride);
  const samples = SUPERSAMPLE * SUPERSAMPLE;

  for (let y = 0; y < SIZE; y += 1) {
    const rowStart = y * stride;
    raw[rowStart] = 0; // filter: none

    for (let x = 0; x < SIZE; x += 1) {
      const offset = rowStart + 1 + x * 4;

      if (x + 1 < SQUARE.x0 || x > SQUARE.x1 || y + 1 < SQUARE.y0 || y > SQUARE.y1) continue;

      let red = 0;
      let green = 0;
      let blue = 0;
      let covered = 0;

      for (let sy = 0; sy < SUPERSAMPLE; sy += 1) {
        for (let sx = 0; sx < SUPERSAMPLE; sx += 1) {
          const point = sample(x + (sx + 0.5) / SUPERSAMPLE, y + (sy + 0.5) / SUPERSAMPLE);
          if (!point) continue;
          red += point[0];
          green += point[1];
          blue += point[2];
          covered += 1;
        }
      }

      if (!covered) continue;
      raw[offset] = Math.round(red / covered);
      raw[offset + 1] = Math.round(green / covered);
      raw[offset + 2] = Math.round(blue / covered);
      raw[offset + 3] = Math.round((covered / samples) * 255);
    }
  }

  const header = Buffer.alloc(13);
  header.writeUInt32BE(SIZE, 0);
  header.writeUInt32BE(SIZE, 4);
  header[8] = 8; // bit depth
  header[9] = 6; // colour type: RGBA
  header[10] = 0; // deflate
  header[11] = 0; // adaptive filtering
  header[12] = 0; // no interlacing

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const here = dirname(fileURLToPath(import.meta.url));
const outputDirectory = join(here, '..', 'build');
mkdirSync(outputDirectory, { recursive: true });

const target = join(outputDirectory, 'icon.png');
writeFileSync(target, encodePng());
console.log(`Trellis icon written to ${target} (${SIZE}x${SIZE})`);
