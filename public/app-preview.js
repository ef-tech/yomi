/**
 * プレビュー描画まわり (Issue #78 で app.js から分離)。
 *
 * 担当:
 *
 * - Mermaid の初期化と描画 (Issue #52 / #59 のセキュリティ設定を含む)
 * - 表示モード切替 (preview / split / md) とテーマ切替
 * - split モードのスクロール同期 (Issue #9)
 * - GFM タスクリストのチェックボックス (Issue #17)
 * - 目次 (TOC) の生成・開閉・追従ハイライト
 *
 * まとまりとしては「右ペインに出るもの」。テーマがここにあるのは、切り替えると
 * Mermaid を初期化し直して再描画する必要があるため (描画と不可分)。
 */

import {
  errorText,
  fetchJson,
  messageOf,
  sanitize,
  sanitizeFile,
  THEME_MODES,
  VIEW_MODES,
} from "./app-context.js";
import { isTopOverlay } from "./app-overlays.js";
import { t } from "./i18n.js";
import { MERMAID_SECURE_KEYS } from "./mermaid-config.js";
import { prefs } from "./prefs.js";
import { findHeadingLines, mapScrollTop } from "./scroll-sync.js";
import { toggleTaskInMarkdown } from "./task-list.js";
import { buildTocTree } from "./toc.js";
import hljs from "./vendor/highlight.js";
import mermaid from "./vendor/mermaid.js";

const DRAWING_WAIT_MS = 2000;

/** @typedef {"source" | "preview"} PaneName */

/** @param {import("./app-context.js").Ctx} ctx */
export function createPreview(ctx) {
  const { els, state } = ctx;

  const darkQuery = window.matchMedia("(prefers-color-scheme: dark)");

  // pair: { sourceY: number, previewY: number } の配列 (sourceY 昇順)
  /** @type {{ sourceY: number, previewY: number }[]} */
  let scrollSyncPairs = [];
  /** @type {{ name: PaneName, top: number, height: number, isTouched: boolean } | null} */
  let follower = null;
  /** @type {PaneName | null} */
  let pressedPane = null;
  let rebuildId = 0;
  /** @type {HTMLInputElement[]} */
  let shownTaskBoxes = [];
  /** @type {Promise<unknown>} */
  let drawing = Promise.resolve();
  /** @type {Promise<unknown>} */
  let readyToJump = Promise.resolve();
  let lastJump = 0;

  /* ===== Mermaid ===== */

  /**
   * @param {string} mode
   * @returns {"light" | "dark"}
   */
  function effectiveTheme(mode) {
    if (mode === "light") return "light";
    if (mode === "dark") return "dark";
    return darkQuery.matches ? "dark" : "light";
  }

  /**
   * @param {string} mode
   * @returns {void}
   */
  function initMermaid(mode) {
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      // Issue #59: init directive (`%%{init: ...}%%`) による CSS 注入を防ぐ。
      // securityLevel:"strict" の既定 secure リストは themeCSS 等の CSS 系キーを保護しないため、
      // 悪意ある md が themeCSS を上書きすると mermaid.run() が sanitize 後に生成する SVG の
      // <style> に任意 CSS が入る。インライン SVG の <style> は文書全体へ作用するため、
      // 属性セレクタ + background:url(...) で CSS exfiltration が成立してしまう。
      // 既定 secure (mermaid 11.x) に CSS 系キーを加えて directive での上書きを禁止する。
      secure: [...MERMAID_SECURE_KEYS],
      theme: effectiveTheme(mode) === "dark" ? "dark" : "default",
    });
  }

  function renderMermaid() {
    const drawn = drawDiagrams();
    drawing = Promise.all([drawing, drawn]);
    return drawn;
  }

  /** @returns {Promise<void>} */
  async function diagramsDrawn() {
    let waited;
    do {
      waited = drawing;
      await waited;
    } while (waited !== drawing);
  }

  /** @returns {Promise<void>} */
  async function drawDiagrams() {
    const nodes = /** @type {NodeListOf<HTMLElement>} */ (
      els.preview.querySelectorAll("pre.mermaid")
    );
    if (nodes.length === 0) return;
    try {
      await mermaid.run({ nodes });
    } catch (err) {
      console.error("Mermaid render error:", err);
      ctx.setStatus("error", t("status.mermaidError", { msg: messageOf(err) }));
    }
  }

  /**
   * ハイライト言語 ID として CSS クラスに載せてよい形か (Issue #155)。
   *
   * 値はサーバの allowlist (`src/util/text-ext.ts`) 由来なので現実には安全だが、
   * **`class` 属性へ値を流す唯一の経路**なので、ここでも形を確かめる
   * (`asset-ext.ts` が `isAssetExtension` を二重に掛けているのと同じ考え方)。
   *
   * @param {string | null} lang
   * @returns {lang is string}
   */
  function isSafeLanguageId(lang) {
    return typeof lang === "string" && /^[a-z0-9+#-]{1,32}$/.test(lang);
  }

  /**
   * テキストにシンタックスハイライトを当てる (Issue #155)。
   *
   * **`highlight.js` の出力もサニタイズしてから入れる。** ライブラリは入力を
   * エスケープして `<span class="hljs-*">` で包むだけなので本来は安全だが、
   * **利用者のファイルの中身が `innerHTML` に至る唯一の経路**なので、#21 / #59 で
   * 使っている DOMPurify を通してから入れる（`SANITIZE_CONFIG` は `class` を許可し
   * `<style>` と `style` 属性を落とすので、色は付いたまま注入経路だけが塞がる）。
   *
   * 失敗したときは何もしない —— 呼び出し元が `textContent` を入れた後なので、
   * **ハイライトが無いだけの素のテキスト**が残る。
   *
   * @param {HTMLElement} code
   * @returns {void}
   */
  function highlightTextView(code) {
    const lang = state.currentLang;
    // plaintext (`.txt` / `.csv` / ログ) に文法は無い。未登録の言語も素通しする
    if (!isSafeLanguageId(lang) || lang === "plaintext" || !hljs.getLanguage(lang)) return;
    try {
      const { value } = hljs.highlight(state.currentRaw, { language: lang, ignoreIllegals: true });
      code.innerHTML = sanitize(value);
    } catch (err) {
      // 色が付かないだけなので、利用者に出さずログに留める
      console.error("シンタックスハイライトに失敗しました:", messageOf(err));
    }
  }

  /**
   * テキストファイルを読み取り専用で描く (Issue #155)。
   *
   * **`innerHTML` を使わない。** 中身は利用者のファイルそのもので、HTML として解釈させる
   * 理由がない（#21 / #59 の経緯。サニタイズに頼るより、そもそも解釈させないほうが強い）。
   * `textContent` に入れればブラウザは文字として扱う。
   *
   * ハイライトは {@link highlightTextView} が当てる。**先に `textContent` を入れてから**
   * 当てるので、ハイライトが失敗しても素のテキストが残る。
   *
   * @returns {void}
   */
  function renderTextFile() {
    const pre = document.createElement("pre");
    pre.className = "text-view";
    const code = document.createElement("code");
    if (isSafeLanguageId(state.currentLang)) code.className = `language-${state.currentLang}`;
    code.textContent = state.currentRaw;
    highlightTextView(code);
    pre.appendChild(code);
    els.preview.replaceChildren(pre);
    // **テキスト表示にもコピーボタンを出す (Issue #165)。** DOM の形は Markdown 内の
    // コードブロックと同じ `pre > code` なので、同じ扱いにする
    ctx.codeCopy.decorate();
    els.preview.classList.add("is-text");
    // **表示モードは preview に固定する。** split / md は「ソースとプレビュー」を
    // 出し分けるものなので、raw しか無いテキストでは同じ中身が 2 つ並ぶだけになる。
    // `state.viewMode` は書き換えない —— 利用者が選んだモードは Markdown へ戻ったときに戻す
    // （固定は `applyViewMode` 側でも効くので、TOC の復帰などで書き換わることはない）
    els.contentBody.dataset.mode = "preview";
    setViewToggleEnabled(false);
  }

  /**
   * 表示モードの切替ボタンをまとめて有効・無効にする (Issue #155)。
   *
   * @param {boolean} enabled
   * @returns {void}
   */
  function setViewToggleEnabled(enabled) {
    for (const btn of els.toggleButtons) {
      /** @type {HTMLButtonElement} */ (btn).disabled = !enabled;
    }
    for (const btn of els.overflowViewBtns) {
      /** @type {HTMLButtonElement} */ (btn).disabled = !enabled;
    }
  }

  /**
   * プレビューへ HTML を差し込む唯一の入口 (Issue #165)。
   *
   * **`els.preview.innerHTML = …` を直に書かない。** 差し込みのたびに
   * `ctx.codeCopy.decorate()` が要るのに、書ける場所が散らばっていると**呼び忘れが起きる**
   * —— 実際 `app-editor.js` の保存後 (`saveEdit`) とサーバ版の取り込み
   * (`takeServerVersion`) が漏れており、**編集して保存した直後だけコピーボタンが消える**
   * という気づきにくい壊れ方をしていた。入口を 1 つにすれば、呼び忘れる場所が無くなる。
   *
   * @param {string} html **サニタイズ済み**の HTML（呼び出し側が `sanitize()` を通す）
   * @returns {void}
   */
  function setPreviewHtml(html) {
    els.preview.innerHTML = html;
    drawing = Promise.resolve();
    readyToJump = Promise.resolve();
    shownTaskBoxes = taskCheckboxesIn(els.preview);
    // **サニタイズ後の DOM に後付けする。** HTML 文字列へ混ぜると
    // サニタイザ (#21 / #59) の許可設定を広げることになる
    ctx.codeCopy.decorate();
    ctx.imageFit.decorate();
    wireTaskCheckboxes();
  }

  /**
   * @param {{ keepPlace?: boolean }} [options]
   * @returns {void}
   */
  function renderCurrentFile({ keepPlace = false } = {}) {
    showCurrentFile();
    if (keepPlace) {
      ctx.place.hold();
      return;
    }
    ctx.place.forget();
    follower = null;
    els.source.scrollTop = 0;
    els.preview.scrollTop = 0;
  }

  /** @returns {void} */
  function showCurrentFile() {
    els.source.textContent = state.currentRaw;

    if (state.currentKind === "text") {
      renderTextFile();
      // 見出しが無いので同期する対がない（残しておくと前のファイルの対で飛ぶ）
      scrollSyncPairs = [];
      return;
    }

    els.preview.classList.remove("is-text");
    setPreviewHtml(state.currentHtml);
    // テキストから戻ってきたときに、利用者が選んでいたモードへ復帰する
    els.contentBody.dataset.mode = state.viewMode;
    setViewToggleEnabled(true);
    if (state.viewMode !== "md") {
      renderMermaid()
        .catch(() => {})
        .finally(() => rebuildScrollSyncPairs());
    } else {
      rebuildScrollSyncPairs();
    }
  }

  /** @returns {void} */
  function redrawWithTheme() {
    if (!state.currentHtml || state.viewMode === "md") return;
    ctx.place.remember();
    renderCurrentFile({ keepPlace: true });
    refreshToc();
  }

  /** OS のダーク設定が変わったら、テーマが auto のときだけ追従する。 */
  function wireSystemThemeFollow() {
    darkQuery.addEventListener("change", () => {
      if (state.themeMode !== "auto") return;
      initMermaid(state.themeMode);
      redrawWithTheme();
    });
  }

  /* ===== Issue #9: split mode スクロール同期 ===== */

  function rebuildScrollSyncPairs() {
    cancelAnimationFrame(rebuildId);
    rebuildId = 0;
    scrollSyncPairs = [];
    if (!state.currentRaw) return;
    const headingLines = findHeadingLines(state.currentRaw);
    if (headingLines.length === 0) return;
    // preview 側の data-line 付き要素を line→Y で索引化
    const previewHeadings = /** @type {NodeListOf<HTMLElement>} */ (
      els.preview.querySelectorAll("[data-line]")
    );
    const previewLineToY = new Map();
    for (const el of previewHeadings) {
      const line = Number(el.dataset.line);
      if (Number.isFinite(line)) previewLineToY.set(line, el.offsetTop);
    }
    // source 側の行 → Y の換算 (scrollHeight / 全行数 で line 高さを推定)
    const totalLines = state.currentRaw.split("\n").length;
    if (totalLines <= 0 || els.source.scrollHeight <= 0) return;
    const lineHeightPx = els.source.scrollHeight / totalLines;

    const pairs = [];
    for (const line of headingLines) {
      const previewY = previewLineToY.get(line);
      if (previewY === undefined) continue;
      const sourceY = (line - 1) * lineHeightPx;
      pairs.push({ sourceY, previewY });
    }
    pairs.sort((a, b) => a.sourceY - b.sourceY);
    scrollSyncPairs = pairs;
    if (follower && isWhereFollowed(follower)) follower.height = els[follower.name].scrollHeight;
  }

  function isScrollSyncActive() {
    return state.viewMode === "split" && !state.editing && state.scrollSyncEnabled;
  }

  /**
   * @param {PaneName} name
   * @returns {void}
   */
  function follow(name) {
    const { scrollTop, scrollHeight } = els[name];
    follower = { name, top: scrollTop, height: scrollHeight, isTouched: false };
  }

  /**
   * @param {{ name: PaneName, top: number }} followed
   * @returns {boolean}
   */
  function isWhereFollowed({ name, top }) {
    return Math.abs(els[name].scrollTop - top) < 1;
  }

  /** @returns {void} */
  function acceptRedraw() {
    if (!follower || follower.isTouched) return;
    const { name, height } = follower;
    if (els[name].scrollHeight !== height) follow(name);
  }

  /**
   * @param {PaneName} name
   * @returns {boolean}
   */
  function isFollowing(name) {
    acceptRedraw();
    return follower?.name === name && isWhereFollowed(follower);
  }

  /**
   * @param {PaneName} name
   * @returns {void}
   */
  function onScroll(name) {
    if (!ctx.place.isUserScroll(name) || !isScrollSyncActive()) {
      follower = null;
      return;
    }
    if (rebuildId) rebuildScrollSyncPairs();
    if (scrollSyncPairs.length === 0 || isFollowing(name)) return;
    const isSource = name === "source";
    const other = isSource ? "preview" : "source";
    const pairs = scrollSyncPairs
      .map(({ sourceY, previewY }) =>
        isSource ? { from: sourceY, to: previewY } : { from: previewY, to: sourceY },
      )
      .sort((a, b) => a.from - b.from);
    els[other].scrollTop = mapScrollTop(els[name].scrollTop, pairs);
    follow(other);
  }

  /**
   * @param {PaneName} name
   * @returns {void}
   */
  function expectMove(name) {
    if (follower?.name !== name) return;
    acceptRedraw();
    follower.isTouched = true;
  }

  /**
   * @param {EventTarget | null} target
   * @returns {PaneName | null}
   */
  function paneOf(target) {
    const node = /** @type {Node | null} */ (target);
    if (els.source.contains(node)) return "source";
    return els.preview.contains(node) ? "preview" : null;
  }

  /**
   * @param {Event} ev
   * @returns {void}
   */
  function onUserInput({ type, target }) {
    const name = paneOf(target) ?? (type === "keydown" ? pressedPane : null);
    if (type === "pointerdown") pressedPane = name;
    if (name) expectMove(name);
  }

  /** @returns {void} */
  function onHeightChange() {
    cancelAnimationFrame(rebuildId);
    rebuildId = requestAnimationFrame(() => {
      if (isScrollSyncActive()) rebuildScrollSyncPairs();
    });
  }

  function wireScrollSync() {
    els.source.addEventListener("scroll", () => onScroll("source"), { passive: true });
    els.preview.addEventListener("scroll", () => onScroll("preview"), { passive: true });
    for (const type of ["wheel", "pointerdown", "keydown"]) {
      document.addEventListener(type, onUserInput, { passive: true, capture: true });
    }
    new ResizeObserver(onHeightChange).observe(els.preview);
    for (const type of ["load", "error"]) {
      els.preview.addEventListener(type, onHeightChange, { capture: true });
    }
  }

  /* ===== 表示モード切替 ===== */

  function saveViewMode() {
    prefs.viewMode.save(state.viewMode);
  }

  /**
   * @param {string} mode
   * @returns {void}
   */
  function applyViewMode(mode) {
    state.viewMode = mode;
    // **テキスト表示中は画面を preview に固定する (Issue #155)。** `state.viewMode` は
    // 更新しておき、Markdown へ戻ったときに `renderCurrentFile` が反映する。
    // ここで守らないと、**TOC の一時 preview 切替からの復帰**（`applyTocVisibility` が
    // 保存済みモードで `applyViewMode` を呼ぶ）がテキスト表示中に走ったときに、
    // ソースペインが出てしまう（ハイライトの無い `#source` 側が見える）。
    els.contentBody.dataset.mode = state.currentKind === "text" ? "preview" : mode;
    for (const btn of els.toggleButtons) {
      const active = btn.dataset.mode === mode;
      btn.setAttribute("aria-selected", active ? "true" : "false");
    }
    // Issue #30: スマホ用 overflow menu 内の表示モードボタンも同期
    for (const btn of els.overflowViewBtns) {
      const active = btn.dataset.mode === mode;
      btn.setAttribute("aria-pressed", active ? "true" : "false");
    }
    // Issue #9: split に切り替わる/中身が再レイアウトされるタイミングで pair を再構築
    // (DOM 反映待ちのため次フレーム)
    if (mode === "split") {
      requestAnimationFrame(() => rebuildScrollSyncPairs());
    }
  }

  /**
   * 表示モードを選ぶ。**PC のトグルとスマホの ⋮ メニューが共有する**
   * (入口が違うだけで挙動は同じ)。不正値・同一モードは無視する。
   */
  /**
   * @param {string | null | undefined} mode
   * @returns {void}
   */
  function selectViewMode(mode) {
    if (!mode || !VIEW_MODES.includes(mode)) return;
    // **テキスト表示中は preview 固定 (Issue #155)。** ボタンは無効化してあるが、
    // ショートカットや ⋮ メニュー経由でも同じ判断になるようここでも止める
    if (state.currentKind === "text") return;
    if (state.viewMode === mode) return;
    cancelJump();
    // ユーザが手動で viewMode を変えたなら、TOC による一時的な preview override は破棄
    // (後から TOC を閉じても、ユーザの選択を尊重する)
    state.tocPreviewOverride = false;
    applyViewMode(mode);
    saveViewMode();
    if (state.currentHtml && mode !== "md") {
      renderMermaid().catch(() => {});
    }
  }

  function wireViewToggle() {
    for (const btn of els.toggleButtons) {
      btn.addEventListener("click", () => selectViewMode(btn.dataset.mode));
    }
  }

  /* ===== テーマ切替 ===== */

  function saveThemeMode() {
    prefs.themeMode.save(state.themeMode);
  }

  /**
   * @param {string} mode
   * @returns {void}
   */
  function applyThemeMode(mode) {
    state.themeMode = mode;
    if (mode === "auto") {
      document.documentElement.removeAttribute("data-theme");
    } else {
      document.documentElement.setAttribute("data-theme", mode);
    }
    for (const btn of els.themeButtons) {
      const active = btn.dataset.themeMode === mode;
      btn.setAttribute("aria-pressed", active ? "true" : "false");
    }
    // Issue #30: スマホ用 overflow menu 内のテーマボタンも同期
    for (const btn of els.overflowThemeBtns) {
      const active = btn.dataset.themeMode === mode;
      btn.setAttribute("aria-pressed", active ? "true" : "false");
    }
  }

  /** テーマを選ぶ。**PC のトグルとスマホの ⋮ メニューが共有する**。 */
  /**
   * @param {string | null | undefined} mode
   * @returns {void}
   */
  function selectThemeMode(mode) {
    if (!mode || !THEME_MODES.includes(mode)) return;
    if (state.themeMode === mode) return;
    applyThemeMode(mode);
    saveThemeMode();
    initMermaid(mode);
    redrawWithTheme();
  }

  function wireThemeToggle() {
    for (const btn of els.themeButtons) {
      btn.addEventListener("click", () => selectThemeMode(btn.dataset.themeMode));
    }
  }

  /* ===== インタラクティブ チェックボックス (Issue #17) ===== */

  /**
   * @typedef {{ line: number, checked: boolean }} TaskToggle
   * @typedef {object} TaskSaves
   * @property {TaskToggle[]} unsaved
   * @property {string[]} replacedShas
   * @property {import("./api-types.js").MarkdownFileResponse | null} latest
   * @property {Promise<boolean>} finished
   */
  /** @type {Map<string, TaskSaves>} */
  const taskSavesByPath = new Map();

  /**
   * @param {string} path
   * @returns {TaskSaves | null}
   */
  function pendingTaskSaves(path) {
    return taskSavesByPath.get(path) ?? null;
  }

  /** @returns {boolean} */
  function hasUnsavedTasks() {
    return taskSavesByPath.size > 0;
  }

  /**
   * @param {Event} ev
   * @returns {void}
   */
  function onTaskCheckboxToggle(ev) {
    const target = /** @type {HTMLInputElement} */ (ev.currentTarget);
    const path = state.currentPath;
    if (!path || state.editing) {
      target.checked = !target.checked;
      return;
    }

    const toggle = { line: taskLineOf(target), checked: target.checked };
    const running = taskSavesByPath.get(path);
    if (running) {
      running.unsaved.push(toggle);
      return;
    }

    /** @type {TaskSaves} */
    const saves = {
      unsaved: [toggle],
      replacedShas: [],
      latest: null,
      finished: Promise.resolve(true),
    };
    taskSavesByPath.set(path, saves);
    saves.finished = saveTasksInOrder(path, saves).finally(() => taskSavesByPath.delete(path));
  }

  /**
   * @param {string} path
   * @param {TaskSaves} saves
   * @returns {Promise<boolean>}
   */
  async function saveTasksInOrder(path, saves) {
    const { unsaved, replacedShas } = saves;
    let raw = state.currentRaw;
    let sha = state.currentSha;

    while (unsaved[0]) {
      const { body, newChecked } = toggleTaskInMarkdown(raw, unsaved[0].line);
      /** @type {{ path: string, body: string, baseSha?: string }} */
      const payload = { path, body };
      if (sha) payload.baseSha = sha;

      try {
        if (newChecked === null) throw new Error(t("status.taskLocateFailed"));
        /** @type {import("./api-types.js").MarkdownFileResponse} */
        const data = await fetchJson("/api/file", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        if (sha) replacedShas.push(sha);
        raw = data.raw;
        sha = data.sha;
        saves.latest = data;
        unsaved.shift();
        if (state.currentPath === path) applySavedTask(data, newChecked);
      } catch (err) {
        unsaved.length = 0;
        reportTaskSaveError(path, body, err);
        return false;
      }
    }
    return true;
  }

  /**
   * @param {import("./api-types.js").MarkdownFileResponse} data
   * @param {boolean} newChecked
   * @returns {void}
   */
  function applySavedTask(data, newChecked) {
    state.currentRaw = data.raw;
    state.currentHtml = sanitizeFile(data);
    state.currentSha = data.sha;
    els.source.textContent = data.raw;
    ctx.editor.hideConflict();
    if (!showSavedChecks()) ctx.document.applyFile(data, { keepPlace: true });
    ctx.setStatus(
      "ok",
      t("status.taskUpdated", {
        path: data.path,
        state: newChecked ? t("task.on") : t("task.off"),
      }),
    );
  }

  /**
   * @param {string} path
   * @param {string} body
   * @param {unknown} err
   * @returns {void}
   */
  function reportTaskSaveError(path, body, err) {
    if (state.currentPath !== path) {
      ctx.setStatus("error", t("status.taskSaveFailed", { path, msg: errorText(err) }));
      return;
    }
    showSavedChecks();
    const e = /** @type {import("./app-context.js").ApiError} */ (err);
    if (e.status === 409 && e.payload) {
      ctx.editor.showConflict(/** @type {any} */ (e.payload), body);
      ctx.setStatus("error", t("status.conflict"));
    } else {
      ctx.setStatus("error", t("status.saveFailed", { msg: errorText(err) }));
    }
  }

  /**
   * @param {ParentNode} root
   * @returns {HTMLInputElement[]}
   */
  function taskCheckboxesIn(root) {
    return Array.from(root.querySelectorAll('input[type="checkbox"]'));
  }

  /**
   * @param {HTMLInputElement} box
   * @returns {number}
   */
  function taskLineOf(box) {
    return Number(box.dataset.taskLine);
  }

  /** @returns {boolean} */
  function showSavedChecks() {
    const template = document.createElement("template");
    template.innerHTML = state.currentHtml;
    const saved = taskCheckboxesIn(template.content);
    const isSameTasks =
      saved.length === shownTaskBoxes.length &&
      saved.every((box, i) => box.dataset.taskLine === shownTaskBoxes[i]?.dataset.taskLine);
    if (!isSameTasks) return false;
    shownTaskBoxes.forEach((box, i) => {
      box.checked = saved[i]?.checked ?? false;
    });
    showUnsavedToggles();
    return true;
  }

  /** @returns {void} */
  function showUnsavedToggles() {
    const unsaved = taskSavesByPath.get(state.currentPath ?? "")?.unsaved ?? [];
    for (const { line, checked } of unsaved) {
      const box = shownTaskBoxes.find((candidate) => taskLineOf(candidate) === line);
      if (box) box.checked = checked;
    }
  }

  /**
   * プレビュー内の `<input type="checkbox">` (GFM タスクリスト) を
   * クリック可能にする。
   *
   * setPreviewHtml で innerHTML が書き換わるたびに呼ぶ。listener は DOM 削除と
   * 同時に消えるので重複 attach はしないが、enter/exit edit からも呼ぶため
   * 念のため removeEventListener してから addEventListener する。
   *
   * 編集モード中は disabled = true でクリック不可（編集モード優先）。
   */
  function wireTaskCheckboxes() {
    for (const box of shownTaskBoxes) {
      box.disabled = state.editing || !box.dataset.taskLine;
      box.removeEventListener("change", onTaskCheckboxToggle);
      box.addEventListener("change", onTaskCheckboxToggle);
    }
    showUnsavedToggles();
  }

  /* ===== TOC (目次) ===== */

  function teardownTocObserver() {
    if (state.tocObserver) {
      state.tocObserver.disconnect();
      state.tocObserver = null;
    }
  }

  /**
   * @param {HTMLElement} previewEl
   * @returns {{ level: number, text: string, id: string, el: Element }[]}
   */
  function collectHeadings(previewEl) {
    return Array.from(previewEl.querySelectorAll("h1, h2, h3, h4, h5, h6")).map((el) => ({
      level: Number(el.tagName.substring(1)),
      text: el.textContent ?? "",
      id: el.id,
      el,
    }));
  }

  /**
   * @param {string} id
   * @returns {Promise<void>}
   */
  async function jumpToHeading(id) {
    const jump = ++lastJump;
    if (ctx.mobileQuery.matches) {
      closeTocToRead();
      await readyToJump;
      if (jump !== lastJump) return;
    }
    ctx.place.release();
    expectMove("preview");
    document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  /** @returns {void} */
  function cancelJump() {
    lastJump++;
  }

  /** @returns {void} */
  function closeTocToRead() {
    const wasMdView = state.viewMode === "md" || state.tocPreviewOverride;
    if (state.viewMode === "md") applyViewMode("preview");
    state.tocPreviewOverride = false;
    applyTocVisibility(false);
    if (!wasMdView) return;
    ctx.mobile.showTopbar();
    renderMermaid().catch(() => {});
    readyToJump = Promise.race([
      diagramsDrawn(),
      new Promise((resolve) => setTimeout(resolve, DRAWING_WAIT_MS)),
    ]);
  }

  /**
   * @param {import("./toc.js").TocNode} node
   * @returns {HTMLLIElement}
   */
  function renderTocNode(node) {
    const li = document.createElement("li");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `toc-entry toc-level-${node.level}`;
    btn.textContent = node.text;
    btn.title = node.text;
    btn.addEventListener("click", () => jumpToHeading(node.id));
    state.tocEntries.set(node.id, btn);
    li.appendChild(btn);

    if (node.children.length > 0) {
      const ul = document.createElement("ul");
      for (const child of node.children) ul.appendChild(renderTocNode(child));
      li.appendChild(ul);
    }
    return li;
  }

  /**
   * @param {import("./toc.js").TocNode[]} tree
   * @returns {void}
   */
  function renderTocTree(tree) {
    state.tocEntries.clear();
    els.tocList.innerHTML = "";

    if (tree.length === 0) {
      const empty = document.createElement("p");
      empty.className = "toc-empty";
      empty.textContent = t("toc.empty");
      els.tocList.appendChild(empty);
      return;
    }

    const ul = document.createElement("ul");
    for (const node of tree) ul.appendChild(renderTocNode(node));
    els.tocList.appendChild(ul);
  }

  /**
   * @param {{ level: number, text: string, id: string, el: Element }[]} headings
   * @param {number} maxLevel
   * @returns {void}
   */
  function setupTocHighlight(headings, maxLevel) {
    teardownTocObserver();
    if (headings.length === 0) return;

    // ビューポート上端 10%-20% の帯に入った heading を current にする。
    // 同時に複数 entry が intersect する場合は、ビューポート上端に最も近いものを優先。
    const visible = new Map(); // id -> intersectionTop (boundingClientRect.top)

    state.tocObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const id = entry.target.id;
          if (entry.isIntersecting) {
            visible.set(id, entry.boundingClientRect.top);
          } else {
            visible.delete(id);
          }
        }
        // top に最も近い (= |top| が小さい) heading を current に
        let best = null;
        let bestDist = Number.POSITIVE_INFINITY;
        for (const [id, top] of visible) {
          const dist = Math.abs(top);
          if (dist < bestDist) {
            best = id;
            bestDist = dist;
          }
        }
        for (const [id, btn] of state.tocEntries) {
          btn.classList.toggle("is-active", id === best);
        }
      },
      {
        root: els.preview,
        rootMargin: "-10% 0px -80% 0px",
        threshold: [0, 1],
      },
    );

    for (const h of headings) {
      if (h.level > maxLevel) continue;
      if (h.el) state.tocObserver.observe(h.el);
    }
  }

  function refreshToc() {
    if (!state.tocVisible) return;
    const headings = collectHeadings(els.preview);
    const maxLevel = state.tocExpandLevel === "h6" ? 6 : 3;
    const tree = buildTocTree(headings, maxLevel);
    renderTocTree(tree);
    setupTocHighlight(headings, maxLevel);
  }

  function updateExpandToggleUi() {
    const isExpanded = state.tocExpandLevel === "h6";
    els.tocExpandToggle.setAttribute("aria-pressed", isExpanded ? "true" : "false");
    els.tocExpandToggle.textContent = isExpanded ? t("toc.collapseH4") : t("toc.expandH4");
    // title も状態に追従させる (data-i18n-title は常に展開側なので、ここで上書き)
    els.tocExpandToggle.title = isExpanded ? t("toc.collapseH4.title") : t("toc.expandH4.title");
  }

  /**
   * @param {boolean} visible
   * @param {{ persist?: boolean }} [options]
   * @returns {void}
   */
  function applyTocVisibility(visible, { persist = true } = {}) {
    state.tocVisible = visible;
    els.tocPanel.hidden = !visible;
    els.tocBtn.setAttribute("aria-pressed", visible ? "true" : "false");
    if (persist) prefs.tocVisible.save(visible);
    // preview override は「ユーザが TOC を明示的に閉じた (persist=true)」時のみ戻す。
    // persist=false の呼び出し (編集モード進入時の一時退避等) では override 状態を保持する。
    if (!visible && persist && state.tocPreviewOverride) {
      const stored = prefs.viewMode.load();
      if (stored && VIEW_MODES.includes(stored)) {
        applyViewMode(stored);
      }
      state.tocPreviewOverride = false;
    }
    if (visible) {
      cancelJump();
      refreshToc();
    } else {
      teardownTocObserver();
      state.tocEntries.clear();
    }
  }

  function toggleToc() {
    if (state.tocVisible) {
      applyTocVisibility(false);
      return;
    }
    // md モードで TOC を開いた場合: 一時的に preview に切替 (localStorage は更新しない)
    if (state.viewMode === "md") {
      state.tocPreviewOverride = true;
      applyViewMode("preview");
      renderMermaid().catch(() => {});
    }
    applyTocVisibility(true);
  }

  function wireTocActions() {
    els.tocBtn.disabled = true;
    els.tocBtn.addEventListener("click", () => toggleToc());
    els.tocClose.addEventListener("click", () => applyTocVisibility(false));
    els.preview.addEventListener("wheel", cancelJump, { passive: true });
    els.preview.addEventListener("touchmove", cancelJump, { passive: true });
    // **Esc で閉じる (Issue #135)。** スマホ幅では全画面パネルになるのに閉じる導線が
    // `×` ボタンしか無く、他の全画面パネルと作法が揃っていなかった。
    // 優先順位の判定は `app-overlays.js` に一本化してある (Issue #112)
    document.addEventListener("keydown", (ev) => {
      if (ev.key !== "Escape") return;
      if (!isTopOverlay("tocPanel", els)) return;
      // もう誰かが Esc を消費していたら譲る (Issue #112)
      if (ev.defaultPrevented) return;
      // **必ず奪う。** 奪わないと、後続のハンドラが「まだ誰も処理していない」と見て
      // 同じ Esc でもう 1 枚閉じる
      ev.preventDefault();
      applyTocVisibility(false);
    });
    els.tocExpandToggle.addEventListener("click", () => {
      const next = state.tocExpandLevel === "h3" ? "h6" : "h3";
      state.tocExpandLevel = next;
      prefs.tocExpandLevel.save(next);
      updateExpandToggleUi();
      refreshToc();
    });
    updateExpandToggleUi();
    applyTocVisibility(state.tocVisible, { persist: false });
  }

  return {
    setPreviewHtml,
    initMermaid,
    renderMermaid,
    diagramsDrawn,
    renderCurrentFile,
    renderTextFile,
    setViewToggleEnabled,
    wireSystemThemeFollow,
    rebuildScrollSyncPairs,
    wireScrollSync,
    applyViewMode,
    saveViewMode,
    selectViewMode,
    wireViewToggle,
    applyThemeMode,
    saveThemeMode,
    selectThemeMode,
    wireThemeToggle,
    wireTaskCheckboxes,
    pendingTaskSaves,
    hasUnsavedTasks,
    wireTocActions,
    toggleToc,
    cancelJump,
    applyTocVisibility,
    refreshToc,
    updateExpandToggleUi,
  };
}
