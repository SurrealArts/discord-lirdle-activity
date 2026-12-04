// Copyright (C) 2023 Bovination Productions, MIT License
// Revamped for Discord Activity 2026

import * as perturb from './perturb.js?v=__VERSION__';
import { evalPossibleWords } from './solver.js?v=__VERSION__';
import { getDateNumber } from './dates.js?v=__VERSION__';

export { getDateNumber };

/** @returns {boolean} True if running on localhost (enables random word selection) */
export function devMode() {
  return false;
  // if (location.hostname === 'localhost' || location.hostname === '127.0.0.1') {
  //   return true;
  // }
  // return window.IS_DOCKER !== 'true';
}

/**
 * Pick a lie (score perturbation) for a line. Prefers the worst lie
 * (one that leaves the most possible words) 90% of the time, falling
 * back to a random perturbation 10% of the time.
 * @param {string} guessWord - The guessed word
 * @param {number[]} scores - Current perceived scores per position
 * @param {Object} lettersByPosition - Position tracking data
 * @param {Array} changes - Accumulator for applied changes
 * @param {Object} solverData - Solver state for evaluating lies
 * @param {function} randFunc - Optional random function for testing (returns 0 to 1)
 * @returns {[number, number]} [position, direction] directive
 */
function pickALie(
  guessWord,
  scores,
  lettersByPosition,
  changes,
  solverData,
  randFunc = Math.random,
) {
  let directive1 = null;
  try {
    directive1 =
      solverData.possibleWords.length > 1
        ? findWorstLie(guessWord, scores, solverData, randFunc)
        : null;
  } catch (ex) {
    console.log(`Error in findWorstLie: ${ex}`, ex);
  }
  const directive2 = perturb.perturb(guessWord, scores, lettersByPosition, randFunc);
  if (!directive1) {
    return directive2;
  }
  // 1 time out of 10 they don't get the worst lie
  const indices = new Array(10);
  indices[0] = 0;
  for (let i = 1; i < indices.length; i++) {
    indices[i] = 1;
  }
  const winner = indices[Math.floor(randFunc() * indices.length)];
  return [directive1, directive2][winner];
}
// Modifies all arguments except guessWord
/**
 * Apply a lie to the perceived scores. Picks a perturbation directive
 * via pickALie, applies it to the scores array, and records the change
 * along with the directive in lettersByPosition for future reference.
 * @param {string} guessWord - The guessed word
 * @param {number[]} scores - Perceived scores (mutated in place)
 * @param {Object} lettersByPosition - Position tracking (mutated in place)
 * @param {Array} changes - Change log accumulator (mutated in place)
 * @param {Object} solverData - Solver state
 * @param {function} randFunc - Optional random function for testing (returns 0 to 1)
 */
export function lie(
  guessWord,
  scores,
  lettersByPosition,
  changes,
  solverData,
  randFunc = Math.random,
) {
  const [i, direction] = pickALie(
    guessWord,
    scores,
    lettersByPosition,
    changes,
    solverData,
    randFunc,
  );
  const oldVal = scores[i] + 3;
  scores[i] = (oldVal + direction) % 3;
  changes.push([i, oldVal - 3, scores[i]]);

  if (!(guessWord in lettersByPosition.assignments)) {
    lettersByPosition.assignments[guessWord] = [];
  }
  lettersByPosition.assignments[guessWord].push([i, direction]);
}

/**
 * Find the lie (score perturbation) that leaves the most possible words
 * remaining, making it hardest for the player to narrow down. Evaluates
 * all 10 possible directives (5 positions × 2 directions) and picks the
 * one that produces the largest remaining word set.
 * @param {string} guessWord - The guessed word
 * @param {number[]} scores - Current perceived scores
 * @param {Object} solverData - Solver state with possibleWords list
 * @param {function} randFunc - Optional random function for testing (returns 0 to 1)
 * @returns {[number, number]|null} [position, direction] or null if no lie found
 */
export function findWorstLie(guessWord, scores, solverData, randFunc = Math.random) {
  const directives = [];
  for (let i = 0; i < 5; i++) {
    directives.push([i, -1]);
    directives.push([i, +1]);
  }
  let longestDirective = [-1, null]; // [length, [position, direction]]
  let longestIndices = [];
  for (const i in directives) {
    const directive = directives[i];
    const newScores = [].concat(scores);
    newScores[directive[0]] = (newScores[directive[0]] + 3 + directive[1]) % 3;
    const numPossibleWords = evalPossibleWords(
      guessWord,
      newScores,
      solverData.possibleWords,
    ).length;
    if (numPossibleWords > longestDirective[0]) {
      longestDirective = [numPossibleWords, directive];
      longestIndices = [i];
    } else if (numPossibleWords === longestDirective[0]) {
      longestIndices.push(i);
    }
  }
  switch (longestIndices.length) {
    case 0:
      return null;
    case 1:
      return longestDirective[1];
    default:
      return directives[longestIndices[Math.floor(randFunc() * longestIndices.length)]];
  }
}
