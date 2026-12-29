/**
 * URL / 履歴ナビゲーションの純関数ユーティリティ。
 *
 * - URL クエリ `?path=foo.md` を "現在開いているファイル" の single source of truth とする
 * - history.state には { path, hash, navIndex } を保存し、popstate での復元・編集モード
 *   キャンセル時の history.go(delta) 計算に使う
 * - navIndex は履歴の中での位置。戻る / 進む / リロードのたびに、着いた entry の
 *   history.state.navIndex に合わせ、次に積む entry はその +1 になる
 */

const PARAM = "path";

/**
 * URL クエリ `?path=foo.md` から開いているファイルのパスを取得する。
 *
 * @param {{ search: string } | null} [location] 省略時は `window.location`
 * @returns {string | null}
 */
export function getPathFromUrl(location) {
  const loc = location ?? (typeof window !== "undefined" ? window.location : null);
  if (!loc) return null;
  return new URLSearchParams(loc.search).get(PARAM);
}

/**
 * URL の hash (location.hash) から見出し ID を取得する。
 * 戻り値は先頭の "#" を除き decodeURIComponent 済みの文字列、空なら null。
 *
 * 例: location.hash = "#%E5%89%8A%E9%99%A4%E6%88%A6%E7%95%A5"
 *     -> "削除戦略"
 *
 * @param {{ hash: string } | null} [location] 省略時は `window.location`
 * @returns {string | null}
 */
export function getHashFromUrl(location) {
  const loc = location ?? (typeof window !== "undefined" ? window.location : null);
  if (!loc || typeof loc.hash !== "string" || loc.hash.length <= 1) return null;
  const raw = loc.hash.slice(1);
  let decoded;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    decoded = raw;
  }
  // NFC 正規化: marked の slugger 出力 (NFC) と揃え、getElementById のミスマッチを防ぐ
  try {
    return decoded.normalize("NFC");
  } catch {
    return decoded;
  }
}

/**
 * `?path=...#hash` の形の URL を組み立てる。
 *
 * @param {string | null | undefined} path
 * @param {string | null} [hash]
 * @returns {string}
 */
export function buildUrl(path, hash) {
  const params = new URLSearchParams();
  if (path) params.set(PARAM, path);
  const search = params.toString();
  const base = search
    ? `?${search}`
    : typeof window !== "undefined"
      ? window.location.pathname
      : "/";
  if (!hash) return base;
  return `${base}#${encodeURIComponent(hash)}`;
}

let navCounter = 0;

/** @returns {number} 次に積む entry の navIndex */
export function nextNavIndex() {
  return ++navCounter;
}

/** @returns {number} 現在の navIndex */
export function currentNavIndex() {
  return navCounter;
}

/**
 * @param {number | null | undefined} navIndex
 * @returns {void}
 */
export function setNavIndex(navIndex) {
  if (typeof navIndex === "number") navCounter = navIndex;
}

/** テスト用: navCounter をリセット（プロダクションでは呼ばない） @returns {void} */
export function __resetNavCounterForTest() {
  navCounter = 0;
}
