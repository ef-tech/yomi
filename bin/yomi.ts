#!/usr/bin/env bun
import { printStartupBanner } from "../src/banner.ts";
import { describeUnsupportedBun, isSupportedBun } from "../src/bun-version.ts";
import {
  type CliOptions,
  type DownOptions,
  HELP_TEXT,
  type ParsedCommand,
  parseCommand,
  shouldOpenBrowser,
} from "../src/cli.ts";
import {
  assertPortIsFree,
  DETACHED_ENV,
  describeNoStopTarget,
  describeServeFailure,
  describeStop,
  selectStopTargets,
  servingInstances,
  startDetached,
  stopInstance,
} from "../src/daemon.ts";
import { buildListOutput } from "../src/instance-table.ts";
import {
  buildInstanceRecord,
  type InstanceRecord,
  liveInstances,
  removeInstanceSync,
  resolvePaths,
  saveInstance,
} from "../src/instances.ts";
import { pickBrowserUrl } from "../src/network.ts";
import { openBrowser } from "../src/open-browser.ts";
import { findAvailablePort } from "../src/port.ts";
import { createServer, type ServerHandle } from "../src/server.ts";
import { processStartedAt } from "../src/util/proc-start.ts";
import { startWatchdog, type WatchdogHandle } from "../src/watchdog.ts";
import {
  describeInvalidLines,
  loadYomiignore,
  resolveExcludes,
  YOMIIGNORE_FILENAME,
  type YomiignoreParseResult,
} from "../src/yomiignore.ts";

async function main() {
  const parsed = parseCommandOrExit();
  if (parsed.options.help) {
    console.log(HELP_TEXT);
    return;
  }

  if (parsed.name === "down") {
    await runDown(parsed.options);
    return;
  }
  if (parsed.name === "list") {
    await runList();
    return;
  }
  await runUp(parsed.options);
}

async function runUp(options: CliOptions) {
  if (!isSupportedBun(process.versions.bun)) {
    console.error(`エラー: ${describeUnsupportedBun(process.versions.bun)}`);
    process.exit(1);
  }

  const rootDir = process.cwd();
  // ポートは親側で確定させる。子に自動探索させると親が実ポートを知れず、
  // レジストリに書けない (= down / list から辿れない)。
  const explicitPort = options.port !== null;
  const port = explicitPort ? (options.port as number) : await findAvailablePort(options.host);

  // **--port を明示したときだけ事前に空きを確かめる (Issue #94)。**
  // 省略時は findAvailablePort が空きを探すので衝突しない。明示指定だけが検査されずに
  // createServer へ渡り、Bun.serve の throw が生のまま出ていた。
  //
  // **up -d と、切り離された子 (up -d の実体) では掛けない。** どちらも親の
  // startDetached が起動直前に同じ検査を済ませているので二度手間になる。
  // (親が記録を書くのは子が listen した後なので、子が「自分自身の記録」を見て
  //  誤判定することは通常経路では無い。子側のガードは、親の検査後〜子の listen 前に
  //  別プロセスがポートを奪った場合の保険として残す)
  if (explicitPort && !options.detach && process.env[DETACHED_ENV] !== "1") {
    try {
      await assertPortIsFree(options.host, port, resolvePaths());
    } catch (err) {
      console.error(`エラー: ${(err as Error).message}`);
      process.exit(1);
    }
  }

  if (options.detach) {
    await runDetached(options, rootDir, port);
    return;
  }
  await runForeground(options, rootDir, port);
}

/** `.yomiignore` の適用結果を 1 行で報告する（追加・解除の両方を出す）。 */
function describeYomiignore(parsed: YomiignoreParseResult): string | null {
  const parts: string[] = [];
  if (parsed.excludes.size > 0) {
    parts.push(`${parsed.excludes.size} 件追加 (${[...parsed.excludes].join(", ")})`);
  }
  if (parsed.negations.size > 0) {
    parts.push(`${parsed.negations.size} 件解除 (${[...parsed.negations].join(", ")})`);
  }
  return parts.length > 0 ? `.yomiignore: ${parts.join(" / ")}` : null;
}

/**
 * `.yomiignore` を読む。**起動を止めない**（Issue #164）。
 *
 * `loadYomiignore` は ENOENT 以外を投げるようになった（実効の除外が黙って既定へ戻る
 * fail-open を塞ぐため）。**起動時の挙動は従来どおり空に倒す** —— ここで止めると、
 * 権限や壊れた symlink 1 つで yomi がまったく起動しなくなる。ただし
 * **黙って倒さない**: 何が起きて除外が効いていないのかを stderr に出す。
 *
 * **`/api/yomiignore` からの再読み込みは倒さない**（`src/server.ts` の `reloadExcludes`）。
 * あちらは既に動いている除外を差し替える操作なので、読めないなら**差し替えないほうが安全**。
 */
async function loadYomiignoreOrWarn(rootDir: string): Promise<YomiignoreParseResult> {
  try {
    return await loadYomiignore(rootDir);
  } catch (err) {
    console.warn(
      `警告: ${YOMIIGNORE_FILENAME} を読めませんでした。除外設定は既定のままです: ` +
        `${err instanceof Error ? err.message : String(err)}`,
    );
    return { excludes: new Set(), negations: new Set(), invalid: [] };
  }
}

async function runForeground(options: CliOptions, rootDir: string, port: number) {
  const yomiignore = await loadYomiignoreOrWarn(rootDir);
  const excludes = resolveExcludes(yomiignore);
  // **照合できない行は黙って捨てない。** 除外が読み書きの可否を決める今、
  // 「書いたのに効いていない」は「除外したつもりのファイルが読める」を意味する
  if (yomiignore.invalid.length > 0) console.warn(describeInvalidLines(yomiignore.invalid));

  // **ポート衝突の最後の砦 (Issue #107)。** 事前検査 (`runUp`) とここの間には隙間があり、
  // その窓で別プロセスがポートを掴むと throw が `main().catch` へ流れて
  // **ソースの抜粋つきスタックトレース**が出ていた。事前検査を通らない経路
  // （切り離された子）でも同じ。文面は `assertPortIsFree` に集約してある
  let handle: ServerHandle;
  try {
    handle = createServer({
      rootDir,
      hostname: options.host,
      port,
      excludes,
      maxDepth: options.depth ?? undefined,
    });
  } catch (err) {
    const message = await describeServeFailure(err, options.host, port, resolvePaths());
    // **ポート衝突でなければ投げ直す。** 別の原因を「ポートが使われています」に化けさせない。
    // **この分岐は自動テストで踏めていない** —— `createServer` を bind 以外で
    // 失敗させる移植性のある手段が無い（`--port 80` の EACCES は root だと通る）
    if (message === null) throw err;
    console.error(`エラー: ${message}`);
    // **原因を隠すので逃げ道を用意する。** Bun は EADDRNOTAVAIL も EADDRINUSE に
    // 寄せてくるので、誤診したときに辿れる手段が無いと詰む
    if (process.env.YOMI_DEBUG === "1") console.error(err);
    process.exit(1);
  }

  // 切り離された子が自分のログへ出す場合は、届かない Ctrl+C ではなく yomi down を案内する
  const detachedChild = process.env[DETACHED_ENV] === "1";

  // レジストリに記録して yomi list / yomi down の対象にする (Issue #90)。
  //
  // **createServer より後に置く。** 二重起動が先に動いているインスタンスの記録を
  // 上書きしないようにするため。Issue #94 で `runUp` に `assertPortIsFree` を足したので
  // **`--port` 明示時はここへ来る前に落ちる**が、この順序自体は残す ——
  // 事前検査と `Bun.serve` の間には隙間があり (別プロセスがその間に掴みうる)、
  // 検査を通り抜けた二重起動を最終的に止めるのは `Bun.serve` の throw だから。
  //
  // **その窓の出力は #107 で直した。** `createServer` を try/catch して
  // `describePortConflict` が `assertPortIsFree` と同じ文面へ変換するので、
  // スタックトレースにはもう戻らない。記録を書かない点はこの順序が守っている。
  //
  // **切り離された子 (up -d の実体) は記録しない。** 親の startDetached が
  // logPath 付きの記録を書くので、ここでも書くと logPath が空の記録で上書きしてしまう。
  //
  // **記録に失敗しても起動は続ける。** ビューアの主機能は記録に依存しておらず、
  // フォアグラウンドは Ctrl+C で止められる。状態ディレクトリが書けない環境
  // (読み取り専用・容量不足) で「読めなくなる」ほうが損失が大きい。
  // ただし黙って続けると list / down で見つからない理由が分からないので警告は出す。
  // (バックグラウンドは記録が無いと停止手段そのものを失うため startDetached は失敗させる)
  let registered = false;
  if (!detachedChild) {
    try {
      await saveInstance(
        buildInstanceRecord({
          pid: process.pid,
          port,
          host: options.host,
          rootDir,
          // 自分の起動時刻を記録する (Issue #132)。pid 再利用の検出に使う
          procStartedAt: (await processStartedAt(process.pid)) ?? "",
        }),
      );
      registered = true;
    } catch (err) {
      console.warn(
        `警告: インスタンスの記録に失敗しました (${(err as Error).message})\n` +
          "  yomi list / yomi down からは操作できません。停止するには Ctrl+C を使ってください",
      );
    }
  }

  printStartupBanner({
    rootDir,
    host: options.host,
    port,
    depth: options.depth,
    detached: detachedChild ? { pid: process.pid } : null,
  });
  const yomiignoreSummary = describeYomiignore(yomiignore);
  if (yomiignoreSummary) console.log(yomiignoreSummary);

  if (shouldOpenBrowser(options)) {
    openBrowser(pickBrowserUrl(options.host, port));
  }

  // event loop が停止したら自力でプロセスを終わらせる (Issue #91)。
  // **installShutdownHandlers より前に置く。** シグナルハンドラを入れた瞬間から
  // 「ブロックすると SIGINT も SIGTERM も効かない」状態が成立するので、逃げ道を先に用意する。
  const watchdog = startWatchdog();

  // 記録した本人だけが後始末する (切り離された子の記録は親のもの = stopInstance が消す)
  installShutdownHandlers(handle, registered ? port : null, watchdog);
}

async function runDetached(options: CliOptions, rootDir: string, port: number) {
  // **親でも `.yomiignore` を読んで警告する。** 実際に除外を適用するのは子 (runForeground) だが、
  // 子の stderr はログファイルへ流れるので、そこに出しても**利用者の端末には届かない**。
  // 「書いたのに効いていない」を知らせるのが目的なので、見える側にも出す。
  const yomiignore = await loadYomiignoreOrWarn(rootDir);
  if (yomiignore.invalid.length > 0) console.warn(describeInvalidLines(yomiignore.invalid));

  let record: InstanceRecord;
  try {
    record = await startDetached({ rootDir, host: options.host, port, depth: options.depth });
  } catch (err) {
    console.error(`エラー: ${(err as Error).message}`);
    process.exit(1);
  }

  printStartupBanner({
    rootDir,
    host: options.host,
    port: record.port,
    depth: options.depth,
    detached: { pid: record.pid, logPath: record.logPath },
  });
  // 警告と同じ理由で親にも出す。**`!build` が効いたかを確かめたいのは -d の利用者**で、
  // その確認先がログファイルだけなのは不便（子は同じものをログへ出す）
  const yomiignoreSummary = describeYomiignore(yomiignore);
  if (yomiignoreSummary) console.log(yomiignoreSummary);

  if (shouldOpenBrowser(options)) {
    openBrowser(pickBrowserUrl(options.host, record.port));
  }
}

async function runDown(options: DownOptions) {
  const cwd = process.cwd();
  const targets = selectStopTargets(await liveInstances(), options, cwd);

  if (targets.length === 0) {
    console.log(describeNoStopTarget({ all: options.all, port: options.port, cwd }));
    return;
  }

  for (const target of targets) {
    const outcome = await stopInstance(target);
    if (outcome.stopped) {
      console.log(describeStop(outcome));
    } else {
      // 記録は残してあるので、原因を直したうえで再実行できる
      console.error(describeStop(outcome));
      process.exitCode = 1;
    }
  }
}

async function runList() {
  // servingInstances は「pid 生存 + 記録したポートで listen」で絞り、外れた記録を掃除する。
  // down の停止判定と同じ基準なので、一覧に出たものは必ず down で止められる。
  console.log(buildListOutput(await servingInstances()));
}

function parseCommandOrExit(): ParsedCommand {
  try {
    return parseCommand(process.argv.slice(2));
  } catch (err) {
    console.error(`エラー: ${(err as Error).message}\n`);
    console.error(HELP_TEXT);
    process.exit(1);
  }
}

/**
 * 終了シグナルでサーバを閉じ、レジストリの記録を片付ける。
 *
 * `registeredPort` が null なら記録の削除はしない (自分が書いた記録ではないため)。
 * 削除は**同期版**を使う —— ここで await すると exit が遅れ、await しないと
 * 消える前にプロセスが落ちる (`removeInstanceSync` のコメント)。
 */
function installShutdownHandlers(
  handle: ServerHandle,
  registeredPort: number | null,
  watchdog?: WatchdogHandle,
): void {
  const shutdown = (message?: string) => {
    if (message !== undefined) console.log(message);
    // 先に止める。以降は正常な終了経路なので、監視が誤って割り込む余地を残さない
    watchdog?.close();
    handle.close();
    if (registeredPort !== null) removeInstanceSync(registeredPort);
    process.exit(0);
  };
  process.on("SIGINT", () => shutdown("\n終了します…"));
  process.on("SIGTERM", () => shutdown());
}

main().catch((err) => {
  console.error("起動失敗:", err);
  process.exit(1);
});
