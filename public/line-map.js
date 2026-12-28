import { diffLines } from "./diff.js";

/**
 * @param {string[]} lines
 * @param {number} index
 * @returns {number}
 */
function startRank(lines, index) {
  const heading = lines[index]?.match(/^ {0,3}(#{1,6})(?:\s|$)/)?.[1];
  if (heading) return heading.length;
  return lines[index - 1]?.trim() === "" ? 7 : 8;
}

/**
 * @param {string[]} from
 * @param {string[]} to
 * @param {Map<number, number>} pairs
 * @returns {Map<number, number>}
 */
function chooseStarts(from, to, pairs) {
  for (let line = from.length - 1; line >= 1; line--) {
    const here = pairs.get(line);
    const next = pairs.get(line + 1);
    if (here === undefined || next === undefined || next === here + 1) continue;
    let shift = 0;
    let best = startRank(to, here);
    for (let count = 1; count <= line; count++) {
      if (to[next - count - 1] !== from[line - count]) break;
      const rank = startRank(from, line - count);
      if (rank >= best) continue;
      shift = count;
      best = rank;
    }
    for (let i = 0; i < shift; i++) pairs.set(line - i, next - i - 1);
  }
  return pairs;
}

/**
 * @param {Map<number, number>} pairs
 * @returns {Map<number, number>}
 */
function invert(pairs) {
  return new Map(Array.from(pairs, ([from, to]) => [to, from]));
}

/**
 * @param {string} before
 * @param {string} after
 * @returns {(line: number) => number | null}
 */
export function mapLines(before, after) {
  if (before === after) return (line) => line;
  const { rows, truncated } = diffLines(before, after);
  if (truncated) return () => null;

  /** @type {string[]} */
  const oldLines = [];
  /** @type {string[]} */
  const newLines = [];
  /** @type {Map<number, number>} */
  const moved = new Map();
  for (const { text, leftNo, rightNo } of rows) {
    if (leftNo !== null) oldLines.push(text);
    if (rightNo !== null) newLines.push(text);
    if (leftNo !== null && rightNo !== null) moved.set(leftNo, rightNo);
  }
  const oldLineOf = invert(chooseStarts(oldLines, newLines, moved));
  const newLineOf = invert(chooseStarts(newLines, oldLines, oldLineOf));
  return (line) => newLineOf.get(line) ?? null;
}
