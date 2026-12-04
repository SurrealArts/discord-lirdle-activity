import test from 'node:test';
import assert from 'node:assert/strict';
import { DASHBOARD_WIDTH, DASHBOARD_HEIGHT, computeDashboardLayout } from './dashboardLayout.js';

const EPS = 1e-9;
const PADDING = 12;
const TITLE_HEIGHT = 36;
const near = (actual, expected, message) =>
  assert.ok(Math.abs(actual - expected) <= EPS, `${message}: ${actual} != ${expected}`);

test('canvas is always 512x280', () => {
  assert.equal(DASHBOARD_WIDTH, 512);
  assert.equal(DASHBOARD_HEIGHT, 280);
  for (const count of [0, 1, 4, 20, 100]) {
    const layout = computeDashboardLayout(count);
    assert.equal(layout.width, 512);
    assert.equal(layout.height, 280);
  }
});

test('chooses the largest uniform tile that fits', () => {
  const expected = new Map([
    [0, [1, 1]],
    [1, [1, 1]],
    [3, [3, 1]],
    [4, [4, 1]],
    [5, [5, 1]],
    [6, [6, 1]],
    [7, [4, 2]],
    [8, [4, 2]],
    [9, [5, 2]],
    [12, [6, 2]],
    [13, [7, 2]],
    [20, [10, 2]],
    [21, [7, 3]],
    [24, [8, 3]],
    [31, [11, 3]],
    [40, [10, 4]],
  ]);
  for (const [count, [cols, rows]] of expected) {
    const layout = computeDashboardLayout(count);
    assert.equal(layout.cols, cols, `cols for ${count}`);
    assert.equal(layout.rows, rows, `rows for ${count}`);
    near(layout.scale, Math.min(488 / cols / 180, 220 / rows / 280), `scale for ${count}`);
  }
});

test('every grid fits the padded content box', () => {
  for (const count of [0, 1, 7, 40]) {
    const layout = computeDashboardLayout(count);
    assert.equal(layout.padding, PADDING, `padding for ${count}`);
    assert.equal(layout.titleHeight, TITLE_HEIGHT, `titleHeight for ${count}`);
    near(layout.tileWidth, 180 * layout.scale, `tileWidth for ${count}`);
    near(layout.tileHeight, 280 * layout.scale, `tileHeight for ${count}`);
    near(
      layout.originY,
      PADDING + TITLE_HEIGHT + (220 - layout.rows * layout.tileHeight) / 2,
      `originY for ${count}`,
    );
  }
  for (let count = 0; count <= 200; count++) {
    const layout = computeDashboardLayout(count);
    assert.ok(layout.cols * layout.tileWidth <= 488 + EPS, `width at ${count}`);
    assert.ok(layout.rows * layout.tileHeight <= 220 + EPS, `height at ${count}`);
    assert.ok(layout.originY >= 48 - EPS, `top at ${count}`);
    assert.ok(layout.originY + layout.rows * layout.tileHeight <= 268 + EPS, `bottom at ${count}`);
  }
});

test('tile scale never grows when players are added', () => {
  let previous = Infinity;
  for (let count = 0; count <= 200; count++) {
    const { scale } = computeDashboardLayout(count);
    assert.ok(scale <= previous + EPS, `scale grew at ${count}`);
    previous = scale;
  }
});

test('rejects counts that are not non-negative integers', () => {
  for (const value of [-1, 1.5, NaN, '4']) {
    assert.throws(() => computeDashboardLayout(value), RangeError);
  }
});

test('brute-force maximality: no other grid gives a larger uniform tile', () => {
  const CW = 488;
  const CH = 220;
  const BASE_W = 180;
  const BASE_H = 280;
  const EPS = 1e-9;
  for (let count = 0; count <= 100; count++) {
    const layout = computeDashboardLayout(count);
    let maxScale = -Infinity;
    for (let cols = 1; cols <= Math.max(1, count); cols++) {
      const rows = Math.ceil(Math.max(1, count) / cols);
      const scale = Math.min(CW / cols / BASE_W, CH / rows / BASE_H);
      if (scale > maxScale) maxScale = scale;
    }
    assert.ok(
      Math.abs(layout.scale - maxScale) <= EPS,
      `count ${count}: ${layout.scale} != ${maxScale}`,
    );
  }
});
