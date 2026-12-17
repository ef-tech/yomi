/**
 * プレビュー内の縦長の画像に印を付ける (Issue #177)。
 *
 * jsdom は画像を読み込まないので、寸法（`naturalWidth` / `naturalHeight`）と
 * 読み込み済みかどうか（`complete`）を差し込んで判定だけを確かめる。
 * 実際に表示欄の高さへ収まるかは `e2e/image-fit.e2e.ts` が実ブラウザで確かめる。
 */

import { afterEach, describe, expect, test } from "bun:test";
import {
  type AppHarness,
  bootApp,
  defaultFiles,
  resetAppEnvironment,
} from "./helpers/app-harness.ts";

let h: AppHarness;

afterEach(resetAppEnvironment);

const IMAGES_HTML =
  '<h1 id="images" data-line="1">Images</h1>\n' +
  '<p><img src="/api/asset?path=portrait.png" alt="portrait" data-test-w="1080" data-test-h="2400"></p>\n' +
  '<p><img src="/api/asset?path=landscape.png" alt="landscape" data-test-w="1920" data-test-h="1080"></p>\n' +
  '<p><img src="/api/asset?path=square.png" alt="square" data-test-w="800" data-test-h="800"></p>\n' +
  '<p><img class="is-portrait" src="/api/asset?path=wide.png" alt="claimed" data-test-w="1600" data-test-h="900"></p>';

function filesWithImages(path: string): ReturnType<typeof defaultFiles> {
  const files = defaultFiles();
  const base = files[path];
  if (!base) throw new Error(`fixture が無い: ${path}`);
  files[path] = { ...base, html: IMAGES_HTML, sha: `sha-${path}-images` };
  return files;
}

function image(harness: AppHarness, alt: string): HTMLImageElement {
  return harness.q(`#preview img[alt="${alt}"]`) as HTMLImageElement;
}

function sizeOf(img: HTMLImageElement): { w: number; h: number } {
  return { w: Number(img.dataset.testW), h: Number(img.dataset.testH) };
}

function loadImage(harness: AppHarness, img: HTMLImageElement) {
  const { w, h: height } = sizeOf(img);
  Object.defineProperty(img, "naturalWidth", { value: w, configurable: true });
  Object.defineProperty(img, "naturalHeight", { value: height, configurable: true });
  img.dispatchEvent(new harness.window.Event("load"));
}

function treatImagesAsCached(harness: AppHarness) {
  const proto = harness.window.HTMLImageElement.prototype;
  Object.defineProperty(proto, "complete", { get: () => true, configurable: true });
  Object.defineProperty(proto, "naturalWidth", {
    get(this: HTMLImageElement) {
      return sizeOf(this).w;
    },
    configurable: true,
  });
  Object.defineProperty(proto, "naturalHeight", {
    get(this: HTMLImageElement) {
      return sizeOf(this).h;
    },
    configurable: true,
  });
}

const ALTS = ["portrait", "landscape", "square", "claimed"] as const;

function portraitFlags(harness: AppHarness) {
  return Object.fromEntries(
    ALTS.map((alt) => [alt, image(harness, alt).classList.contains("is-portrait")]),
  );
}

describe("縦長の画像の判定", () => {
  test("読み込みが終わった画像のうち、縦長のものだけに is-portrait が付く", async () => {
    h = await bootApp({ files: filesWithImages("README.md") });

    for (const alt of ALTS) loadImage(h, image(h, alt));

    expect(portraitFlags(h)).toEqual({
      portrait: true,
      landscape: false,
      square: false,
      claimed: false,
    });
  });

  test("読み込み前は印を付けない", async () => {
    h = await bootApp({ files: filesWithImages("README.md") });

    expect(image(h, "portrait").classList.contains("is-portrait")).toBe(false);
  });

  test("再描画で読み込み済みの画像が差し込まれたら、load を待たずに判定する", async () => {
    h = await bootApp({ files: filesWithImages("docs/guide.md") });
    treatImagesAsCached(h);

    h.click(h.treeItem("docs/guide.md"));
    await h.flush();

    expect(h.q("#current-path").textContent).toBe("docs/guide.md");
    expect(portraitFlags(h)).toEqual({
      portrait: true,
      landscape: false,
      square: false,
      claimed: false,
    });
  });

  test("画像をクリックで原寸を開くリンクの形は変わらない", async () => {
    const files = defaultFiles();
    files["README.md"] = {
      raw: "![p](portrait.png)\n",
      html:
        '<p><a href="/api/asset?path=portrait.png" target="_blank" rel="noopener noreferrer">' +
        '<img src="/api/asset?path=portrait.png" alt="p" data-test-w="1080" data-test-h="2400"></a></p>',
      sha: "sha-readme-link",
    };
    h = await bootApp({ files });

    const img = image(h, "p");
    loadImage(h, img);

    expect(img.classList.contains("is-portrait")).toBe(true);
    const link = img.parentElement as HTMLAnchorElement;
    expect(link.tagName).toBe("A");
    expect(link.target).toBe("_blank");
  });
});
