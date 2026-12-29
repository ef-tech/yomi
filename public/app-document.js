/**
 * 表示中ドキュメントの読み込みと遷移 (Issue #78 で app.js から分離)。
 *
 * 担当:
 *
 * - `/api/file` の取得と `state` / DOM への反映 (`applyFile`)
 * - **全てのファイル遷移の起点** (`navigateTo`)。未保存確認・履歴・URL・
 *   ハッシュへのスクロールをここで一括して扱う
 * - 戻る / 進む (popstate) の復元
 * - プレビュー内リンクの遷移と外部 URL の警告バナー
 * - 表示中パスのコピー (Issue #24 / #30)
 *
 * 「どのファイルを、どう見せるか」までが responsibility。**描画そのものは
 * `ctx.preview`、ツリーの選択表示は `ctx.tree`** に委ねる。
 */

import { errorText, fetchJson, messageOf, sanitizeFile } from "./app-context.js";
import { t } from "./i18n.js";
import {
  isAnchor,
  isExternalUrl,
  isUnsafeScheme,
  resolveRelativePath,
  splitHrefHash,
} from "./link-resolver.js";
import {
  buildUrl,
  currentNavIndex,
  getHashFromUrl,
  getPathFromUrl,
  nextNavIndex,
  setNavIndex,
} from "./navigation.js";

/**
 * コピー成功のフィードバックを出しておく時間 (ms)。
 *
 * **`app-code-copy.js` と共有する** (Issue #24 → #165)。パスのコピー (#24) と
 * コードブロックのコピーで見せ方が揃っていないと、同じ「押した」操作なのに
 * 手応えの長さだけ違う、という説明のつかない差になる。
 */
export const COPY_FEEDBACK_MS = 1500;

const SETTLE_WAIT_MS = 100;

/**
 * ルート直下の README として扱うファイル名 (Issue #150)。
 *
 * **拡張子を `.md` に絞らない。** ツリーに載るのは `isMarkdownExtension`
 * (`src/util/markdown-ext.ts`) を通ったファイルだけで、yomi は `.md` / `.markdown` /
 * `.mdx` を等しく Markdown として扱う（scanner・watcher・`navigateInternal` の拡張子
 * 補完がすべてこの 3 つ）。ここだけ `.md` に絞ると、`README.markdown` を置いた
 * リポジトリで**同じ理屈が通らなくなる**。
 *
 * 大文字小文字は問わない（`readme.md` / `README.MD` も同じ）。
 */
const ROOT_README_RE = /^readme\.(?:md|markdown|mdx)$/i;

/** @param {import("./app-context.js").Ctx} ctx */
export function createDocument(ctx) {
  const { els, state } = ctx;

  /** @typedef {{ path: string | null, hash: string | null, navIndex: number | null }} HistoryPlace */
  /** @type {HistoryPlace | null} */
  let shown = null;
  /** @type {number | null} */
  let browserIndex = null;
  /** @type {HistoryPlace | null} */
  let settling = null;
  /** @type {{ by: number, to: number } | null} */
  let ownMove = null;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let settleTimer;
  /** @type {(() => void)[]} */
  let settledWaiters = [];
  let lastVisit = 0;
  /** @type {string | null} */
  let pendingExternalUrl = null;
  /** @type {ReturnType<typeof setTimeout> | null} */
  let copyResetTimer = null;

  /* ===== 読み込みと反映 ===== */

  /**
   * @typedef {import("./api-types.js").TreeNode} TreeNode
   * @param {TreeNode} node
   * @returns {string | null}
   */
  function findFirstFile(node) {
    if (node.type === "file") return node.path;
    for (const child of node.children ?? []) {
      /** @type {string | null} */
      const found = findFirstFile(child);
      if (found) return found;
    }
    return null;
  }

  /**
   * ルート直下の README を返す。無ければ null (Issue #150)。
   *
   * **探すのはルート直下だけ**で、再帰しない。`docs/README.md` まで拾うと
   * 「どの README が開くのか」が説明できなくなる（ルートの README は
   * 「このリポジトリの入口」という慣習があるが、下位ディレクトリのそれは無い）。
   *
   * @param {TreeNode} tree
   * @returns {string | null}
   */
  function findRootReadme(tree) {
    for (const child of tree.children ?? []) {
      if (child.type === "file" && ROOT_README_RE.test(child.name)) return child.path;
    }
    return null;
  }

  /**
   * URL の `?path=` が実在すればそれを、無ければルート直下の README を、
   * それも無ければツリー最初のファイルを開く。
   *
   * **README を優先する理由 (Issue #150)**: `sortTree` はディレクトリを先に置くので、
   * 「ツリー最初のファイル」は**必ずいちばん深いディレクトリの中**になる。`yomi .` を
   * 叩いた利用者から見ると「なぜこのファイルが開くのか」が分からず、しかも
   * `expandAncestors` でその祖先が全部開いた状態から始まる。ルートに README を置く
   * 慣習は広いので、あればそれを入口にする。
   *
   * **`?path=` の優先は変えない** —— deep-link で開いたのに README に飛ばされたら、
   * 共有したリンクが機能しなくなる。
   *
   * @param {TreeNode} tree
   * @returns {string | null}
   */
  function chooseInitialFile(tree) {
    const fromUrl = getPathFromUrl();
    if (fromUrl && state.fileButtons.has(fromUrl)) {
      return fromUrl;
    }
    return findRootReadme(tree) ?? findFirstFile(tree);
  }

  /**
   * @param {string} path
   * @returns {Promise<import("./api-types.js").FileResponse>}
   */
  async function loadFile(path) {
    const saves = ctx.preview.pendingTaskSaves(path);
    const replacedBefore = saves?.replacedShas.length;
    /** @type {import("./api-types.js").FileResponse} */
    const data = await fetchJson(`/api/file?path=${encodeURIComponent(path)}`);
    const isOutdated = saves?.replacedShas.slice(replacedBefore).includes(data.sha);
    return (isOutdated && saves?.latest) || data;
  }

  /**
   * サーバの応答を画面へ反映する。
   *
   * **種別はサーバの `kind` で決める (Issue #155)。** 拡張子から推測すると、symlink 越しに
   * 開いたときに要求パスと実体で食い違う（サーバは解決後のパスで判定している）。
   * `kind` を返さない応答は Markdown とみなす —— 保存 (`POST /api/file`) と競合応答は
   * Markdown 専用の経路なので、その 2 つがここへ来ても正しく倒れる。
   *
   * @param {{ path: string, raw: string, html?: string, taskKey?: string, kind?: string, lang?: string | null, sha?: string | null }} data
   * @param {{ keepPlace?: boolean }} [options]
   * @returns {void}
   */
  function applyFile(data, { keepPlace = false } = {}) {
    if (data.path !== state.currentPath) ctx.preview.cancelJump();
    if (keepPlace) ctx.place.remember();
    const isText = data.kind === "text";
    state.currentPath = data.path;
    state.currentRaw = data.raw;
    state.currentKind = isText ? "text" : "markdown";
    state.currentLang = isText ? (data.lang ?? null) : null;
    // テキストには html が無い。`sanitizeFile` は html が無ければ空文字を返すが、**意図を明示して
    // 空にする** —— 「レンダリングした結果が空」と「レンダリングしていない」を混同しない
    state.currentHtml = isText ? "" : sanitizeFile(data);
    state.currentSha = data.sha ?? null;
    els.currentPath.textContent = data.path;
    els.readonlyBadge.hidden = !isText;
    ctx.editor.hideConflict();
    if (state.editing) {
      // applyFile で別ファイルに切替 = 編集解除
      ctx.editor.exitEditMode();
    }
    ctx.preview.renderCurrentFile({ keepPlace });
    ctx.tree.highlightSelected(data.path);
    ctx.tree.expandAncestors(data.path);
    // **編集系はテキストでは落とす**（読み取り専用）。パスのコピーは種別を問わず使える
    ctx.editor.enableEditActions(!isText);
    ctx.editor.enableFileActions(true);
    ctx.preview.refreshToc();
  }

  /**
   * hash が指定されていれば、次フレームで該当 ID 要素までスクロールする。
   *
   * - hash が null / 空文字なら何もしない
   * - 編集モード中は preview が隠れているケースがあるため skip（URL/state は維持）
   * - Mermaid 図ありの md では描画完了前なので位置がズレる可能性あり（将来 Issue）
   * - behavior: "auto" (instant) を使う：ファイル切替直後は `renderCurrentFile` で
   *   scrollTop が一旦 0 にリセットされており、そこから "smooth" でスクロールすると
   *   「一瞬先頭が見えてから見出しまで滑る」という 2 段階の挙動になり違和感が出る。
   *   即時ジャンプなら初期位置の見え時間が最小化される。
   */
  /**
   * @param {string | null} hash
   * @returns {void}
   */
  function scrollIntoHash(hash) {
    if (!hash || state.editing) return;
    requestAnimationFrame(() => {
      const target = document.getElementById(hash);
      if (target) {
        target.scrollIntoView({ behavior: "auto", block: "start" });
      }
    });
  }

  /** @returns {string | null} */
  function unsavedText() {
    return state.dirty ? els.editor.value : null;
  }

  /**
   * 全てのファイル遷移の起点。
   *
   * mode:
   *   "push"    ユーザー操作によるファイル切替（tree クリック / リンククリック）。
   *             history.pushState で履歴を積む
   *   "replace" 初期化・URL からの復元。history.replaceState で履歴は増やさない
   *   "none"    ライブリロード等、履歴も URL も触らない
   *
   * loadFile が失敗した場合は URL も history も触らず status 表示のみ。
   *
   * 戻り値: 実際にファイルへ遷移/表示できたら true、編集中の破棄キャンセルや
   * 読み込み失敗で遷移しなかったら false (呼び出し側はこれを見て後続処理を分岐できる)。
   */
  /**
   * @param {string} path
   * @param {{ history?: "push" | "replace" | "none", hash?: string | null }} [options]
   * @returns {Promise<boolean>}
   */
  async function navigateTo(path, { history: mode = "push", hash = null } = {}) {
    if (mode === "push" && !ctx.editor.confirmLeaveEdit()) return false;
    ctx.preview.cancelJump();
    const agreedToDiscard = unsavedText();

    let data;
    try {
      data = await loadFile(path);
    } catch (err) {
      ctx.setStatus("error", t("status.openFailed", { path, msg: errorText(err) }));
      return false;
    }
    if (unsavedText() !== agreedToDiscard && !ctx.editor.confirmLeaveEdit()) return false;

    applyFile(data);
    ctx.mobile.showTopbar();
    scrollIntoHash(hash);
    // スマホ表示ではファイル選択後に sidebar overlay を自動で閉じる
    if (mode === "push") ctx.mobile.closeSidebarIfMobile();

    if (mode === "none") {
      ctx.setStatus("ok", t("status.showing", { path: data.path }));
      return true;
    }

    const url = buildUrl(data.path, hash);
    const navIndex = mode === "push" ? nextNavIndex() : currentNavIndex();
    const entry = { path: data.path, hash, navIndex };

    if (mode === "push") {
      window.history.pushState(entry, "", url);
    } else {
      window.history.replaceState(entry, "", url);
    }
    lastVisit++;
    browserIndex = navIndex;
    shown = entry;
    ownMove = null;
    settleAt(entry);

    ctx.setStatus("ok", t("status.showing", { path: data.path }));
    return true;
  }

  /** @returns {void} */
  function stopWaiting() {
    ownMove = null;
    const waiters = settledWaiters;
    settledWaiters = [];
    for (const resume of waiters) resume();
  }

  /** @returns {void} */
  function finishSettling() {
    settling = null;
    stopWaiting();
  }

  /** @returns {{ by: number, to: number } | null} */
  function moveNeeded() {
    const to = settling?.navIndex ?? null;
    if (browserIndex === null || to === null || browserIndex === to) return null;
    return { by: to - browserIndex, to };
  }

  /** @returns {void} */
  function moveToSettle() {
    ownMove = moveNeeded();
    if (!ownMove) {
      finishSettling();
      return;
    }
    settleTimer = setTimeout(stopWaiting, SETTLE_WAIT_MS);
    window.history.go(ownMove.by);
  }

  /**
   * @param {HistoryPlace | null} place
   * @returns {void}
   */
  function settleAt(place) {
    settling = place;
    clearTimeout(settleTimer);
    if (ownMove || moveNeeded()) settleTimer = setTimeout(moveToSettle, SETTLE_WAIT_MS);
    else finishSettling();
  }

  /**
   * @param {HistoryPlace} place
   * @returns {boolean}
   */
  function isOwnMove({ path, hash, navIndex }) {
    const from = browserIndex;
    browserIndex = navIndex;
    setNavIndex(navIndex);
    if (!settling) return false;
    const isSettled =
      navIndex === null
        ? ownMove !== null
        : navIndex === settling.navIndex && path === settling.path && hash === settling.hash;
    if (isSettled) {
      finishSettling();
      return true;
    }
    if (!ownMove || navIndex === settling.navIndex) return false;
    const isLate = navIndex === ownMove.to || (from !== null && navIndex === from + ownMove.by);
    if (isLate) ownMove = null;
    return isLate;
  }

  /**
   * popstate（戻る/進む）に対応する。
   *
   * 編集モード中に popstate が発火し、未保存変更があれば確認ダイアログを出す。
   * Cancel された場合は history.go(delta) で元のエントリにジャンプし戻す。
   */
  function wireHistoryNavigation() {
    window.addEventListener("popstate", async (ev) => {
      /** @type {HistoryPlace} */
      const target = ev.state ?? {
        path: getPathFromUrl(),
        hash: getHashFromUrl(),
        navIndex: null,
      };
      if (isOwnMove(target)) return;

      const visit = ++lastVisit;
      if (state.editing) {
        const canLeave = ctx.editor.confirmLeaveEdit();
        if (visit !== lastVisit) return;
        if (!canLeave) {
          // re-push しない（forward 履歴と scroll restoration を壊さないため）
          settleAt(shown);
          return;
        }
        ctx.editor.exitEditMode();
      }
      settleAt(target);

      if (!target.path) return;
      ctx.preview.cancelJump();
      if (settling) {
        await new Promise((resolve) => settledWaiters.push(() => resolve(undefined)));
      }
      try {
        const data = await loadFile(target.path);
        if (visit !== lastVisit) return;
        const canLeave = ctx.editor.confirmLeaveEdit();
        if (visit !== lastVisit) return;
        if (!canLeave) {
          settleAt(shown);
          return;
        }
        applyFile(data);
        shown = target;
        ctx.mobile.showTopbar();
        scrollIntoHash(target.hash);
        ctx.setStatus("ok", t("status.showing", { path: data.path }));
      } catch (err) {
        if (visit !== lastVisit) return;
        ctx.setStatus("error", t("status.openFailed", { path: target.path, msg: errorText(err) }));
      }
    });
  }

  /* ===== リンクナビゲーション ===== */

  /**
   * @param {string} url
   * @returns {void}
   */
  function showExternalLinkBanner(url) {
    pendingExternalUrl = url;
    els.externalLinkUrl.textContent = url;
    els.externalLinkUrl.title = url;
    els.externalLinkBanner.hidden = false;
    // 誤クリックで Enter 連打で開いてしまわないように、デフォルトは「閉じる」にフォーカス
    setTimeout(() => els.externalLinkCancel.focus(), 0);
  }

  function hideExternalLinkBanner() {
    pendingExternalUrl = null;
    els.externalLinkBanner.hidden = true;
    els.externalLinkUrl.textContent = "";
  }

  /**
   * @param {string} href
   * @returns {void}
   */
  function navigateInternal(href) {
    if (!state.currentPath) return;

    // `[X](other.md#見出し)` の hash 部分を分離して navigateTo に渡す
    const { path: hrefPath, hash } = splitHrefHash(href);
    const resolved = resolveRelativePath(state.currentPath, hrefPath);
    if (!resolved) {
      ctx.setStatus("error", t("status.fileNotFound", { href }));
      return;
    }

    // 拡張子なし fallback: foo → foo.md → foo.markdown → foo.mdx
    const candidates = state.fileButtons.has(resolved)
      ? [resolved]
      : [`${resolved}.md`, `${resolved}.markdown`, `${resolved}.mdx`];

    const hit = candidates.find((c) => state.fileButtons.has(c));
    if (!hit) {
      ctx.setStatus("error", t("status.fileNotFound", { href }));
      return;
    }

    navigateTo(hit, { history: "push", hash }).catch((err) =>
      ctx.setStatus("error", errorText(err)),
    );
  }

  function wireLinkNavigation() {
    els.preview.addEventListener("click", (ev) => {
      // `EventTarget` は `Element` とは限らないが、preview 内の click は常に要素。
      // **`instanceof` で絞らない** (実行時チェックを足すと挙動が変わる。理由は i18n.js)
      const a = /** @type {Element} */ (ev.target).closest("a");
      if (!a || !els.preview.contains(a)) return;
      const href = a.getAttribute("href");
      if (!href) return;

      // ページ内アンカーは既存挙動 (見出しジャンプ) に任せる
      if (isAnchor(href)) {
        ctx.preview.cancelJump();
        return;
      }

      // Issue #32 / #37: renderer 側で `target="_blank"` を付与した <a>
      // (画像 wrap, PDF rewrite) はブラウザネイティブの新タブ動作に任せる。
      // 左クリックだけでなく中クリック / Ctrl-Cmd-クリック / 右クリックの
      // 「リンクを新しいタブで開く」「リンクアドレスをコピー」もそのまま動く。
      if (a.target === "_blank") return;

      ev.preventDefault();

      // Issue #22: javascript: 以外の危険スキーム (vbscript / file / chrome-extension / data 等) も同じ扱い
      if (isUnsafeScheme(href)) {
        ctx.setStatus("error", t("status.blockedLink"));
        return;
      }

      if (isExternalUrl(href)) {
        showExternalLinkBanner(href);
        return;
      }

      navigateInternal(href);
    });

    els.externalLinkCancel.addEventListener("click", () => hideExternalLinkBanner());
    els.externalLinkOpen.addEventListener("click", () => {
      const url = pendingExternalUrl;
      hideExternalLinkBanner();
      if (url) {
        window.open(url, "_blank", "noopener,noreferrer");
      }
    });
  }

  /* ===== パスコピー (Issue #24, パス自体タップ — Issue #30) ===== */

  /**
   * クリップボードにテキストをコピーする。
   *
   * モダンブラウザでは `navigator.clipboard.writeText` を使うが、これは
   * Secure Context (HTTPS / localhost) でのみ公開される。yomi は LAN 越しに
   * HTTP で公開されるため (例: http://192.168.0.100:3944)、その経路では
   * `navigator.clipboard` が undefined になる。
   *
   * フォールバックとして、非表示 textarea を作って select → execCommand("copy")
   * を使う古典的手法を採用。`execCommand` は deprecated だが、現状すべての
   * 主要ブラウザで動作する (HTTP context でも OK)。将来 execCommand が消えた
   * 場合は、別途 modal でテキスト選択 UI を提供する形に切り替える。
   */
  /**
   * @param {string} text
   * @returns {Promise<void>}
   */
  async function copyTextToClipboard(text) {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return;
    }
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.left = "-9999px";
    ta.style.top = "0";
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    ta.setSelectionRange(0, text.length);
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } finally {
      document.body.removeChild(ta);
    }
    if (!ok) throw new Error(t("error.copyExec"));
  }

  function flashCopied() {
    els.currentPath.classList.add("is-copied");
    if (copyResetTimer) clearTimeout(copyResetTimer);
    copyResetTimer = setTimeout(() => {
      els.currentPath.classList.remove("is-copied");
      copyResetTimer = null;
    }, COPY_FEEDBACK_MS);
  }

  function wireCopyPath() {
    els.currentPath.addEventListener("click", async () => {
      if (!state.currentPath) return;
      try {
        await copyTextToClipboard(state.currentPath);
        flashCopied();
        ctx.setStatus("ok", t("status.pathCopied", { path: state.currentPath }));
      } catch (err) {
        ctx.setStatus("error", t("status.copyFailed", { msg: messageOf(err) }));
      }
    });
  }

  return {
    chooseInitialFile,
    loadFile,
    applyFile,
    navigateTo,
    scrollIntoHash,
    wireHistoryNavigation,
    wireLinkNavigation,
    hideExternalLinkBanner,
    wireCopyPath,
    copyTextToClipboard,
  };
}
