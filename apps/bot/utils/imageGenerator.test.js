import test from 'node:test';
import assert from 'node:assert/strict';
import { generateGridDashboard, generateLirdleImage } from './imageGenerator.js';
import { createCanvas, loadImage } from 'canvas';
import { computeDashboardLayout, TILE_BASE_WIDTH } from './dashboardLayout.js';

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

async function loadImageCanvas(pngBuffer) {
  const img = await loadImage(pngBuffer);
  const canvas = createCanvas(img.width, img.height);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, 0, 0);
  return ctx;
}

function getPixel(ctx, x, y) {
  const [r, g, b, a] = ctx.getImageData(Math.round(x), Math.round(y), 1, 1).data;
  return { r, g, b, a };
}

function isGreenDominant({ r, g, b }) {
  return g > 150 && r < 100 && b < 100;
}

function isBackground({ r, g, b }) {
  return Math.abs(r - BG[0]) <= 3 && Math.abs(g - BG[1]) <= 3 && Math.abs(b - BG[2]) <= 3;
}

function dashboardBlockBorderPoint(playerCount, playerIndex, row, col) {
  const layout = computeDashboardLayout(playerCount);
  const r = Math.floor(playerIndex / layout.cols);
  const itemsInRow = Math.min(layout.cols, playerCount - r * layout.cols);
  const rowWidth = itemsInRow * layout.tileWidth;
  const startX = (layout.width - rowWidth) / 2;
  const tileX = startX + (playerIndex % layout.cols) * layout.tileWidth;
  const tileY = layout.originY + r * layout.tileHeight;

  const M_CELL = 24;
  const M_BLOCK = 20;
  const M_GAP = 4;
  const GRID_WIDTH = 5 * M_CELL + 4 * M_GAP;
  const gridX = TILE_BASE_WIDTH / 2 - GRID_WIDTH / 2;
  const cellX = gridX + col * (M_CELL + M_GAP);
  const cellY = 110 + row * (M_CELL + M_GAP);
  const blockX = cellX + (M_CELL - M_BLOCK) / 2;
  const blockY = cellY + (M_CELL - M_BLOCK) / 2;

  return {
    x: tileX + (blockX + M_BLOCK / 2) * layout.scale,
    y: tileY + (blockY - 2) * layout.scale,
  };
}

test('generateGridDashboard draws truth border only when isFinished is true', async () => {
  const basePlayer = {
    username: 'tester',
    avatarUrl: null,
    won: true,
    guessWords: ['crane', 'slate'],
    perceivedScores: [
      [0, 1, 0, 0, 0],
      [2, 2, 2, 2, 2],
    ],
    // Row 0, col 1 was shown yellow (1) but truth is green (2).
    changes: [[1, 2, 1], null],
  };

  const finishedCtx = await loadImageCanvas(
    await generateGridDashboard([{ ...basePlayer, isFinished: true }], 'December 15, 2026'),
  );
  const lyingPt = dashboardBlockBorderPoint(1, 0, 0, 1);
  const nonLyingPt = dashboardBlockBorderPoint(1, 0, 0, 2);
  assert.ok(
    isGreenDominant(getPixel(finishedCtx, lyingPt.x, lyingPt.y)),
    'expected green truth border',
  );
  assert.ok(
    isBackground(getPixel(finishedCtx, nonLyingPt.x, nonLyingPt.y)),
    'expected background outside non-lying tile',
  );

  const unfinishedCtx = await loadImageCanvas(
    await generateGridDashboard(
      [{ ...basePlayer, won: false, isFinished: false }],
      'December 15, 2026',
    ),
  );
  assert.ok(
    isBackground(getPixel(unfinishedCtx, lyingPt.x, lyingPt.y)),
    'expected no truth border for unfinished game',
  );
});

test('generateGridDashboard isolates truth borders per player on mixed board', async () => {
  const finished = {
    username: 'winner',
    avatarUrl: null,
    won: true,
    isFinished: true,
    guessWords: ['crane'],
    perceivedScores: [[1, 0, 0, 0, 0]],
    changes: [[0, 2, 1]],
  };
  const unfinished = {
    username: 'ongoing',
    avatarUrl: null,
    won: false,
    isFinished: false,
    guessWords: ['crane'],
    perceivedScores: [[1, 0, 0, 0, 0]],
    changes: [[0, 2, 1]],
  };

  const ctx = await loadImageCanvas(
    await generateGridDashboard([finished, unfinished], 'December 15, 2026'),
  );
  const finishedPt = dashboardBlockBorderPoint(2, 0, 0, 0);
  const unfinishedPt = dashboardBlockBorderPoint(2, 1, 0, 0);
  assert.ok(isGreenDominant(getPixel(ctx, finishedPt.x, finishedPt.y)));
  assert.ok(isBackground(getPixel(ctx, unfinishedPt.x, unfinishedPt.y)));
});

test('generateGridDashboard aligns truth borders when overflow pill is shown', async () => {
  const guessWords = ['guess', 'guess', 'guess', 'guess', 'guess', 'guess', 'crane'];
  const perceivedScores = guessWords.map((_, idx) =>
    idx === 6 ? [2, 2, 2, 2, 2] : [0, 0, 0, 0, 0],
  );
  // 7 guesses -> pill in row 0, guesses[2..6] in rows 1..5. Put a lie at original index 3 (visible row 2, col 2).
  const changes = [null, null, null, [2, 2, 0], null, null, null];
  const playerObj = {
    username: 'overflow',
    avatarUrl: null,
    won: true,
    isFinished: true,
    guessWords,
    perceivedScores,
    changes,
  };

  const ctx = await loadImageCanvas(await generateGridDashboard([playerObj], 'December 15, 2026'));
  const shiftedPt = dashboardBlockBorderPoint(1, 0, 2, 2);
  const wrongPt = dashboardBlockBorderPoint(1, 0, 3, 2);
  assert.ok(isGreenDominant(getPixel(ctx, shiftedPt.x, shiftedPt.y)));
  assert.ok(isBackground(getPixel(ctx, wrongPt.x, wrongPt.y)));
});

test('generateLirdleImage reveals truth borders only when isFinished is true', async () => {
  const guessWords = ['crane', 'slate'];
  const perceivedScores = [
    [0, 1, 0, 0, 0],
    [2, 2, 2, 2, 2],
  ];
  const changes = [[1, 2, 1], null];

  // col=1, row=0 -> cellX = 20 + 68 = 88, cellY = 20, blockX = 94, blockY = 26
  const sampleX = 94 + 24;
  const sampleY = 26 - 4;

  const finishedCtx = await loadImageCanvas(
    await generateLirdleImage(guessWords, perceivedScores, changes, true, false),
  );
  assert.ok(isGreenDominant(getPixel(finishedCtx, sampleX, sampleY)));

  const unfinishedCtx = await loadImageCanvas(
    await generateLirdleImage(guessWords, perceivedScores, changes, false, false),
  );
  assert.ok(isBackground(getPixel(unfinishedCtx, sampleX, sampleY)));
});
