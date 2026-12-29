/**
 * 特性テスト: プレビュー / 表示モード / テーマ / TOC 責務 (Issue #77)
 *
 * 表示モードとテーマの永続化、Mermaid 再描画の呼び出し条件、目次の生成と
 * 展開レベル、タスクリストのチェック操作を固定する。
 */

import { afterEach, describe, expect, test } from "bun:test";
import { renderMarkdown } from "../src/renderer.ts";
import {
  type AppHarness,
  type BootOptions,
  bootApp,
  type FakeFile,
  mermaidStub,
  resetAppEnvironment,
  TASK_LINE_ATTR,
} from "./helpers/app-harness.ts";

/**
 * **`README.md` を開いた状態で起動する** (Issue #145 / #150)。
 *
 * このファイルの主題は**どのファイルが開くかではない**。`bootApp()` の既定は
 * **ルート直下の README**（Issue #150）で、無ければツリー最初のファイル（`defaultTree()` を
 * 実サーバの並び＝ディレクトリが先に直した結果 `docs/deep/note.md`。Issue #145）に落ちる。
 * **主題でないものを既定に委ねない**ので、ここでは `?path=` で明示する
 * —— fixture の並びや初期ファイル選択の規則が変わっても壊れない。
 */
const boot = (options: BootOptions = {}) =>
  bootApp({ url: "http://localhost:3944/?path=README.md", ...options });

let h: AppHarness;

afterEach(resetAppEnvironment);

const VIEW_KEY = "yomi:viewMode:v1";
const THEME_KEY = "yomi:themeMode:v1";
const TOC_VISIBLE_KEY = "yomi:tocVisible:v1";
const TOC_LEVEL_KEY = "yomi:tocExpandLevel:v1";

const HEADINGS_HTML =
  '<h1 id="h-1">章</h1><h2 id="h-2">節</h2><h3 id="h-3">項</h3><h4 id="h-4">細目</h4>';

/** 見出しを持つ README.md だけのツリー / ファイル */
function headingFixture(html = HEADINGS_HTML): { files: Record<string, FakeFile> } {
  return { files: { "README.md": { raw: "# 章\n## 節\n### 項\n#### 細目\n", html, sha: "s1" } } };
}

function viewBtn(harness: AppHarness, mode: string) {
  return harness.q<HTMLButtonElement>(`.view-toggle-btn[data-mode="${mode}"]`);
}

function themeBtn(harness: AppHarness, mode: string) {
  return harness.q<HTMLButtonElement>(`.theme-toggle-btn[data-theme-mode="${mode}"]`);
}

describe("表示モード", () => {
  test("既定は preview で、aria-selected が同期している", async () => {
    h = await boot();
    expect(h.el("content-body").dataset.mode).toBe("preview");
    expect(viewBtn(h, "preview").getAttribute("aria-selected")).toBe("true");
    expect(viewBtn(h, "md").getAttribute("aria-selected")).toBe("false");
  });

  test("切り替えると data-mode / aria-selected / localStorage が揃って変わる", async () => {
    h = await boot();
    h.click(viewBtn(h, "split"));
    await h.flush();

    expect(h.el("content-body").dataset.mode).toBe("split");
    expect(viewBtn(h, "split").getAttribute("aria-selected")).toBe("true");
    expect(viewBtn(h, "preview").getAttribute("aria-selected")).toBe("false");
    expect(h.storageValue(VIEW_KEY)).toBe("split");
  });

  test("保存済みの表示モードを起動時に復元する", async () => {
    h = await boot({ storage: { [VIEW_KEY]: "md" } });
    expect(h.el("content-body").dataset.mode).toBe("md");
    expect(viewBtn(h, "md").getAttribute("aria-selected")).toBe("true");
  });

  test("不正な保存値は無視して preview に落とす", async () => {
    h = await boot({ storage: { [VIEW_KEY]: "bogus" } });
    expect(h.el("content-body").dataset.mode).toBe("preview");
  });

  test("同じモードを押しても再描画しない", async () => {
    h = await boot();
    const before = mermaidStub.runCalls.length;
    h.click(viewBtn(h, "preview"));
    await h.flush();
    expect(mermaidStub.runCalls).toHaveLength(before);
  });
});

describe("Mermaid の描画", () => {
  const mermaidFile: Record<string, FakeFile> = {
    "README.md": {
      raw: "```mermaid\ngraph LR\n```\n",
      html: '<pre class="mermaid">graph LR</pre>',
      sha: "s1",
    },
  };

  test("mermaid ブロックがあれば表示時に run する", async () => {
    h = await boot({ files: mermaidFile });
    expect(mermaidStub.runCalls.length).toBeGreaterThan(0);
  });

  test("mermaid ブロックが無ければ run しない", async () => {
    h = await boot();
    expect(mermaidStub.runCalls).toHaveLength(0);
  });

  test("md モードでは run しない", async () => {
    h = await boot({ files: mermaidFile, storage: { [VIEW_KEY]: "md" } });
    expect(mermaidStub.runCalls).toHaveLength(0);
  });

  test("描画に失敗したら status をエラーにする", async () => {
    h = await boot();
    mermaidStub.failNextRun = true;
    h.el("preview").innerHTML = '<pre class="mermaid">graph LR</pre>';
    h.click(viewBtn(h, "split"));
    await h.flush(6);

    expect(mermaidStub.runCalls.length).toBeGreaterThan(0);
    expect(h.el("status").classList.contains("is-error")).toBe(true);
  });
});

describe("テーマ", () => {
  test("auto は data-theme を付けず、light / dark は付ける", async () => {
    h = await boot();
    expect(h.document.documentElement.hasAttribute("data-theme")).toBe(false);

    h.click(themeBtn(h, "dark"));
    await h.flush();
    expect(h.document.documentElement.getAttribute("data-theme")).toBe("dark");
    expect(themeBtn(h, "dark").getAttribute("aria-pressed")).toBe("true");
    expect(themeBtn(h, "auto").getAttribute("aria-pressed")).toBe("false");
    expect(h.storageValue(THEME_KEY)).toBe("dark");

    h.click(themeBtn(h, "auto"));
    await h.flush();
    expect(h.document.documentElement.hasAttribute("data-theme")).toBe(false);
  });

  // Issue #85: 言語トグルは見た目を揃えるため `.theme-toggle-btn` も持っているので、
  // 素の class セレクタで集めると applyThemeMode が言語ボタンの aria-pressed を潰す。
  // 起動時は applyThemeMode → applyLang の順なので初期表示は正しく、**テーマを操作した
  // 後だけ**壊れる（気づきにくい）。両方向とも固定する。
  test("テーマを切り替えても言語トグルの aria-pressed が壊れない (Issue #85)", async () => {
    h = await boot();
    const langPressed = () =>
      [...h.document.querySelectorAll<HTMLElement>(".lang-toggle-btn")].map(
        (b) => `${b.dataset.langMode}=${b.getAttribute("aria-pressed")}`,
      );
    expect(langPressed()).toEqual(["auto=true", "en=false", "ja=false"]);

    h.click(themeBtn(h, "dark"));
    await h.flush();
    // テーマ操作は言語トグルに触らない
    expect(langPressed()).toEqual(["auto=true", "en=false", "ja=false"]);

    h.click(themeBtn(h, "light"));
    await h.flush();
    expect(langPressed()).toEqual(["auto=true", "en=false", "ja=false"]);
  });

  test("言語を切り替えてもテーマトグルの aria-pressed が壊れない (Issue #85)", async () => {
    h = await boot();
    h.click(themeBtn(h, "dark"));
    await h.flush();

    const langBtn = [...h.document.querySelectorAll<HTMLElement>(".lang-toggle-btn")].find(
      (b) => b.dataset.langMode === "en",
    );
    h.click(langBtn as HTMLElement);
    await h.flush();

    expect(themeBtn(h, "dark").getAttribute("aria-pressed")).toBe("true");
    expect(themeBtn(h, "auto").getAttribute("aria-pressed")).toBe("false");
    expect(themeBtn(h, "light").getAttribute("aria-pressed")).toBe("false");
  });

  test("テーマ変更で Mermaid を初期化し直し、プレビューを再描画する", async () => {
    h = await boot({
      files: {
        "README.md": {
          raw: "x",
          html: '<pre class="mermaid">graph LR</pre>',
          sha: "s1",
        },
      },
    });
    const initBefore = mermaidStub.initializeCalls.length;
    const runBefore = mermaidStub.runCalls.length;

    h.click(themeBtn(h, "dark"));
    await h.flush(6);

    expect(mermaidStub.initializeCalls.length).toBe(initBefore + 1);
    expect(mermaidStub.runCalls.length).toBeGreaterThan(runBefore);
  });

  test("auto のときシステムのダーク切替に追従して Mermaid を初期化し直す", async () => {
    h = await boot();
    const before = mermaidStub.initializeCalls.length;

    h.setDark(true);
    await h.flush();
    expect(mermaidStub.initializeCalls.length).toBe(before + 1);

    // 明示モードのときはシステム変化に追従しない
    h.click(themeBtn(h, "light"));
    await h.flush();
    const afterLight = mermaidStub.initializeCalls.length;
    h.setDark(false);
    await h.flush();
    expect(mermaidStub.initializeCalls.length).toBe(afterLight);
  });
});

describe("目次 (TOC)", () => {
  test("開くとパネルが出て見出しツリーを描画し、localStorage に永続する", async () => {
    h = await boot(headingFixture());
    expect(h.el("toc-panel").hidden).toBe(true);

    h.click(h.el("toc-btn"));
    await h.flush();

    expect(h.el("toc-panel").hidden).toBe(false);
    expect(h.el("toc-btn").getAttribute("aria-pressed")).toBe("true");
    expect(h.storageValue(TOC_VISIBLE_KEY)).toBe("true");
    expect(h.qa("#toc-list .toc-entry").map((b) => b.textContent)).toEqual(["章", "節", "項"]);
  });

  test("既定の展開レベルは h3 までで、切り替えると h4 以降も出る", async () => {
    h = await boot({ ...headingFixture(), storage: { [TOC_VISIBLE_KEY]: "true" } });
    expect(h.qa("#toc-list .toc-entry")).toHaveLength(3);

    h.click(h.el("toc-expand-toggle"));
    await h.flush();

    expect(h.qa("#toc-list .toc-entry").map((b) => b.textContent)).toEqual([
      "章",
      "節",
      "項",
      "細目",
    ]);
    expect(h.el("toc-expand-toggle").getAttribute("aria-pressed")).toBe("true");
    expect(h.storageValue(TOC_LEVEL_KEY)).toBe("h6");
  });

  test("見出しが無ければ空表示にする", async () => {
    h = await boot({
      files: { "README.md": { raw: "text", html: "<p>text</p>", sha: "s1" } },
      storage: { [TOC_VISIBLE_KEY]: "true" },
    });
    expect(h.q("#toc-list .toc-empty")).toBeTruthy();
    expect(h.qa("#toc-list .toc-entry")).toHaveLength(0);
  });

  test("見出しをクリックするとその要素へスクロールする", async () => {
    h = await boot({ ...headingFixture(), storage: { [TOC_VISIBLE_KEY]: "true" } });
    h.scrollIntoViewCalls.length = 0;

    const entries = h.qa("#toc-list .toc-entry");
    const second = entries[1];
    if (!second) throw new Error("TOC entry が足りません");
    h.click(second);

    expect(h.scrollIntoViewCalls).toEqual([
      { id: "h-2", options: { behavior: "smooth", block: "start" } },
    ]);
  });

  test("閉じると IntersectionObserver を破棄する", async () => {
    h = await boot({ ...headingFixture(), storage: { [TOC_VISIBLE_KEY]: "true" } });
    const observer = h.observers.at(-1);
    expect(observer?.observed.length).toBeGreaterThan(0);

    h.click(h.el("toc-close"));
    await h.flush();

    expect(h.el("toc-panel").hidden).toBe(true);
    expect(observer?.disconnected).toBe(true);
    expect(h.storageValue(TOC_VISIBLE_KEY)).toBe("false");
  });

  test("交差した見出しのうち上端に近いものが is-active になる", async () => {
    h = await boot({ ...headingFixture(), storage: { [TOC_VISIBLE_KEY]: "true" } });
    const observer = h.observers.at(-1);
    if (!observer) throw new Error("IntersectionObserver が作られていません");

    const h1 = h.el("h-1");
    const h2 = h.el("h-2");
    observer.emit([
      { target: h1, isIntersecting: true, top: 120 },
      { target: h2, isIntersecting: true, top: 20 },
    ]);

    const active = h.qa("#toc-list .toc-entry.is-active").map((b) => b.textContent);
    expect(active).toEqual(["節"]);
  });

  test("MD 表示で保存した内容の図を、目次を開いて切り替わったプレビューに描く", async () => {
    h = await boot({ storage: { [VIEW_KEY]: "md" } });
    h.renderHtml = () => '<h1 id="a" data-line="1">a</h1><pre class="mermaid">graph TD</pre>';
    h.click(h.el("edit-btn"));
    await h.flush();
    const editor = h.el<HTMLTextAreaElement>("editor");
    editor.value = "# a";
    editor.dispatchEvent(new h.window.Event("input", { bubbles: true }));
    h.click(h.el("edit-btn"));
    await h.flush(6);
    expect(mermaidStub.runCalls).toHaveLength(0);

    h.click(h.el("toc-btn"));
    await h.flush();
    expect(h.el("content-body").dataset.mode).toBe("preview");
    expect(mermaidStub.runCalls).toHaveLength(1);
  });

  test("md モードで開くと一時的に preview へ切り替え、閉じると元へ戻る", async () => {
    h = await boot({ ...headingFixture(), storage: { [VIEW_KEY]: "md" } });
    expect(h.el("content-body").dataset.mode).toBe("md");

    h.click(h.el("toc-btn"));
    await h.flush();
    expect(h.el("content-body").dataset.mode).toBe("preview");
    // 一時切替なので保存値は md のまま
    expect(h.storageValue(VIEW_KEY)).toBe("md");

    h.click(h.el("toc-btn"));
    await h.flush();
    expect(h.el("content-body").dataset.mode).toBe("md");
  });
});

describe("スマホ幅で目次の見出しを押す (Issue #191)", () => {
  const files = (): Record<string, FakeFile> => {
    const base = headingFixture().files["README.md"];
    if (!base) throw new Error("fixture が無い");
    return {
      "README.md": {
        ...base,
        html: `<pre class="mermaid">graph TD</pre>${base.html}<a href="#h-1">章へ</a>`,
      },
      "docs/guide.md": { raw: "# 節", html: '<h2 id="h-2">別の節</h2>', sha: "sha-g" },
    };
  };
  const bootMobile = (storage: Record<string, string> = {}) =>
    boot({ files: files(), mobile: true, storage });
  const viewMode = () => h.el("content-body").dataset.mode;
  const isTocOpen = () => !h.el("toc-panel").hidden;
  const topbar = () => h.q(".topbar");

  async function tapHeading(text: string) {
    const entry = h.qa("#toc-list .toc-entry").find((el) => el.textContent === text);
    if (!entry) throw new Error(`目次に「${text}」がありません`);
    h.scrollIntoViewCalls.length = 0;
    h.click(entry);
    await h.flush();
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

  function expectJumpedTo(id: string) {
    expect(h.scrollIntoViewCalls).toEqual([
      { id, options: { behavior: "smooth", block: "start" } },
    ]);
  }

  test("目次を閉じて移動し、閉じた状態を覚える。もう一度開ける", async () => {
    h = await bootMobile();
    h.click(h.el("toc-btn"));
    await tapHeading("節");
    expect(isTocOpen()).toBe(false);
    expect(h.el("toc-btn").getAttribute("aria-pressed")).toBe("false");
    expect(h.storageValue(TOC_VISIBLE_KEY)).toBe("false");
    expectJumpedTo("h-2");

    h.click(h.el("toc-btn"));
    expect(isTocOpen()).toBe(true);
  });

  test("展開を押しただけでは閉じず、展開して出した見出しを押すと閉じる", async () => {
    h = await bootMobile();
    h.click(h.el("toc-btn"));
    h.click(h.el("toc-expand-toggle"));
    await h.flush();
    expect(isTocOpen()).toBe(true);

    await tapHeading("細目");
    expect(isTocOpen()).toBe(false);
    expect(h.scrollIntoViewCalls).toHaveLength(1);
  });

  test("PC 幅では、押しても開いたまま", async () => {
    h = await boot({ files: files() });
    h.click(h.el("toc-btn"));
    await tapHeading("節");
    expect(isTocOpen()).toBe(true);
    expectJumpedTo("h-2");
  });

  test("開いたあとに幅が変わったら、押した時点の幅で決める", async () => {
    h = await boot({ files: files() });
    h.click(h.el("toc-btn"));
    h.setMobile(true);
    await tapHeading("節");
    expect(isTocOpen()).toBe(false);

    h.click(h.el("toc-btn"));
    h.setMobile(false);
    await tapHeading("節");
    expect(isTocOpen()).toBe(true);
  });

  for (const [label, storage, open] of [
    ["MD 表示から開いた", { [VIEW_KEY]: "md" }, true],
    ["MD 表示で開いたまま再読み込みした", { [VIEW_KEY]: "md", [TOC_VISIBLE_KEY]: "true" }, false],
  ] as const) {
    test(`${label}ときは、プレビューのまま図を描いてから移動し、保存してある表示は MD のまま`, async () => {
      h = await bootMobile(storage);
      if (open) h.click(h.el("toc-btn"));
      await h.flush();
      expect(isTocOpen()).toBe(true);
      const finish = blockDrawing();
      topbar().classList.add("is-hidden");

      await tapHeading("節");
      expect(isTocOpen()).toBe(false);
      expect(viewMode()).toBe("preview");
      expect(topbar().classList.contains("is-hidden")).toBe(false);
      expect(mermaidStub.runCalls.length).toBeGreaterThan(0);
      expect(h.scrollIntoViewCalls).toHaveLength(0);

      finish();
      await h.flush();
      expectJumpedTo("h-2");
      expect(h.storageValue(VIEW_KEY)).toBe("md");
      expect(h.storageValue(TOC_VISIBLE_KEY)).toBe("false");

      h.click(h.el("toc-btn"));
      h.click(h.el("toc-close"));
      expect(viewMode()).toBe("preview");
    });
  }

  test("目次を開いたときに始めた図の描画が終わる前に押しても、描き終わってから移動する", async () => {
    h = await bootMobile({ [VIEW_KEY]: "md" });
    const finish = blockDrawing();
    h.click(h.el("toc-btn"));
    mermaidStub.untilRunFinishes = null;

    await tapHeading("節");
    expect(isTocOpen()).toBe(false);
    expect(h.scrollIntoViewCalls).toHaveLength(0);

    finish();
    await h.flush();
    expectJumpedTo("h-2");
  });

  test("プレビュー表示から押したときは、隠れている上部のバーを出さず、図も描き直さない", async () => {
    h = await bootMobile();
    h.click(h.el("toc-btn"));
    topbar().classList.add("is-hidden");
    const before = mermaidStub.runCalls.length;
    await tapHeading("節");
    expect(topbar().classList.contains("is-hidden")).toBe(true);
    expect(mermaidStub.runCalls).toHaveLength(before);
  });

  test("図が描けなくても移動する", async () => {
    h = await bootMobile({ [VIEW_KEY]: "md", [TOC_VISIBLE_KEY]: "true" });
    mermaidStub.failNextRun = true;
    await tapHeading("節");
    expectJumpedTo("h-2");
  });

  test("図を描いている間に別の見出しを押したら、あとから押した見出しだけへ移動する", async () => {
    h = await bootMobile({ [VIEW_KEY]: "md", [TOC_VISIBLE_KEY]: "true" });
    const finish = blockDrawing();
    await tapHeading("章");
    h.click(h.el("toc-btn"));
    await tapHeading("節");
    finish();
    await h.flush(4);
    expectJumpedTo("h-2");
  });

  const openFile = async (path: string) => {
    h.click(h.treeItem(path));
    await h.flush(4);
  };
  function clickPageLinkWithoutPopstate() {
    const link = h.q('#preview a[href="#h-1"]');
    link.addEventListener("click", (ev) => ev.preventDefault());
    h.click(link);
  }
  const interruptions: [string, () => unknown, (() => unknown)?][] = [
    ["目次を開き直し", () => h.click(h.el("toc-btn")), () => h.click(h.el("toc-close"))],
    [
      "編集を始め",
      () => h.click(h.el("edit-btn")),
      () => {
        h.click(h.el("discard-btn"));
        h.click(h.el("toc-btn"));
        h.click(h.el("toc-close"));
      },
    ],
    [
      "MD 表示に変え",
      () => h.click(h.q('.view-toggle-btn[data-mode="md"]')),
      () => h.click(h.q('.view-toggle-btn[data-mode="preview"]')),
    ],
    ["別のファイルを開い", () => openFile("docs/guide.md"), () => openFile("README.md")],
    ["本文を指で動かし", () => h.el("preview").dispatchEvent(new h.window.Event("touchmove"))],
    ["本文をホイールで動かし", () => h.el("preview").dispatchEvent(new h.window.Event("wheel"))],
    ["本文のページ内リンクを押し", () => clickPageLinkWithoutPopstate()],
  ];
  for (const [what, act, undo] of interruptions) {
    for (const returns of undo ? [false, true] : [false]) {
      test(`図を描いている間に${what}たら、${returns ? "元に戻しても" : ""}移動しない`, async () => {
        h = await bootMobile({ [VIEW_KEY]: "md", [TOC_VISIBLE_KEY]: "true" });
        const finish = blockDrawing();
        await tapHeading("節");
        await act();
        await h.flush();
        if (returns) await undo?.();
        finish();
        await h.flush(4);
        expect(h.scrollIntoViewCalls).toHaveLength(0);
      });
    }
  }

  function holdResponses() {
    let respond = () => {};
    const responded = new Promise<void>((resolve) => {
      respond = resolve;
    });
    const { fetch } = globalThis;
    globalThis.fetch = (async (...args: Parameters<typeof fetch>) => {
      await responded;
      return fetch(...args);
    }) as typeof fetch;
    return () => respond();
  }

  const goBackTo = (path: string) =>
    h.window.dispatchEvent(
      new h.window.PopStateEvent("popstate", { state: { path, hash: null, navIndex: 0 } }),
    );
  for (const [how, move] of [
    ["ツリーで別のファイルを開い", (path: string) => h.click(h.treeItem(path))],
    ["ブラウザの「戻る」で別のファイルへ移っ", goBackTo],
  ] as const) {
    test(`図を描いている間に${how}たら、読み込み中も移った先でも移動しない`, async () => {
      h = await bootMobile({ [VIEW_KEY]: "md", [TOC_VISIBLE_KEY]: "true" });
      const finish = blockDrawing();
      await tapHeading("節");
      const respond = holdResponses();
      move("docs/guide.md");
      finish();
      await h.flush(4);
      expect(h.el("current-path").textContent).toBe("README.md");
      expect(h.scrollIntoViewCalls).toHaveLength(0);

      respond();
      await h.flush(6);
      expect(h.el("current-path").textContent).toBe("docs/guide.md");
      expect(h.scrollIntoViewCalls).toHaveLength(0);
    });
  }

  test("別のファイルの読み込み中に見出しを押しても、移った先では移動しない", async () => {
    h = await bootMobile({ [VIEW_KEY]: "md", [TOC_VISIBLE_KEY]: "true" });
    const finish = blockDrawing();
    const respond = holdResponses();
    h.click(h.treeItem("docs/guide.md"));
    await tapHeading("節");
    respond();
    await h.flush(6);
    expect(h.el("current-path").textContent).toBe("docs/guide.md");
    finish();
    await h.flush(4);
    expect(h.scrollIntoViewCalls).toHaveLength(0);
  });

  test("図の描画がいつまでも終わらないときは、待つのをやめて移動する", async () => {
    h = await bootMobile({ [VIEW_KEY]: "md", [TOC_VISIBLE_KEY]: "true" });
    blockDrawing();
    await tapHeading("章");
    expect(h.scrollIntoViewCalls).toHaveLength(0);
    await Bun.sleep(2100);
    expectJumpedTo("h-1");

    h.click(h.el("toc-btn"));
    await tapHeading("節");
    expectJumpedTo("h-2");
  });

  test("プレビュー表示から押したときは、図の描画を待たない", async () => {
    h = await bootMobile();
    blockDrawing();
    h.ws.emit({ type: "changed", path: "README.md" });
    await h.flush(4);
    h.click(h.el("toc-btn"));
    await tapHeading("節");
    expectJumpedTo("h-2");
  });

  test("前に開いていたファイルの図の描画は待たない", async () => {
    h = await bootMobile({ [VIEW_KEY]: "md", [TOC_VISIBLE_KEY]: "true" });
    blockDrawing();
    await tapHeading("章");
    await openFile("docs/guide.md");
    h.click(h.el("toc-btn"));
    await tapHeading("別の節");
    expectJumpedTo("h-2");

    await openFile("README.md");
    h.click(h.q('.view-toggle-btn[data-mode="md"]'));
    await openFile("docs/guide.md");
    h.click(h.el("toc-btn"));
    await tapHeading("別の節");
    expectJumpedTo("h-2");
  });

  test("図を描いている間に外で保存されたら、描き直した図も待ってから、新しい見出しへ移動する", async () => {
    h = await bootMobile({ [VIEW_KEY]: "md", [TOC_VISIBLE_KEY]: "true" });
    const finishFirst = blockDrawing();
    await tapHeading("節");
    const finishSecond = blockDrawing();
    h.ws.emit({ type: "changed", path: "README.md" });
    await h.flush(4);
    finishFirst();
    await h.flush(4);
    expect(h.scrollIntoViewCalls).toHaveLength(0);
    finishSecond();
    await h.flush(4);
    expectJumpedTo("h-2");
  });

  test("見出しを押さずに閉じたときは、今までどおり MD 表示へ戻る", async () => {
    h = await bootMobile({ [VIEW_KEY]: "md" });
    h.click(h.el("toc-btn"));
    expect(viewMode()).toBe("preview");
    h.keydown(h.document, { key: "Escape" });
    expect(isTocOpen()).toBe(false);
    expect(viewMode()).toBe("md");
  });
});

describe("タスクリストのチェック", () => {
  // 保存に成功するとハーネスのフェイクサーバが files を書き換えるため、
  // テスト間で共有すると 2 件目以降のチェックボックスが消える。毎回作り直す。
  const taskFixture = (): Record<string, FakeFile> => ({
    "README.md": {
      raw: "- [ ] one\n- [ ] two\n",
      html: `<ul><li><input type="checkbox" ${TASK_LINE_ATTR}="1"> one</li><li><input type="checkbox" ${TASK_LINE_ATTR}="2"> two</li></ul>`,
      sha: "sha-task-1",
    },
  });

  test("チェックすると該当行だけを反転した body を POST する", async () => {
    h = await boot({ files: taskFixture() });
    const boxes = h.qa<HTMLInputElement>('#preview input[type="checkbox"]');
    expect(boxes.map((b) => b.dataset.taskLine)).toEqual(["1", "2"]);

    const second = boxes[1];
    if (!second) throw new Error("チェックボックスが足りません");
    second.checked = true;
    second.dispatchEvent(new h.window.Event("change", { bubbles: true }));
    await h.flush(6);

    const post = h.fetchCalls.find((c) => c.url === "/api/file" && c.method === "POST");
    expect(post?.body).toEqual({
      path: "README.md",
      body: "- [ ] one\n- [x] two\n",
      baseSha: "sha-task-1",
    });
    expect(h.el("status").classList.contains("is-ok")).toBe(true);
  });

  test("保存に失敗したらチェック状態を元に戻す", async () => {
    h = await boot({ files: taskFixture() });
    h.intercept = (url, method) =>
      url === "/api/file" && method === "POST"
        ? { status: 500, body: { error: "boom" } }
        : undefined;

    const box = h.qa<HTMLInputElement>('#preview input[type="checkbox"]')[0];
    if (!box) throw new Error("チェックボックスがありません");
    box.checked = true;
    box.dispatchEvent(new h.window.Event("change", { bubbles: true }));
    await h.flush(6);

    expect(box.checked).toBe(false);
    expect(h.el("status").classList.contains("is-error")).toBe(true);
  });

  test("編集モード中は disabled になり、抜けると戻る", async () => {
    h = await boot({ files: taskFixture() });
    const box = h.qa<HTMLInputElement>('#preview input[type="checkbox"]')[0];
    if (!box) throw new Error("チェックボックスがありません");
    expect(box.disabled).toBe(false);

    h.click(h.el("edit-btn"));
    await h.flush();
    expect(box.disabled).toBe(true);

    h.click(h.el("edit-btn"));
    await h.flush();
    expect(h.qa<HTMLInputElement>('#preview input[type="checkbox"]')[0]?.disabled).toBe(false);
  });
});

describe("タスクリストのチェックで表示を作り直さない", () => {
  const TASKS = "- [ ] one\n- [ ] two\n- [ ] three\n";

  const renderTasks = (raw: string) =>
    `<ul>${raw
      .split("\n")
      .map((line, i) =>
        line.startsWith("- [")
          ? `<li><input ${line.startsWith("- [x]") ? 'checked="" ' : ""}disabled="" type="checkbox" ${TASK_LINE_ATTR}="${i + 1}"> ${line.slice(6)}</li>`
          : "",
      )
      .join("")}</ul>`;

  async function bootTasks(raw = TASKS) {
    const harness = await boot({
      files: {
        "README.md": { raw, html: renderTasks(raw), sha: "sha-1" },
        "docs/guide.md": { raw: "- [ ] guide\n", html: renderTasks("- [ ] guide"), sha: "sha-g" },
      },
    });
    harness.renderHtml = renderTasks;
    return harness;
  }

  const boxes = () => h.qa<HTMLInputElement>('#preview input[type="checkbox"]');
  const checks = () => boxes().map((box) => box.checked);
  const posts = () => h.fetchCalls.filter((c) => c.url === "/api/file" && c.method === "POST");

  function toggle(index: number) {
    const box = boxes()[index];
    if (!box) throw new Error(`${index} 番目のチェックボックスがありません`);
    box.click();
    return box;
  }

  function holdSaves() {
    const send = globalThis.fetch;
    const held: (() => void)[] = [];
    globalThis.fetch = (async (input: string, init?: RequestInit) => {
      if (init?.method === "POST") await new Promise<void>((resolve) => held.push(resolve));
      return send(input, init);
    }) as typeof fetch;
    return {
      count: () => held.length,
      async releaseNext() {
        held.shift()?.();
        await h.flush(6);
      },
    };
  }

  function holdNextRead(path: string) {
    const send = globalThis.fetch;
    let release = () => {};
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    let reads = 0;
    globalThis.fetch = (async (input: string, init?: RequestInit) => {
      const response = await send(input, init);
      if (input === `/api/file?path=${encodeURIComponent(path)}`) {
        reads++;
        if (reads === 1) await released;
      }
      return response;
    }) as typeof fetch;
    return {
      count: () => reads,
      release: async () => {
        release();
        await h.flush(6);
      },
    };
  }

  function typeInEditor(body: string) {
    const editor = h.el<HTMLTextAreaElement>("editor");
    editor.value = body;
    editor.dispatchEvent(new h.window.Event("input", { bubbles: true }));
  }

  async function saveInMdView(body: string) {
    h.click(viewBtn(h, "md"));
    h.click(h.el("edit-btn"));
    await h.flush();
    typeInEditor(body);
    h.click(h.el("edit-btn"));
    await h.flush(6);
    h.click(viewBtn(h, "split"));
    await h.flush(6);
  }

  function failPostNumber(target: number, status: number, body: unknown) {
    let count = 0;
    h.intercept = (url, method) => {
      if (url !== "/api/file" || method !== "POST") return undefined;
      count += 1;
      return count === target ? { status, body } : undefined;
    };
  }

  test("要素・スクロール位置・図はそのままで、ソースとチェックだけが変わる", async () => {
    h = await bootTasks();
    const withDiagram = (raw: string) => `<pre class="mermaid">graph TD</pre>${renderTasks(raw)}`;
    h.renderHtml = withDiagram;
    h.files["README.md"] = { raw: TASKS, html: withDiagram(TASKS), sha: "sha-2" };
    h.ws.emit({ type: "changed", path: "README.md" });
    await h.flush(6);
    const before = boxes();
    const preview = h.el("preview");
    const source = h.el("source");
    preview.scrollTop = 120;
    source.scrollTop = 80;
    const mermaidRuns = mermaidStub.runCalls.length;
    expect(mermaidRuns).toBeGreaterThan(0);

    const box = toggle(1);
    expect(box.disabled).toBe(false);
    await h.flush(6);

    expect(boxes().every((shown, i) => shown === before[i])).toBe(true);
    expect(preview.scrollTop).toBe(120);
    expect(source.scrollTop).toBe(80);
    expect(mermaidStub.runCalls).toHaveLength(mermaidRuns);
    expect(checks()).toEqual([false, true, false]);
    expect(source.textContent).toBe("- [ ] one\n- [x] two\n- [ ] three\n");

    toggle(2);
    await h.flush(6);
    expect(boxes().every((shown, i) => shown === before[i])).toBe(true);
    expect(preview.scrollTop).toBe(120);
    expect(checks()).toEqual([false, true, true]);
  });

  test("続けて押すと、前の保存の結果をもとに 1 件ずつ保存する", async () => {
    h = await bootTasks();
    const saves = holdSaves();
    toggle(0);
    toggle(2);
    await h.flush(6);
    expect(saves.count()).toBe(1);

    await saves.releaseNext();
    expect(checks()).toEqual([true, false, true]);
    expect(saves.count()).toBe(1);

    await saves.releaseNext();
    expect(h.files["README.md"]?.raw).toBe("- [x] one\n- [ ] two\n- [x] three\n");
    expect(checks()).toEqual([true, false, true]);
    expect(posts().map((c) => c.body?.baseSha)).toEqual([
      "sha-1",
      "sha-- [x] one\n- [ ] two\n- [ ] three\n",
    ]);
  });

  test("保存待ちの間に同じチェックをもう一度押すと元に戻る", async () => {
    h = await bootTasks();
    const saves = holdSaves();
    toggle(0);
    toggle(0);
    await saves.releaseNext();
    expect(checks()).toEqual([false, false, false]);

    await saves.releaseNext();
    expect(posts()).toHaveLength(2);
    expect(h.files["README.md"]?.raw).toBe(TASKS);
    expect(checks()).toEqual([false, false, false]);
  });

  test("保存待ちの間にテーマを切り替えても付けたチェックが見えたままで、押し直した結果どおりに保存される", async () => {
    h = await bootTasks();
    const saves = holdSaves();
    toggle(0);
    toggle(1);
    h.click(themeBtn(h, "dark"));
    await h.flush(6);
    expect(checks()).toEqual([true, true, false]);

    toggle(0);
    expect(checks()).toEqual([false, true, false]);
    await saves.releaseNext();
    await saves.releaseNext();
    await saves.releaseNext();
    expect(checks()).toEqual([false, true, false]);
    expect(h.files["README.md"]?.raw).toBe("- [ ] one\n- [x] two\n- [ ] three\n");
  });

  test("保存待ちの間に別のファイルへ行って戻っても、付けたチェックが見えたままになる", async () => {
    h = await bootTasks();
    const saves = holdSaves();
    toggle(0);
    toggle(2);
    h.click(h.treeItem("docs/guide.md"));
    await h.flush(6);
    expect(checks()).toEqual([false]);
    h.click(h.treeItem("README.md"));
    await h.flush(6);
    expect(checks()).toEqual([true, false, true]);

    await saves.releaseNext();
    await saves.releaseNext();
    expect(checks()).toEqual([true, false, true]);
    expect(h.files["README.md"]?.raw).toBe("- [x] one\n- [ ] two\n- [x] three\n");
  });

  test("戻るときの読み込みが保存より遅れて古い内容で届いても、保存した内容を見せる", async () => {
    h = await bootTasks();
    const saves = holdSaves();
    toggle(0);
    h.click(h.treeItem("docs/guide.md"));
    await h.flush(6);
    const read = holdNextRead("README.md");
    h.click(h.treeItem("README.md"));
    await h.flush(6);
    await saves.releaseNext();
    await read.release();
    expect(read.count()).toBe(1);
    expect(h.el("current-path").textContent).toBe("README.md");
    expect(checks()).toEqual([true, false, false]);

    toggle(1);
    await saves.releaseNext();
    expect(h.el("conflict-banner").hidden).toBe(true);
    expect(h.files["README.md"]?.raw).toBe("- [x] one\n- [x] two\n- [ ] three\n");
  });

  test("途中まで保存できたところで戻っても、付けたチェックが見えたままになる", async () => {
    h = await bootTasks();
    const saves = holdSaves();
    toggle(0);
    toggle(2);
    h.click(h.treeItem("docs/guide.md"));
    await h.flush(6);
    const read = holdNextRead("README.md");
    h.click(h.treeItem("README.md"));
    await h.flush(6);
    await saves.releaseNext();
    await read.release();
    expect(checks()).toEqual([true, false, true]);

    await saves.releaseNext();
    expect(checks()).toEqual([true, false, true]);
    expect(h.files["README.md"]?.raw).toBe("- [x] one\n- [ ] two\n- [x] three\n");
  });

  test("途中まで保存できたところで他のエディタが保存していたら、戻ったときにその内容を見せる", async () => {
    h = await bootTasks();
    const saves = holdSaves();
    toggle(0);
    toggle(2);
    h.click(h.treeItem("docs/guide.md"));
    await h.flush(6);
    await saves.releaseNext();
    const edited = "- [ ] other\n";
    h.files["README.md"] = { raw: edited, html: renderTasks(edited), sha: "sha-other" };
    h.click(h.treeItem("README.md"));
    await h.flush(6);
    expect(h.q("#preview li").textContent?.trim()).toBe("other");
    expect(checks()).toEqual([false]);

    await saves.releaseNext();
    expect(h.files["README.md"]?.raw).toBe(edited);
    expect(h.el("conflict-banner").hidden).toBe(false);
  });

  test("途中まで保存できたところで他のエディタが元の内容へ戻していたら、戻ったときに元の内容を見せる", async () => {
    h = await bootTasks();
    const original = { ...h.files["README.md"] } as (typeof h.files)[string];
    const saves = holdSaves();
    toggle(0);
    toggle(2);
    h.click(h.treeItem("docs/guide.md"));
    await h.flush(6);
    await saves.releaseNext();
    h.files["README.md"] = original;
    h.click(h.treeItem("README.md"));
    await h.flush(6);
    expect(h.el("source").textContent).toBe(TASKS);
    expect(checks()).toEqual([false, false, true]);

    await saves.releaseNext();
    expect(h.files["README.md"]?.raw).toBe(TASKS);
    expect(checks()).toEqual([false, false, false]);
    expect(h.el("conflict-banner").hidden).toBe(false);
  });

  test("保存待ちの間に移った先のファイルでチェックを押しても、それぞれのファイルに保存される", async () => {
    h = await bootTasks();
    const saves = holdSaves();
    toggle(1);
    h.click(h.treeItem("docs/guide.md"));
    await h.flush(6);
    toggle(0);
    await saves.releaseNext();
    await saves.releaseNext();

    expect(h.files["README.md"]?.raw).toBe("- [ ] one\n- [x] two\n- [ ] three\n");
    expect(h.files["docs/guide.md"]?.raw).toBe("- [x] guide\n");
    expect(checks()).toEqual([true]);
    expect(h.el("conflict-banner").hidden).toBe(true);
  });

  test("保存待ちの間だけ、ページを閉じるときに警告する", async () => {
    h = await bootTasks();
    const saves = holdSaves();
    const leave = () => {
      const ev = new h.window.Event("beforeunload", { cancelable: true });
      h.window.dispatchEvent(ev);
      return ev.defaultPrevented;
    };
    expect(leave()).toBe(false);
    toggle(0);
    expect(leave()).toBe(true);
    await saves.releaseNext();
    expect(leave()).toBe(false);
  });

  test("チェックしたあとに別のファイルを開くと、先頭から表示する", async () => {
    h = await bootTasks();
    h.el("preview").scrollTop = 120;
    h.el("source").scrollTop = 80;
    toggle(0);
    await h.flush(6);
    h.click(h.treeItem("docs/guide.md"));
    await h.flush(6);
    expect(h.el("preview").scrollTop).toBe(0);
    expect(h.el("source").scrollTop).toBe(0);
  });

  test("保存待ちの間に他のエディタの保存を読み直したら、競合のあとはその内容を見せる", async () => {
    h = await bootTasks();
    const saves = holdSaves();
    toggle(0);
    toggle(1);
    const outside = "- [ ] zero\n- [ ] one\n- [x] two\n";
    h.files["README.md"] = { raw: outside, html: renderTasks(outside), sha: "sha-outside" };
    h.ws.emit({ type: "changed", path: "README.md" });
    await h.flush(6);
    await saves.releaseNext();

    expect(posts()).toHaveLength(1);
    expect(checks()).toEqual([false, false, true]);
    expect(h.files["README.md"]?.raw).toBe(outside);
  });

  test("途中の保存が失敗したら残りを取りやめ、保存できた内容へ戻す", async () => {
    h = await bootTasks();
    failPostNumber(2, 500, { error: "boom" });
    toggle(0);
    toggle(1);
    toggle(2);
    await h.flush(6);

    expect(posts()).toHaveLength(2);
    expect(checks()).toEqual([true, false, false]);
    expect(h.files["README.md"]?.raw).toBe("- [x] one\n- [ ] two\n- [ ] three\n");
    expect(h.el("status").textContent).toContain("boom");

    toggle(2);
    await h.flush(6);
    expect(h.files["README.md"]?.raw).toBe("- [x] one\n- [ ] two\n- [x] three\n");
  });

  test("途中の保存が競合したら残りを取りやめ、他の人の内容は画面に写さない", async () => {
    h = await bootTasks();
    const theirs = "- [x] one\n- [x] two\n- [x] three\n";
    failPostNumber(2, 409, {
      error: "conflict",
      path: "README.md",
      raw: theirs,
      html: renderTasks(theirs),
      sha: "sha-theirs",
    });
    toggle(0);
    toggle(1);
    toggle(2);
    await h.flush(6);

    expect(posts()).toHaveLength(2);
    expect(checks()).toEqual([true, false, false]);
    expect(h.el("conflict-banner").hidden).toBe(false);
  });

  test("競合したあと元の内容に戻っていれば、次に保存できたときに案内を閉じる", async () => {
    h = await bootTasks();
    const mine = h.files["README.md"];
    if (!mine) throw new Error("README.md がありません");
    h.files["README.md"] = { raw: "他の内容\n", html: "<p>他の内容</p>", sha: "sha-theirs" };
    toggle(0);
    await h.flush(6);
    expect(h.el("conflict-banner").hidden).toBe(false);

    h.files["README.md"] = mine;
    toggle(0);
    await h.flush(6);
    expect(h.el("conflict-banner").hidden).toBe(true);
    expect(h.files["README.md"]?.raw).toBe("- [x] one\n- [ ] two\n- [ ] three\n");
  });

  test("他のエディタの保存を読み直したあとも、編集で保存したあとも競合しない", async () => {
    h = await bootTasks();
    toggle(0);
    await h.flush(6);

    const outside = "- [x] one\n- [ ] two\n- [ ] three\n- [ ] four\n";
    h.files["README.md"] = { raw: outside, html: renderTasks(outside), sha: "sha-outside" };
    h.ws.emit({ type: "changed", path: "README.md" });
    await h.flush(6);
    toggle(3);
    await h.flush(6);
    expect(posts().at(-1)?.body?.baseSha).toBe("sha-outside");

    h.click(h.el("edit-btn"));
    await h.flush();
    const editor = h.el<HTMLTextAreaElement>("editor");
    editor.value = "- [ ] edited\n";
    editor.dispatchEvent(new h.window.Event("input", { bubbles: true }));
    h.click(h.el("edit-btn"));
    await h.flush(6);
    toggle(0);
    await h.flush(6);

    expect(h.files["README.md"]?.raw).toBe("- [x] edited\n");
    expect(h.el("conflict-banner").hidden).toBe(true);
  });

  test("保存待ちの間に編集を始めると、すべて保存し終えてから編集に入る", async () => {
    h = await bootTasks();
    const saves = holdSaves();
    toggle(0);
    toggle(1);
    h.click(h.el("edit-btn"));
    await saves.releaseNext();
    expect(h.el("content-body").classList.contains("is-editing")).toBe(false);

    await saves.releaseNext();
    expect(h.el("content-body").classList.contains("is-editing")).toBe(true);
    const editor = h.el<HTMLTextAreaElement>("editor");
    expect(editor.value).toBe("- [x] one\n- [x] two\n- [ ] three\n");

    editor.value += "追記\n";
    editor.dispatchEvent(new h.window.Event("input", { bubbles: true }));
    h.click(h.el("edit-btn"));
    await saves.releaseNext();
    expect(h.files["README.md"]?.raw).toBe("- [x] one\n- [x] two\n- [ ] three\n追記\n");
  });

  test("保存待ちの間に編集を始めても、保存に失敗したら編集に入らない", async () => {
    h = await bootTasks();
    const saves = holdSaves();
    failPostNumber(1, 500, { error: "boom" });
    toggle(0);
    h.click(h.el("edit-btn"));
    await saves.releaseNext();

    expect(h.el("content-body").classList.contains("is-editing")).toBe(false);
    expect(h.el("status").textContent).toContain("boom");
    expect(checks()).toEqual([false, false, false]);
  });

  test("編集の開始を待つ間に別のファイルへ移ったら、移った先では編集に入らない", async () => {
    h = await bootTasks();
    const saves = holdSaves();
    toggle(0);
    h.click(h.el("edit-btn"));
    h.click(h.treeItem("docs/guide.md"));
    await h.flush(6);
    await saves.releaseNext();

    expect(h.el("current-path").textContent).toBe("docs/guide.md");
    expect(h.el("content-body").classList.contains("is-editing")).toBe(false);
  });

  test("保存待ちの間に別のファイルへ移っても引き戻されず、残りも元のファイルへ保存する", async () => {
    h = await bootTasks();
    const saves = holdSaves();
    toggle(0);
    toggle(2);
    h.click(h.treeItem("docs/guide.md"));
    await h.flush(6);
    await saves.releaseNext();
    await saves.releaseNext();

    expect(h.el("current-path").textContent).toBe("docs/guide.md");
    expect(h.el("source").textContent).toBe("- [ ] guide\n");
    expect(checks()).toEqual([false]);
    expect(h.files["README.md"]?.raw).toBe("- [x] one\n- [ ] two\n- [x] three\n");
    expect(h.files["docs/guide.md"]?.raw).toBe("- [ ] guide\n");
  });

  for (const [label, status] of [
    ["競合", 409],
    ["失敗", 500],
  ] as const) {
    test(`別のファイルへ移ったあとで${label}が返ったら、元のファイル名付きで知らせるだけにする`, async () => {
      h = await bootTasks();
      const saves = holdSaves();
      failPostNumber(1, status, { error: "boom", path: "README.md", raw: "x", html: "", sha: "y" });
      toggle(0);
      toggle(1);
      h.click(h.treeItem("docs/guide.md"));
      await h.flush(6);
      await saves.releaseNext();

      expect(posts()).toHaveLength(1);
      expect(h.el("conflict-banner").hidden).toBe(true);
      expect(h.el("status").classList.contains("is-error")).toBe(true);
      expect(h.el("status").textContent).toContain("README.md");
      expect(checks()).toEqual([false]);
      expect(h.files["docs/guide.md"]?.raw).toBe("- [ ] guide\n");
    });
  }

  test("押したものと違う行が書き換わったら、書き換わったほうを ON に見せる", async () => {
    h = await bootTasks();
    h.renderHtml = () => renderTasks("- [ ] one\n- [x] two\n- [ ] three\n");
    toggle(0);
    await h.flush(6);
    expect(checks()).toEqual([false, true, false]);
  });

  for (const [label, edited, expected] of [
    ["順番を入れ替え", "- [ ] two\n- [ ] one\n- [ ] three\n", ["two", "one", "three"]],
    [
      "行を足し",
      "- [ ] zero\n- [ ] one\n- [ ] two\n- [ ] three\n",
      ["zero", "one", "two", "three"],
    ],
  ] as const) {
    test(`MD 表示で${label}て保存すると、新しい内容が表示され、押した行だけが書き換わる`, async () => {
      h = await bootTasks();
      await saveInMdView(edited);
      expect(h.qa("#preview li").map((li) => li.textContent?.trim())).toEqual([...expected]);

      toggle(0);
      await h.flush(6);
      expect(h.files["README.md"]?.raw).toBe(edited.replace("[ ]", "[x]"));
      expect(h.qa("#preview li").map((li) => li.textContent?.trim())).toEqual([...expected]);
      expect(checks()).toEqual(expected.map((_, i) => i === 0));
    });
  }

  test("MD 表示で編集・保存したあとのチェックが保存に失敗したら、保存されている内容へ戻す", async () => {
    h = await bootTasks();
    await saveInMdView("- [ ] two\n- [x] one\n- [ ] three\n");
    failPostNumber(1, 500, { error: "boom" });

    toggle(0);
    await h.flush(6);
    expect(h.qa("#preview li").map((li) => li.textContent?.trim())).toEqual([
      "two",
      "one",
      "three",
    ]);
    expect(checks()).toEqual([false, true, false]);
    expect(h.el("status").textContent).toContain("boom");
  });

  test("保存の応答に危険な HTML があっても、作り直したときに持ち込まない", async () => {
    h = await bootTasks();
    h.renderHtml = (raw) => `${renderTasks(raw)}<img src="x" onerror="alert(1)">`;
    toggle(0);
    await h.flush(6);
    h.click(themeBtn(h, "dark"));
    await h.flush(6);
    expect(h.q("#preview img").hasAttribute("onerror")).toBe(false);
  });

  test("画面とチェックの個数が合わないときは、保存された内容で作り直す", async () => {
    h = await bootTasks();
    h.renderHtml = () => renderTasks("- [x] one\n- [ ] two\n");
    toggle(0);
    await h.flush(6);
    expect(checks()).toEqual([true, false]);
    expect(boxes().every((box) => !box.disabled)).toBe(true);
  });

  test("個数が同じでも行がずれていたら作り直し、次に押した行も正しく書き換わる", async () => {
    h = await bootTasks();
    const shifted = "文\n- [x] one\n- [ ] two\n- [ ] three\n";
    h.renderHtml = () => renderTasks(shifted);
    toggle(0);
    await h.flush(6);
    expect(boxes().map((box) => box.dataset.taskLine)).toEqual(["2", "3", "4"]);
    expect(checks()).toEqual([true, false, false]);
  });

  test("MD 表示で保存したときは、見えていない図を描かない", async () => {
    h = await bootTasks();
    h.renderHtml = (raw) => `<pre class="mermaid">graph TD</pre>${renderTasks(raw)}`;
    h.click(viewBtn(h, "md"));
    h.click(h.el("edit-btn"));
    await h.flush();
    typeInEditor("- [ ] zero\n");
    const before = mermaidStub.runCalls.length;
    h.click(h.el("edit-btn"));
    await h.flush(6);
    expect(h.files["README.md"]?.raw).toBe("- [ ] zero\n");
    expect(mermaidStub.runCalls).toHaveLength(before);

    h.click(viewBtn(h, "preview"));
    await h.flush(6);
    expect(mermaidStub.runCalls.length).toBeGreaterThan(before);
  });

  test("行番号と並び順がずれる文書でも、保存待ちの操作が押したチェックに残る", async () => {
    h = await bootTasks("# 見出し\n\n- [ ] one\n- [ ] two\n- [ ] three\n");
    const saves = holdSaves();
    toggle(0);
    toggle(1);
    h.click(themeBtn(h, "dark"));
    await h.flush(6);
    expect(checks()).toEqual([true, true, false]);
    await saves.releaseNext();
    await saves.releaseNext();
    await h.flush(6);
    expect(checks()).toEqual([true, true, false]);
    expect(h.files["README.md"]?.raw).toBe("# 見出し\n\n- [x] one\n- [x] two\n- [ ] three\n");
  });

  test("ソースに対応する行が無ければチェックを戻す", async () => {
    h = await bootTasks("");
    h.files["README.md"] = { raw: "本文\n", html: renderTasks("- [ ] html"), sha: "sha-2" };
    h.ws.emit({ type: "changed", path: "README.md" });
    await h.flush(6);
    toggle(0);
    await h.flush(6);
    expect(checks()).toEqual([false]);
    expect(posts()).toHaveLength(0);
    expect(h.el("status").classList.contains("is-error")).toBe(true);
  });

  test("テーマを切り替えてもチェックは古い内容に戻らず、続けて押せる", async () => {
    h = await bootTasks();
    toggle(0);
    await h.flush(6);
    h.click(themeBtn(h, "dark"));
    await h.flush(6);
    expect(checks()).toEqual([true, false, false]);

    toggle(1);
    await h.flush(6);
    expect(h.files["README.md"]?.raw).toBe("- [x] one\n- [x] two\n- [ ] three\n");
  });

  test("競合でサーバの内容を取り込んだあとも押せる", async () => {
    h = await bootTasks();
    const theirs = "- [ ] one\n- [x] two\n- [ ] three\n";
    h.files["README.md"] = { raw: theirs, html: renderTasks(theirs), sha: "sha-theirs" };
    toggle(0);
    await h.flush(6);
    h.click(h.el("conflict-take-server"));
    await h.flush(6);
    expect(checks()).toEqual([false, true, false]);

    toggle(0);
    await h.flush(6);
    expect(h.files["README.md"]?.raw).toBe("- [x] one\n- [x] two\n- [ ] three\n");
  });
});

describe("クリックした行だけを書き換える (Issue #190)", () => {
  const render = (raw: string) => renderMarkdown(raw, { taskKey: "KEY" });
  const boxes = () => h.qa<HTMLInputElement>('#preview input[type="checkbox"]');
  const posts = () => h.fetchCalls.filter((c) => c.url === "/api/file" && c.method === "POST");

  async function bootMarkdown(raw: string) {
    h = await boot({ files: { "README.md": { raw, html: await render(raw), sha: "sha-1" } } });
    h.renderHtml = render;
  }

  async function click(index: number) {
    boxes()[index]?.click();
    await h.flush(6);
  }

  for (const [label, raw, index, saved] of [
    ["引用の中", "> - [ ] q\n\n- [ ] a\n", 0, "> - [x] q\n\n- [ ] a\n"],
    ["引用の後ろ", "> - [ ] q\n\n- [ ] a\n", 1, "> - [ ] q\n\n- [x] a\n"],
    ["引用の入れ子", "> > - [ ] q\n\n- [ ] a\n", 0, "> > - [x] q\n\n- [ ] a\n"],
    ["入れ子の先頭", "- - [ ] n\n- [ ] a\n", 0, "- - [x] n\n- [ ] a\n"],
    [
      "字下げしたコードの後ろ",
      "文\n\n    - [ ] code\n\n- [ ] a\n",
      0,
      "文\n\n    - [ ] code\n\n- [x] a\n",
    ],
    ["直後に空白が無い行の後ろ", "- [ ]a\n- [ ] b\n", 0, "- [ ]a\n- [x] b\n"],
    [
      "HTML コメントの後ろ",
      "<!--\n- [ ] c\n-->\n\n- [ ] a\n",
      0,
      "<!--\n- [ ] c\n-->\n\n- [x] a\n",
    ],
    ["中身の無い項目の後ろ", "- [ ]\n- [ ] a\n", 0, "- [ ]\n- [x] a\n"],
    ["コードの囲みで始まる項目の後ろ", "- [ ] ```\n- [ ] a\n", 1, "- [ ] ```\n- [x] a\n"],
    ["コードブロックの後ろ", "```\n- [ ] c\n```\n- [ ] a\n", 0, "```\n- [ ] c\n```\n- [x] a\n"],
    ["番号付きと大文字の [X]", "1. [ ] a\n2. [X] b\n", 1, "1. [ ] a\n2. [ ] b\n"],
    ["CRLF", "> - [ ] q\r\n\r\n- [ ] a\r\n", 1, "> - [ ] q\r\n\r\n- [x] a\r\n"],
    [
      "YAML のメタデータの後ろ",
      "---\ntitle: x\n---\n\n> - [ ] q\n",
      0,
      "---\ntitle: x\n---\n\n> - [x] q\n",
    ],
    ["同じ文言の 2 つ目", "- [ ] a\n- [ ] a\n", 1, "- [ ] a\n- [x] a\n"],
  ] as const) {
    test(label, async () => {
      await bootMarkdown(raw);
      const before = boxes().map((box) => box.checked);
      await click(index);
      expect(h.files["README.md"]?.raw).toBe(saved);
      expect(boxes().map((box) => box.checked)).toEqual(
        before.map((checked, i) => (i === index ? !checked : checked)),
      );
    });
  }

  test("HTML で直接書いたチェックボックスは、行番号をまねて書いても押せない", async () => {
    await bootMarkdown(
      [
        '<input type="checkbox">',
        "",
        '<input type="checkbox" data-task-line="7">',
        "",
        '<input type="checkbox" data-task-key0="7" data-task-="7" data-task-undefined="7">',
        "",
        "- [ ] a",
        "",
      ].join("\n"),
    );
    expect(boxes().map((box) => box.disabled)).toEqual([true, true, true, false]);
    for (const index of [0, 1, 2]) await click(index);
    expect(posts()).toHaveLength(0);

    await click(3);
    expect(h.files["README.md"]?.raw).toContain("- [x] a");
    expect(boxes().map((box) => box.disabled)).toEqual([true, true, true, false]);
  });

  test("図の中のチェックボックスは、行番号をまねても、編集モードを出入りしても、保存につながらない", async () => {
    await bootMarkdown("- [ ] a\n\n```mermaid\ngraph TD\n```\n");
    const diagram = h.q("#preview pre.mermaid");
    diagram.innerHTML = '<input type="checkbox" data-task-line="1">';
    h.click(h.el("edit-btn"));
    await h.flush();
    h.click(h.el("edit-btn"));
    await h.flush();
    h.q<HTMLInputElement>("#preview pre.mermaid input").click();
    await h.flush(6);
    expect(posts()).toHaveLength(0);

    await click(0);
    expect(h.files["README.md"]?.raw).toStartWith("- [x] a");
    expect(diagram.isConnected).toBe(true);
  });

  test("編集モードを出入りしても、テーマを切り替えても、続けて押せる", async () => {
    await bootMarkdown('> - [ ] q\n\n<input type="checkbox">\n\n- [ ] a\n');
    await click(0);
    h.click(h.el("edit-btn"));
    await h.flush();
    expect(boxes().every((box) => box.disabled)).toBe(true);
    h.click(h.el("edit-btn"));
    await h.flush();
    expect(boxes().map((box) => box.disabled)).toEqual([false, true, false]);
    await click(2);
    h.click(themeBtn(h, "dark"));
    await h.flush(6);
    await click(0);
    expect(h.files["README.md"]?.raw).toBe('> - [ ] q\n\n<input type="checkbox">\n\n- [x] a\n');
  });
});

describe("並列表示の連動 (Issue #194)", () => {
  type Pane = "source" | "preview";
  const PANES: Pane[] = ["source", "preview"];
  const LINE_HEIGHT: Record<Pane, number> = { source: 20, preview: 33 };
  const PANE_HEIGHT = 300;
  const DIAGRAM_LINE = 20;

  const lines = (count: number) =>
    Array.from({ length: count }, (_, i) => (i % 7 === 0 ? `## 節 ${i / 7 + 1}` : `本文 ${i}`));
  const htmlOf = (raw: string) =>
    raw
      .split("\n")
      .map((line, i) =>
        line.startsWith("## ")
          ? `<h2 id="h-${i}" data-line="${i + 1}">${line.slice(3)}</h2>`
          : `<p>${line}</p>`,
      )
      .join("");
  const fileOf = (raw: string, sha = "s1"): FakeFile => ({ raw, html: htmlOf(raw), sha });
  const TAIL = Array.from({ length: 30 }, (_, i) => `末尾 ${i}`);
  const LAST_HEADING = 99;
  const RAW = [...lines(100), ...TAIL].join("\n");

  let diagramHeight = 0;
  let delivered: Record<Pane, number>;

  const pane = (name: Pane) => h.el(name);
  const other = (name: Pane): Pane => (name === "source" ? "preview" : "source");
  const positions = () => ({
    source: pane("source").scrollTop,
    preview: pane("preview").scrollTop,
  });
  const isShown = (name: Pane) => {
    const { mode } = h.el("content-body").dataset;
    if (name === "source" && h.el("content-body").classList.contains("is-editing")) return false;
    return mode === "split" || mode === (name === "source" ? "md" : "preview");
  };
  const lineTop = (name: Pane, line: number) =>
    (line - 1) * LINE_HEIGHT[name] +
    (name === "preview" && line > DIAGRAM_LINE ? diagramHeight : 0);

  function installLayout() {
    const scrolled: Record<Pane, number> = { source: 0, preview: 0 };
    const lineCount = () => (pane("source").textContent ?? "").split("\n").length;
    const heightOf = (name: Pane) => (isShown(name) ? lineTop(name, lineCount() + 1) : 0);
    const maxTop = (name: Pane) => Math.max(0, heightOf(name) - PANE_HEIGHT);
    const topOf = (name: Pane) => {
      if (!isShown(name)) scrolled[name] = 0;
      return Math.min(scrolled[name], maxTop(name));
    };
    for (const name of PANES) {
      Object.defineProperties(pane(name), {
        clientHeight: { get: () => (isShown(name) ? PANE_HEIGHT : 0), configurable: true },
        scrollHeight: { get: () => heightOf(name), configurable: true },
        scrollTop: {
          get: () => topOf(name),
          set: (value: number) => {
            scrolled[name] = Math.trunc(Math.min(Math.max(0, value), maxTop(name)));
          },
          configurable: true,
        },
      });
    }
    const headingTop = (el: HTMLElement) => lineTop("preview", Number(el.dataset.line));
    Object.defineProperty(h.window.HTMLElement.prototype, "offsetTop", {
      get(this: HTMLElement) {
        return this.dataset.line ? headingTop(this) : 0;
      },
      configurable: true,
    });
    h.window.Element.prototype.getBoundingClientRect = function (this: HTMLElement) {
      return { top: this.dataset.line ? headingTop(this) - topOf("preview") : 0 } as DOMRect;
    };
    h.window.Range.prototype.getBoundingClientRect = function (this: Range) {
      const before = (pane("source").textContent ?? "").slice(0, this.startOffset);
      return { top: lineTop("source", before.split("\n").length) - topOf("source") } as DOMRect;
    };
  }

  function send(name: Pane) {
    delivered[name] = pane(name).scrollTop;
    pane(name).dispatchEvent(new h.window.Event("scroll"));
  }

  async function deliver(isLate = true) {
    for (let round = 0; round < 20; round++) {
      const moved = PANES.filter((name) => pane(name).scrollTop !== delivered[name]);
      if (moved.length === 0) return h.flush(1);
      if (isLate) await h.flush(1);
      for (const name of moved) send(name);
    }
    throw new Error(`動きが止まりません: ${JSON.stringify(positions())}`);
  }

  async function scroll(name: Pane, top: number, isLate = true) {
    pane(name).scrollTop = top;
    send(name);
    await deliver(isLate);
  }

  async function bootSplit(storage: Record<string, string> = {}) {
    diagramHeight = 0;
    delivered = { source: 0, preview: 0 };
    h = await boot({
      files: { "README.md": fileOf(RAW), "docs/guide.md": fileOf(RAW) },
      storage: { [VIEW_KEY]: "split", ...storage },
    });
    h.renderHtml = htmlOf;
    installLayout();
    h.click(viewBtn(h, "preview"));
    h.click(viewBtn(h, "split"));
    await h.flush(4);
  }

  function expectFollowed(name: Pane, top: number) {
    const target = other(name);
    const line = (top - (name === "preview" && top > 700 ? diagramHeight : 0)) / LINE_HEIGHT[name];
    const offset = target === "preview" && line + 1 > DIAGRAM_LINE ? diagramHeight : 0;
    expect(pane(name).scrollTop).toBe(top);
    expect(Math.abs(pane(target).scrollTop - (line * LINE_HEIGHT[target] + offset))).toBeLessThan(
      2,
    );
  }

  for (const isLate of [false, true]) {
    const when = isLate ? "次の描画のあとに届いても" : "すぐに届いても";
    for (const name of PANES) {
      test(`${name} を動かすと反対側が付いてきて、その scroll が${when}止まる`, async () => {
        await bootSplit();
        for (const top of [401, 403, 1207, 555]) {
          await scroll(name, top, isLate);
          expectFollowed(name, top);
        }
      });

      test(`${name} を上端・下端・最後の見出しより下へ動かしても、${when}止まる`, async () => {
        await bootSplit();
        const bottom = pane(name).scrollHeight - PANE_HEIGHT;
        const last = lineTop(name, LAST_HEADING);
        expect(bottom).toBeGreaterThan(last + 40);
        for (const top of [bottom, 0, last - 1, last + 30, bottom - 5, bottom]) {
          await scroll(name, top, isLate);
          expect(pane(name).scrollTop).toBe(top);
          const target = other(name);
          const line = Math.min(top, last) / LINE_HEIGHT[name];
          expect(Math.abs(pane(target).scrollTop - line * LINE_HEIGHT[target])).toBeLessThan(2);
        }
      });
    }
  }

  test("合わせた側をすぐに動かしても、連動する", async () => {
    await bootSplit();
    pane("source").scrollTop = 400;
    send("source");
    pane("preview").scrollTop = 1500;
    send("preview");
    await deliver();
    expectFollowed("preview", 1500);
  });

  test("合わせた側を 1px ずつ動かしても、1 回目から連動する", async () => {
    await bootSplit();
    await scroll("source", 400);
    const { preview } = positions();
    for (let moved = 1; moved <= 30; moved++) {
      await scroll("preview", preview + moved);
      expectFollowed("preview", preview + moved);
    }
  });

  for (const name of PANES) {
    const redraws: Record<string, () => Promise<void>> = {
      ファイルを切り替えた: async () => {
        h.click(h.q('#tree .tree-item[title="docs/guide.md"]'));
        await h.flush(6);
      },
      外で保存された: async () => {
        h.files["README.md"] = fileOf(`足した\n\n${RAW}`, "s2");
        h.ws.emit({ type: "changed", path: "README.md" });
        await h.flush(6);
      },
      テーマを切り替えた: async () => {
        h.click(themeBtn(h, "dark"));
        await h.flush(6);
      },
      表示を切り替えた: async () => {
        h.click(viewBtn(h, name === "source" ? "preview" : "md"));
        await h.flush(4);
        h.click(viewBtn(h, "split"));
        await h.flush(4);
      },
      編集を始めて終えた: async () => {
        h.click(h.el("edit-btn"));
        await h.flush(4);
        h.click(h.el("edit-btn"));
        await h.flush(6);
      },
    };
    for (const [what, redraw] of Object.entries(redraws)) {
      test(`${what}あとも、合わせた側だった ${name} の最初のスクロールから連動する`, async () => {
        await bootSplit();
        await scroll(other(name), 800);
        const before = pane(name).scrollTop;
        await redraw();
        await deliver();
        h.el(name).dispatchEvent(new h.window.Event("wheel"));
        const top = pane(name).scrollTop === before ? before + 300 : before;
        await scroll(name, top);
        expect(pane(name).scrollTop).toBe(top);
        const line = top / LINE_HEIGHT[name];
        const expected = line * LINE_HEIGHT[other(name)];
        expect(Math.abs(pane(other(name)).scrollTop - expected)).toBeLessThan(2);
      });
    }
  }

  test("合わせてから scroll が届くまでに、図で高さと位置が変わっても、動かした側は動かない", async () => {
    await bootSplit();
    pane("source").scrollTop = 800;
    send("source");
    diagramHeight = 500;
    pane("preview").scrollTop += 500;
    await deliver();
    expect(positions().source).toBe(800);
  });

  test("最後の見出しより下では、合わせた側を 1px 戻しただけでも連動する", async () => {
    await bootSplit();
    const last = lineTop("preview", LAST_HEADING);
    await scroll("source", pane("source").scrollHeight - PANE_HEIGHT);
    expect(positions().preview).toBe(last);
    await scroll("preview", last - 1);
    expectFollowed("preview", last - 1);
  });

  const input = (type: string, target: EventTarget) =>
    target.dispatchEvent(new h.window.Event(type, { bubbles: true }));

  for (const name of PANES) {
    test(`${name} を動かしてから合わせた側の scroll が届くまでに操作しても、位置はずれない`, async () => {
      await bootSplit();
      for (const top of [401, 403, 407]) {
        pane(name).scrollTop = top;
        send(name);
        input("wheel", pane(other(name)));
        await deliver();
        expect(pane(name).scrollTop).toBe(top);
      }
    });
  }

  for (const type of ["wheel", "pointerdown", "keydown"]) {
    test(`図で合わせた側が動いたとき、動かした側を続けて操作（${type}）しても、引き戻さない`, async () => {
      await bootSplit();
      await scroll("source", 800);
      diagramHeight = 500;
      pane("preview").scrollTop += 500;
      input(type, pane("source"));
      await deliver();
      expect(positions().source).toBe(800);
    });
  }

  const INPUTS: Record<string, () => void> = {
    ホイール: () => input("wheel", h.q("#preview h2")),
    "押す・触れる": () => input("pointerdown", h.q("#preview h2")),
    中を選んでからのキー: () => input("keydown", h.q("#preview h2")),
    前に押してからのキー: () => input("keydown", h.window.document.body),
  };
  for (const [what, act] of Object.entries(INPUTS)) {
    for (const isBefore of [true, false]) {
      const when = isBefore ? "操作してから高さが変わっても" : "高さが変わってから操作しても";
      test(`合わせた側を${what}で動かすとき、${when}、1 回目から連動する`, async () => {
        await bootSplit();
        input("pointerdown", pane("preview"));
        await scroll("source", 800);
        const { preview } = positions();
        if (isBefore) act();
        diagramHeight = 500;
        if (!isBefore) act();
        await scroll("preview", preview + 700);
        expect(positions().source).toBeGreaterThan(1000);
      });
    }
  }

  const OTHER_INPUTS: Record<string, () => void> = {
    動かした側を押したあとのキー: () => {
      input("pointerdown", pane("source"));
      input("keydown", h.window.document.body);
    },
    欄の外を押したあとのキー: () => {
      input("pointerdown", h.el("toc-btn"));
      input("keydown", h.window.document.body);
    },
    欄の外でのホイール: () => input("wheel", h.el("toc-btn")),
    もう一度動かした側を動かす操作: () => {
      input("pointerdown", pane("preview"));
      pane("source").scrollTop = 800;
      send("source");
    },
  };
  for (const [what, act] of Object.entries(OTHER_INPUTS)) {
    test(`${what}は、合わせた側の操作とみなさない`, async () => {
      await bootSplit();
      input("pointerdown", pane("preview"));
      await scroll("source", 700);
      act();
      const { source } = positions();
      diagramHeight = 500;
      pane("preview").scrollTop += 500;
      await deliver();
      expect(positions().source).toBe(source);
    });
  }

  test("合わせた側の高さと位置が変わったあとは、操作の知らせが無くても 2 回目から連動する", async () => {
    await bootSplit();
    await scroll("source", 800);
    diagramHeight = 500;
    await scroll("preview", positions().preview + 500);
    expect(positions().source).toBe(800);
    await scroll("preview", positions().preview + 700);
    expect(positions().source).toBeGreaterThan(900);
  });

  async function openWhileDrawing(body = RAW) {
    let finish = () => {};
    mermaidStub.untilRunFinishes = new Promise((resolve) => {
      finish = () => {
        mermaidStub.untilRunFinishes = null;
        resolve();
      };
    });
    h.files["docs/guide.md"] = {
      raw: `${body}\n図`,
      html: `${htmlOf(body)}<pre class="mermaid">graph TD</pre>`,
      sha: "s2",
    };
    h.click(h.q('#tree .tree-item[title="docs/guide.md"]'));
    await h.flush(6);
    await deliver();
    return () => finish();
  }

  test("図を描いている間に動かしても、描き終わったあとの 1 回目から連動する", async () => {
    await bootSplit();
    const finish = await openWhileDrawing();
    await scroll("source", 800);
    diagramHeight = 500;
    finish();
    await h.flush(4);
    await scroll("preview", 2320);
    expectFollowed("preview", 2320);
  });

  test("動かしてから scroll が届くまでに図を描き終わっても、連動する", async () => {
    await bootSplit();
    const finish = await openWhileDrawing();
    await scroll("source", 800);
    pane("preview").scrollTop = 1920;
    finish();
    await h.flush(4);
    await deliver();
    expectFollowed("preview", 1920);
  });

  test("先頭にいたまま長さの違うファイルを開き、図の描画中に見出しへ移っても、連動する", async () => {
    await bootSplit();
    await scroll("source", 800);
    await scroll("source", 0);
    const finish = await openWhileDrawing(`${RAW}\n${RAW}`);
    await scroll("preview", 1500);
    expectFollowed("preview", 1500);
    finish();
  });

  const HEIGHT_CHANGES: Record<string, () => void> = {
    画像の読み込み: () => {
      h.q("#preview h2").dispatchEvent(new h.window.Event("load"));
    },
    画像の読み込みの失敗: () => {
      h.q("#preview h2").dispatchEvent(new h.window.Event("error"));
    },
    欄の大きさの変化: () => h.emitResize(pane("preview")),
  };
  for (const [what, change] of Object.entries(HEIGHT_CHANGES)) {
    test(`${what}で高さだけが変わったあと、1 回で終わる移動（ページ内検索など）でも連動する`, async () => {
      await bootSplit();
      await scroll("source", 800);
      for (const top of [2310, 2900]) {
        diagramHeight += 300;
        change();
        await h.flush(1);
        await scroll("preview", top);
        expectFollowed("preview", top);
      }
    });

    test(`${what}と一緒に動かした側の位置が補正されても、合わせた側は動かない`, async () => {
      await bootSplit();
      await scroll("preview", 1920);
      const { source } = positions();
      diagramHeight = 500;
      pane("preview").scrollTop += 500;
      change();
      send("preview");
      await deliver();
      expect(Math.abs(positions().source - source)).toBeLessThan(2);
    });

    test(`${what}と一緒に合わせた側が動いても、動かした側は動かない`, async () => {
      await bootSplit();
      await scroll("source", 800);
      diagramHeight = 500;
      pane("preview").scrollTop += 500;
      change();
      await deliver();
      expect(positions().source).toBe(800);
    });
  }

  for (const type of ["wheel", "pointerdown", "keydown"]) {
    test(`図で合わせた側が動いた直後に、その欄で操作（${type}）しただけなら、動かした側は動かない`, async () => {
      await bootSplit();
      await scroll("source", 800);
      diagramHeight = 500;
      pane("preview").scrollTop += 500;
      input(type, pane("preview"));
      await deliver();
      expect(positions().source).toBe(800);
      await scroll("preview", 2400);
      expect(positions().source).toBeGreaterThan(900);
    });
  }

  test("知らせの無いまま高さが変わったあと、目次から 1 回で移動しても連動する", async () => {
    await bootSplit({ [TOC_VISIBLE_KEY]: "true" });
    await scroll("source", 800);
    diagramHeight = 500;
    h.click(h.q("#toc-list .toc-entry"));
    await scroll("preview", 2310);
    expect(positions().source).toBeGreaterThan(1000);
  });

  test("画像で高さが変わって位置を合わせ直したあとも、1 回目から連動する", async () => {
    await bootSplit();
    const { prototype } = h.window.HTMLImageElement;
    Object.defineProperty(prototype, "complete", { get: () => false, configurable: true });
    await scroll("source", 800);
    const before = positions().preview;
    const raw = `${RAW}\n![図](a.png)`;
    const html = `${htmlOf(RAW)}<p><img src="/api/asset?path=a.png" alt="図"></p>`;
    h.files["README.md"] = { raw, html, sha: "s2" };
    h.ws.emit({ type: "changed", path: "README.md" });
    await h.flush(6);
    diagramHeight = 500;
    h.emitResize(h.q("#preview > p"));
    await deliver();
    expect(positions()).toEqual({ source: 800, preview: before + 500 });
    await scroll("preview", before + 800);
    expect(pane("preview").scrollTop).toBe(before + 800);
    expect(positions().source).toBeGreaterThan(1000);
  });

  test("連動しない設定のときは、合わせない", async () => {
    await bootSplit({ "yomi:scrollSync:v1": "false" });
    await scroll("source", 800);
    expect(positions()).toEqual({ source: 800, preview: 0 });
  });
});
