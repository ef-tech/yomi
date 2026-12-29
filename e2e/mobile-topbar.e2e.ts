import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";
import { openFile, treeItem, writeFileOutside } from "./helpers.ts";

const LONG = "docs/outline.md";
const TEXT = "notes.txt";
const [LONG_BODY, TEXT_BODY] = [LONG, TEXT].map((path) =>
  readFileSync(fileURLToPath(new URL(`./fixtures/${path}`, import.meta.url)), "utf8"),
) as [string, string];
const LONG_TEXT = Array.from({ length: 120 }, (_, i) => `${i + 1} 行目`).join("\n");

type Pane = "#preview" | "#source" | "#editor";

test.use({ viewport: { width: 390, height: 844 } });

async function open(page: Page, path: string, { viewMode = "preview", hash = "" } = {}) {
  await page.addInitScript((mode) => localStorage.setItem("yomi:viewMode:v1", mode), viewMode);
  await page.goto(`/?path=${encodeURIComponent(path)}${hash && `#${encodeURIComponent(hash)}`}`);
  await expect(page.locator("#current-path")).toHaveText(path);
}

const screen = (page: Page, pane: Pane = "#preview") =>
  page.evaluate((selector) => {
    const rectOf = (s: string) =>
      (document.querySelector(s) as HTMLElement).getBoundingClientRect();
    const el = document.querySelector(selector) as HTMLElement;
    const { top, bottom } = el.getBoundingClientRect();
    const text = document.createRange();
    text.selectNodeContents(el);
    return {
      barHidden: rectOf(".topbar").bottom <= 0,
      barTop: rectOf(".topbar").top,
      barHeight: rectOf(".topbar").height,
      pathTop: rectOf(".content-header").top,
      pathBottom: rectOf(".content-header").bottom,
      paneTop: top,
      paneBottom: bottom,
      seenHeight: Math.min(bottom, innerHeight) - Math.max(top, 0),
      textBottom: text.getBoundingClientRect().bottom,
      scrollable: el.scrollHeight - el.clientHeight,
      innerHeight,
    };
  }, pane);

async function scrollTo(page: Page, pane: Pane, top: number) {
  return page.evaluate(
    async ({ selector, y }) => {
      const el = document.querySelector(selector) as HTMLElement;
      const bar = document.querySelector(".topbar") as HTMLElement;
      const isHidden = () => bar.classList.contains("is-hidden");
      let was = isHidden();
      let changes = 0;
      const watcher = new MutationObserver(() => {
        if (isHidden() !== was) changes++;
        was = isHidden();
      });
      watcher.observe(bar, { attributeFilter: ["class"] });
      el.scrollTop = y;
      const place = () => `${bar.getBoundingClientRect().top} ${el.scrollTop} ${el.clientHeight}`;
      for (let same = 0, last = ""; same < 10 && changes < 10; ) {
        await new Promise((next) => requestAnimationFrame(next));
        same = place() === last ? same + 1 : 0;
        last = place();
      }
      watcher.disconnect();
      return changes;
    },
    { selector: pane, y: top },
  );
}

const HEADING = "#preview h2:text-is('節 2')";
const READING = `${HEADING} + p`;
const NEXT_HEADING = "#preview h2:text-is('節 3')";

const topOf = async (page: Page, selector: string) =>
  (await page.locator(selector).boundingBox())?.y ?? Number.NaN;

async function rewrite(page: Page, from: string | RegExp, to: string) {
  const body = LONG_BODY.replace(from, to);
  writeFileOutside(LONG, body);
  await expect.poll(() => page.locator("#source").evaluate((el) => el.textContent)).toBe(body);
  const y = await page.locator("#preview").evaluate((el) => el.scrollTop);
  await scrollTo(page, "#preview", y);
}

const hideBar = async (page: Page, pane: Pane) => {
  await scrollTo(page, pane, 100);
  await scrollTo(page, pane, 300);
  expect((await screen(page, pane)).barHidden).toBe(true);
};

async function expectBarInPlace(page: Page) {
  await expect.poll(async () => (await screen(page)).barTop).toBe(0);
  const { barHeight, pathTop } = await screen(page);
  expect(pathTop).toBeCloseTo(barHeight, 0);
  const button = await page.locator("#menu-btn").boundingBox();
  expect(button?.y).toBeGreaterThanOrEqual(0);
  expect((button?.y ?? 0) + (button?.height ?? 0)).toBeLessThanOrEqual(barHeight);
  await page.locator("#menu-btn").click();
  await expect(page.locator("#sidebar")).toHaveClass(/is-open/);
  await page.keyboard.press("Escape");
  await page.locator("#overflow-btn").click();
  await expect(page.locator("#overflow-menu")).toBeVisible();
  await page.keyboard.press("Escape");
}

async function expectNotShifted(page: Page) {
  await expect
    .poll(async () => {
      const { barTop, barHeight, pathTop } = await screen(page);
      const isHidden = await page.locator(".topbar.is-hidden").count();
      return [barTop + (isHidden ? barHeight : 0), pathTop - (isHidden ? 0 : barHeight)].map(
        Math.round,
      );
    })
    .toEqual([0, 0]);
}

test.afterEach(() => {
  writeFileOutside(LONG, LONG_BODY);
  writeFileOutside(TEXT, TEXT_BODY);
});

for (const { name, path, viewMode, pane } of [
  { name: "プレビュー", path: LONG, viewMode: "preview", pane: "#preview" },
  { name: "MD 表示", path: LONG, viewMode: "md", pane: "#source" },
  { name: "テキストファイル", path: TEXT, viewMode: "preview", pane: "#preview" },
] as const) {
  test.describe(name, () => {
    test.beforeEach(async ({ page }) => {
      writeFileOutside(TEXT, LONG_TEXT);
      await open(page, path, { viewMode });
      await expect.poll(async () => (await screen(page, pane)).scrollable).toBeGreaterThan(600);
    });

    test("上部のバーが隠れると、その分だけ記事が広く見え、上へスクロールすると戻る", async ({
      page,
    }) => {
      const before = await screen(page, pane);
      expect(before.pathTop).toBeCloseTo(before.barHeight, 0);

      expect(await scrollTo(page, pane, 400)).toBe(1);
      const hidden = await screen(page, pane);
      expect(hidden.barHidden).toBe(true);
      expect(hidden.pathTop).toBeCloseTo(0, 0);
      expect(hidden.seenHeight - before.seenHeight).toBeCloseTo(before.barHeight, 0);

      expect(await scrollTo(page, pane, 200)).toBe(1);
      const shown = await screen(page, pane);
      expect(shown.barTop).toBe(0);
      expect(shown.pathTop).toBeCloseTo(before.pathTop, 0);
      expect(shown.paneTop).toBeCloseTo(before.paneTop, 0);
    });

    test("末尾まで一気に動いても出入りを繰り返さず、バーが出ていても最後の行まで読める", async ({
      page,
    }) => {
      const { scrollable } = await screen(page, pane);
      expect(await scrollTo(page, pane, scrollable)).toBe(1);
      expect((await screen(page, pane)).textBottom).toBeLessThanOrEqual(844);

      expect(await scrollTo(page, pane, scrollable - 10)).toBe(1);
      expect(await scrollTo(page, pane, scrollable - 6)).toBe(0);
      expect(await scrollTo(page, pane, scrollable - 2)).toBe(0);
      expect(await scrollTo(page, pane, scrollable)).toBe(0);
      const end = await screen(page, pane);
      expect(end.barTop).toBe(0);
      expect(end.textBottom).toBeLessThanOrEqual(end.innerHeight);
    });

    test("スクロールできる量がバーの高さより少なくても、出入りを繰り返さない", async ({ page }) => {
      const { scrollable, innerHeight } = await screen(page, pane);
      await page.setViewportSize({ width: 390, height: innerHeight + scrollable - 40 });
      await expect.poll(async () => (await screen(page, pane)).scrollable).toBe(40);

      expect(await scrollTo(page, pane, 40)).toBe(1);
      expect((await screen(page, pane)).barHidden).toBe(true);
      expect(await scrollTo(page, pane, 0)).toBe(1);
      expect((await screen(page, pane)).barTop).toBe(0);
    });

    test("外部リンクの確認が出ていても、最後の行まで読める", async ({ page }) => {
      await page.locator("#external-link-banner").evaluate((el) => {
        (el as HTMLElement).hidden = false;
      });
      const { scrollable, pathBottom } = await screen(page, pane);
      const banner = await page.locator("#external-link-banner").boundingBox();
      expect(banner?.y).toBeGreaterThanOrEqual(pathBottom);
      await scrollTo(page, pane, scrollable);
      await scrollTo(page, pane, scrollable - 10);
      for (const rest of [6, 2, 0]) await scrollTo(page, pane, scrollable - rest);
      const end = await screen(page, pane);
      expect(end.barTop).toBe(0);
      expect(end.textBottom).toBeLessThanOrEqual(end.innerHeight);
    });
  });
}

for (const { name, path, hash } of [
  { name: "画面に収まる短い文書", path: "docs/guide.md", hash: "ガイド" },
  { name: "長い文書の一番上", path: LONG, hash: "アウトライン" },
]) {
  test(`${name}の見出しへ移動しても、画面全体がずれない`, async ({ page }) => {
    await open(page, path, { hash });
    await expectNotShifted(page);

    await page.locator("#toc-fab").click();
    await page.locator("#toc-list a, #toc-list button").first().click();
    await expect(page.locator("#toc-panel")).toBeHidden();
    await expectNotShifted(page);
    await scrollTo(page, "#preview", 0);
    await expectBarInPlace(page);
  });
}

test("見出しへ移動すると、バーが隠れていても出ていても、見出しはパスの帯に隠れない", async ({
  page,
}) => {
  await open(page, LONG, { hash: "節-2" });
  const gap = async () => (await topOf(page, HEADING)) - (await screen(page)).pathBottom;
  await expect.poll(async () => (await screen(page)).barHidden).toBe(true);
  await expect.poll(gap).toBeGreaterThanOrEqual(-1);

  await scrollTo(page, "#preview", 2000);
  await page.locator("#toc-fab").click();
  await page.locator("#toc-list").getByText("節 2", { exact: true }).click();
  await expect.poll(async () => (await screen(page)).barTop).toBe(0);
  await expect.poll(gap).toBeGreaterThanOrEqual(-1);
  await expect.poll(gap).toBeLessThan(60);
});

test("バーが隠れたまま編集を始めるとバーが出て、入力欄の最後の行まで見える", async ({ page }) => {
  await open(page, LONG);
  await hideBar(page, "#preview");
  await page.setViewportSize({ width: 1000, height: 844 });
  await page.locator("#edit-btn").click();
  await page.setViewportSize({ width: 390, height: 844 });
  await expectBarInPlace(page);

  const { paneTop, paneBottom, pathBottom, innerHeight } = await screen(page, "#editor");
  expect(paneTop).toBeCloseTo(pathBottom, 0);
  expect(paneBottom).toBeCloseTo(innerHeight, 0);
});

test("並列表示で編集しているとき、プレビューの下に余分な余白が無い", async ({ page }) => {
  await open(page, LONG, { viewMode: "split" });
  await page.locator("#overflow-btn").click();
  await page.locator("#overflow-edit").click();
  await expect(page.locator("#editor")).toBeVisible();
  const { scrollable } = await screen(page);
  await scrollTo(page, "#preview", scrollable);
  await scrollTo(page, "#preview", scrollable - 10);
  for (const rest of [6, 2, 0]) await scrollTo(page, "#preview", scrollable - rest);
  const { textBottom, innerHeight, barTop } = await screen(page);
  expect(barTop).toBe(0);
  expect(textBottom).toBeLessThanOrEqual(innerHeight);
  expect(textBottom).toBeGreaterThan(innerHeight - 40);
});

test("MD 表示のまま、種類の違うファイルへ移っても戻っても、バーが出る", async ({ page }) => {
  writeFileOutside(TEXT, LONG_TEXT);
  await open(page, LONG, { viewMode: "md" });
  const openFromTree = async (path: string) => {
    await page.setViewportSize({ width: 1000, height: 844 });
    await openFile(page, path);
    await page.setViewportSize({ width: 390, height: 844 });
  };

  await hideBar(page, "#source");
  await openFromTree(TEXT);
  await expectBarInPlace(page);

  await hideBar(page, "#preview");
  await openFromTree(LONG);
  await expectBarInPlace(page);

  await hideBar(page, "#source");
  await page.goBack();
  await expect(page.locator("#current-path")).toHaveText(TEXT);
  await expectBarInPlace(page);

  await hideBar(page, "#preview");
  await page.goForward();
  await expect(page.locator("#current-path")).toHaveText(LONG);
  await expectBarInPlace(page);
  await expect(treeItem(page, LONG)).toHaveCount(1);
});

for (const { bar, last } of [
  { bar: "出ている", last: 1100 },
  { bar: "隠れている", last: 1200 },
]) {
  test(`バーが${bar}ときに、見ている場所より上が外で書き換わっても、バーも記事も動かない`, async ({
    page,
  }) => {
    await open(page, LONG);
    await scrollTo(page, "#preview", 1150);
    await scrollTo(page, "#preview", last);
    const before = await screen(page);
    expect(before.barHidden).toBe(bar === "隠れている");
    const top = await topOf(page, HEADING);

    for (const added of ["上に足した記録。\n\n".repeat(20), ""]) {
      await rewrite(page, "## 節 1", `${added}## 節 1`);
      expect(Math.abs((await topOf(page, HEADING)) - top)).toBeLessThanOrEqual(1);
      expect((await screen(page)).barTop).toBe(before.barTop);

      const y = await page.locator("#preview").evaluate((el) => el.scrollTop);
      const further = bar === "隠れている" ? 20 : -20;
      expect(await scrollTo(page, "#preview", y + further)).toBe(0);
      expect(await scrollTo(page, "#preview", y + further * 2)).toBe(0);
      await scrollTo(page, "#preview", y - further);
      await scrollTo(page, "#preview", y);
    }
  });
}

test("画面のすぐ下にある見出しの前に文が足されても、読んでいる場所は動かない", async ({ page }) => {
  await open(page, LONG);
  const { innerHeight } = await screen(page);
  const y = (await topOf(page, NEXT_HEADING)) - innerHeight - 18;
  await scrollTo(page, "#preview", y + 50);
  await scrollTo(page, "#preview", y);
  expect((await screen(page)).barTop).toBe(0);
  expect(await topOf(page, NEXT_HEADING)).toBeCloseTo(innerHeight + 18, 0);

  const reading = await topOf(page, READING);
  await rewrite(page, "## 節 3", `${"下に足した記録。\n\n".repeat(20)}## 節 3`);
  expect(await topOf(page, READING)).toBeCloseTo(reading, 0);
});

test("見ている場所より上が消えて先頭の近くに来たら、隠れていたバーを出す", async ({ page }) => {
  await open(page, LONG);
  const removed = (await topOf(page, HEADING)) - (await topOf(page, "#preview h2 >> nth=0"));
  await scrollTo(page, "#preview", removed + 10);
  expect((await screen(page)).barHidden).toBe(true);
  await rewrite(page, /## 節 1[\s\S]*(?=## 節 2)/, "");
  await expectBarInPlace(page);
});

test("画面の下端より下にあるリンクをキーボードで選ぶと、見えるところまで動く", async ({ page }) => {
  await open(page, LONG);
  const bottom = await page.evaluate(() => {
    const items = [...document.querySelectorAll("#preview h2, #preview p")] as HTMLElement[];
    const preview = document.querySelector("#preview") as HTMLElement;
    const heading = items.find((el) => el.textContent === "節 2") as HTMLElement;
    preview.scrollTop += heading.getBoundingClientRect().bottom - innerHeight - 45;
    heading.tabIndex = 0;
    const before = heading.getBoundingClientRect().bottom;
    heading.focus();
    return { before, after: heading.getBoundingClientRect().bottom, screen: innerHeight };
  });
  expect(bottom.before).toBeGreaterThan(bottom.screen);
  expect(bottom.after).toBeLessThanOrEqual(bottom.screen);
});

test("バーが隠れていても、下に出る通知は画面の下に見える", async ({ page }) => {
  await open(page, LONG);
  await hideBar(page, "#preview");
  await page.locator("#status").evaluate((el) => {
    el.textContent = "保存しました";
    el.classList.add("is-toast");
  });
  const box = await page.locator("#status").boundingBox();
  expect(box?.y).toBeGreaterThan(700);
  expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(844);
});

test("縦長の画像の大きさは、バーの有無で変わらない", async ({ page }) => {
  await open(page, "docs/images.md");
  await page.setViewportSize({ width: 390, height: 500 });
  const portrait = page.locator("#preview img.is-portrait").first();
  await expect(portrait).toBeVisible();
  const shown = await portrait.boundingBox();
  await hideBar(page, "#preview");
  const hidden = await portrait.boundingBox();
  expect(hidden?.width).toBeCloseTo(shown?.width ?? 0, 1);
  expect(hidden?.height).toBeCloseTo(shown?.height ?? 0, 1);
});
