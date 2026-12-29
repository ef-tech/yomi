/**
 * 特性テスト: ドキュメント遷移 / 履歴 責務 (Issue #77)
 *
 * navigateTo を起点とする「ファイルを開く」経路と、URL・history・プレビュー内リンクの
 * 振る舞いを固定する。判定は URL / history.state / fetch 呼び出し / DOM のみで行う。
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  type AppHarness,
  type BootOptions,
  bootApp,
  defaultFiles,
  defaultTree,
  type FakeFile,
  resetAppEnvironment,
  type TreeNode,
} from "./helpers/app-harness.ts";

/**
 * **`README.md` を開いた状態で起動する** (Issue #145 / #150)。
 *
 * リンク遷移・パスのコピーなどは「開いているファイル」を起点にするが、**どのファイルが
 * 開くかは主題ではない**。`defaultTree()` はルート直下に `README.md` を持つので
 * `bootApp()` の既定もこれになるが（#150）、**主題でないことを既定に委ねない**ため
 * `?path=` で明示する。
 *
 * **「初期ファイル選択」の describe だけは `bootApp()` を直接使う** —— あちらは
 * 「何が最初に開くか」そのものが主題なので、明示してしまうと検証にならない。
 */
const boot = (options: BootOptions = {}) =>
  bootApp({ url: "http://localhost:3944/?path=README.md", ...options });

let h: AppHarness;

afterEach(resetAppEnvironment);

/** プレビューに任意の <a> を差し込む。DOMPurify が落とすスキームも検証したいので DOM 直挿し */
function putLink(harness: AppHarness, attrs: Record<string, string>, text = "link"): HTMLElement {
  const a = harness.document.createElement("a");
  for (const [k, v] of Object.entries(attrs)) a.setAttribute(k, v);
  a.textContent = text;
  harness.el("preview").appendChild(a);
  return a;
}

const linkFile = (html: string): FakeFile => ({ raw: "# x\n", html, sha: "sha-x" });

/**
 * ルート直下のファイルだけを差し替えたツリーを作る（`docs/` はそのまま残す）。
 *
 * `defaultTree()` はルート直下に `README.md` を持つので、**README が無い場合**や
 * 別綴りの README を試すには置き換えが要る。ディレクトリを残すのは、
 * 「README を優先しなければ `docs/deep/note.md` が開く」という対比を保つため。
 */
function treeWithRootFiles(...names: string[]): TreeNode {
  const tree = defaultTree();
  tree.children = [
    ...(tree.children ?? []).filter((c) => c.type === "dir"),
    ...names.map((name): TreeNode => ({ type: "file", name, path: name })),
  ];
  return tree;
}

/**
 * 既定 fixture に、`treeWithRootFiles` で足したファイルの中身を重ねる。
 *
 * `files` を渡すと**既定を丸ごと置き換える**ので、`docs/deep/note.md`（README が無い
 * ときの期待値）まで消える。必ず `defaultFiles()` に足す形で作る。
 */
function filesWith(...names: string[]): Record<string, FakeFile> {
  return {
    ...defaultFiles(),
    ...Object.fromEntries(
      names.map((name) => [
        name,
        { raw: `# ${name}\n`, html: `<h1>${name}</h1>`, sha: `sha-${name}` },
      ]),
    ),
  };
}

describe("起動時の初期ファイル選択", () => {
  // **ルート直下の README を優先する** (Issue #150)。`sortTree` はディレクトリを先に置くので、
  // README を優先しないと「ツリー最初のファイル」は**必ずいちばん深いディレクトリの中**
  // （`defaultTree()` では `docs/deep/note.md`）になる
  test("?path= が無ければルート直下の README を replaceState で開く", async () => {
    h = await bootApp();

    expect(h.el("current-path").textContent).toBe("README.md");
    expect(h.historyCalls).toHaveLength(1);
    expect(h.historyCalls[0]?.mode).toBe("replace");
    expect(h.window.location.search).toBe("?path=README.md");
    expect(h.window.history.state).toEqual({
      path: "README.md",
      hash: null,
      navIndex: 0,
    });
  });

  // DoD 4: README はルート直下なので `expandAncestors` が 1 つも開かない。
  // 以前は `docs` と `docs/deep` が開いた状態から始まっていた
  test("README で始まればディレクトリが 1 つも自動展開されない", async () => {
    h = await bootApp();

    expect(h.treeItem("docs").classList.contains("is-open")).toBe(false);
    expect(h.treeItem("docs/deep").classList.contains("is-open")).toBe(false);
    // `""` はルートを表す sentinel で、`openDirs` には常に入っている
    // (`app-context.js` の初期値 / `tree-toolbar.js` の規約)。実ディレクトリは 0 件
    expect(JSON.parse(h.storageValue("yomi:openDirs:v1") ?? "null")).toEqual([""]);
  });

  test("ルート直下に README が無ければツリー最初のファイルを開く", async () => {
    h = await bootApp({
      tree: treeWithRootFiles("intro.md"),
      files: filesWith("intro.md"),
    });

    expect(h.el("current-path").textContent).toBe("docs/deep/note.md");
    // 従来どおり祖先が開く（README がある場合との対比）
    expect(h.treeItem("docs").classList.contains("is-open")).toBe(true);
  });

  // 大文字小文字と `.md` / `.markdown` / `.mdx` を等しく扱う。ツリーに載るのは
  // `isMarkdownExtension` を通ったファイルだけなので、ここだけ `.md` に絞る理由が無い
  test.each([
    "readme.md",
    "README.MD",
    "ReadMe.markdown",
    "readme.mdx",
  ])("README の綴りは大文字小文字と拡張子を問わない (%s)", async (name) => {
    h = await bootApp({
      tree: treeWithRootFiles(name),
      files: filesWith(name),
    });

    expect(h.el("current-path").textContent).toBe(name);
  });

  test("readme を含むだけの名前は README とみなさない", async () => {
    h = await bootApp({
      tree: treeWithRootFiles("readme-old.md", "my-readme.md"),
      files: filesWith("readme-old.md", "my-readme.md"),
    });

    expect(h.el("current-path").textContent).toBe("docs/deep/note.md");
  });

  // ルート以外まで拾うと「どの README が開くのか」が説明できなくなる
  test("ルート直下でない README は優先しない", async () => {
    const tree = treeWithRootFiles("intro.md");
    const docs = tree.children?.find((c) => c.name === "docs");
    docs?.children?.push({ type: "file", name: "README.md", path: "docs/README.md" });

    h = await bootApp({
      tree,
      files: filesWith("intro.md", "docs/README.md"),
    });

    expect(h.el("current-path").textContent).toBe("docs/deep/note.md");
  });

  test("?path= があれば README より優先される", async () => {
    h = await bootApp({ url: "http://localhost:3944/?path=docs/guide.md" });

    expect(h.el("current-path").textContent).toBe("docs/guide.md");
    expect(h.el("preview").innerHTML).toContain("Guide");
  });

  test("?path= がツリーに無ければ README にフォールバックする", async () => {
    h = await bootApp({ url: "http://localhost:3944/?path=gone.md" });
    expect(h.el("current-path").textContent).toBe("README.md");
  });

  test("URL の #見出し を復元してスクロールする", async () => {
    h = await bootApp({ url: "http://localhost:3944/?path=docs/guide.md#section" });
    await h.flush();

    expect(h.scrollIntoViewCalls.map((c) => c.id)).toContain("section");
    expect(h.window.history.state).toMatchObject({ path: "docs/guide.md", hash: "section" });
  });

  test("ファイルが 1 つも無ければプレースホルダを出し、/api/file を叩かない", async () => {
    h = await bootApp({
      tree: { type: "dir", name: "", path: "", children: [] },
      files: {},
    });

    expect(h.q("#preview .placeholder")).toBeTruthy();
    expect(h.fetchCalls.filter((c) => c.url.startsWith("/api/file"))).toHaveLength(0);
    expect(h.historyCalls).toHaveLength(0);
  });
});

describe("ツリーからの遷移", () => {
  test("クリックは pushState で履歴を積み、navIndex が増える", async () => {
    h = await boot();
    h.click(h.treeItem("docs/guide.md"));
    await h.flush();

    const last = h.historyCalls.at(-1);
    expect(last?.mode).toBe("push");
    expect(last?.url).toBe("?path=docs%2Fguide.md");
    expect(h.window.history.state).toEqual({ path: "docs/guide.md", hash: null, navIndex: 1 });
  });

  test("読み込みに失敗したら URL も history も動かさず status だけエラーにする", async () => {
    h = await boot();
    const before = h.window.location.search;
    const calls = h.historyCalls.length;

    h.intercept = (url) =>
      url.includes("path=docs%2Fguide.md") ? { status: 500, body: { error: "boom" } } : undefined;
    h.click(h.treeItem("docs/guide.md"));
    await h.flush();

    expect(h.window.location.search).toBe(before);
    expect(h.historyCalls).toHaveLength(calls);
    expect(h.el("current-path").textContent).toBe("README.md");
    expect(h.el("status").classList.contains("is-error")).toBe(true);
  });
});

describe("別のファイルを読み込む間に、編集欄に打ったとき (Issue #199)", () => {
  const CONFIRM = "未保存の変更があります。破棄して続行しますか?";
  let respond: () => Promise<void>;
  let original: string;

  const editor = () => h.el<HTMLTextAreaElement>("editor");
  const isEditing = () => !editor().hidden;
  const shownPath = () => h.el("current-path").textContent;
  const saved = () => h.files["README.md"]?.raw;

  function type(value: string) {
    editor().value = value;
    editor().dispatchEvent(new h.window.Event("input", { bubbles: true }));
  }

  async function toggleEdit() {
    h.click(h.el("edit-btn"));
    await h.flush();
  }

  async function save() {
    h.keydown(h.document, { key: "s", code: "KeyS", ctrlKey: true });
    await h.flush();
  }

  async function openFromTree() {
    h.click(h.treeItem("docs/guide.md"));
    await h.flush();
  }

  async function openFromQuickOpen() {
    h.keydown(h.document, { key: "p", code: "KeyP", ctrlKey: true });
    await h.flush();
    const input = h.el<HTMLInputElement>("quick-open-input");
    input.value = "guide";
    input.dispatchEvent(new h.window.Event("input", { bubbles: true }));
    h.click(h.q(".quick-open-item"));
    await h.flush();
  }

  async function openFromLink() {
    h.click(putLink(h, { href: "docs/guide.md" }));
    await h.flush();
  }

  async function openFromNewFile() {
    h.click(h.el("tree-new-file"));
    await h.flush();
    const input = h.q<HTMLInputElement>(".tree-new-input");
    input.value = "memo";
    h.tree = treeWithRootFiles("README.md", "memo.md");
    h.keydown(input, { key: "Enter" });
    await h.flush(8);
  }

  beforeEach(async () => {
    h = await boot();
    original = saved() ?? "";
    respond = h.holdResponses((url, method) => url.startsWith("/api/file?") && method === "GET");
    await toggleEdit();
  });

  describe.each([
    ["ツリー", openFromTree, "docs/guide.md"],
    ["クイックオープン", openFromQuickOpen, "docs/guide.md"],
    ["文書内のリンク", openFromLink, "docs/guide.md"],
    ["新規作成", openFromNewFile, "memo.md"],
  ])("%s", (_name, open, path) => {
    test("キャンセルすると、打った文字も URL と履歴もそのままで、続けて保存できる", async () => {
      await open();
      type("XYZ");
      editor().setSelectionRange(1, 2);
      const url = h.window.location.href;
      const historyCount = h.historyCalls.length;
      h.confirmResult = false;
      await respond();

      expect(h.confirmMessages).toEqual([CONFIRM]);
      expect(isEditing()).toBe(true);
      expect(editor().value).toBe("XYZ");
      expect([editor().selectionStart, editor().selectionEnd]).toEqual([1, 2]);
      expect(shownPath()).toBe("README.md");
      expect(h.window.location.href).toBe(url);
      expect(h.historyCalls).toHaveLength(historyCount);

      await save();
      expect(saved()).toBe("XYZ");
    });

    test("OK すると、押したファイルを表示し、元のファイルは変えない", async () => {
      await open();
      type("XYZ");
      await respond();

      expect(h.confirmMessages).toEqual([CONFIRM]);
      expect(shownPath()).toBe(path);
      expect(h.historyCalls.at(-1)?.mode).toBe("push");
      expect(saved()).toBe(original);
    });
  });

  test("新規作成でキャンセルしても、ファイルは残り、開いていないことを知らせる", async () => {
    await openFromNewFile();
    type("XYZ");
    h.confirmResult = false;
    await respond();

    expect(h.files["memo.md"]).toBeDefined();
    expect(h.el("status").textContent).toBe("memo.md を作成しました (編集中のため未オープン)");
  });

  test("押したときに了承し、その後に打たなければ、2 回目は確認しない", async () => {
    type("A");
    await openFromTree();
    expect(h.confirmMessages).toEqual([CONFIRM]);
    await respond();

    expect(h.confirmMessages).toHaveLength(1);
    expect(shownPath()).toBe("docs/guide.md");
  });

  test("押したときに了承しても、さらに打てばもう一度確認する", async () => {
    type("A");
    await openFromTree();
    type("AB");
    h.confirmResult = false;
    await respond();

    expect(h.confirmMessages).toEqual([CONFIRM, CONFIRM]);
    expect(shownPath()).toBe("README.md");
    expect(editor().value).toBe("AB");
  });

  test.each([
    ["打って元の内容へ戻した", async () => type(original)],
    ["保存が終わった", save],
    ["保存して閉じた", toggleEdit],
  ])("待つ間に%sときは、確認せずに移る", async (_name, act) => {
    await openFromTree();
    type("XYZ");
    await act();
    await respond();

    expect(h.confirmMessages).toEqual([]);
    expect(shownPath()).toBe("docs/guide.md");
  });

  test("待つ間に破棄したときは、破棄の確認だけで移る", async () => {
    await openFromTree();
    type("XYZ");
    h.click(h.el("discard-btn"));
    expect(h.confirmMessages).toHaveLength(1);
    await respond();

    expect(h.confirmMessages).toHaveLength(1);
    expect(shownPath()).toBe("docs/guide.md");
    expect(saved()).toBe(original);
  });

  test("待つ間に別の内容を保存してから元の内容へ戻したときは、保存した内容と違うので確認する", async () => {
    await openFromTree();
    type("XYZ");
    await save();
    type(original);
    h.confirmResult = false;
    await respond();

    expect(h.confirmMessages).toEqual([CONFIRM]);
    expect(isEditing()).toBe(true);
    expect(editor().value).toBe(original);
    expect(saved()).toBe("XYZ");
  });

  test("待つ間に編集を始めて、前に破棄したのと同じ文字を打っても確認する", async () => {
    type("XYZ");
    h.click(h.el("discard-btn"));
    await openFromTree();
    await toggleEdit();
    type("XYZ");
    h.confirmResult = false;
    const count = h.confirmMessages.length;
    await respond();

    expect(h.confirmMessages.slice(count)).toEqual([CONFIRM]);
    expect(isEditing()).toBe(true);
    expect(editor().value).toBe("XYZ");
  });

  test("読み込みに失敗したときは、確認せずに編集を続けられる", async () => {
    delete h.files["docs/guide.md"];
    await openFromTree();
    type("XYZ");
    await respond();

    expect(h.confirmMessages).toEqual([]);
    expect(isEditing()).toBe(true);
    expect(editor().value).toBe("XYZ");
    expect(shownPath()).toBe("README.md");
    expect(h.el("status").classList.contains("is-error")).toBe(true);
  });
});

describe("戻る / 進む (popstate)", () => {
  test("popstate の state から復元し、履歴は増やさない", async () => {
    h = await boot();
    h.click(h.treeItem("docs/guide.md"));
    await h.flush();
    const calls = h.historyCalls.length;

    const ev = new h.window.PopStateEvent("popstate", {
      state: { path: "README.md", hash: null, navIndex: 0 },
    });
    h.window.dispatchEvent(ev);
    await h.flush();

    expect(h.el("current-path").textContent).toBe("README.md");
    expect(h.historyCalls).toHaveLength(calls);
    expect(h.treeItem("README.md").classList.contains("is-selected")).toBe(true);
  });

  test("popstate の state に hash があればその見出しへスクロールする", async () => {
    h = await boot();
    h.scrollIntoViewCalls.length = 0;

    const ev = new h.window.PopStateEvent("popstate", {
      state: { path: "docs/guide.md", hash: "section", navIndex: 1 },
    });
    h.window.dispatchEvent(ev);
    await h.flush();

    expect(h.scrollIntoViewCalls.map((c) => c.id)).toContain("section");
  });

  test("popstate 先の読み込みに失敗したら status をエラーにする", async () => {
    h = await boot();
    h.intercept = () => ({ status: 404, body: { error: "gone", code: "not_found" } });

    const ev = new h.window.PopStateEvent("popstate", {
      state: { path: "docs/guide.md", hash: null, navIndex: 1 },
    });
    h.window.dispatchEvent(ev);
    await h.flush();

    expect(h.el("status").classList.contains("is-error")).toBe(true);
    expect(h.el("current-path").textContent).toBe("README.md");
  });
});

describe("プレビュー内リンク", () => {
  test("内部 md リンクは yomi 内で遷移する", async () => {
    h = await boot({
      files: {
        "README.md": linkFile('<a href="docs/guide.md">g</a>'),
        "docs/guide.md": { raw: "# Guide\n", html: "<h1>Guide</h1>", sha: "sha-g" },
      },
    });

    h.click(h.q("#preview a"));
    await h.flush();

    expect(h.el("current-path").textContent).toBe("docs/guide.md");
    expect(h.historyCalls.at(-1)?.mode).toBe("push");
  });

  test("拡張子なしのリンクは .md / .markdown / .mdx で補完する", async () => {
    h = await boot({
      files: {
        "README.md": linkFile('<a href="docs/guide">g</a>'),
        "docs/guide.md": { raw: "# Guide\n", html: "<h1>Guide</h1>", sha: "sha-g" },
      },
    });

    h.click(h.q("#preview a"));
    await h.flush();
    expect(h.el("current-path").textContent).toBe("docs/guide.md");
  });

  test("`other.md#見出し` は hash を URL と scroll に引き継ぐ", async () => {
    h = await boot({
      files: {
        "README.md": linkFile('<a href="docs/guide.md#section">g</a>'),
        "docs/guide.md": {
          raw: "# Guide\n\n## Section\n",
          html: '<h1 id="guide">Guide</h1><h2 id="section">Section</h2>',
          sha: "sha-g",
        },
      },
    });
    h.scrollIntoViewCalls.length = 0;

    h.click(h.q("#preview a"));
    await h.flush();

    expect(h.historyCalls.at(-1)?.url).toBe("?path=docs%2Fguide.md#section");
    expect(h.scrollIntoViewCalls.map((c) => c.id)).toContain("section");
  });

  test("ツリーに無いファイルへのリンクはエラー表示だけで遷移しない", async () => {
    h = await boot({
      files: { "README.md": linkFile('<a href="missing.md">x</a>') },
    });

    h.click(h.q("#preview a"));
    await h.flush();

    expect(h.el("current-path").textContent).toBe("README.md");
    expect(h.el("status").classList.contains("is-error")).toBe(true);
    expect(h.fetchCalls.some((c) => c.url.includes("missing.md"))).toBe(false);
  });

  test("外部 URL は警告バナーを出し、開くまで window.open しない", async () => {
    h = await boot();
    putLink(h, { href: "https://example.com/x" });

    h.click(h.q("#preview a"));
    await h.flush();

    expect(h.el("external-link-banner").hidden).toBe(false);
    expect(h.el("external-link-url").textContent).toBe("https://example.com/x");
    expect(h.openedUrls).toHaveLength(0);

    h.click(h.el("external-link-open"));
    expect(h.openedUrls).toEqual(["https://example.com/x"]);
    expect(h.el("external-link-banner").hidden).toBe(true);
  });

  test("外部 URL バナーはキャンセルと Esc で閉じ、開かない", async () => {
    h = await boot();
    putLink(h, { href: "https://example.com/y" });

    h.click(h.q("#preview a"));
    h.click(h.el("external-link-cancel"));
    expect(h.el("external-link-banner").hidden).toBe(true);

    h.click(h.q("#preview a"));
    expect(h.el("external-link-banner").hidden).toBe(false);
    h.keydown(h.document, { key: "Escape" });
    expect(h.el("external-link-banner").hidden).toBe(true);
    expect(h.openedUrls).toHaveLength(0);
  });

  test("危険スキームはブロックし、遷移もバナーも出さない", async () => {
    h = await boot();
    // 通常は DOMPurify が落とすので DOM に直挿しして click ハンドラの分岐を突く
    for (const href of ["javascript:alert(1)", "file:///etc/passwd", "vbscript:msgbox"]) {
      h.el("preview").innerHTML = "";
      putLink(h, { href });
      h.click(h.q("#preview a"));
      await h.flush();

      expect(h.el("external-link-banner").hidden).toBe(true);
      expect(h.openedUrls).toHaveLength(0);
      expect(h.el("status").classList.contains("is-error")).toBe(true);
      expect(h.el("current-path").textContent).toBe("README.md");
    }
  });

  test('target="_blank" のリンクはブラウザ既定に任せる (preventDefault しない)', async () => {
    h = await boot();
    const a = putLink(h, { href: "/api/asset?path=sales.csv", target: "_blank" });

    const ev = new h.window.MouseEvent("click", { bubbles: true, cancelable: true });
    a.dispatchEvent(ev);
    await h.flush();

    expect(ev.defaultPrevented).toBe(false);
    expect(h.el("external-link-banner").hidden).toBe(true);
    expect(h.el("current-path").textContent).toBe("README.md");
  });

  test("ページ内アンカーはブラウザ既定に任せる", async () => {
    h = await boot();
    const a = putLink(h, { href: "#section" });

    const ev = new h.window.MouseEvent("click", { bubbles: true, cancelable: true });
    a.dispatchEvent(ev);
    await h.flush();

    expect(ev.defaultPrevented).toBe(false);
    expect(h.historyCalls).toHaveLength(1); // 起動時の replace だけ
  });
});

describe("パスのコピー", () => {
  test("パス表示をクリックすると現在パスをクリップボードへ入れる", async () => {
    h = await boot();
    h.click(h.el("current-path"));
    await h.flush();

    expect(h.clipboard).toEqual(["README.md"]);
    expect(h.el("current-path").classList.contains("is-copied")).toBe(true);
    expect(h.el("status").classList.contains("is-ok")).toBe(true);
  });
});

describe("編集中の「戻る」「進む」 (Issue #204)", () => {
  const CONFIRM = "未保存の変更があります。破棄して続行しますか?";
  type Entry = { state: unknown; url: string };
  let entries: Entry[];
  let at: number;
  let asked: { from: number; delta: number }[];

  const editor = () => h.el<HTMLTextAreaElement>("editor");
  const isEditing = () => !editor().hidden;
  const shownPath = () => h.el("current-path").textContent;
  const confirms = () => h.confirmMessages.length;
  const raw = (path: string) => h.files[path]?.raw;

  function type(value: string) {
    editor().value = value;
    editor().dispatchEvent(new h.window.Event("input", { bubbles: true }));
  }

  async function edit(value?: string) {
    h.click(h.el("edit-btn"));
    await h.flush();
    if (value !== undefined) type(value);
  }

  async function finishEditing() {
    h.confirmResult = true;
    h.click(h.el("discard-btn"));
    await h.flush();
  }

  async function open(...paths: string[]) {
    for (const path of paths) {
      h.click(h.treeItem(path));
      await h.flush();
    }
    expect(asked).toEqual([]);
  }

  function moveTo(next: number) {
    const entry = entries[next];
    if (!entry) return;
    at = next;
    h.window.History.prototype.replaceState.call(h.window.history, entry.state, "", entry.url);
    h.window.dispatchEvent(new h.window.PopStateEvent("popstate", { state: entry.state }));
  }

  const press = (delta: number) => moveTo(at + delta);

  function deliverAsked({ isAbsolute = false } = {}) {
    for (let round = 0; asked.length > 0; round++) {
      if (round > 9) throw new Error("戻す動きが止まりません");
      const [{ from, delta }] = asked.splice(0, 1) as [(typeof asked)[number]];
      moveTo(isAbsolute ? from + delta : at + delta);
    }
  }

  const waitToMove = () => Bun.sleep(130);

  async function settle() {
    if (!h.confirmResult) await waitToMove();
    deliverAsked();
    await h.flush(6);
  }

  function watchHistory() {
    const { history, location } = h.window;
    entries = [{ state: history.state, url: location.href }];
    at = 0;
    asked = [];
    const pushState = history.pushState.bind(history);
    const replaceState = history.replaceState.bind(history);
    history.pushState = (state: unknown, unused: string, url?: string | null) => {
      pushState(state, unused, url);
      entries.splice(++at, entries.length, { state, url: location.href });
    };
    history.replaceState = (state: unknown, unused: string, url?: string | null) => {
      replaceState(state, unused, url);
      entries[at] = { state, url: location.href };
    };
    history.go = (delta = 0) => {
      asked.push({ from: at, delta });
    };
  }

  function followHeading(id: string) {
    const url = `${h.window.location.href.split("#")[0]}#${id}`;
    entries.splice(at + 1, entries.length, { state: null, url });
    press(1);
  }

  async function bootFiles(options: BootOptions = {}) {
    h = await bootApp({
      url: "http://localhost:3944/?path=a.md",
      tree: treeWithRootFiles("a.md", "b.md", "c.md", "d.md"),
      files: filesWith("a.md", "b.md", "c.md", "d.md"),
      ...options,
    });
    watchHistory();
  }

  function expectAt(path: string, navIndex: number) {
    expect({
      表示: shownPath(),
      URL: new URL(h.window.location.href).searchParams.get("path"),
      番号: h.window.history.state?.navIndex,
    }).toEqual({ 表示: path, URL: path, 番号: navIndex });
  }

  const holdFile = (path: string) => h.holdResponses((url) => url === `/api/file?path=${path}`);

  beforeEach(() => bootFiles());

  test("戻ってからファイルを開いただけなら、履歴を動かさない", async () => {
    await open("b.md", "c.md");
    press(-1);
    await settle();
    await open("d.md");
    await waitToMove();
    expect(asked).toEqual([]);
    expectAt("d.md", 2);
  });

  describe("読み込みを待つ間に編集を始めたとき", () => {
    let respond: () => Promise<void>;

    beforeEach(async () => {
      await open("b.md");
      respond = holdFile("a.md");
      press(-1);
      await h.flush();
      await edit();
    });

    test("打ってあれば確認し、キャンセルすると、文字も位置も編集中のファイルのまま続けられる", async () => {
      const original = raw("a.md");
      type("XYZ");
      h.confirmResult = false;
      await respond();
      expect(h.confirmMessages).toEqual([CONFIRM]);
      await settle();

      expect(confirms()).toBe(1);
      expect(isEditing()).toBe(true);
      expect(editor().value).toBe("XYZ");
      expectAt("b.md", 1);

      h.keydown(h.document, { key: "s", code: "KeyS", ctrlKey: true });
      await h.flush();
      expect(raw("b.md")).toBe("XYZ");
      expect(raw("a.md")).toBe(original);
    });

    test("OK すると移り先を表示し、編集していたファイルは変えない", async () => {
      const original = raw("b.md");
      type("XYZ");
      await respond();
      await settle();

      expect(h.confirmMessages).toEqual([CONFIRM]);
      expect(isEditing()).toBe(false);
      expectAt("a.md", 0);
      expect(raw("b.md")).toBe(original);
    });

    test("何も打っていなければ、確認せずに移る", async () => {
      await respond();
      await settle();

      expect(confirms()).toBe(0);
      expect(isEditing()).toBe(false);
      expectAt("a.md", 0);
    });
  });

  test.each([
    true,
    false,
  ])("読み込み後の確認を出している間に「進む」を押すと、答え（%p）に関係なく、最後の移り先を使う", async (answer) => {
    await open("b.md", "c.md");
    press(-1);
    await settle();
    const respond = holdFile("a.md");
    press(-1);
    await h.flush();
    await edit("XYZ");
    const { confirm } = h.window;
    h.window.confirm = (message?: string) => {
      h.window.confirm = confirm;
      confirm(message);
      press(2);
      return answer;
    };
    await respond();
    await waitToMove();
    await settle();

    expect(confirms()).toBe(2);
    expectAt("c.md", 2);
  });

  test("待つ間に打っても、読み込みに失敗したら確認せず、文字を残してエラーを表示する", async () => {
    await open("b.md");
    const respond = holdFile("a.md");
    delete h.files["a.md"];
    press(-1);
    await h.flush();
    await edit("XYZ");
    await respond();
    await settle();

    expect(confirms()).toBe(0);
    expect(isEditing()).toBe(true);
    expect(editor().value).toBe("XYZ");
    expect(shownPath()).toBe("b.md");
    expect(h.el("status").classList.contains("is-error")).toBe(true);
  });

  test("移る前に OK しても、待つ間にもう一度同じ文字を打てば、もう一度確認する", async () => {
    await open("b.md");
    const respond = holdFile("a.md");
    await edit("XYZ");
    press(-1);
    await h.flush();
    expect(confirms()).toBe(1);
    await edit("XYZ");
    h.confirmResult = false;
    await respond();
    await settle();

    expect(h.confirmMessages).toEqual([CONFIRM, CONFIRM]);
    expect(isEditing()).toBe(true);
    expect(editor().value).toBe("XYZ");
    expectAt("b.md", 1);
  });

  describe("移る前の確認をキャンセルしたとき", () => {
    async function cancel(delta: number) {
      h.confirmResult = false;
      press(delta);
      await settle();
      expect(h.confirmMessages).toEqual([CONFIRM]);
      expect(isEditing()).toBe(true);
      expect(editor().value).toBe("XYZ");
    }

    async function go(delta: number) {
      press(delta);
      await settle();
    }

    test("1 つ戻ったファイルの編集中でも、そのファイルのままで、前後へ順に移れる", async () => {
      await open("b.md", "c.md");
      await go(-1);
      await edit("XYZ");
      await cancel(-1);
      expectAt("b.md", 1);

      await finishEditing();
      await go(1);
      expectAt("c.md", 2);
      await go(-1);
      expectAt("b.md", 1);
      await go(-1);
      expectAt("a.md", 0);
    });

    test("戻ってから別のファイルを開いても、そのファイルのままで、前後へ順に移れる", async () => {
      await open("b.md", "c.md");
      await go(-1);
      await open("d.md");
      await edit("XYZ");
      await cancel(-1);
      expectAt("d.md", 2);

      await finishEditing();
      await go(-1);
      expectAt("b.md", 1);
      await go(1);
      expectAt("d.md", 2);
    });

    test("「進む」でも、編集中のファイルのまま", async () => {
      await open("b.md", "c.md");
      await go(-1);
      await edit("XYZ");
      await cancel(1);
      expectAt("b.md", 1);
    });

    test("2 つまとめて戻っても、編集中のファイルのまま", async () => {
      await open("b.md", "c.md");
      await edit("XYZ");
      await cancel(-2);
      expectAt("c.md", 2);
    });

    test("次に「戻る」を押すと、もう一度確認して移る", async () => {
      await open("b.md", "c.md");
      await edit("XYZ");
      await cancel(-1);
      h.confirmResult = true;
      await go(-1);

      expect(confirms()).toBe(2);
      expect(isEditing()).toBe(false);
      expectAt("b.md", 1);
    });

    test("同じファイルの前の履歴へ戻るときも確認し、今の位置のまま", async () => {
      await open("b.md", "c.md", "b.md");
      await edit("XYZ");
      await cancel(-2);
      expectAt("b.md", 3);
    });

    test("元の位置へ戻れない履歴で、番号が同じ別の見出しへ戻るときも、確認する", async () => {
      await open("b.md");
      const entry = (hash: string, navIndex: number) => ({
        state: { path: "b.md", hash, navIndex },
        url: `/?path=b.md#${hash}`,
      });
      entries.push(entry("h-2", 1), entry("h-3", 0));
      await edit("XYZ");
      await cancel(2);
      await waitToMove();
      press(-1);
      expect(confirms()).toBe(2);
      expect(editor().value).toBe("XYZ");
    });

    test("続けて同じファイルの前の履歴へ戻っても、もう一度確認する", async () => {
      await open("b.md", "c.md", "b.md");
      await edit("XYZ");
      h.confirmResult = false;
      press(-1);
      press(-1);
      await settle();
      expect(confirms()).toBe(2);
      expect(editor().value).toBe("XYZ");
      expectAt("b.md", 3);
    });

    test.each([
      ["戻し始めた直後", 0],
      ["しばらくたった後", 130],
    ])("元の位置へ戻れない履歴でも、%sの「戻る」が無視されない", async (_name, ms) => {
      await open("b.md");
      entries.push(
        { state: { path: "c.md", hash: null, navIndex: 1 }, url: "/?path=c.md" },
        { state: { path: "c.md", hash: "h-1", navIndex: 0 }, url: "/?path=c.md#h-1" },
      );
      await edit("XYZ");
      await cancel(2);
      await Bun.sleep(ms);
      h.confirmResult = true;
      press(-1);
      await waitToMove();
      await settle();

      expect(confirms()).toBe(2);
      expect(isEditing()).toBe(false);
      expectAt("c.md", 1);
    });

    test("前の「戻る」の読み込みに失敗していても、今のファイルのまま", async () => {
      await open("b.md", "c.md");
      const missing = h.files["b.md"] as FakeFile;
      delete h.files["b.md"];
      await go(-1);
      expect(shownPath()).toBe("c.md");
      await open("d.md");
      await edit("XYZ");
      h.files["b.md"] = missing;
      await cancel(-1);
      expectAt("d.md", 2);
    });

    test("読み込みに失敗したまま編集していても、表示中のファイルへ戻る", async () => {
      await open("b.md", "c.md");
      delete h.files["b.md"];
      await go(-1);
      await edit("XYZ");
      await cancel(-1);
      expectAt("c.md", 2);
    });
  });

  describe("元の位置へ戻り終わる前に、もう一度押したとき", () => {
    beforeEach(async () => {
      await open("b.md", "c.md", "d.md");
      press(-1);
      await h.flush();
      await edit("XYZ");
      h.confirmResult = false;
      press(-1);
      expect(confirms()).toBe(1);
    });

    describe("戻し始める前のとき", () => {
      test("編集中のファイルに着けば、確認も、戻すこともしない", async () => {
        press(1);
        await waitToMove();

        expect(asked).toEqual([]);
        expect(confirms()).toBe(1);
        expect(editor().value).toBe("XYZ");
        expectAt("c.md", 2);
      });

      test("OK して移ったあと、すぐに「進む」を押しても、無視されない", async () => {
        h.confirmResult = true;
        press(-1);
        await h.flush(6);
        expectAt("a.md", 0);
        press(1);
        await h.flush(6);
        await waitToMove();

        expect(asked).toEqual([]);
        expect(confirms()).toBe(2);
        expectAt("b.md", 1);
      });

      test("2 回ともキャンセルすると、編集中のファイルへ 1 回で戻る", async () => {
        press(-1);
        await waitToMove();
        expect(asked).toEqual([{ from: 0, delta: 2 }]);
        await settle();

        expect(confirms()).toBe(2);
        expect(editor().value).toBe("XYZ");
        expectAt("c.md", 2);
      });

      test("別のファイルを開くと、そのファイルのまま", async () => {
        h.confirmResult = true;
        await open("d.md");
        await waitToMove();
        await settle();
        expectAt("d.md", 2);
      });
    });

    describe("戻し始めたあとのとき", () => {
      beforeEach(async () => {
        await waitToMove();
        expect(asked).toEqual([{ from: 1, delta: 1 }]);
      });

      test("編集中のファイルに着けば、確認しない", async () => {
        asked = [];
        press(1);
        await settle();

        expect(confirms()).toBe(1);
        expect(editor().value).toBe("XYZ");
        expectAt("c.md", 2);
      });

      test("待ち終えたあとに着いても、確認しない", async () => {
        await waitToMove();
        await settle();

        expect(confirms()).toBe(1);
        expect(isEditing()).toBe(true);
        expect(editor().value).toBe("XYZ");
        expectAt("c.md", 2);
      });

      describe.each([
        ["今の位置から数えて", false],
        ["押したときの位置から数えて", true],
      ])("戻しが遅れて、%s届くとき", (_name, isAbsolute) => {
        test("OK して移った先の表示は巻き戻らず、位置が落ち着いてから 1 回だけ読み込む", async () => {
          const count = h.fetchCalls.length;
          const loaded = () => h.fetchCalls.slice(count).map(({ url }) => url);
          h.confirmResult = true;
          press(-1);
          await h.flush(6);
          expect(loaded()).toEqual([]);
          deliverAsked({ isAbsolute });
          await waitToMove();
          await settle();

          expect(loaded()).toEqual(["/api/file?path=a.md"]);
          expect(confirms()).toBe(2);
          expect(isEditing()).toBe(false);
          expectAt("a.md", 0);
        });

        test("遅れて届いた直後に「進む」を押しても、無視されない", async () => {
          h.confirmResult = true;
          press(-1);
          deliverAsked({ isAbsolute });
          press(1);
          await h.flush(6);
          await waitToMove();
          await settle();

          const [path, index] = isAbsolute ? ["d.md", 3] : ["c.md", 2];
          expectAt(String(path), Number(index));
        });

        test("位置を直す動きが届かなくても、OK して移った先を表示する", async () => {
          h.confirmResult = true;
          press(-1);
          deliverAsked({ isAbsolute });
          await waitToMove();
          expect(asked).toHaveLength(1);
          asked = [];
          await waitToMove();
          expect(shownPath()).toBe("a.md");
        });

        test("2 回ともキャンセルすると、編集中のファイルへ戻る", async () => {
          press(-1);
          deliverAsked({ isAbsolute });
          await settle();

          expect(confirms()).toBe(2);
          expect(editor().value).toBe("XYZ");
          expectAt("c.md", 2);
        });
      });

      describe("戻しが取り消されて届かないとき", () => {
        beforeEach(() => {
          asked = [];
        });

        test("2 回ともキャンセルすると、編集中のファイルへ戻る", async () => {
          press(-1);
          await settle();

          expect(confirms()).toBe(2);
          expect(editor().value).toBe("XYZ");
          expectAt("c.md", 2);
        });

        test.each([
          true,
          false,
        ])("2 回目の答えが %p でも、待つ間に別のファイルを開けば、そのファイルのまま", async (answer) => {
          h.confirmResult = answer;
          press(-1);
          h.confirmResult = true;
          await open("d.md");
          await waitToMove();
          await settle();

          expectAt("d.md", 1);
        });

        test("OK して移ったあとの「進む」は、無視されない", async () => {
          h.confirmResult = true;
          press(-1);
          await waitToMove();
          await settle();
          expectAt("a.md", 0);
          press(1);
          await settle();

          expect(confirms()).toBe(2);
          expectAt("b.md", 1);
        });
      });
    });
  });

  test("戻している間に別のファイルを開いて、すぐに「戻る」を押しても、無視されない", async () => {
    await open("b.md", "c.md", "d.md");
    press(-1);
    await settle();
    await edit("XYZ");
    h.confirmResult = false;
    press(1);
    await waitToMove();
    expect(asked).toEqual([{ from: 3, delta: -1 }]);
    asked = [];
    h.confirmResult = true;
    await open("b.md");
    expectAt("b.md", 4);
    press(-1);
    await h.flush(6);

    expectAt("d.md", 3);
  });

  describe("確認を出している間に、もう一度押したとき", () => {
    async function pressTwice(firstAnswer: boolean, secondAnswer: boolean) {
      await open("b.md", "c.md");
      await edit("XYZ");
      const { confirm } = h.window;
      h.window.confirm = (message?: string) => {
        h.window.confirm = confirm;
        confirm(message);
        h.confirmResult = secondAnswer;
        press(-1);
        return firstAnswer;
      };
      press(-1);
      await waitToMove();
      await settle();
      expect(confirms()).toBe(2);
    }

    test.each([
      true,
      false,
    ])("後の確認で OK すると、先の答え（%p）に関係なく、後の移り先を表示する", async (first) => {
      await pressTwice(first, true);
      expect(isEditing()).toBe(false);
      expectAt("a.md", 0);
    });

    test.each([
      true,
      false,
    ])("後の確認でキャンセルすると、先の答え（%p）に関係なく、編集を続ける", async (first) => {
      await pressTwice(first, false);
      expect(isEditing()).toBe(true);
      expect(editor().value).toBe("XYZ");
      expectAt("c.md", 2);
    });
  });

  describe("続けて「戻る」を押したとき", () => {
    test.each([
      ["成功", true],
      ["失敗", false],
    ])("先に押した分の読み込みが後から終わって%sしても、表示も確認もしない", async (_name, exists) => {
      await open("b.md", "c.md");
      const respond = holdFile("b.md");
      if (!exists) delete h.files["b.md"];
      press(-1);
      await h.flush();
      press(-1);
      await h.flush(6);
      expectAt("a.md", 0);
      await edit("XYZ");
      const status = h.el("status").outerHTML;
      await respond();
      await settle();

      expect(confirms()).toBe(0);
      expect(isEditing()).toBe(true);
      expect(editor().value).toBe("XYZ");
      expect(h.el("status").outerHTML).toBe(status);
      expectAt("a.md", 0);
    });
  });

  describe("番号の無い履歴（ページ内の見出しへの移動）があるとき", () => {
    beforeEach(async () => {
      await open("b.md");
      followHeading("h-1");
      await settle();
      expect(h.window.history.state).toBeNull();
    });

    test("そこから戻るのをキャンセルしても、文字が残り、次の「戻る」が動く", async () => {
      await edit("XYZ");
      h.confirmResult = false;
      press(-1);
      await settle();
      expect(confirms()).toBe(1);
      expect(editor().value).toBe("XYZ");

      h.confirmResult = true;
      press(-1);
      await settle();
      expect(confirms()).toBe(2);
      expectAt("a.md", 0);
    });

    test("途中にはさんで戻るのをキャンセルしても、文字が残り、次の「戻る」が動く", async () => {
      await open("c.md");
      await edit("XYZ");
      h.confirmResult = false;
      press(-3);
      await settle();
      expect(confirms()).toBe(1);
      expect(shownPath()).toBe("c.md");
      expect(editor().value).toBe("XYZ");

      h.confirmResult = true;
      press(-1);
      await settle();
      expect(confirms()).toBe(2);
      expectAt("b.md", 1);
    });

    test("番号の無い履歴が続くとき、キャンセルしてすぐの「戻る」も無視されない", async () => {
      followHeading("h-2");
      await settle();
      await open("c.md");
      await edit("XYZ");
      h.confirmResult = false;
      press(-1);
      press(-1);
      await settle();

      expect(confirms()).toBe(2);
      expect(editor().value).toBe("XYZ");
    });

    test("同じファイルの別の見出しへ戻るときも、確認する", async () => {
      followHeading("h-2");
      await settle();
      await edit("XYZ");
      h.confirmResult = false;
      press(-1);
      await settle();
      expect(confirms()).toBe(1);
      expect(editor().value).toBe("XYZ");
    });

    test("元の位置へ戻れない履歴でも、番号の無い履歴への「戻る」が無視されない", async () => {
      await open("c.md");
      const url = "/?path=d.md";
      entries.push({ state: null, url }, { state: { path: "d.md", hash: null, navIndex: 0 }, url });
      await edit("XYZ");
      h.confirmResult = false;
      press(2);
      await waitToMove();
      expect(asked).toEqual([{ from: 5, delta: 2 }]);
      asked = [];
      await waitToMove();
      press(-1);
      expect(confirms()).toBe(2);
      expect(editor().value).toBe("XYZ");
    });

    test("番号の無い履歴へ戻るのをキャンセルしても、文字が残り、次の「戻る」が動く", async () => {
      await open("c.md");
      await edit("XYZ");
      h.confirmResult = false;
      press(-1);
      await settle();
      expect(confirms()).toBe(1);
      expect(editor().value).toBe("XYZ");

      h.confirmResult = true;
      press(-1);
      await settle();
      expectAt("b.md", 1);
    });
  });
});
