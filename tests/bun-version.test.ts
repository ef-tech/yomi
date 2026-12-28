import { describe, expect, test } from "bun:test";
import { engines } from "../package.json";
import { describeUnsupportedBun, isSupportedBun, MIN_BUN_VERSION } from "../src/bun-version.ts";

describe("Bun の版の確認 (Issue #138)", () => {
  test.each([
    "1.0.0",
    "1.3.12",
    "1.3.14",
    "1.3.99",
    "0.8.1",
    "1.3.14-canary.1",
  ])("%s は使えない", (version) => {
    expect(isSupportedBun(version)).toBe(false);
  });

  test.each([
    "1.4.0",
    "1.4.5",
    "1.5.0",
    "1.10.0",
    "2.0.0",
    "1.4.0-canary.1",
  ])("%s は使える", (version) => {
    expect(isSupportedBun(version)).toBe(true);
  });

  test("案内に、必要な版・今の版・更新のコマンドが入る", () => {
    const message = describeUnsupportedBun("1.3.12");
    expect(message).toContain("Bun 1.4.0 以上");
    expect(message).toContain("今の版: 1.3.12");
    expect(message).toContain("bun upgrade");
  });

  test("package.json の engines と同じ版を求める", () => {
    expect(engines.bun).toBe(`>=${MIN_BUN_VERSION}`);
  });
});
