export const DASHBOARD_WIDTH = 512;
export const DASHBOARD_HEIGHT = 280;
export const DASHBOARD_PADDING = 12;
export const DASHBOARD_TITLE_HEIGHT = 36;
export const TILE_BASE_WIDTH = 180;
export const TILE_BASE_HEIGHT = 280;

// Content box inside the padding and below the title.
const CONTENT_WIDTH = DASHBOARD_WIDTH - DASHBOARD_PADDING * 2;
const CONTENT_HEIGHT = DASHBOARD_HEIGHT - DASHBOARD_TITLE_HEIGHT - DASHBOARD_PADDING * 2;

const EPSILON = 1e-9;

/**
 * Pick the grid that gives every player the largest possible uniform tile.
 * A 0-player dashboard still reserves a single 1x1 cell.
 *
 * @param {number} playerCount non-negative integer number of players
 */
export function computeDashboardLayout(playerCount) {
  if (!Number.isInteger(playerCount) || playerCount < 0) {
    throw new RangeError('playerCount must be a non-negative integer');
  }

  const count = Math.max(1, playerCount);
  let best = null;
  for (let cols = 1; cols <= count; cols++) {
    // The width budget shrinks as cols grows and scale is the min() of the width
    // and height budgets, so once it alone is worse than the best scale so far,
    // no later grid can win or tie. This keeps large player counts cheap.
    if (best && CONTENT_WIDTH / cols / TILE_BASE_WIDTH < best.scale - EPSILON) break;

    const rows = Math.ceil(count / cols);
    const scale = Math.min(
      CONTENT_WIDTH / cols / TILE_BASE_WIDTH,
      CONTENT_HEIGHT / rows / TILE_BASE_HEIGHT,
    );
    const lastRow = count - (rows - 1) * cols;
    const candidate = { cols, rows, scale, lastRow };
    if (
      !best ||
      scale > best.scale + EPSILON ||
      (Math.abs(scale - best.scale) <= EPSILON &&
        (lastRow > best.lastRow ||
          (lastRow === best.lastRow &&
            (rows < best.rows || (rows === best.rows && cols < best.cols)))))
    ) {
      best = candidate;
    }
  }

  const { cols, rows, scale } = best;
  const tileWidth = TILE_BASE_WIDTH * scale;
  const tileHeight = TILE_BASE_HEIGHT * scale;

  return {
    width: DASHBOARD_WIDTH,
    height: DASHBOARD_HEIGHT,
    padding: DASHBOARD_PADDING,
    titleHeight: DASHBOARD_TITLE_HEIGHT,
    cols,
    rows,
    scale,
    tileWidth,
    tileHeight,
    originY: DASHBOARD_PADDING + DASHBOARD_TITLE_HEIGHT + (CONTENT_HEIGHT - rows * tileHeight) / 2,
  };
}
