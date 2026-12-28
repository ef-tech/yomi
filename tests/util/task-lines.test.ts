import { describe, expect, test } from "bun:test";
import { toggleTaskInMarkdown } from "../../public/task-list.js";
import { renderMarkdown } from "../../src/renderer.ts";

const TASK_KEY = "testkey";

async function renderTasks(source: string) {
  const html = await renderMarkdown(source, { taskKey: TASK_KEY });
  const boxes = html.match(/<input [^>]*type="checkbox"[^>]*>/g) ?? [];
  return {
    lines: boxes.map((box) => Number(box.match(/ data-task-testkey="(\d+)"/)?.[1] ?? 0)),
    states: boxes.map((box) => box.includes("checked")),
  };
}

const linesOf = async (source: string) => (await renderTasks(source)).lines;

describe("チェックボックスに付ける行番号 (Issue #190)", () => {
  for (const [label, source, expected] of [
    ["引用の中", "> - [ ] a\n\n- [ ] b", [1, 3]],
    ["引用の入れ子", "> > - [ ] a\n> - [ ] b\n\n- [ ] c", [1, 2, 4]],
    ["引用の途中の段落のあと", "> 文\n>\n> - [ ] a\n> - [ ] b\n\n- [ ] c", [3, 4, 6]],
    ["入れ子の先頭", "- - [ ] a\n- [ ] b", [1, 2]],
    ["番号付きの中の番号付き", "1. 1. [ ] a\n2. [ ] b", [1, 2]],
    ["箇条書きの中の引用", "- > - [ ] a\n  > - [ ] b\n- [ ] c", [1, 2, 3]],
    ["字下げしたコード", "文\n\n    - [ ] code\n\n- [ ] a", [5]],
    ["コードブロック", "```\n- [ ] code\n```\n- [ ] a", [4]],
    ["直後に空白が無い", "- [ ]a\n- [ ] b", [2]],
    ["HTML コメント", "<!--\n- [ ] c\n-->\n\n- [ ] a", [5]],
    ["中身の無い項目", "- [ ]\n- [ ] a", [2]],
    ["コードの囲みで始まる項目", "- [ ] ```\n- [ ] a", [1, 2]],
    ["空行入りのリスト", "- [ ] a\n\n  続き\n\n- [ ] b\n\n- [ ] c", [1, 5, 7]],
    ["入れ子", "- [ ] a\n  - [ ] b\n    - [ ] c\n- [ ] d", [1, 2, 3, 4]],
    [
      "途中に空行がある入れ子",
      "- [ ] a\n\t- [ ] b\n  - [ ] c\n\n    - [ ] d\n- [ ] e",
      [1, 2, 3, 5, 6],
    ],
    ["同じ文言の繰り返し", "- [ ] a\n- [ ] a\n\n文\n\n- [ ] a", [1, 2, 6]],
    ["同じ参照リンクの定義が 2 つ", "[r]: /u\n[r]: /u\n\n- [ ] a", [4]],
    ["引用の中のリストに続く行", "> - [ ] q\n2) [x] p\n10. [ ] t\n- [ ] a", [1, 2, 3, 4]],
    ["CR だけの改行", "- [ ] a\r- [ ] b", [1, 2]],
    ["直後がタブ", "- [ ]\ta", [1]],
    ["CRLF", "# t\r\n\r\n> - [ ] a\r\n\r\n- [ ] b\r\n", [3, 5]],
    ["YAML のメタデータ", "---\ntitle: x\n---\n\n> - [ ] a\n\n- [ ] b", [5, 7]],
    ["CRLF の YAML のメタデータ", "---\r\ntitle: x\r\n---\r\n- [ ] a", [4]],
    ["CR が混ざった YAML のメタデータ", "---\nt: a\rb: c\n---\n- [ ] x\n- [ ] y", [5, 6]],
    ["引用の途中の全角空白だけの行", "> - [ ] a\n\u3000\n> - [ ] b\n> - [ ] c", [1, 3, 4]],
    ["引用の途中のタブだけの行", "> - [ ] a\n\t\n> - [ ] b\n> - [ ] c", [1, 3, 4]],
    ["引用に続く末尾が空白の行", "> - [ ] a\n続き  \n> - [ ] b\n> - [ ] c", [1, 3, 4]],
    ["字下げした引用に続くリスト", " > 文\n> - [ ] a\n1. [ ] b", [2, 3]],
    ["項目の中の引用", "- [ ] a\n\n  > - [ ] b\n\n  > - [ ] c\n\n- [ ] d", [1, 3, 5, 7]],
  ] as const) {
    test(label, async () => {
      expect(await linesOf(source)).toEqual([...expected]);
    });
  }

  test("行番号を付けても、ほかの表示は変わらない", async () => {
    for (const source of [
      '- [ ] **"太字"** と _斜体_\n- [ ] https://example.com/a_b\n- [ ] `code`',
      "- [ ] <b>x</b>\n- [ ] ![図](a.png)\n- [ ] [文書](b.md)",
      "```\n- [ ] code\n```\n\n```mermaid\n- [ ] a\n```\n\n    - [ ] indent",
      "<!--\n- [ ] c\n-->\n\n<div>\n- [ ] div\n</div>",
      "- 見出し\n  - [ ] 項目\n  ===\n\n# 見出し",
      "- [ ] a\n\n  続き\n\n- [ ] b\n  - [ ] c\n\n    - [ ] d",
      "---\ntitle: x\n---\n\n# 見出し\n\n- [ ] a\n\n## 次の見出し",
      "文\n2. [ ] 番号が 1 でない行\n===",
      "`` x\n2) [ ] ``y",
    ]) {
      const marked = await renderMarkdown(source, { taskKey: TASK_KEY });
      expect(marked).not.toMatch(/testkey(?!=")/);
      const plain = await renderMarkdown(source);
      const withoutLines = marked.replace(/ data-task-testkey="\d+"/g, "");
      expect(withoutLines.replaceAll(" </code>", "</code>")).toBe(plain);
    }
  });

  test("taskKey を渡さなければ行番号を付けない", async () => {
    expect(await renderMarkdown("- [ ] a")).not.toContain("data-task-");
  });

  test("いろいろな書き方を混ぜても、行番号の行を切り替えると、そのチェックだけが変わる", async () => {
    const pieces = [
      "- [ ] a",
      "- [x] b",
      "* [ ] s",
      "1. [ ] n",
      "2) [X] p",
      "  - [ ] in",
      "    - [ ] in4",
      "\t- [ ] tab",
      "> - [ ] q",
      "> > - [x] qq",
      ">- [ ] tight",
      ">   - [ ] qin",
      "- - [ ] nest",
      "- > - [ ] lq",
      "> text",
      "text",
      "    code",
      "",
      "",
      "> ",
      "```",
      "> ```",
      "[r]: /u",
      "<!-- - [ ] c -->",
      "<div>",
      "- [ ]",
      "- [ ]a",
      "- [ ] ```",
      "| [ ] | x |",
      "10. [ ] ten",
      "- [ ] - [ ] dbl",
      "\u3000",
      "\t",
      "続き  ",
      " > - [ ] sp",
      "[ ] bare",
    ];
    let seed = 190;
    const random = () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    let checked = 0;
    for (let i = 0; i < 1000; i++) {
      const picked = Array.from(
        { length: 2 + Math.floor(random() * 7) },
        () => pieces[Math.floor(random() * pieces.length)],
      );
      const source = picked.join(random() < 0.2 ? "\r\n" : "\n");
      const { lines, states } = await renderTasks(source);
      for (const [k, line] of lines.entries()) {
        const after = await renderTasks(toggleTaskInMarkdown(source, line).body);
        expect({ source, line, states: after.states }).toEqual({
          source,
          line,
          states: states.map((state, j) => (j === k ? !state : state)),
        });
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(1000);
  });
});
