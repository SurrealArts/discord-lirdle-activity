import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../apps/web/public/index.html', import.meta.url), 'utf8');
const css = readFileSync(
  new URL('../apps/web/public/styles/style001.css', import.meta.url),
  'utf8',
);

test('daily stats appear between the game board and keyboard', () => {
  const elementOrder = ['game-board', 'matchingWords', 'todaysStats', 'keyboard-cont'].map((id) =>
    html.indexOf(`id="${id}"`),
  );
  assert.ok(elementOrder.every((position) => position >= 0));
  assert.ok(
    elementOrder.every((position, index) => index === 0 || elementOrder[index - 1] < position),
    'stats should follow the board and matching words and precede the keyboard',
  );

  const landscapeStart = css.indexOf('@media (min-width: 900px) and (min-height: 500px)');
  const verticalStart = css.indexOf('@media (max-width: 899px), (max-height: 499px)');
  assert.ok(landscapeStart >= 0 && verticalStart > landscapeStart);
  const landscapeCss = css.slice(landscapeStart, verticalStart);
  const statsRules = landscapeCss.match(/#todaysStats\s*\{[^}]*\}/);
  const keyboardRules = landscapeCss.match(/#keyboard-cont\s*\{[^}]*\}/);

  assert.ok(statsRules, 'desktop stats should have an explicit grid position');
  assert.match(statsRules[0], /grid-column:\s*2;/);
  assert.match(statsRules[0], /grid-row:\s*5;/);
  assert.ok(keyboardRules, 'desktop keyboard should have an explicit grid position');
  assert.match(keyboardRules[0], /grid-column:\s*2;/);
  assert.match(keyboardRules[0], /grid-row:\s*6;/);
});
