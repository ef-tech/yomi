import { expect, type Page, test } from "@playwright/test";
import { readFile, writeFile } from "./helpers.ts";

const PATH = "docs/tasks.md";
const LABEL = "手順 6-3";

let original: string | null = null;

const taskBox = (page: Page, label: string) =>
  page.locator("#preview li", { hasText: label }).locator("input");

async function openTasks(page: Page, viewMode: "preview" | "split") {
  await page.addInitScript((mode) => localStorage.setItem("yomi:viewMode:v1", mode), viewMode);
  await page.goto(`/?path=${encodeURIComponent(PATH)}`);
  await expect(page.locator("#current-path")).toHaveText(PATH);
  await expect(page.locator("#preview pre.mermaid svg")).toHaveCount(1);
  original = await readFile(page, PATH);
}

const positions = (page: Page) =>
  page.evaluate(() => ({
    preview: document.getElementById("preview")?.scrollTop,
    source: document.getElementById("source")?.scrollTop,
  }));

async function scrollToTask(page: Page, label: string, viewMode: "preview" | "split") {
  await expect
    .poll(async () => {
      await page.locator("#preview").evaluate((el) => {
        el.scrollTop = 0;
      });
      await taskBox(page, label).evaluate(async (el) => {
        el.scrollIntoView({ block: "center" });
        for (let i = 0; i < 2; i++) await new Promise((next) => requestAnimationFrame(next));
      });
      const now = await positions(page);
      return viewMode === "split" ? now.source : now.preview;
    })
    .toBeGreaterThan(0);
}

async function settledPositions(page: Page) {
  let last = await positions(page);
  await expect
    .poll(async () => {
      const now = await positions(page);
      const same = JSON.stringify(now) === JSON.stringify(last);
      last = now;
      return same;
    })
    .toBe(true);
  return last;
}

test.afterEach(async ({ page }) => {
  if (original !== null) await writeFile(page, PATH, original);
  original = null;
});

for (const viewMode of ["preview", "split"] as const) {
  test(`${viewMode} でチェックを押しても、位置・図・フォーカスがそのまま残る`, async ({ page }) => {
    await openTasks(page, viewMode);
    const box = taskBox(page, LABEL);
    const diagram = await page.locator("#preview pre.mermaid svg").elementHandle();
    await scrollToTask(page, LABEL, viewMode);
    await box.focus();
    const before = await settledPositions(page);
    expect(before.preview).toBeGreaterThan(0);
    if (viewMode === "split") expect(before.source).toBeGreaterThan(0);

    await page.keyboard.press("Space");
    await expect(page.locator("#source")).toContainText(`- [x] ${LABEL}`);

    expect(await settledPositions(page)).toEqual(before);
    await expect(box).toBeChecked();
    await expect(box).toBeFocused();
    expect(await diagram?.evaluate((el) => el.isConnected)).toBe(true);
    expect(await readFile(page, PATH)).toContain(`- [x] ${LABEL}`);

    await page.keyboard.press("Space");
    await expect(page.locator("#source")).toContainText(`- [ ] ${LABEL}`);
    expect(await settledPositions(page)).toEqual(before);
    await expect(box).not.toBeChecked();
    await expect(box).toBeFocused();
  });
}

test("引用の中のチェックを押すと、その行だけが書き換わる", async ({ page }) => {
  await openTasks(page, "split");
  const before = await readFile(page, PATH);
  await taskBox(page, "引用の中の確認").click();

  await expect(page.locator("#source")).toContainText("> - [x] 引用の中の確認");
  expect(await readFile(page, PATH)).toBe(
    before.replace("> - [ ] 引用の中の確認", "> - [x] 引用の中の確認"),
  );
  await expect(page.locator("#preview input:checked")).toHaveCount(1);
  await expect(taskBox(page, "引用の中の確認")).toBeChecked();
});

test("続けてチェックを押すと、すべてファイルに保存される", async ({ page }) => {
  await openTasks(page, "preview");
  const labels = ["手順 1-1", "手順 1-2", "手順 1-3", "手順 2-1", "手順 2-2"];
  await page.evaluate((targets) => {
    for (const li of document.querySelectorAll("#preview li")) {
      if (targets.includes(li.textContent?.trim() ?? "")) li.querySelector("input")?.click();
    }
  }, labels);

  await expect.poll(async () => (await readFile(page, PATH)).match(/- \[x\]/g)?.length).toBe(5);
  const saved = await readFile(page, PATH);
  for (const label of labels) expect(saved).toContain(`- [x] ${label}`);
  await expect(page.locator("#preview input:checked")).toHaveCount(5);
  await expect(page.locator("#conflict-banner")).toBeHidden();
});
