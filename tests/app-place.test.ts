import { afterEach, describe, expect, test } from "bun:test";
import {
  type AppHarness,
  type BootOptions,
  bootApp,
  type FakeFile,
  mermaidStub,
  resetAppEnvironment,
  TASK_LINE_ATTR,
} from "./helpers/app-harness.ts";

let h: AppHarness;
afterEach(resetAppEnvironment);

const VIEW_KEY = "yomi:viewMode:v1";
const TOC_VISIBLE_KEY = "yomi:tocVisible:v1";
const BLOCK_HEIGHT = 100;
const LINE_HEIGHT = 20;
const PANE_HEIGHT = 300;
const FRACTION = "端数";

const section = (name: string, lines = 5) => [
  `## ${name}`,
  ...Array.from({ length: lines }, (_, i) => `${name}の${i}`),
];
const doc = (...parts: (string | string[])[]) => parts.flat().join("\n");
const SECTIONS = ["一", "二", "三", "四"].map((name) => section(name));

function render(raw: string): string {
  let headings = 0;
  return raw
    .split("\n")
    .map((line, i) => {
      if (line === "図") return '<pre class="mermaid">graph TD</pre>';
      if (line === "画像") return '<p><img src="/api/asset?path=a.png" alt="a"></p>';
      if (line.startsWith("- [")) {
        const checked = line.startsWith("- [x]") ? " checked" : "";
        return `<p><input type="checkbox" ${TASK_LINE_ATTR}="${i + 1}"${checked}> ${line.slice(6)}</p>`;
      }
      if (!line.startsWith("#")) return `<p>${line}</p>`;
      return `<h2 id="h-${++headings}" data-line="${i + 1}">${line.replace(/^#+ /, "")}</h2>`;
    })
    .join("");
}

const fileOf = (raw: string, sha = "s1"): FakeFile => ({ raw, html: render(raw), sha });

const extraHeights = new WeakMap<Element, number>();

function installLayout(harness: AppHarness) {
  const { window } = harness;
  const preview = harness.el("preview");
  const source = harness.el("source");
  const body = harness.el("content-body");
  const isEditing = () => body.classList.contains("is-editing");
  const isShown = (el: Element) => {
    const { mode } = body.dataset;
    if (el === source) return mode !== "preview" && !isEditing();
    return mode !== "md" && !(mode === "preview" && isEditing());
  };
  const heightOf = (el: Element) =>
    (el.textContent === FRACTION ? BLOCK_HEIGHT + 0.4 : BLOCK_HEIGHT) +
    [el, ...el.querySelectorAll("*")].reduce((n, x) => n + (extraHeights.get(x) ?? 0), 0);
  const blocks = () =>
    preview.classList.contains("is-text")
      ? (harness.files["notes.txt"]?.raw.split("\n").map(() => BLOCK_HEIGHT) ?? [])
      : [...preview.children].map(heightOf);
  const contentHeight = (el: Element) =>
    el === source
      ? (source.textContent ?? "").split("\n").length * LINE_HEIGHT
      : blocks().reduce((a, b) => a + b, 0);
  const scrolled = new Map<Element, number>([
    [preview, 0],
    [source, 0],
  ]);
  const isHidden = (el: Element) => {
    if (isShown(el)) return false;
    scrolled.set(el, 0);
    return true;
  };
  const maxTop = (el: Element) => Math.max(0, contentHeight(el) - PANE_HEIGHT);
  const rect = (top: number) => ({ top }) as DOMRect;

  for (const el of [preview, source]) {
    Object.defineProperties(el, {
      clientHeight: { get: () => (isHidden(el) ? 0 : PANE_HEIGHT), configurable: true },
      scrollHeight: { get: () => (isHidden(el) ? 0 : contentHeight(el)), configurable: true },
      scrollTop: {
        get: () => (isHidden(el) ? 0 : Math.min(scrolled.get(el) ?? 0, maxTop(el))),
        set: (value: number) => {
          if (!isHidden(el)) scrolled.set(el, Math.min(Math.max(0, Math.round(value)), maxTop(el)));
        },
        configurable: true,
      },
    });
  }
  window.Element.prototype.getBoundingClientRect = function (this: Element) {
    const index = [...preview.children].indexOf(this);
    if (index < 0 || isHidden(preview)) return rect(0);
    const above = blocks().slice(0, index);
    return rect(above.reduce((a, b) => a + b, 0) - preview.scrollTop);
  };
  window.Range.prototype.getBoundingClientRect = function (this: Range) {
    const before = (source.textContent ?? "").slice(0, this.startOffset);
    return rect((before.split("\n").length - 1) * LINE_HEIGHT - source.scrollTop);
  };
}

async function boot(raw: string, options: BootOptions = {}) {
  h = await bootApp({
    files: {
      "README.md": fileOf(raw),
      "docs/guide.md": fileOf(doc(...SECTIONS)),
      "notes.txt": { raw: "", html: "", sha: "st", kind: "text" },
    },
    ...options,
  });
  h.renderHtml = render;
  installLayout(h);
}

const preview = () => h.el("preview");
const source = () => h.el("source");

function scrollTo(el: HTMLElement, top: number) {
  el.scrollTop = top;
  el.dispatchEvent(new h.window.Event("scroll"));
}

const topOf = (text: string) =>
  h
    .qa("#preview h2")
    .filter((el) => el.textContent === text)
    .map((el) => el.getBoundingClientRect().top);

function writeOutside(raw: string, path = "README.md") {
  const file = h.files[path];
  if (!file) throw new Error(`${path} がありません`);
  h.files[path] = { ...file, raw, html: render(raw), sha: `${file.sha}+` };
}

async function saveOutside(raw: string, path = "README.md") {
  writeOutside(raw, path);
  h.ws.emit({ type: "changed", path });
  await h.flush(6);
}

function blockDrawing() {
  let finish = () => {};
  mermaidStub.untilRunFinishes = new Promise((resolve) => {
    finish = () => {
      mermaidStub.untilRunFinishes = null;
      resolve();
    };
  });
  return () => finish();
}

function resize(target: Element, extraHeight: number) {
  extraHeights.set(target, extraHeight);
  const block = [...preview().children].find((el) => el.contains(target));
  if (!block) throw new Error("プレビューにない要素です");
  h.emitResize(block);
}

function keepImagesLoading() {
  const { prototype } = h.window.HTMLImageElement;
  const complete = Object.getOwnPropertyDescriptor(prototype, "complete");
  if (!complete) throw new Error("complete がありません");
  Object.defineProperty(prototype, "complete", { get: () => false, configurable: true });
  return () => Object.defineProperty(prototype, "complete", complete);
}

async function edit(change: (raw: string) => string) {
  h.click(h.el("edit-btn"));
  await h.flush();
  const editor = h.el<HTMLTextAreaElement>("editor");
  editor.value = change(editor.value);
  editor.dispatchEvent(new h.window.Event("input", { bubbles: true }));
}

async function finishEdit() {
  h.click(h.el("edit-btn"));
  await h.flush(6);
  expect(h.el("editor").hidden).toBe(true);
}

describe("外で保存されて描き直したとき (Issue #189)", () => {
  test("見ている場所より下が変わっても、動かない", async () => {
    await boot(doc(...SECTIONS));
    scrollTo(preview(), 1130);
    await saveOutside(doc(...SECTIONS, section("五")));
    expect(preview().scrollTop).toBe(1130);
    expect(preview().textContent).toContain("五の0");
  });

  test("上に節を足したら、見えていた見出しが同じ高さに残る", async () => {
    await boot(doc(...SECTIONS));
    scrollTo(preview(), 1130);
    expect(topOf("三")).toEqual([70]);
    await saveOutside(doc(section("零"), ...SECTIONS));
    expect(topOf("三")).toEqual([70]);
  });

  test("同じ文字の見出しが上に増えても、もとの見出しを追う", async () => {
    const day = (text: string) => ["## 作業", text, `${text}の続き`];
    const days = ["a", "b", "c", "d", "e"].map(day);
    await boot(doc(...days));
    scrollTo(preview(), 850);
    expect(topOf("作業").at(-2)).toBe(50);
    await saveOutside(doc(day("新"), ...days));
    expect(topOf("作業").at(-2)).toBe(50);
  });

  test("見えている見出しが無いときは、すぐ上の見出しに合わせる", async () => {
    await boot(doc(...SECTIONS));
    scrollTo(preview(), 720);
    expect(topOf("二")).toEqual([-120]);
    const [first = [], ...rest] = SECTIONS;
    await saveOutside(doc(first, section("間"), ...rest));
    expect(topOf("二")).toEqual([-120]);
  });

  test("見えている見出しのすぐ上に行を足しても、その見出しが同じ高さに残る", async () => {
    await boot(doc(...SECTIONS));
    scrollTo(preview(), 1130);
    const [first = [], second = [], ...rest] = SECTIONS;
    await saveOutside(doc(first, second, "足した", ...rest));
    expect(topOf("三")).toEqual([70]);
  });

  test("見えていた見出しが消えたら、その次に近い見出しに合わせる", async () => {
    await boot(doc(...SECTIONS));
    scrollTo(preview(), 1130);
    await saveOutside(
      doc(section("零"), SECTIONS[0] ?? [], SECTIONS[1] ?? [], section("参"), section("肆")),
    );
    expect(topOf("二")).toEqual([-530]);
  });

  test("見出しが無い文書では、もとのスクロール量に合わせる", async () => {
    const lines = Array.from({ length: 30 }, (_, i) => `行${i}`);
    await boot(lines.join("\n"));
    scrollTo(preview(), 1130);
    await saveOutside(["足した", ...lines].join("\n"));
    expect(preview().scrollTop).toBe(1130);
  });

  test("短くなってもとの場所が無くなったら、末尾を表示する", async () => {
    await boot(doc(...SECTIONS));
    scrollTo(preview(), 2000);
    await saveOutside(doc(SECTIONS[0] ?? []));
    expect(preview().scrollTop).toBe(300);
  });

  test("短くなったあとに下へ書き足されても、見えている見出しが同じ高さに残る", async () => {
    await boot(doc(...SECTIONS));
    scrollTo(preview(), 1130);
    const [, second = [], third = [], fourth = []] = SECTIONS;
    await saveOutside(doc(second));
    expect(topOf("二")).toEqual([-300]);
    await saveOutside(doc(second, third));
    await saveOutside(doc(second, third, fourth));
    expect(topOf("二")).toEqual([-300]);
  });

  test("空になったあとに 1 節ずつ書き足されても、最初に見えた所から動かない", async () => {
    await boot(doc(...SECTIONS));
    scrollTo(preview(), 1130);
    await saveOutside("");
    const [first = [], second = [], third = []] = SECTIONS;
    await saveOutside(doc(first));
    const before = topOf("一");
    await saveOutside(doc(first, second));
    await saveOutside(doc(first, second, third));
    expect(topOf("一")).toEqual(before);
  });

  test("読んでいる節の下に、同じ小見出しで終わる節を足しても動かない", async () => {
    const day = (date: string) => [`## ${date}`, `${date}の作業`, "### 困りごと", "なし", "おわり"];
    const days = ["1 日", "2 日", "4 日", "5 日"].map(day);
    await boot(doc(...days));
    scrollTo(preview(), 680);
    expect(topOf("困りごと")[1]).toBe(20);
    const [first = [], second = [], ...rest] = days;
    await saveOutside(doc(first, second, day("3 日"), ...rest));
    expect(topOf("困りごと")).toHaveLength(5);
    expect(preview().scrollTop).toBe(680);
  });

  test("すぐ上の、同じ見出しで始まる節を消しても、読んでいた節が同じ高さに残る", async () => {
    const day = (text: string) => [
      "## 作業",
      ...Array.from({ length: 5 }, (_, i) => `${text}${i}`),
    ];
    const days = ["a", "b", "c", "d"].map(day);
    await boot(doc(...days));
    scrollTo(preview(), 1130);
    expect(topOf("作業").at(-2)).toBe(70);
    const [first = [], , ...rest] = days;
    await saveOutside(doc(first, ...rest));
    expect(topOf("作業").at(-2)).toBe(70);
  });

  test("見出しが見えていないとき、画面のすぐ下に節を足しても動かない", async () => {
    await boot(doc(...SECTIONS));
    scrollTo(preview(), 720);
    const [first = [], second = [], ...rest] = SECTIONS;
    await saveOutside(doc(first, second, section("間"), ...rest));
    expect(topOf("間")).toEqual([480]);
    expect(preview().scrollTop).toBe(720);
  });

  describe("表示欄の下端が画面の外にあるとき (Issue #192)", () => {
    const hideBottom = () =>
      Object.defineProperty(h.window, "innerHeight", { value: PANE_HEIGHT - 56 });

    test("画面のすぐ下にある見出しの前に行を足しても動かない", async () => {
      await boot(doc(...SECTIONS));
      hideBottom();
      scrollTo(preview(), 330);
      expect(topOf("二")).toEqual([PANE_HEIGHT - 30]);
      const [first = [], ...rest] = SECTIONS;
      await saveOutside(doc(first, "足した", ...rest));
      expect(preview().scrollTop).toBe(330);
    });

    test("MD 表示でも、画面のすぐ下にある行の前に行を足しても動かない", async () => {
      const blanks = Array.from({ length: 14 }, () => "");
      await boot(doc(section("一"), blanks, section("二", 20)), { storage: { [VIEW_KEY]: "md" } });
      hideBottom();
      scrollTo(source(), 130);
      await saveOutside(doc(section("一"), blanks, "足した", section("二", 20)));
      expect(source().scrollTop).toBe(130);
    });
  });

  test("保存のたびに端数が出ても、ずれが積み重ならない", async () => {
    await boot(doc(...SECTIONS));
    scrollTo(preview(), 1130);
    for (let count = 1; count <= 10; count++) {
      const added = Array.from({ length: count }, () => FRACTION);
      await saveOutside(doc(added, ...SECTIONS));
    }
    expect(preview().textContent).toContain(FRACTION.repeat(10));
    expect(Math.abs((topOf("三")[0] ?? 0) - 70)).toBeLessThan(1);
  });

  test("書きかけでいったん空になっても、中身が戻ればもとの場所へ戻る", async () => {
    await boot(doc(...SECTIONS));
    scrollTo(preview(), 1130);
    await saveOutside("");
    preview().dispatchEvent(new h.window.Event("scroll"));
    await saveOutside(doc(...SECTIONS));
    expect(preview().scrollTop).toBe(1130);
  });

  test("並列表示では、ソース側も見ていた行にとどまる", async () => {
    await boot(doc(...SECTIONS), { storage: { [VIEW_KEY]: "split" } });
    await h.flush(4);
    scrollTo(preview(), 1130);
    await h.flush(4);
    source().scrollTop = 160;
    await saveOutside(doc(section("零"), ...SECTIONS));
    expect(topOf("三")).toEqual([70]);
    expect(source().scrollTop).toBe(160 + 6 * LINE_HEIGHT);
  });

  test("並列表示で、位置を合わせたことによるスクロールでは反対側を動かさない", async () => {
    await boot(doc(...SECTIONS), { storage: { [VIEW_KEY]: "split" } });
    await h.flush(4);
    scrollTo(preview(), 1130);
    await h.flush(4);
    source().scrollTop = 40;
    await saveOutside(doc(section("零"), ...SECTIONS));
    const before = source().scrollTop;
    preview().dispatchEvent(new h.window.Event("scroll"));
    expect(source().scrollTop).toBe(before);
    source().dispatchEvent(new h.window.Event("scroll"));
    expect(topOf("三")).toEqual([70]);

    await h.flush(4);
    scrollTo(preview(), 1500);
    expect(source().scrollTop).not.toBe(before);
  });

  test("MD 表示の先頭が空行のときは、次の行が同じ高さに残る", async () => {
    await boot(doc(section("一"), "", section("二", 20)), { storage: { [VIEW_KEY]: "md" } });
    scrollTo(source(), 6 * LINE_HEIGHT);
    await saveOutside(doc(section("一"), "", "足した", section("二", 20)));
    expect(source().scrollTop).toBe(7 * LINE_HEIGHT);
  });

  test("MD 表示でも、見ていた行にとどまる", async () => {
    await boot(doc(...SECTIONS), { storage: { [VIEW_KEY]: "md" } });
    scrollTo(source(), 150);
    await saveOutside(doc(section("零"), ...SECTIONS));
    expect(source().scrollTop).toBe(150 + 6 * LINE_HEIGHT);
  });

  test("テキストファイルは、もとのスクロール量に合わせる", async () => {
    await boot(doc(...SECTIONS), {
      files: {
        "README.md": fileOf(doc(...SECTIONS)),
        "notes.txt": {
          raw: Array.from({ length: 30 }, (_, i) => `行${i}`).join("\n"),
          html: "",
          sha: "st",
          kind: "text",
        },
      },
      url: "http://localhost:3944/?path=notes.txt",
      tree: {
        type: "dir",
        name: "",
        path: "",
        children: [
          { type: "file", name: "README.md", path: "README.md" },
          { type: "file", name: "notes.txt", path: "notes.txt" },
        ],
      },
    });
    expect(h.el("current-path").textContent).toBe("notes.txt");
    scrollTo(preview(), 900);
    await saveOutside(`${h.files["notes.txt"]?.raw}\n足した`, "notes.txt");
    expect(preview().textContent).toContain("足した");
    expect(preview().scrollTop).toBe(900);
  });
});

describe("描き直したあとに高さが変わるとき", () => {
  test("図を描き終わったあとの高さに合わせ直す", async () => {
    await boot(doc("図", ...SECTIONS));
    scrollTo(preview(), 1230);
    expect(topOf("三")).toEqual([70]);
    const finish = blockDrawing();
    await saveOutside(doc("図", ...SECTIONS, "足した"));
    const diagram = h.q("#preview pre.mermaid");
    extraHeights.set(diagram, 400);
    expect(topOf("三")).toEqual([470]);
    finish();
    await h.flush(4);
    expect(topOf("三")).toEqual([70]);
  });

  for (const [result, event] of [
    ["終わったら", "load"],
    ["失敗したら", "error"],
  ] as const) {
    test(`画像の高さが決まるたびに合わせ直し、読み込みが${result}やめる`, async () => {
      await boot(doc("画像", ...SECTIONS));
      scrollTo(preview(), 1230);
      const restore = keepImagesLoading();
      await saveOutside(doc("画像", ...SECTIONS, "足した"));
      const img = h.q("#preview img");
      resize(img, 250);
      expect(topOf("三")).toEqual([70]);

      extraHeights.set(img, 300);
      img.dispatchEvent(new h.window.Event(event));
      await h.flush(4);
      expect(topOf("三")).toEqual([70]);

      resize(img, 0);
      expect(topOf("三")).toEqual([-230]);
      restore();
    });
  }

  test("画像の読み込みが終わらないままでも、ほかの所の高さが変わったあとのスクロールを取り消さない", async () => {
    await boot(doc("画像", ...SECTIONS));
    scrollTo(preview(), 1230);
    const restore = keepImagesLoading();
    await saveOutside(doc("画像", ...SECTIONS, "足した"));
    resize(h.q("#preview h2"), 150);
    expect(topOf("三")).toEqual([70]);
    scrollTo(preview(), 1800);
    expect(preview().scrollTop).toBe(1800);
    restore();
  });

  test("合わせ直す前に、もう一度外で保存されても、もとの場所を忘れない", async () => {
    await boot(doc("図", ...SECTIONS));
    scrollTo(preview(), 1230);
    const finish = blockDrawing();
    await saveOutside(doc("図", ...SECTIONS, "1 回目"));
    extraHeights.set(h.q("#preview pre.mermaid"), 400);
    await saveOutside(doc("図", ...SECTIONS, "2 回目"));
    finish();
    await h.flush(4);
    expect(topOf("三")).toEqual([70]);
  });

  test("画像の読み込みが終わらないままでも、別のファイルを開いたら合わせ直しをやめる", async () => {
    await boot(doc("画像", ...SECTIONS));
    scrollTo(preview(), 1230);
    const restore = keepImagesLoading();
    await saveOutside(doc("画像", ...SECTIONS, "足した"));
    expect(preview().style.overflowAnchor).toBe("none");
    const oldBlock = h.q("#preview p");
    h.click(h.treeItem("docs/guide.md"));
    await h.flush(4);
    expect(preview().style.overflowAnchor).toBe("");
    preview().scrollTop = 500;
    h.emitResize(oldBlock);
    expect(preview().scrollTop).toBe(500);
    restore();
  });

  test("続けて保存されたら、前の画像が読み込み終わっても合わせ直しをやめない", async () => {
    await boot(doc("画像", ...SECTIONS));
    scrollTo(preview(), 1230);
    const restore = keepImagesLoading();
    await saveOutside(doc("画像", ...SECTIONS, "1 回目"));
    const firstImage = h.q("#preview img");
    await saveOutside(doc("画像", ...SECTIONS, "2 回目"));
    firstImage.dispatchEvent(new h.window.Event("load"));
    await h.flush(4);
    resize(h.q("#preview img"), 250);
    expect(topOf("三")).toEqual([70]);
    restore();
  });

  test("図を描いている間に別のファイルを開いたら、開いたファイルは先頭から表示する", async () => {
    await boot(doc("図", ...SECTIONS));
    scrollTo(preview(), 1230);
    const finish = blockDrawing();
    await saveOutside(doc("図", ...SECTIONS, "足した"));
    h.click(h.treeItem("docs/guide.md"));
    await h.flush(4);
    finish();
    await h.flush(4);
    expect(h.el("current-path").textContent).toBe("docs/guide.md");
    expect(preview().scrollTop).toBe(0);
  });

  for (const [how, act] of [
    ["スクロールしたら", () => scrollTo(preview(), 400)],
    [
      "目次の見出しへ移ったら",
      () => {
        h.click(h.el("toc-btn"));
        h.click(h.q("#toc-list .toc-entry"));
        preview().scrollTop = 400;
      },
    ],
    ...(
      [
        ["ホイールを回したら", "wheel"],
        ["指で動かしたら", "touchmove"],
      ] as const
    ).map(
      ([how, event]) =>
        [
          how,
          () => {
            preview().dispatchEvent(new h.window.Event(event));
            preview().scrollTop = 400;
          },
        ] as const,
    ),
  ] as const) {
    test(`図を描いている間に利用者が${how}、引き戻さない`, async () => {
      await boot(doc("図", ...SECTIONS));
      scrollTo(preview(), 1230);
      const finish = blockDrawing();
      await saveOutside(doc("図", ...SECTIONS, "足した"));
      act();
      finish();
      await h.flush(4);
      expect(preview().scrollTop).toBe(400);
    });
  }

  test("図の高さが変わって動いた分は、利用者のスクロールとみなさない", async () => {
    await boot(doc("図", ...SECTIONS));
    scrollTo(preview(), 1230);
    const finish = blockDrawing();
    await saveOutside(doc("図", ...SECTIONS, "足した"));
    extraHeights.set(h.q("#preview pre.mermaid"), 400);
    scrollTo(preview(), 1500);
    expect(topOf("三")).toEqual([70]);
    finish();
    await h.flush(4);
    expect(topOf("三")).toEqual([70]);
  });
});

describe("ほかの描き直し", () => {
  test("テーマを切り替えても動かず、目次の強調も新しい見出しを見る", async () => {
    await boot(doc(...SECTIONS), { storage: { [TOC_VISIBLE_KEY]: "true" } });
    scrollTo(preview(), 1130);
    h.click(h.q('.theme-toggle-btn[data-theme-mode="dark"]'));
    await h.flush(4);
    expect(preview().scrollTop).toBe(1130);
    const observed = h.observers.at(-1)?.observed ?? [];
    expect(observed).toHaveLength(4);
    expect(observed.every((el) => el.isConnected)).toBe(true);
  });

  test("OS のテーマに追従したときも動かない", async () => {
    await boot(doc(...SECTIONS));
    scrollTo(preview(), 1130);
    h.setDark(true);
    await h.flush(4);
    expect(preview().scrollTop).toBe(1130);
  });

  for (const mode of ["preview", "split", "md"]) {
    test(`編集して保存したあとも、やめたあとも、見ていた場所へ戻る（${mode}）`, async () => {
      await boot(doc(...SECTIONS), { storage: { [VIEW_KEY]: mode } });
      await h.flush(4);
      scrollTo(preview(), 1130);
      await h.flush(4);
      scrollTo(source(), 150);
      await h.flush(4);
      const before = [preview().scrollTop, source().scrollTop];

      await edit((raw) => `${raw}\n書き足し`);
      await finishEdit();
      expect(h.files["README.md"]?.raw).toContain("書き足し");
      expect([preview().scrollTop, source().scrollTop]).toEqual(before);

      h.click(h.el("edit-btn"));
      await h.flush();
      h.click(h.el("discard-btn"));
      await h.flush(4);
      expect(h.el("editor").hidden).toBe(true);
      expect([preview().scrollTop, source().scrollTop]).toEqual(before);
    });
  }

  test("見ていた場所より上に書き足して保存しても、見えていた見出しが同じ高さに残る", async () => {
    await boot(doc(...SECTIONS));
    scrollTo(preview(), 1130);
    await edit((raw) => doc(section("零"), raw));
    await finishEdit();
    expect(topOf("零")).toHaveLength(1);
    expect(topOf("三")).toEqual([70]);
  });

  test("編集で見出しがすべて変わったら、もとのスクロール量に合わせる", async () => {
    await boot(doc(...SECTIONS));
    scrollTo(preview(), 1130);
    await edit((raw) => raw.replaceAll("## ", "## 新しい"));
    await finishEdit();
    expect(topOf("新しい三")).toHaveLength(1);
    expect(preview().scrollTop).toBe(1130);
  });

  test("競合で取り込んだあとに見出しをすべて書き換えて保存しても、もとのスクロール量に合わせる", async () => {
    await boot(doc(...SECTIONS));
    scrollTo(preview(), 1130);
    await edit((raw) => raw);
    await saveOutside(doc(...SECTIONS, "足した"));
    h.click(h.el("conflict-take-server"));
    const editor = h.el<HTMLTextAreaElement>("editor");
    editor.value = editor.value.replaceAll("## ", "## 新しい");
    editor.dispatchEvent(new h.window.Event("input", { bubbles: true }));
    await finishEdit();
    expect(topOf("新しい三")).toHaveLength(1);
    expect(preview().scrollTop).toBe(1130);
  });

  test("並列表示の編集中にプレビューを動かしたら、保存しても、やめても、動かした先にとどまる", async () => {
    await boot(doc(...SECTIONS), { storage: { [VIEW_KEY]: "split" } });
    await h.flush(4);
    await edit((raw) => `${raw}\n書き足し`);
    scrollTo(preview(), 1130);
    await finishEdit();
    expect(preview().scrollTop).toBe(1130);

    h.click(h.el("edit-btn"));
    await h.flush();
    scrollTo(preview(), 700);
    h.click(h.el("discard-btn"));
    await h.flush(4);
    expect(preview().scrollTop).toBe(700);
  });

  describe("チェックボックスの保存", () => {
    const TASKS = ["## 予定", "- [ ] 買い物", "- [ ] 掃除"];
    const check = async () => {
      h.click(h.q("#preview input"));
      await h.flush(6);
    };

    test("保存した内容と画面が合わずに作り直しても、動かない", async () => {
      await boot(doc(...SECTIONS, TASKS));
      scrollTo(preview(), 1130);
      h.renderHtml = (raw) => render(`${raw}\n- [ ] 増えた`);
      await check();
      expect(preview().textContent).toContain("増えた");
      expect(preview().scrollTop).toBe(1130);
    });

    test("競合してサーバの内容を取り込むと、見えていた見出しも目次の強調も保つ", async () => {
      await boot(doc(...SECTIONS, TASKS), { storage: { [TOC_VISIBLE_KEY]: "true" } });
      writeOutside(doc(section("零"), ...SECTIONS, TASKS));
      scrollTo(preview(), 1130);
      await check();
      h.click(h.el("conflict-take-server"));
      await h.flush(4);
      expect(topOf("零")).toHaveLength(1);
      expect(topOf("三")).toEqual([70]);
      expect(h.observers.at(-1)?.observed.every((el) => el.isConnected)).toBe(true);
      expect(h.qa("#toc-list .toc-entry")).toHaveLength(6);
    });

    test("競合して強制上書きしても、動かない", async () => {
      await boot(doc(...SECTIONS, TASKS));
      writeOutside(doc(section("零"), ...SECTIONS, TASKS));
      scrollTo(preview(), 1130);
      await check();
      h.click(h.el("conflict-overwrite"));
      await h.flush(6);
      expect(h.files["README.md"]?.raw).toBe(doc(...SECTIONS, TASKS).replace("[ ]", "[x]"));
      expect(preview().scrollTop).toBe(1130);
    });
  });

  test("競合でサーバの内容を取り込んだあとも、見えていた見出しが同じ高さに残る", async () => {
    await boot(doc(...SECTIONS));
    scrollTo(preview(), 1130);
    h.click(h.el("edit-btn"));
    await h.flush();
    await saveOutside(doc(section("零"), ...SECTIONS));
    h.click(h.el("conflict-take-server"));
    h.click(h.el("edit-btn"));
    await h.flush(4);
    expect(topOf("零")).toHaveLength(1);
    expect(topOf("三")).toEqual([70]);
  });
});

describe("今までどおり先頭から表示するとき", () => {
  test("別のファイルを開いたときと、同じファイルを押し直したとき", async () => {
    await boot(doc(...SECTIONS));
    for (const path of ["docs/guide.md", "README.md", "README.md"]) {
      scrollTo(preview(), 1130);
      h.click(h.treeItem(path));
      await h.flush(6);
      expect(h.el("current-path").textContent).toBe(path);
      expect(preview().scrollTop).toBe(0);
    }
  });
});

describe("再読込の応答を待っている間の操作", () => {
  function delayReload() {
    const { fetch } = globalThis;
    let release = () => {};
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    let isFirst = true;
    globalThis.fetch = (async (...args: Parameters<typeof fetch>) => {
      const wait = isFirst;
      isFirst = false;
      const response = await fetch(...args);
      if (wait) await released;
      return response;
    }) as typeof fetch;
    return () => release();
  }

  test("別のファイルへ移ったら、もとのファイルへ引き戻さない", async () => {
    await boot(doc(...SECTIONS));
    const release = delayReload();
    writeOutside(doc(section("零"), ...SECTIONS));
    h.ws.emit({ type: "changed", path: "README.md" });
    h.click(h.treeItem("docs/guide.md"));
    await h.flush(6);
    release();
    await h.flush(6);
    expect(h.el("current-path").textContent).toBe("docs/guide.md");
    expect(topOf("零")).toHaveLength(0);
  });

  test("別のファイルを開いて戻ってきたら、古い応答ではなく最新の内容を表示する", async () => {
    await boot(doc(...SECTIONS));
    writeOutside(doc(section("古い"), ...SECTIONS));
    const release = delayReload();
    h.ws.emit({ type: "changed", path: "README.md" });
    h.click(h.treeItem("docs/guide.md"));
    await h.flush(6);
    writeOutside(doc(section("新しい"), ...SECTIONS));
    h.click(h.treeItem("README.md"));
    await h.flush(6);
    expect(topOf("新しい")).toHaveLength(1);
    release();
    await h.flush(8);
    expect(topOf("古い")).toHaveLength(0);
    expect(topOf("新しい")).toHaveLength(1);
  });

  test("編集中に別のファイルへ移ったら、移った先の編集中に競合を知らせない", async () => {
    await boot(doc(...SECTIONS));
    h.click(h.el("edit-btn"));
    await h.flush();
    const release = delayReload();
    writeOutside(doc(section("零"), ...SECTIONS));
    h.ws.emit({ type: "changed", path: "README.md" });
    h.click(h.treeItem("docs/guide.md"));
    await h.flush(6);
    h.click(h.el("edit-btn"));
    await h.flush();
    release();
    await h.flush(6);
    expect(h.el("current-path").textContent).toBe("docs/guide.md");
    expect(h.el("editor").hidden).toBe(false);
    expect(h.el("conflict-banner").hidden).toBe(true);
  });

  describe("保存の応答を待っている間に別のファイルへ移ったとき", () => {
    const TASK = "- [ ] 買い物";
    const GUIDE = doc(...SECTIONS);

    async function moveToGuideWhile(save: () => void) {
      const respond = delayReload();
      save();
      h.click(h.treeItem("docs/guide.md"));
      await h.flush(6);
      scrollTo(preview(), 1130);
      respond();
      await h.flush(8);
    }

    function expectGuideUntouched() {
      expect(h.el("current-path").textContent).toBe("docs/guide.md");
      expect(source().textContent).toBe(GUIDE);
      expect(preview().textContent).not.toContain("書き足し");
      expect(preview().textContent).not.toContain("買い物");
      expect(preview().scrollTop).toBe(1130);
      expect(h.el("conflict-banner").hidden).toBe(true);
    }

    test("編集の保存は、移った先の表示を変えない", async () => {
      await boot(doc(...SECTIONS));
      h.window.confirm = () => true;
      await edit((raw) => `${raw}\n書き足し`);
      await moveToGuideWhile(() => h.click(h.el("edit-btn")));
      expectGuideUntouched();
      expect(h.files["README.md"]?.raw).toContain("書き足し");
      expect(h.el("status").textContent).toContain("README.md");
    });

    test("移った先で始めた編集を、保存の応答で終わらせない", async () => {
      await boot(doc(...SECTIONS));
      h.window.confirm = () => true;
      await edit((raw) => `${raw}\n書き足し`);
      const respond = delayReload();
      h.click(h.el("edit-btn"));
      h.click(h.treeItem("docs/guide.md"));
      await h.flush(6);
      await edit((raw) => `${raw}\n別の書き足し`);
      respond();
      await h.flush(8);
      expect(h.el("editor").hidden).toBe(false);
      expect(h.el<HTMLTextAreaElement>("editor").value).toBe(`${GUIDE}\n別の書き足し`);
    });

    test("別のファイルから戻って始めた編集も、前の保存の応答で終わらせない", async () => {
      await boot(doc(...SECTIONS));
      h.window.confirm = () => true;
      await edit((raw) => `${raw}\n書き足し`);
      const respond = delayReload();
      h.click(h.el("edit-btn"));
      h.click(h.treeItem("docs/guide.md"));
      await h.flush(6);
      h.click(h.treeItem("README.md"));
      await h.flush(6);
      await edit((raw) => `${raw}\n戻ってからの書き足し`);
      respond();
      await h.flush(8);
      expect(h.el("editor").hidden).toBe(false);
      expect(h.el<HTMLTextAreaElement>("editor").value).toContain("戻ってからの書き足し");
      expect(h.el("conflict-banner").hidden).toBe(true);
    });

    describe("保存を待つ間に、編集をやめたとき", () => {
      async function discardWhileSaving() {
        await boot(doc(...SECTIONS));
        h.window.confirm = () => true;
        await edit((raw) => `${raw}\n書き足し`);
        const respond = delayReload();
        h.click(h.el("edit-btn"));
        h.click(h.el("discard-btn"));
        await h.flush(4);
        expect(h.el("editor").hidden).toBe(true);
        return respond;
      }

      test("そのままなら、保存した内容を表示する", async () => {
        const respond = await discardWhileSaving();
        respond();
        await h.flush(8);
        expect(source().textContent).toContain("書き足し");
      });

      test("編集をやり直してやめたあとでも、保存した内容を表示する", async () => {
        const respond = await discardWhileSaving();
        h.click(h.el("edit-btn"));
        await h.flush();
        h.click(h.el("edit-btn"));
        await h.flush(4);
        respond();
        await h.flush(8);
        expect(source().textContent).toContain("書き足し");
      });

      test("編集をやり直していたら、書きかけを残して競合を知らせる", async () => {
        const respond = await discardWhileSaving();
        await edit((raw) => `${raw}\nやり直しの書き足し`);
        respond();
        await h.flush(8);
        expect(h.el("editor").hidden).toBe(false);
        expect(h.el<HTMLTextAreaElement>("editor").value).toContain("やり直しの書き足し");
        expect(h.el("conflict-banner").hidden).toBe(false);
        h.click(h.el("conflict-take-server"));
        expect(h.el<HTMLTextAreaElement>("editor").value).toBe(`${doc(...SECTIONS)}\n書き足し`);
      });
    });

    test("保存が競合しても、移った先で競合を知らせず、失敗したファイルの名前を出す", async () => {
      await boot(doc(...SECTIONS));
      h.window.confirm = () => true;
      await edit((raw) => `${raw}\n書き足し`);
      writeOutside(doc(section("零"), ...SECTIONS));
      await moveToGuideWhile(() => h.click(h.el("edit-btn")));
      expectGuideUntouched();
      expect(h.el("status").textContent).toContain("README.md を保存できませんでした");
    });

    test("強制上書きでも、もとのファイルへ引き戻さない", async () => {
      await boot(doc(TASK, ...SECTIONS));
      writeOutside(doc(TASK, section("零"), ...SECTIONS));
      h.click(h.q("#preview input"));
      await h.flush(6);
      await moveToGuideWhile(() => h.click(h.el("conflict-overwrite")));
      expectGuideUntouched();
    });
  });

  test("編集を終えたら、競合ではなく新しい内容を表示する", async () => {
    await boot(doc(...SECTIONS));
    h.click(h.el("edit-btn"));
    await h.flush();
    const release = delayReload();
    writeOutside(doc(section("零"), ...SECTIONS));
    h.ws.emit({ type: "changed", path: "README.md" });
    h.click(h.el("edit-btn"));
    await h.flush();
    release();
    await h.flush(8);
    expect(h.el("conflict-banner").hidden).toBe(true);
    expect(topOf("零")).toHaveLength(1);
  });

  test("編集を始めたら、編集を続けたまま競合を知らせる", async () => {
    await boot(doc(...SECTIONS));
    const release = delayReload();
    writeOutside(doc(section("零"), ...SECTIONS));
    h.ws.emit({ type: "changed", path: "README.md" });
    h.click(h.el("edit-btn"));
    await h.flush();
    release();
    await h.flush(8);
    expect(h.el("editor").hidden).toBe(false);
    expect(h.el("conflict-banner").hidden).toBe(false);
  });
});
