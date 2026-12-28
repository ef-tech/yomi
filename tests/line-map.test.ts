import { describe, expect, test } from "bun:test";
import { MAX_DIFF_LINES } from "../public/diff.js";
import { mapLines } from "../public/line-map.js";

const text = (...lines: string[]) => lines.join("\n");

describe("mapLines", () => {
  test("同じ内容なら、同じ行番号を返す", () => {
    expect(mapLines("a\nb", "a\nb")(2)).toBe(2);
  });

  test("上に足した行の数だけずれ、下に足した行では変わらない", () => {
    const newLineOf = mapLines(text("# a", "b", "c"), text("x", "# a", "b", "c", "y"));
    expect([1, 2, 3].map(newLineOf)).toEqual([2, 3, 4]);
  });

  test("消えた行と、書き換わった行は null になる", () => {
    const newLineOf = mapLines(text("# a", "## b", "c", "d"), text("# a", "C", "d"));
    expect([1, 2, 3, 4].map(newLineOf)).toEqual([1, null, null, 3]);
  });

  test("上に同じ見出しの節を足しても、続く本文が同じほうの見出しへ対応する", () => {
    const before = text("# 日誌", "", "## 作業", "", "a");
    const after = text("# 日誌", "", "## 作業", "", "b", "", "## 作業", "", "a");
    expect([1, 3, 5].map(mapLines(before, after))).toEqual([1, 7, 9]);
  });

  test("下に同じ見出しの節を足したときは、もとの見出しのままになる", () => {
    const before = text("# 日誌", "", "## 作業", "", "a", "");
    const after = text("# 日誌", "", "## 作業", "", "a", "", "## 作業", "", "b", "");
    expect([1, 3, 5].map(mapLines(before, after))).toEqual([1, 3, 5]);
  });

  test("同じ小見出しで終わる節を足したときは、上の節の小見出しがもとのままになる", () => {
    const day = (name: string) => [`## ${name}`, "", "### 困りごと", "", "なし", ""];
    const before = text(...day("1 日"), ...day("3 日"));
    const after = text(...day("1 日"), ...day("2 日"), ...day("3 日"));
    expect([1, 3, 5, 7, 9].map(mapLines(before, after))).toEqual([1, 3, 5, 13, 15]);
  });

  test("同じ見出しと小見出しの節を上に足したときは、見出しも小見出しも下の節へ対応する", () => {
    const before = text("# 日誌", "## 作業", "### 朝", "a");
    const after = text("# 日誌", "## 作業", "### 朝", "b", "## 作業", "### 朝", "a");
    expect([1, 2, 3, 4].map(mapLines(before, after))).toEqual([1, 5, 6, 7]);
  });

  test("同じ見出しで始まる節を消したときは、残った節の見出しがもとの見出しに対応する", () => {
    const before = text("# 日誌", "## 作業", "a", "## 作業", "b", "## 作業", "c");
    const after = text("# 日誌", "## 作業", "a", "## 作業", "c");
    expect([1, 2, 3, 4, 5, 6, 7].map(mapLines(before, after))).toEqual([1, 2, 3, null, null, 4, 5]);
  });

  test("コードブロックを上に足しても下に足しても、もとのブロックの囲みへ対応する", () => {
    const block = (code: string) => ["```sh", code, "```", ""];
    const before = text("# 題", "", ...block("a"), ...block("c"));
    const lines = [3, 4, 5, 7, 8, 9];
    const above = text("# 題", "", ...block("b"), ...block("a"), ...block("c"));
    expect(lines.map(mapLines(before, above))).toEqual([7, 8, 9, 11, 12, 13]);
    const between = text("# 題", "", ...block("a"), ...block("b"), ...block("c"));
    expect(lines.map(mapLines(before, between))).toEqual([3, 4, 5, 11, 12, 13]);
  });

  test("箇条書きの項目を足したときは、上の項目がもとのままになる", () => {
    const item = (name: string) => [`- ${name}`, "  - なし"];
    const before = text(...item("a"), ...item("c"));
    const after = text(...item("a"), ...item("b"), ...item("c"));
    expect([1, 2, 3, 4].map(mapLines(before, after))).toEqual([1, 2, 5, 6]);
  });

  test("見出しと本文の間に行を足しても、見出しは動かない", () => {
    const newLineOf = mapLines(text("# x", "## h", "a"), text("# x", "## h", "n", "a"));
    expect([2, 3].map(newLineOf)).toEqual([2, 4]);
  });

  test("改行の書き方が変わっても対応する", () => {
    expect(mapLines("a\r\nb\r\nc", "x\na\nb\nc")(3)).toBe(4);
  });

  test("違いが大きすぎて比べられないときは、すべて null になる", () => {
    const many = (mark: string) =>
      Array.from({ length: MAX_DIFF_LINES + 1 }, (_, i) => `${mark}${i}`).join("\n");
    expect(mapLines(many("a"), many("b"))(1)).toBeNull();
  });
});
