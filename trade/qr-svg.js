'use strict';

// Zero-dependency ISO/IEC 18004 Byte-mode QR Code Version 3-L (29x29) SVG generator.
// Capacity at 3-L: 55 data codewords (up to 53 UTF-8 bytes) -> fits 44-char Solana addresses natively.
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i += 1) GF_EXP[i] = GF_EXP[i - 255];
})();

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(deg) {
  let poly = [1];
  for (let i = 0; i < deg; i += 1) {
    const next = new Array(poly.length + 1).fill(0);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j += 1) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function computeRsEcc(dataCodewords, eccCount) {
  const gen = rsGeneratorPoly(eccCount);
  const work = new Uint8Array(dataCodewords.length + eccCount);
  work.set(dataCodewords);
  for (let i = 0; i < dataCodewords.length; i += 1) {
    const coef = work[i];
    if (coef !== 0) {
      for (let j = 0; j < gen.length; j += 1) {
        work[i + j] ^= gfMul(gen[j], coef);
      }
    }
  }
  return Array.from(work.subarray(dataCodewords.length));
}

function encodeQrVersion3L(text) {
  const bytes = Buffer.from(String(text || ''), 'utf8');
  if (bytes.length > 53) throw new Error('QR payload exceeds Version 3-L 53-byte limit');

  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i -= 1) bits.push((val >> i) & 1);
  };

  pushBits(0b0100, 4); // Byte mode indicator
  pushBits(bytes.length, 8);
  for (const b of bytes) pushBits(b, 8);
  const totalBits = 55 * 8;
  pushBits(0, Math.min(4, totalBits - bits.length));
  while (bits.length % 8 !== 0) bits.push(0);

  const codewords = [];
  for (let i = 0; i < bits.length; i += 8) {
    let v = 0;
    for (let b = 0; b < 8; b += 1) v = (v << 1) | bits[i + b];
    codewords.push(v);
  }
  const pads = [0xec, 0x11];
  for (let p = 0; codewords.length < 55; p += 1) codewords.push(pads[p % 2]);

  const ecc = computeRsEcc(codewords, 15);
  const allCodewords = [...codewords, ...ecc]; // 70 bytes total for V3-L
  const stream = [];
  for (const cw of allCodewords) {
    for (let b = 7; b >= 0; b -= 1) stream.push((cw >> b) & 1);
  }
  while (stream.length < 567) stream.push(0); // 7 remainder bits for V3

  const size = 29;
  const grid = Array.from({ length: size }, () => new Int8Array(size).fill(-1));
  const reserved = Array.from({ length: size }, () => new Uint8Array(size));

  const setFixed = (r, c, dark) => {
    if (r < 0 || c < 0 || r >= size || c >= size) return;
    grid[r][c] = dark ? 1 : 0;
    reserved[r][c] = 1;
  };

  const drawFinder = (r0, c0) => {
    for (let dr = -1; dr <= 7; dr += 1) {
      for (let dc = -1; dc <= 7; dc += 1) {
        const r = r0 + dr;
        const c = c0 + dc;
        if (r < 0 || c < 0 || r >= size || c >= size) continue;
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const isEdge = dr === 0 || dr === 6 || dc === 0 || dc === 6;
        const isCenter = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        setFixed(r, c, inOuter && (isEdge || isCenter));
      }
    }
  };

  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // Alignment pattern at (22, 22) for Version 3
  for (let dr = -2; dr <= 2; dr += 1) {
    for (let dc = -2; dc <= 2; dc += 1) {
      const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
      setFixed(22 + dr, 22 + dc, dark);
    }
  }

  // Timing patterns
  for (let i = 8; i < size - 8; i += 1) {
    setFixed(6, i, i % 2 === 0);
    setFixed(i, 6, i % 2 === 0);
  }

  // Reserve format info strips + dark module
  for (let i = 0; i < 9; i += 1) {
    if (i !== 6) {
      reserved[8][i] = 1;
      reserved[i][8] = 1;
    }
  }
  for (let i = 0; i < 8; i += 1) {
    reserved[8][size - 1 - i] = 1;
    reserved[size - 1 - i][8] = 1;
  }
  setFixed(size - 8, 8, true);

  // Zigzag placement
  let bitIdx = 0;
  let upward = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right -= 1;
    for (let step = 0; step < size; step += 1) {
      const r = upward ? size - 1 - step : step;
      for (const c of [right, right - 1]) {
        if (!reserved[r][c]) {
          grid[r][c] = bitIdx < stream.length ? stream[bitIdx++] : 0;
        }
      }
    }
    upward = !upward;
  }

  // Evaluate mask 0..7 and write format bits (Level L = 0b01)
  let bestGrid = null;
  let bestPenalty = Infinity;
  for (let mask = 0; mask < 8; mask += 1) {
    const g = grid.map((row, r) => row.map((v, c) => {
      if (reserved[r][c]) return v;
      let inv = false;
      if (mask === 0) inv = (r + c) % 2 === 0;
      else if (mask === 1) inv = r % 2 === 0;
      else if (mask === 2) inv = c % 3 === 0;
      else if (mask === 3) inv = (r + c) % 3 === 0;
      else if (mask === 4) inv = (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
      else if (mask === 5) inv = ((r * c) % 2) + ((r * c) % 3) === 0;
      else if (mask === 6) inv = ((((r * c) % 2) + ((r * c) % 3)) % 2) === 0;
      else inv = ((((r + c) % 2) + ((r * c) % 3)) % 2) === 0;
      return inv ? (v ^ 1) : v;
    }));

    // Write format info (EC L=01, mask)
    const fmtData = (0b01 << 3) | mask;
    let rem = fmtData << 10;
    for (let i = 14; i >= 10; i -= 1) {
      if ((rem >> i) & 1) rem ^= 0x537 << (i - 10);
    }
    const fmtBits = ((fmtData << 10) | rem) ^ 0x5412;
    for (let i = 0; i <= 5; i += 1) g[8][i] = (fmtBits >> (14 - i)) & 1;
    g[8][7] = (fmtBits >> 8) & 1;
    g[8][8] = (fmtBits >> 7) & 1;
    g[7][8] = (fmtBits >> 6) & 1;
    for (let i = 9; i < 15; i += 1) g[14 - i][8] = (fmtBits >> (14 - i)) & 1;
    for (let i = 0; i < 8; i += 1) g[size - 1 - i][8] = (fmtBits >> (14 - i)) & 1;
    for (let i = 8; i < 15; i += 1) g[8][size - 15 + i] = (fmtBits >> (14 - i)) & 1;

    // Simple penalty scoring (consecutive runs + 2x2 blocks + balance)
    let penalty = 0;
    let darkCount = 0;
    for (let r = 0; r < size; r += 1) {
      let run = 1;
      for (let c = 0; c < size; c += 1) {
        if (g[r][c]) darkCount += 1;
        if (c > 0 && g[r][c] === g[r][c - 1]) run += 1;
        else { if (run >= 5) penalty += 3 + (run - 5); run = 1; }
      }
      if (run >= 5) penalty += 3 + (run - 5);
    }
    for (let r = 0; r < size - 1; r += 1) {
      for (let c = 0; c < size - 1; c += 1) {
        const s = g[r][c] + g[r][c + 1] + g[r + 1][c] + g[r + 1][c + 1];
        if (s === 0 || s === 4) penalty += 3;
      }
    }
    penalty += Math.abs(Math.round((darkCount * 100) / (size * size)) - 50) * 2;
    if (penalty < bestPenalty) {
      bestPenalty = penalty;
      bestGrid = g;
    }
  }
  return bestGrid;
}

function renderQrSvg(text, pxSize = 148) {
  const matrix = encodeQrVersion3L(text);
  const n = matrix.length;
  const q = 2; // quiet zone modules
  const vb = n + q * 2;
  let pathD = '';
  for (let r = 0; r < n; r += 1) {
    for (let c = 0; c < n; c += 1) {
      if (matrix[r][c]) pathD += `M${c + q},${r + q}h1v1h-1z`;
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${pxSize}" height="${pxSize}" viewBox="0 0 ${vb} ${vb}" shape-rendering="crispEdges"><rect width="${vb}" height="${vb}" fill="#FFFFFF" rx="2"/><path d="${pathD}" fill="#0F172A"/></svg>`;
}

module.exports = { encodeQrVersion3L, renderQrSvg };
