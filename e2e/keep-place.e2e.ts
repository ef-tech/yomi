import { expect, type Page, test } from "@playwright/test";
import { openFile, readFile, writeFile, writeFileOutside } from "./helpers.ts";

const PATH = "docs/place.md";
const HEADING = "5 日目";
const NEWER = "## 13 日目\n\n### 作業\n\n上に足した記録。\n\n";

let original: string | null = null;

async function openPlace(page: Page, viewMode: "preview" | "split") {
  await page.addInitScript((mode) => localStorage.setItem("yomi:viewMode:v1", mode), viewMode);
  await page.goto(`/?path=${encodeURIComponent(PATH)}`);
  await expect(page.locator("#current-path")).toHaveText(PATH);
  await waitForMedia(page);
  original = await readFile(page, PATH);
}

async function waitForMedia(page: Page) {
  await expect(page.locator("#preview pre.mermaid svg")).toHaveCount(1);
  await expect(page.locator("#preview img.is-portrait")).toHaveCount(1);
}

const places = (page: Page) =>
  page.evaluate((heading) => {
    const preview = document.querySelector("#preview") as HTMLElement;
    const source = document.querySelector("#source") as HTMLElement;
    const h2 = [...preview.querySelectorAll("h2")].find((el) => el.textContent === heading);
    const range = document.createRange();
    const text = source.firstChild as Text;
    const start = text.data.indexOf(`## ${heading}`);
    range.setStart(text, start);
    range.setEnd(text, start + 1);
    const topIn = (target: Element | Range | undefined, pane: Element) =>
      Math.round(
        (target?.getBoundingClientRect().top ?? Number.NaN) - pane.getBoundingClientRect().top,
      );
    return { preview: topIn(h2, preview), source: topIn(range, source) };
  }, HEADING);

async function readPart(page: Page, viewMode: "preview" | "split") {
  await expect
    .poll(async () => {
      await page.locator("#preview h2", { hasText: HEADING }).evaluate(async (el) => {
        const preview = el.closest("#preview") as HTMLElement;
        preview.scrollTop += el.getBoundingClientRect().top - preview.getBoundingClientRect().top;
        preview.scrollTop -= 120;
        for (let i = 0; i < 3; i++) await new Promise((next) => requestAnimationFrame(next));
      });
      const { preview, source } = await places(page);
      return Math.abs(preview - 120) <= 1 && (viewMode === "preview" || Math.abs(source) < 400);
    })
    .toBe(true);
  return places(page);
}

async function expectSamePlace(page: Page, before: { preview: number; source: number }) {
  await waitForMedia(page);
  await expect
    .poll(async () => {
      const now = await places(page);
      return Math.max(Math.abs(now.preview - before.preview), Math.abs(now.source - before.source));
    })
    .toBeLessThanOrEqual(1);
}

test.afterEach(async ({ page }) => {
  if (original !== null) await writeFile(page, PATH, original);
  original = null;
});

for (const viewMode of ["preview", "split"] as const) {
  test(`${viewMode} で、外で保存されても、テーマを変えても、編集して保存しても、見ていた場所にとどまる`, async ({
    page,
  }) => {
    await openPlace(page, viewMode);
    const before = await readPart(page, viewMode);
    const raw = original ?? "";

    writeFileOutside(PATH, raw.replace("## 12 日目", `${NEWER}## 12 日目`));
    await expect(page.locator("#preview")).toContainText("上に足した記録");
    await expectSamePlace(page, before);

    const diagram = await page.locator("#preview pre.mermaid svg").elementHandle();
    await page.locator('.theme-toggle-btn[data-theme-mode="dark"]').click();
    await expect.poll(() => diagram?.evaluate((el) => el.isConnected)).toBe(false);
    await expectSamePlace(page, before);

    await page.locator("#edit-btn").click();
    await page.locator("#editor").fill(`${await readFile(page, PATH)}\n下に足した記録。\n`);
    await page.locator("#edit-btn").click();
    await expect(page.locator("#editor")).toBeHidden();
    await expect(page.locator("#preview")).toContainText("下に足した記録");
    await expectSamePlace(page, before);
  });
}

test("別のファイルを開いて戻ると、先頭から表示する", async ({ page }) => {
  await openPlace(page, "preview");
  await readPart(page, "preview");
  await openFile(page, "docs/outline.md");
  await openFile(page, PATH);
  await waitForMedia(page);
  expect(await page.locator("#preview").evaluate((el) => el.scrollTop)).toBe(0);
});
