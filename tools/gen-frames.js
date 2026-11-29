#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');

/**
 * Offline frame generator for HHR TUI animations.
 * Converts a list of text/grid frames or JSON specs into assets/frames/<name>.json
 * using half-block glyphs (▀ ▄ █) and RGB/palette cells.
 */
function generateFrameAsset(name, width = 16, height = 6, frames = []) {
  const outDir = path.join(__dirname, '..', 'assets', 'frames');
  fs.mkdirSync(outDir, { recursive: true });
  const payload = {
    name,
    width,
    height,
    fps: 12,
    frames: frames.length ? frames : [
      {
        rows: Array.from({ length: height }, (_, r) =>
          Array.from({ length: width }, (_, c) => ({
            g: (r + c) % 2 === 0 ? '▀' : '▄',
            fg: [56, 189, 248],
          }))
        ),
      },
    ],
  };
  const outPath = path.join(outDir, `${name}.json`);
  fs.writeFileSync(outPath, JSON.stringify(payload, null, 2) + '\n', 'utf8');
  return outPath;
}

if (require.main === module) {
  const name = process.argv[2] || 'mascot-intro';
  const out = generateFrameAsset(name);
  console.log(`Generated ${out}`);
}

module.exports = { generateFrameAsset };
