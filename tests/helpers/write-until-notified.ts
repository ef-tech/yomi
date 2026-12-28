import { writeFile } from "node:fs/promises";

const TIMEOUT_MS = 10_000;
const RETRY_MS = 500;
const POLL_MS = 20;

/**
 * 変更の通知が届くまで、間を空けてファイルを書き直す (Issue #138)。
 *
 * macOS の Bun は 1.3.14 からファイルも FSEvents で監視し、受け口を別スレッドで作る。
 * 監視ライブラリが「準備完了」と言った直後の変更は届かないことがある
 * （`depth: 0` の実測で 60 回中 3 回。50ms 後なら 0 回）ので、1 度書いて待つだけでは足りない。
 *
 * @param path 書くファイル。追加の通知だけを見たいときは、回ごとに違う名前を返す関数を渡す
 */
export async function writeUntilNotified(
  path: string | ((attempt: number) => string),
  isNotified: () => boolean | Promise<boolean>,
): Promise<void> {
  const deadline = Date.now() + TIMEOUT_MS;
  for (let i = 1; Date.now() < deadline; i++) {
    await writeFile(typeof path === "string" ? path : path(i), `# ${i}\n`);
    const retryAt = Date.now() + RETRY_MS;
    while (Date.now() < retryAt) {
      if (await isNotified()) return;
      await new Promise((r) => setTimeout(r, POLL_MS));
    }
  }
  throw new Error(`変更が届きません: ${typeof path === "string" ? path : path(1)}`);
}
