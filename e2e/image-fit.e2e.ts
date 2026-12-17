import { expect, type Page, test } from "@playwright/test";

/**
 * 縦長の画像の高さの上限 (Issue #177) の E2E。
 *
 * 表示欄の高さに対する寸法は実際のレイアウトでしか測れないので、ここで確かめる。
 * 比べる相手は「追加した上限を外したときの寸法」（変更前と同じ CSS）。
 */

const PATH = "docs/images.md";
const PORTRAIT_RATIO = 1200 / 540;

interface Box {
  w: number;
  h: number;
  portrait: boolean;
  inBlankLink: boolean;
}

interface Measured {
  contentHeight: number;
  actual: Record<string, Box>;
  uncapped: Record<string, Box>;
}

async function openImages(page: Page) {
  await page.goto(`/?path=${encodeURIComponent(PATH)}`);
  await expect(page.locator("#current-path")).toHaveText(PATH);
  await expect(page.locator("#preview img")).toHaveCount(3);
  await expect
    .poll(() =>
      page
        .locator("#preview img")
        .evaluateAll((imgs) =>
          imgs.every(
            (i) => (i as HTMLImageElement).complete && (i as HTMLImageElement).naturalWidth > 0,
          ),
        ),
    )
    .toBe(true);
}

function measure(page: Page): Promise<Measured> {
  return page.evaluate(() => {
    const preview = document.getElementById("preview") as HTMLElement;
    const cs = getComputedStyle(preview);
    const contentHeight =
      preview.clientHeight - Number.parseFloat(cs.paddingTop) - Number.parseFloat(cs.paddingBottom);
    const read = () =>
      Object.fromEntries(
        Array.from(preview.querySelectorAll("img")).map((img) => {
          const r = img.getBoundingClientRect();
          const link = img.parentElement;
          return [
            img.alt,
            {
              w: r.width,
              h: r.height,
              portrait: img.classList.contains("is-portrait"),
              inBlankLink: link?.tagName === "A" && (link as HTMLAnchorElement).target === "_blank",
            },
          ];
        }),
      );
    const actual = read();
    const style = document.createElement("style");
    style.textContent = ".markdown-body img { max-height: none !important; }";
    document.head.append(style);
    const uncapped = read();
    style.remove();
    return { contentHeight, actual, uncapped };
  });
}

function box(m: Record<string, Box>, alt: string): Box {
  const b = m[alt];
  if (!b) throw new Error(`画像が無い: ${alt}`);
  return b;
}

test.describe("PC 幅", () => {
  test("縦長の画像は表示欄の高さの 2/3 に収まり、縦横比を保つ", async ({ page }) => {
    await openImages(page);
    const m = await measure(page);
    const portrait = box(m.actual, "portrait");

    expect(portrait.portrait).toBe(true);
    expect(box(m.uncapped, "portrait").h).toBeGreaterThan(m.contentHeight);
    expect(portrait.h).toBeLessThanOrEqual((m.contentHeight * 2) / 3 + 0.5);
    expect(portrait.h).toBeGreaterThanOrEqual((m.contentHeight * 2) / 3 - 0.5);
    expect(portrait.h / portrait.w).toBeCloseTo(PORTRAIT_RATIO, 2);
    expect(portrait.inBlankLink).toBe(true);
  });

  test("横長の画像は上限の対象にならず、大きさが変わらない", async ({ page }) => {
    await openImages(page);
    const m = await measure(page);
    const landscape = box(m.actual, "landscape");

    expect(landscape.portrait).toBe(false);
    expect(landscape.h).toBeGreaterThan((m.contentHeight * 2) / 3);
    expect(landscape.w).toBeCloseTo(box(m.uncapped, "landscape").w, 1);
    expect(landscape.h).toBeCloseTo(box(m.uncapped, "landscape").h, 1);
  });

  test("width 属性で大きさを指定した画像は、指定どおりの大きさのまま", async ({ page }) => {
    await openImages(page);
    const m = await measure(page);
    const sized = box(m.actual, "sized");

    expect(sized.portrait).toBe(true);
    expect(sized.w).toBeCloseTo(200, 1);
    expect(sized.h).toBeGreaterThan((m.contentHeight * 2) / 3);
    expect(sized.h).toBeCloseTo(box(m.uncapped, "sized").h, 1);
  });
});

test.describe("スマホ幅", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("縦長の画像は表示欄の高さいっぱいまで使い、はみ出さない", async ({ page }) => {
    await openImages(page);
    const m = await measure(page);
    const portrait = box(m.actual, "portrait");
    const expected = Math.min(box(m.uncapped, "portrait").h, m.contentHeight);

    expect(portrait.portrait).toBe(true);
    expect(portrait.h).toBeCloseTo(expected, 0);
    expect(portrait.h / portrait.w).toBeCloseTo(PORTRAIT_RATIO, 2);
  });
});
