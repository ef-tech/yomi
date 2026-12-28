import { describe, expect, test } from "bun:test";
import { readTaskState, splitLines, toggleTaskInMarkdown } from "../../public/task-list.js";

describe("toggleTaskInMarkdown", () => {
  test("指定した行だけを切り替え、ほかの行はそのまま残す", () => {
    const body = "- [ ] a\n- [ ] a\n- [x] c";
    expect(toggleTaskInMarkdown(body, 2)).toEqual({
      body: "- [ ] a\n- [x] a\n- [x] c",
      newChecked: true,
    });
    expect(toggleTaskInMarkdown(body, 3)).toEqual({
      body: "- [ ] a\n- [ ] a\n- [ ] c",
      newChecked: false,
    });
  });

  for (const [label, before, after] of [
    ["大文字の [X]", "- [X] a", "- [ ] a"],
    ["`*` の箇条書き", "* [ ] a", "* [x] a"],
    ["`+` の箇条書き", "+ [ ] a", "+ [x] a"],
    ["番号付き (1.)", "1. [ ] a", "1. [x] a"],
    ["番号付き (12))", "12) [ ] a", "12) [x] a"],
    ["字下げ", "    - [ ] a", "    - [x] a"],
    ["タブの字下げ", "\t- [ ] a", "\t- [x] a"],
    ["引用", "> - [ ] a", "> - [x] a"],
    ["空白の無い引用", ">- [ ] a", ">- [x] a"],
    ["引用の入れ子", "> > - [ ] a", "> > - [x] a"],
    ["入れ子の先頭", "- - [ ] a", "- - [x] a"],
    ["箇条書きの中の引用", "- > 1. [ ] a", "- > 1. [x] a"],
    ["後ろの空白が 2 つの行", "- [ ]  a", "- [x]  a"],
    ["本文にも [ ] がある行", "- [ ] a [ ] b", "- [x] a [ ] b"],
    ["置き換えの特殊文字がある行", "- [ ] $1 $& a", "- [x] $1 $& a"],
  ] as const) {
    test(`${label}を切り替える`, () => {
      expect(toggleTaskInMarkdown(before, 1).body).toBe(after);
    });
  }

  test("CRLF と CR だけの改行をそのまま残す", () => {
    expect(toggleTaskInMarkdown("# t\r\n- [ ] a\r\n- [ ] b\r\n", 3).body).toBe(
      "# t\r\n- [ ] a\r\n- [x] b\r\n",
    );
    expect(toggleTaskInMarkdown("- [ ] a\r- [ ] b\r", 2).body).toBe("- [ ] a\r- [x] b\r");
  });

  for (const [label, line] of [
    ["見出し", "# a"],
    ["チェックの無い箇条書き", "- a"],
    ["直後に空白が無い", "- [ ]a"],
    ["箇条書きでない [ ]", "文章 [ ] a"],
    ["引用だけの [ ]", "> [ ] a"],
    ["空行", ""],
  ] as const) {
    test(`タスクの行でなければ何も変えない: ${label}`, () => {
      const body = `- [ ] x\n${line}\n- [ ] y`;
      expect(toggleTaskInMarkdown(body, 2)).toEqual({ body, newChecked: null });
    });
  }

  test("範囲外や整数でない行番号では何も変えない", () => {
    const body = "- [ ] a";
    for (const line of [0, -1, 2, 1.5, Number.NaN]) {
      expect(toggleTaskInMarkdown(body, line)).toEqual({ body, newChecked: null });
    }
    // @ts-expect-error 非 number を渡して無視されることを確認
    expect(toggleTaskInMarkdown(body, "1")).toEqual({ body, newChecked: null });
  });

  test("string でない body: 空文字 / null 戻り", () => {
    // @ts-expect-error 非 string を渡して空が返ることを確認
    expect(toggleTaskInMarkdown(null, 1)).toEqual({ body: "", newChecked: null });
  });
});

describe("readTaskState / splitLines", () => {
  test("チェックの有無を読み、タスクの行でなければ null を返す", () => {
    expect(readTaskState("- [ ] a")).toBe(false);
    expect(readTaskState("> 1. [X] a")).toBe(true);
    expect(readTaskState("a")).toBeNull();
  });

  test("どの改行コードでも同じ行数に分ける", () => {
    for (const br of ["\n", "\r\n", "\r"]) {
      expect(splitLines(`a${br}${br}b${br}`)).toEqual(["a", "", "b", ""]);
    }
  });
});
