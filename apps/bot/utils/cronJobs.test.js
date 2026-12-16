import test from 'node:test';
import assert from 'node:assert/strict';
import { createCanvas, loadImage } from 'canvas';
import { buildDailyLeaderboardPlayer } from './cronJobs.js';
import { generateGridDashboard } from './imageGenerator.js';
import { computeDashboardLayout, TILE_BASE_WIDTH } from './dashboardLayout.js';

test('buildDailyLeaderboardPlayer reveals changes only for finished (won) games', () => {
  const identity = { username: 'alice', avatarUrl: 'https://example.com/a.png' };
  const changes = [[1, 2, 0], null];
  const guesses = JSON.stringify({
    guessWords: ['crane', 'slate'],
    scores: [
      [0, 0, 0, 0, 0],
      [2, 2, 2, 2, 2],
    ],
    changes,
  });

  const wonPlayer = buildDailyLeaderboardPlayer(
    { userId: '1234567890', guesses, tries: 2, won: true },
    identity,
  );
  assert.equal(wonPlayer.won, true);
  assert.equal(wonPlayer.isFinished, true);
  assert.deepEqual(wonPlayer.changes, changes);
  assert.equal(wonPlayer.username, 'alice');
  assert.equal(wonPlayer.tries, 2);

  const unfinishedPlayer = buildDailyLeaderboardPlayer(
    { userId: '1234567890', guesses, tries: 2, won: false },
    identity,
  );
  assert.equal(unfinishedPlayer.won, false);
  assert.equal(unfinishedPlayer.isFinished, false);
  assert.deepEqual(unfinishedPlayer.changes, []);
});

test('buildDailyLeaderboardPlayer falls back safely on malformed guesses or missing identity', () => {
  const player = buildDailyLeaderboardPlayer(
    { userId: '9876543210', guesses: '{not-json', tries: 4, won: false },
    undefined,
  );
  assert.equal(player.username, '98765432');
  assert.equal(player.avatarUrl, null);
  assert.deepEqual(player.guessWords, []);
  assert.deepEqual(player.perceivedScores, []);
  assert.deepEqual(player.changes, []);
  assert.equal(player.won, false);
  assert.equal(player.isFinished, false);
  assert.equal(player.tries, 4);
});

test('daily leaderboard dashboard renders truth border for finished player and hides it for unfinished player', async () => {
  const finished = buildDailyLeaderboardPlayer(
    {
      userId: '1111111111',
      won: true,
      tries: 2,
      guesses: JSON.stringify({
        guessWords: ['crane', 'slate'],
        scores: [
          [1, 0, 0, 0, 0],
          [2, 2, 2, 2, 2],
        ],
        changes: [[0, 2, 1], null],
      }),
    },
    { username: 'winner', avatarUrl: null },
  );

  const unfinished = buildDailyLeaderboardPlayer(
    {
      userId: '2222222222',
      won: false,
      tries: 1,
      guesses: JSON.stringify({
        guessWords: ['crane'],
        scores: [[1, 0, 0, 0, 0]],
        changes: [[0, 2, 1]],
      }),
    },
    { username: 'unfinished', avatarUrl: null },
  );

  const png = await generateGridDashboard([finished, unfinished], 'December 15, 2026');
  const img = await loadImage(png);
  const canvas = createCanvas(img.width, img.height);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, 0, 0);

  const layout = computeDashboardLayout(2);
  const rowWidth = 2 * layout.tileWidth;
  const startX = (layout.width - rowWidth) / 2;
  const gridX = TILE_BASE_WIDTH / 2 - (5 * 24 + 4 * 4) / 2;
  const blockX = gridX + 2;
  const blockY = 110 + 2;

  const sampleFor = (index) => {
    const tileX = startX + index * layout.tileWidth;
    const tileY = layout.originY;
    const [r, g, b] = ctx.getImageData(
      Math.round(tileX + (blockX + 10) * layout.scale),
      Math.round(tileY + (blockY - 2) * layout.scale),
      1,
      1,
    ).data;
    return { r, g, b };
  };

  const finishedPx = sampleFor(0);
  const unfinishedPx = sampleFor(1);
  assert.ok(
    finishedPx.g > 150 && finishedPx.r < 100 && finishedPx.b < 100,
    `expected green truth border on finished player, got ${JSON.stringify(finishedPx)}`,
  );
  assert.ok(
    Math.abs(unfinishedPx.r - 0x33) <= 3 &&
      Math.abs(unfinishedPx.g - 0x33) <= 3 &&
      Math.abs(unfinishedPx.b - 0x33) <= 3,
    `expected background on unfinished player, got ${JSON.stringify(unfinishedPx)}`,
  );
});
