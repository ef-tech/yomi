/**
 * GFM タスクリスト (`- [ ] xxx` / `- [x] xxx`) の純関数操作。
 * ブラウザから直接 import される (yomi はビルドステップなしの哲学)。
 * サーバの renderer と bun test からも import する (.js モジュール)。
 */

const LINE_BREAK_RE = /(\r\n|\r|\n)/;

export const TASK_LINE_RE = /^([\s>]*(?:(?:[-*+]|\d{1,9}[.)])[\s>]+)+)\[([ xX])\]([ \t]+)(?=\S)/;

/**
 * @param {string} body
 * @returns {string[]}
 */
export function splitLines(body) {
  return body.split(LINE_BREAK_RE).filter((_, i) => i % 2 === 0);
}

/**
 * @param {string} lineText
 * @returns {boolean | null}
 */
export function readTaskState(lineText) {
  const mark = lineText.match(TASK_LINE_RE)?.[2];
  return mark === undefined ? null : mark !== " ";
}

/**
 * body の `line` 行目 (1 始まり) にあるタスクをトグルする。
 *
 * - その行がタスクの行でなければ body 不変、newChecked: null
 * - 引用 (`>`) と入れ子 (`- - [ ]`) の前置き・字下げ・改行コードはそのまま保持
 * - `[X]` (大文字) も off にできる
 *
 * 戻り値: { body, newChecked }
 *   body: トグル後の本文 (失敗時は元の body)
 *   newChecked: トグル後の状態 (true = checked, false = unchecked, null = 該当なし)
 *
 * @param {string} body
 * @param {number} line
 * @returns {{ body: string, newChecked: boolean | null }}
 */
export function toggleTaskInMarkdown(body, line) {
  if (typeof body !== "string") return { body: "", newChecked: null };
  if (!Number.isInteger(line) || line < 1) return { body, newChecked: null };

  const parts = body.split(LINE_BREAK_RE);
  const at = (line - 1) * 2;
  const lineText = parts[at] ?? "";
  const checked = readTaskState(lineText);
  if (checked === null) return { body, newChecked: null };

  parts[at] = lineText.replace(TASK_LINE_RE, `$1[${checked ? " " : "x"}]$3`);
  return { body: parts.join(""), newChecked: !checked };
}
