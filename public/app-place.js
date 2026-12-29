import { mapLines } from "./line-map.js";

/**
 * @typedef {{ line: number, top: number }} Mark
 * @typedef {{
 *   el: HTMLElement,
 *   findMarks: () => Mark[],
 *   topOf: (line: number) => number | null,
 *   scrollTop: number,
 *   marks: Mark[],
 *   placed: { top: number, height: number } | null,
 * }} Pane
 */

/** @param {import("./app-context.js").Ctx} ctx */
export function createPlace(ctx) {
  const { els, state } = ctx;

  let raw = "";
  let holdId = 0;
  let isHolding = false;
  /** @type {WeakMap<HTMLImageElement, Promise<unknown>>} */
  const loads = new WeakMap();
  const resizes = new ResizeObserver(() => {
    if (isHolding) keep();
  });

  /** @type {Record<"preview" | "source", Pane>} */
  const panes = {
    preview: {
      el: els.preview,
      findMarks: findHeadingMarks,
      topOf: headingTop,
      scrollTop: 0,
      marks: [],
      placed: null,
    },
    source: {
      el: els.source,
      findMarks: findSourceMarks,
      topOf: sourceLineTop,
      scrollTop: 0,
      marks: [],
      placed: null,
    },
  };

  /**
   * @param {Element | Range} target
   * @param {HTMLElement} pane
   * @returns {number}
   */
  function topIn(target, pane) {
    return target.getBoundingClientRect().top - pane.getBoundingClientRect().top;
  }

  /**
   * @param {HTMLElement} pane
   * @returns {number}
   */
  function seenHeight(pane) {
    return Math.min(pane.clientHeight, window.innerHeight - pane.getBoundingClientRect().top);
  }

  /** @returns {Mark[]} */
  function findHeadingMarks() {
    const headings = /** @type {NodeListOf<HTMLElement>} */ (
      els.preview.querySelectorAll("[data-line]")
    );
    const marks = Array.from(headings, (el) => ({
      line: Number(el.dataset.line),
      top: topIn(el, els.preview),
    }));
    const height = seenHeight(els.preview);
    const visible = marks.filter(({ top }) => top >= 0 && top < height);
    const above = marks.filter(({ top }) => top < 0).reverse();
    return [...visible, ...above];
  }

  /**
   * @param {number} line
   * @returns {number | null}
   */
  function headingTop(line) {
    const heading = els.preview.querySelector(`[data-line="${line}"]`);
    return heading && topIn(heading, els.preview);
  }

  /** @returns {{ text: Text | null, starts: number[] }} */
  function sourceLines() {
    const text = /** @type {Text | null} */ (els.source.firstChild);
    const starts = [0];
    for (const { index, 0: lineBreak } of (text?.data ?? "").matchAll(/\r\n?|\n/g)) {
      starts.push(index + lineBreak.length);
    }
    return { text, starts };
  }

  /**
   * @param {{ text: Text | null, starts: number[] }} source
   * @param {number} line
   * @returns {number | null}
   */
  function lineTop({ text, starts }, line) {
    const start = starts[line - 1];
    if (!text || start === undefined || start >= text.length) return null;
    const range = document.createRange();
    range.setStart(text, start);
    range.setEnd(text, start + 1);
    return topIn(range, els.source);
  }

  /** @returns {Mark[]} */
  function findSourceMarks() {
    const source = sourceLines();
    const lines = state.currentRaw
      .split(/\r\n?|\n/)
      .flatMap((text, i) => (text.trim() === "" ? [] : [i + 1]));
    let first = 0;
    let end = lines.length;
    while (first < end) {
      const middle = (first + end) >> 1;
      if ((lineTop(source, lines[middle] ?? 0) ?? 0) < 0) first = middle + 1;
      else end = middle;
    }
    const height = seenHeight(els.source);
    /** @type {Mark[]} */
    const marks = [];
    for (const line of lines.slice(first)) {
      const top = lineTop(source, line);
      if (top === null || top >= height) break;
      marks.push({ line, top });
    }
    return marks;
  }

  /**
   * @param {number} line
   * @returns {number | null}
   */
  function sourceLineTop(line) {
    return lineTop(sourceLines(), line);
  }

  /**
   * @param {HTMLElement} el
   * @returns {boolean}
   */
  function isShown(el) {
    return el.clientHeight > 0;
  }

  /**
   * @param {Pane} pane
   * @returns {boolean}
   */
  function isWherePlaced({ el, placed }) {
    return placed !== null && Math.abs(el.scrollTop - placed.top) <= 1;
  }

  /** @returns {void} */
  function remember() {
    raw = state.currentRaw;
    for (const pane of Object.values(panes)) {
      const { el } = pane;
      if (!isShown(el)) continue;
      if (isWherePlaced(pane) && (isHolding || raw.trim() === "")) continue;
      const difference = pane.scrollTop - el.scrollTop;
      const rounded = Math.abs(difference) < 1 ? difference : 0;
      pane.scrollTop = el.scrollTop + rounded;
      pane.marks = pane.findMarks().map(({ line, top }) => ({ line, top: top - rounded }));
    }
  }

  /** @returns {Promise<void>} */
  async function hold() {
    moveMarksTo(state.currentRaw);
    const id = ++holdId;
    const images = Array.from(els.preview.querySelectorAll("img"));
    stopHolding();
    setHolding(true);
    for (const block of els.preview.children) resizes.observe(block);
    keep();
    await Promise.all([ctx.preview.diagramsDrawn(), ...images.map(loadFinished)]);
    if (id !== holdId || !isHolding) return;
    keep();
    stopHolding();
  }

  /**
   * @param {HTMLImageElement} img
   * @returns {Promise<unknown>}
   */
  function loadFinished(img) {
    const waiting = loads.get(img);
    if (waiting) return waiting;
    if (img.complete) return Promise.resolve();
    const finished = new Promise((resolve) => {
      img.addEventListener("load", resolve, { once: true });
      img.addEventListener("error", resolve, { once: true });
    });
    loads.set(img, finished);
    return finished;
  }

  /**
   * @param {string} newRaw
   * @returns {void}
   */
  function moveMarksTo(newRaw) {
    if (Object.values(panes).some(({ marks }) => marks.length > 0)) {
      const newLineOf = mapLines(raw, newRaw);
      for (const pane of Object.values(panes)) {
        pane.marks = pane.marks.flatMap(({ line, top }) => {
          const newLine = newLineOf(line);
          return newLine === null ? [] : [{ line: newLine, top }];
        });
      }
    }
    raw = newRaw;
  }

  /** @returns {void} */
  function keep() {
    for (const pane of Object.values(panes)) {
      const { el, marks, topOf } = pane;
      if (!isShown(el)) continue;
      for (const { line, top } of marks) {
        const newTop = topOf(line);
        if (newTop === null) continue;
        pane.scrollTop = el.scrollTop + newTop - top;
        break;
      }
      el.scrollTop = pane.scrollTop;
      pane.placed = { top: el.scrollTop, height: el.scrollHeight };
    }
  }

  /** @returns {void} */
  function stopHolding() {
    setHolding(false);
    resizes.disconnect();
  }

  /**
   * @param {boolean} holding
   * @returns {void}
   */
  function setHolding(holding) {
    isHolding = holding;
    for (const { el } of Object.values(panes)) el.style.overflowAnchor = holding ? "none" : "";
  }

  /** @returns {void} */
  function release() {
    stopHolding();
    for (const pane of Object.values(panes)) pane.placed = null;
  }

  /** @returns {void} */
  function forget() {
    release();
    for (const pane of Object.values(panes)) {
      pane.scrollTop = 0;
      pane.marks = [];
    }
  }

  /**
   * @param {"preview" | "source"} name
   * @returns {boolean}
   */
  function isUserScroll(name) {
    const pane = panes[name];
    if (!isHolding && !pane.placed) return true;
    if (isWherePlaced(pane)) return false;
    if (isHolding && pane.placed && pane.el.scrollHeight !== pane.placed.height) {
      keep();
      return false;
    }
    release();
    return true;
  }

  /** @returns {void} */
  function wire() {
    for (const { el } of Object.values(panes)) {
      el.addEventListener("wheel", release, { passive: true });
      el.addEventListener("touchmove", release, { passive: true });
    }
  }

  return { remember, hold, release, forget, isUserScroll, wire };
}
