import test from 'node:test';
import assert from 'node:assert/strict';
import { generateGridDashboard } from './imageGenerator.js';
import { createCanvas, loadImage } from 'canvas';
import { computeDashboardLayout } from './dashboardLayout.js';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const BG = [0x33, 0x33, 0x33, 0xff]; // #333333 background

function pngSize(buffer) {
  assert.ok(buffer.subarray(0, 8).equals(PNG_SIGNATURE), 'not a PNG');
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

function player(index) {
  return {
    username: index === 0 ? 'a'.repeat(30) : `player${index}`,
    avatarUrl: null,
    won: false,
    isFinished: false,
    guessWords: ['crane'],
    perceivedScores: [[0, 0, 0, 0, 0]],
    changes: [],
  };
}

test('dashboard image is 512x280 for every player count', async () => {
  for (const count of [0, 1, 3, 4, 7, 20, 40]) {
    const players = Array.from({ length: count }, (_, index) => player(index));
    const size = pngSize(await generateGridDashboard(players, 'December 3, 2026'));
    assert.deepEqual(size, { width: 512, height: 280 }, `count ${count}`);
  }
});

test('every player tile contains non-background pixels (proves all players drawn)', async () => {
  for (const count of [1, 3, 4, 7, 20, 40]) {
    const players = Array.from({ length: count }, (_, index) => player(index));
    const png = await generateGridDashboard(players, 'December 3, 2026');
    const img = await loadImage(png);
    const layout = computeDashboardLayout(count);
    const canvas = createCanvas(img.width, img.height);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0);

    for (let i = 0; i < count; i++) {
      const r = Math.floor(i / layout.cols);
      const itemsInRow = Math.min(layout.cols, count - r * layout.cols);
      const rowWidth = itemsInRow * layout.tileWidth;
      const startX = (layout.width - rowWidth) / 2;
      const x = startX + (i % layout.cols) * layout.tileWidth;
      const y = layout.originY + r * layout.tileHeight;

      const pad = Math.max(1, Math.floor(Math.min(layout.tileWidth, layout.tileHeight) * 0.1));
      const cx = Math.floor(x + layout.tileWidth / 2);
      const cy = Math.floor(y + layout.tileHeight / 2);
      const data = ctx.getImageData(cx - pad, cy - pad, pad * 2, pad * 2).data;

      let nonBg = 0;
      for (let p = 0; p < data.length; p += 4) {
        if (
          data[p] !== BG[0] ||
          data[p + 1] !== BG[1] ||
          data[p + 2] !== BG[2] ||
          data[p + 3] !== BG[3]
        ) {
          nonBg++;
        }
      }
      assert.ok(
        nonBg > 0,
        `count ${count}: player ${i} tile at (${cx},${cy}) has no non-bg pixels`,
      );
    }
  }
});
