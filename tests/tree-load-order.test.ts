import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  type AppHarness,
  type BootOptions,
  bootApp,
  resetAppEnvironment,
  type TreeNode,
} from "./helpers/app-harness.ts";

let h: AppHarness;

afterEach(resetAppEnvironment);

const isTree = (url: string) => url.startsWith("/api/tree");

function treeOf(...names: string[]): TreeNode {
  return {
    type: "dir",
    name: "",
    path: "",
    children: names.map((name) => ({ type: "file", name, path: name })),
  };
}

function serve(gen: number | null, ...names: string[]) {
  h.treeGen = gen;
  h.tree = treeOf(...names);
}

const shown = () => h.qa("#tree .tree-item.is-file").map((el) => el.getAttribute("title"));
const treeGets = () => h.fetchCalls.filter((c) => isTree(c.url)).length;

function once(isTarget: (url: string) => boolean) {
  let isUsed = false;
  return (url: string) => {
    if (isUsed || !isTarget(url)) return false;
    isUsed = true;
    return true;
  };
}

const holdNextTree = () => h.holdResponses(once(isTree));

async function refresh() {
  h.ws.emit({ type: "tree" });
  await h.flush(6);
}

async function add(path: string, gen: number) {
  h.ws.emit({ type: "tree", op: "add", path, gen });
  await h.flush(6);
}

async function connectAgain() {
  h.ws.close();
  await openNewSocket();
}

async function openNewSocket() {
  const count = h.sockets.length;
  const deadline = Date.now() + 3000;
  while (h.sockets.length === count && Date.now() < deadline) await h.flush(1);
  expect(h.sockets).toHaveLength(count + 1);
  h.ws.dispatch("open", {});
  await h.flush(6);
}

async function saveIgnore() {
  h.click(h.el("tree-yomiignore"));
  await h.flush();
  h.click(h.el("yomiignore-save"));
  await h.flush(6);
}

async function createFile() {
  h.click(h.el("tree-new-file"));
  await h.flush();
  const input = h.q<HTMLInputElement>(".tree-new-input");
  input.value = "new";
  h.keydown(input, { key: "Enter" });
  await h.flush(8);
}

async function deleteFile() {
  h.click(h.treeItem("b.md").closest("li")?.querySelector(".tree-del-btn") as Element);
  await h.flush(8);
}

async function boot(options: BootOptions = {}) {
  h = await bootApp({
    url: "http://localhost:3944/?path=a.md",
    tree: treeOf("a.md", "b.md"),
    treeGen: 3,
    files: {
      "a.md": { raw: "# a\n", html: "<h1>a</h1>", sha: "sha-a" },
      "b.md": { raw: "# b\n", html: "<h1>b</h1>", sha: "sha-b" },
    },
    intercept: (url, method) => {
      if (url === "/api/yomiignore") return { body: { text: "", invalid: [] } };
      if (url === "/api/file/delete" && method === "POST") return { body: { path: "b.md" } };
      return undefined;
    },
    ...options,
  });
  h.ws.dispatch("open", {});
  await h.flush();
}

describe("ツリーの取得が重なったとき (Issue #167)", () => {
  beforeEach(() => boot());

  test.each([
    ["版が進んだ", 4, 5],
    ["版が同じ", 4, 4],
    ["版が分からない", null, null],
    ["先の応答だけ版が分からない", null, 5],
    ["後の応答だけ版が分からない", 4, null],
  ])("先に始めた取得が後から届いても、後から始めたほうを残す: %s", async (_name, first, second) => {
    const respondFirst = holdNextTree();
    serve(first, "a.md", "古い.md");
    await refresh();
    const respondSecond = holdNextTree();
    serve(second, "a.md", "新しい.md");
    await refresh();

    await respondSecond();
    expect(shown()).toEqual(["a.md", "新しい.md"]);
    await respondFirst();
    expect(shown()).toEqual(["a.md", "新しい.md"]);
  });

  test("後から始めたほうの版を残すので、続く追加の通知は取得し直さずに反映する", async () => {
    const respondFirst = holdNextTree();
    await refresh();
    serve(5, "a.md");
    await refresh();
    await respondFirst();

    const count = treeGets();
    await add("c.md", 6);
    expect(shown()).toEqual(["a.md", "c.md"]);
    expect(treeGets()).toBe(count);
  });

  test("画面と版が同じ応答も描く", async () => {
    serve(3, "a.md", "同じ版.md");
    await refresh();
    expect(shown()).toEqual(["a.md", "同じ版.md"]);
  });

  test("始めた順に届けば、どちらも描く", async () => {
    const respondFirst = holdNextTree();
    serve(4, "a.md", "古い.md");
    await refresh();
    const respondSecond = holdNextTree();
    serve(5, "a.md", "新しい.md");
    await refresh();

    await respondFirst();
    expect(shown()).toEqual(["a.md", "古い.md"]);
    await respondSecond();
    expect(shown()).toEqual(["a.md", "新しい.md"]);
  });

  test.each([
    ["除外設定の保存", saveIgnore],
    ["新規作成", createFile],
    ["削除", deleteFile],
  ])("%sの後の取得が先に届いたら、前に始めた取得で上書きしない", async (_name, act) => {
    const respondFirst = holdNextTree();
    serve(4, "a.md", "b.md", "古い.md");
    await refresh();
    serve(5, "a.md", "新しい.md");
    await act();
    expect(shown()).toEqual(["a.md", "新しい.md"]);

    await respondFirst();
    expect(shown()).toEqual(["a.md", "新しい.md"]);
  });

  test.each([
    [
      "除外設定の保存",
      saveIgnore,
      () => h.el("yomiignore-notice").textContent,
      "保存しました。除外を反映しました",
    ],
    ["新規作成", createFile, () => h.el("current-path").textContent, "new.md"],
    ["削除", deleteFile, () => h.el("status").textContent, "b.md を削除しました"],
  ])("%sの後の取得を使わなくても、その後の表示は続ける", async (_name, act, result, expected) => {
    const respondFirst = holdNextTree();
    serve(4, "a.md", "古い.md");
    await act();
    serve(5, "a.md", "新しい.md");
    await refresh();
    await respondFirst();

    expect(shown()).toEqual(["a.md", "新しい.md"]);
    expect(result()).toBe(expected);
  });

  test("待つ間に追加の通知を反映したら、それより古い版の応答で消さない", async () => {
    const respond = holdNextTree();
    await refresh();
    await add("c.md", 4);
    await respond();
    expect(shown()).toEqual(["a.md", "b.md", "c.md"]);

    const count = treeGets();
    await add("d.md", 5);
    expect(shown()).toEqual(["a.md", "b.md", "c.md", "d.md"]);
    expect(treeGets()).toBe(count);
  });

  test.each([
    ["版が同じ", 4],
    ["版が分からない", null],
  ])("待つ間に追加の通知を反映しても、応答の%sなら、応答のほうを描く", async (_name, gen) => {
    const respond = holdNextTree();
    serve(gen, "a.md", "c.md", "応答.md");
    await refresh();
    await add("c.md", 4);
    await respond();
    expect(shown()).toEqual(["a.md", "c.md", "応答.md"]);
  });

  test("後から始めた取得が失敗したら、先に始めた取得の応答を使う", async () => {
    const respondFirst = holdNextTree();
    serve(4, "a.md", "先.md");
    await refresh();
    h.intercept = (url) => (isTree(url) ? { status: 500, body: { error: "失敗" } } : undefined);
    await refresh();
    expect(h.el("status").classList.contains("is-error")).toBe(true);
    h.intercept = null;

    await respondFirst();
    expect(shown()).toEqual(["a.md", "先.md"]);
  });
});

describe("つなぎ直したとき (Issue #167)", () => {
  beforeEach(() => boot());

  test("サーバの版が 0 に戻っても、ツリーを描き、その後の追加も反映する", async () => {
    serve(0, "a.md", "再起動後.md");
    await connectAgain();
    expect(shown()).toEqual(["a.md", "再起動後.md"]);

    const count = treeGets();
    await add("c.md", 1);
    expect(shown()).toEqual(["a.md", "c.md", "再起動後.md"]);
    expect(treeGets()).toBe(count);
  });

  test.each([
    ["版が分かる", 9, 0],
    ["版が分からない", null, null],
  ])("つなぎ直す前に始めた取得は、いつ届いても描かない: %s", async (_name, before, after) => {
    const respondEarly = holdNextTree();
    const respondLate = holdNextTree();
    serve(before, "a.md", "前.md");
    await refresh();
    await refresh();
    const respondNew = holdNextTree();
    serve(after, "a.md", "後.md");
    await connectAgain();

    await respondLate();
    expect(shown()).toEqual(["a.md", "b.md"]);
    await respondNew();
    expect(shown()).toEqual(["a.md", "後.md"]);
    await respondEarly();
    expect(shown()).toEqual(["a.md", "後.md"]);
  });

  test("つなぎ直した後の取得を待つ間の通知は、版の続きに見えても、前のツリーには反映せずに取得し直す", async () => {
    holdNextTree();
    await connectAgain();
    const count = treeGets();
    serve(4, "a.md", "c.md");
    await add("c.md", 4);
    expect(treeGets()).toBe(count + 1);
    expect(shown()).toEqual(["a.md", "c.md"]);
  });

  test.each([
    ["新規作成", createFile],
    ["削除", deleteFile],
    ["除外設定の保存", saveIgnore],
  ])("サーバの再起動の後、つなぎ直す前に%sをしても、ツリーを更新する", async (_name, act) => {
    h.ws.close();
    serve(1, "a.md", "再起動後.md");
    await act();
    expect(shown()).toEqual(["a.md", "再起動後.md"]);
  });

  test("切れる前に始めた取得が届いた後でも、つなぎ直す前の保存の結果を描く", async () => {
    const respond = holdNextTree();
    await refresh();
    h.ws.close();
    await respond();
    serve(1, "a.md", "再起動後.md");
    await saveIgnore();
    expect(shown()).toEqual(["a.md", "再起動後.md"]);
  });

  test("待つ間に追加の通知を反映してから切れても、古い版の応答で消さない", async () => {
    const respond = holdNextTree();
    await refresh();
    await add("c.md", 4);
    h.ws.close();
    await respond();
    expect(shown()).toEqual(["a.md", "b.md", "c.md"]);
  });

  test("切れた後に前のサーバの応答が届いても、つなぎ直した後のツリーを描く", async () => {
    const respond = holdNextTree();
    serve(9, "a.md", "前.md");
    await refresh();
    h.ws.close();
    await respond();
    serve(0, "a.md", "後.md");
    await openNewSocket();
    expect(shown()).toEqual(["a.md", "後.md"]);
  });

  test("最初の接続では、起動時の取得を捨てない", async () => {
    await boot({ isHeldAtBoot: once(isTree) });
    const count = treeGets();
    await h.respondAtBoot();
    expect(shown()).toEqual(["a.md", "b.md"]);
    expect(treeGets()).toBe(count);
  });
});

describe("起動時の取得の応答が遅れたとき (Issue #167)", () => {
  beforeEach(() => boot({ url: "http://localhost:3944/?path=b.md", isHeldAtBoot: once(isTree) }));

  test("待つ間に除外設定を保存したら、除外した後のツリーを残して、開くファイルを選ぶ", async () => {
    serve(4, "a.md");
    await saveIgnore();
    await h.respondAtBoot();

    expect(shown()).toEqual(["a.md"]);
    expect(h.el("current-path").textContent).toBe("a.md");
  });

  test("つなぎ直す前の取得が 2 つあっても、後から始めたほうを残す", async () => {
    const respondSave = holdNextTree();
    serve(4, "a.md");
    await saveIgnore();
    holdNextTree();
    await connectAgain();
    await respondSave();
    await h.respondAtBoot();
    expect(shown()).toEqual(["a.md"]);
  });

  describe("待つ間につなぎ直したとき", () => {
    let respondNew: () => Promise<void>;

    beforeEach(async () => {
      respondNew = holdNextTree();
      serve(0, "a.md", "b.md", "後.md");
      await connectAgain();
    });

    test("起動時の応答が先に届けば、まずそれを描き、後から新しいツリーに替える", async () => {
      await h.respondAtBoot();
      expect(shown()).toEqual(["a.md", "b.md"]);
      expect(h.el("current-path").textContent).toBe("b.md");

      await respondNew();
      expect(shown()).toEqual(["a.md", "b.md", "後.md"]);
      expect(treeGets()).toBe(2);

      await add("c.md", 1);
      expect(shown()).toEqual(["a.md", "b.md", "c.md", "後.md"]);
      expect(treeGets()).toBe(2);
    });

    test("起動時の応答が後に届けば、新しいツリーを残し、URL のファイルを開く", async () => {
      await respondNew();
      await h.respondAtBoot();
      expect(shown()).toEqual(["a.md", "b.md", "後.md"]);
      expect(h.el("current-path").textContent).toBe("b.md");
      expect(treeGets()).toBe(2);
    });

    test("新しいツリーを描く前に届いた追加の通知は、起動時のツリーに反映せずに取得し直す", async () => {
      await h.respondAtBoot();
      serve(4, "a.md", "b.md", "c.md", "後.md");
      await add("c.md", 4);
      expect(treeGets()).toBe(3);
      expect(shown()).toEqual(["a.md", "b.md", "c.md", "後.md"]);
    });
  });
});
