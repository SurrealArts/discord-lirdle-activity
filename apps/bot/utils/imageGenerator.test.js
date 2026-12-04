import test from 'node:test';
import assert from 'node:assert/strict';
import { generateGridDashboard } from './imageGenerator.js';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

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
