# 開発ガイド

yomi の開発に必要な手順をまとめています。使い方は [README](README.md) を見てください。

- 設計の出発点: [`docs/design-yomi-20260430.md`](docs/design-yomi-20260430.md)
- 変更履歴: [`CHANGELOG.md`](CHANGELOG.md)

## 準備

```bash
bun install
bunx playwright install chromium   # E2E を動かす場合のみ（初回）
bun run start                      # カレントディレクトリを開いて起動する
```

## チェック一覧

CI（`.github/workflows/ci.yml`）は、表の上から 4 つを ubuntu と macOS で、E2E を ubuntu の Chromium で実行します。PR を出す前に手元でも通してください。

| コマンド | 内容 |
|---|---|
| `bun run build` | 同梱ライブラリ（`public/vendor/*.js`）の再生成。CI は再生成した結果がコミット済みのものと一致するかも確かめる |
| `bun run lint` | Biome の lint と書式の確認（`bun run format` で書式を直す） |
| `bun run typecheck` | 型チェック（サーバ側の TypeScript と `public/` の JavaScript） |
| `bun test` | ユニットテスト（`tests/`） |
| `bun run test:e2e` | ブラウザ E2E（`e2e/`） |
| `bun run bench` | ツリー表示のベンチマーク（CI では実行しない） |

## テスト

`tests/` 配下に `*.test.ts` として置きます。サーバ側の純関数・セキュリティ関連・パーサ・ファイルの走査に加え、クライアント側の純関数（`public/new-file.js` など）と、jsdom 上で `public/app.js` の状態遷移を固定する特性テストがあります。

```bash
bun test                    # 全部
bun test tests/util/        # ディレクトリで絞り込み
bun test tests/safepath     # ファイル名で絞り込み
```

## ブラウザ E2E テスト

実ブラウザ（Chromium）で動かす E2E は Playwright で書き、`e2e/` 配下に **`*.e2e.ts`** として置きます。`*.spec.ts` にすると `bun test` も拾ってしまうためです。

```bash
bun run test:e2e                   # 実行
bunx playwright test --ui          # UI モードで対話的に実行
```

Playwright が `e2e/fixtures/` を一時ディレクトリへコピーし、そこで yomi を起動します。yomi は書き込み API を持つので、追跡下の fixture を直接見せると編集のテストが git の作業ツリーを書き換えてしまうためです。ポートは `YOMI_E2E_PORT` で変えられます（初期設定は 3950）。fixture の決まりは [`e2e/README.md`](e2e/README.md) にあります。

### ユニットテストとの分担

| | 何を守るか | 実行 |
|---|---|---|
| `bun test`（`tests/`） | サーバの API・純関数・**jsdom 上での `app.js` の状態遷移** | 常時。速い |
| `bun run test:e2e`（`e2e/`） | **実ブラウザでしか確かめられないこと**: 実際の CSS のレイアウト、DOM イベント、WebSocket、Mermaid の描画、履歴 API | CI と手動。遅い |

**jsdom で書けるものは E2E に書きません。** jsdom はレイアウトを持たず（`scrollTop` が常に 0）、`IntersectionObserver` も `TouchEvent` も無いので、特性テストではそこを差し替えています。E2E は「差し替えた部分が実物でも成り立つか」を見る場所で、ロジックの網羅はユニットテストの仕事です。

### 不安定なテストを持ち込まないための決まり

- **固定の sleep を使わない。** Playwright の自動待機と `expect(locator)` の再試行で待つ
- **`retries` は CI でも 0。** 「たまに落ちるが再実行で通る」を許すと、不安定なテストが溜まる。落ちたら直すか、その確認をユニットテストへ移す
- **`workers: 1`。** yomi は 1 プロセスで 1 ディレクトリを見るので、並列にすると同じ fixture を複数のテストが書き換えて干渉する
- **CI は Chromium・ubuntu のみ。** E2E が見るのは実ブラウザでの動きで、OS の差ではない（OS の差はユニットテストの matrix が見る）
- **UI 言語（`locale`）とタイムゾーンを固定している。** Chromium はホストの言語を引き継ぐので、固定しないと手元（日本語）と CI（英語）で表示が変わる。**ラベルの文字でロケータを書くときはこの固定が前提**

失敗すると、スクリーンショットと trace が `test-results/` に残ります（CI では artifact として取得できます）。trace は操作を再生できます。

```bash
bunx playwright show-trace test-results/<テスト名>/trace.zip
```

## ベンチマーク

ツリーの走査・`/api/tree` の応答・クライアントの描画の 3 つを計測します。

```bash
bun run bench                  # 1,000 / 5,000 / 10,000 ファイルで計測
bun run bench 1000 5000        # 規模を指定
rm -rf .bench                  # 生成した fixture を消す
```

fixture は `scripts/bench-fixture.ts` が `.bench/`（追跡しない）に作ります。1 ディレクトリあたり 20 ファイルで、10 ディレクトリごとに 1 段深くなる形です。各値は warmup を 1 回捨てたあとの **5 回の中央値**です。

計測結果は [`docs/bench/`](docs/bench/) にあります（基準値は [`tree-baseline.md`](docs/bench/tree-baseline.md)）。

## 同梱ライブラリ（DOMPurify / Mermaid / highlight.js）

プレビューのサニタイズ（DOMPurify）・Mermaid の描画・シンタックスハイライト（highlight.js）は、CDN ではなく**配布物に同梱したファイル**（`public/vendor/*.js`）から読み込みます。オフラインでも動き、外部へのリクエストは発生しません。プレビューの Content-Security-Policy は `script-src 'self'` なので、**CDN から読み込む形には変えないでください**。

`dompurify` / `mermaid` / `highlight.js` は版を固定した devDependencies で、`public/vendor/*.js` は生成物としてコミットしています。**自分でこれらの版を上げたときは、再生成してコミットしてください。**

```bash
bun run build   # public/vendor/dompurify.js / mermaid.js / highlight.js を再生成
```

highlight.js は全言語ではなく、`src/util/text-ext.ts` の許可リストに出てくる言語だけを `scripts/vendor/highlight.js` で登録しています。**許可リストに言語を足したら、ここにも登録してください。** 登録漏れは色が付かないだけで例外にならないので、`tests/vendor-bundle.test.ts` で検出しています。

## Dependabot と生成物

Dependabot は `package.json` しか書き換えないため、そのままでは生成物が古く、依存更新の PR の CI が必ず落ちます。

| 生成物 | 落ちる場所 |
|---|---|
| `bun.lock` | `bun install --frozen-lockfile` |
| `public/vendor/*.js` | 同梱ライブラリの確認（`bun run build` のあと `git diff --exit-code`） |

これを [`.github/workflows/dependabot-lockfile.yml`](.github/workflows/dependabot-lockfile.yml) が解消します。CI が終わったら**両方を再生成して 1 コミットで PR に追記**します（差分が出なかったものは追記しません）。

> ワークフローの `bun-version` は **`ci.yml` と必ず同じ値にしてください。** ずれると生成される `bun.lock` と同梱ライブラリの中身が食い違い、追記した直後の CI がまた落ちます。

### 初回のセットアップ（PAT の登録）

このワークフローは PAT を登録するまで動きません。

1. fine-grained personal access token を発行する
   - Repository access: このリポジトリのみ
   - Permissions: **Contents: Read and write**
2. リポジトリの **Settings → Secrets and variables → Actions** に `DEPENDABOT_LOCKFILE_TOKEN` として登録する
   - **Dependabot secrets ではなく Actions secrets** に入れてください。このワークフローは `workflow_run` で動くので、Dependabot ではなく通常の Actions secrets を読みます
3. 落ちている Dependabot の PR に `@dependabot rebase` とコメントし、追記されることを確かめる

PAT が要るのは GitHub の制約によるものです。Dependabot が起動した workflow の `GITHUB_TOKEN` は読み取り専用で、権限を上げられません。また `GITHUB_TOKEN` で push すると PR のチェックが承認待ちで止まります。PAT の期限が切れるとワークフローが「PAT が未登録」で失敗するので、再発行して差し替えてください。

### マージするとき

- main は**最新の main を取り込んでいないとマージできない**設定です。1 本マージするたびに、残りの PR は取り込み直し（PR の「Update branch」）と CI の待ちが要ります
- `dompurify` / `mermaid` / `highlight.js` の更新 PR はどれも `public/vendor/*.js` を書き換えるので、1 本マージすると残りは衝突します。`@dependabot rebase` で作り直させてください（生成物はワークフローが再生成します）

### 手で直す場合

対象ブランチで次を実行すれば、ワークフローと同じ結果になります。

```bash
git switch dependabot/npm_and_yarn/<package>-<version>
bun install
bun run build   # dompurify / mermaid / highlight.js の更新なら同梱ライブラリも再生成される
git add bun.lock public/vendor
git commit -m "chore: 📦 dependabot の更新に合わせて生成物を再生成" && git push
```
