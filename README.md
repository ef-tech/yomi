# yomi (読み)

**日本語** | [English](README.en.md)

[![CI](https://github.com/ef-tech/yomi/actions/workflows/ci.yml/badge.svg)](https://github.com/ef-tech/yomi/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

ローカル Markdown ビューア。カレントディレクトリ配下の `.md` ファイルを集めて、2 ペインのブラウザ画面（左：ツリー、右：プレビュー）で読むためのコマンドラインツールです。md の隣にある `.json` / `.csv` / 設定ファイル / コードも、同じツリーから読み取り専用で開けます。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/dark-preview.png">
  <img alt="yomi のプレビュー画面" src="docs/screenshots/light-preview.png">
</picture>

## できること

- `cd <ドキュメント置き場> && yomi` で起動し、ブラウザで読める
- ファイルを保存すると自動で再描画（ライブリロード）。読んでいた場所は動かない
- Mermaid 図の描画、GitHub 風の見た目、ダーク / ライトの切替
- ブラウザ上での編集（`Ctrl/Cmd+S` で保存）、新規作成、削除
- 目次、ファイル検索（`Ctrl/Cmd+P`）、ブラウザの戻る / 進む、URL での共有
- 画像の表示と、記事の画像の zip 保存
- md 以外のテキストファイル（`.json` / `.ts` / `Dockerfile` など）の閲覧
- 既定は自分の端末からのみ。`--share` で同じ LAN の別端末からも見られる
- 画面の表示言語は日本語 / English

| 並列表示（Markdown + プレビュー） | Mermaid 図（ダーク） |
|---|---|
| ![split view](docs/screenshots/light-split.png) | ![mermaid in dark](docs/screenshots/dark-mermaid.png) |

## インストール

[Bun](https://bun.sh) 1.4.0 以上が必要です。古い場合は `bun upgrade` で更新してください（今の版は `bun --version` で確かめられます）。

```bash
bun install -g github:ef-tech/yomi
```

### アップデート

いったん削除してから、もう一度インストールします。バックグラウンドで動かしている場合は、先に `yomi down --all` で止めてください。

```bash
bun remove -g yomi
bun install -g github:ef-tech/yomi            # 最新の main
bun install -g github:ef-tech/yomi#v0.26.0    # 版を指定する場合（タグ・ブランチ・コミット）
```

**1.4.0 より前の Bun では、削除せずに別の版で上書きすると失敗します**（1.3.12 で確認。1.4.0 と 1.4.5 では上書きできました）。`error: Package "yomi@github:ef-tech/yomi#…" has a dependency loop`（`DependencyLoop`）と出たら、`bun remove -g yomi` してから入れ直してください。削除しても、各ディレクトリの `.yomiignore` やブラウザ側の表示設定は消えません。

### アンインストール

```bash
bun remove -g yomi
bun pm ls -g | grep yomi    # 入っている版を確かめる
```

## 使い方

```bash
cd /path/to/docs
yomi
```

ブラウザが自動で開きます。

```
yomi [options]        カレントディレクトリを開く（yomi up と同じ）
yomi up [options]     起動する（-d でバックグラウンド）
yomi down [options]   バックグラウンドで起動した yomi を止める
yomi list             バックグラウンドで起動中の yomi を一覧表示する

yomi up [options]
  -d, --detach    バックグラウンドで起動しターミナルを解放する
  --port <n>      ポートを指定（初期設定: 3939 から空いているものを探す）
  --no-open       ブラウザを自動で開かない
  --open          ブラウザを開く（-d は開かないため、その打ち消し）
  --host <addr>   待ち受けるアドレス（初期設定: 127.0.0.1、自分の端末からのみ）
  --share         同じ LAN の別端末からも見られるようにする（0.0.0.0 で待ち受け）
                  --host とは同時に指定できない
  --depth <n>, -L <n>
                  読み込み・監視する階層の深さを制限する（tree -L と同じ数え方）
  --help, -h      ヘルプ

yomi down [options]
  （指定なし）    カレントディレクトリで起動した yomi を止める
  --all           起動中の yomi をすべて止める
  --port <n>      指定したポートの yomi を止める
```

`--depth` は起動を速くするためのもので、隠す手段ではありません。見せたくないファイルは [除外設定（`.yomiignore`）](docs/guide.md#除外設定-yomiignore) を使ってください。バックグラウンド起動の詳しい使い方は [ガイド](docs/guide.md#バックグラウンドで動かす) にあります。

## 画面でできること

詳しい使い方は [`docs/guide.md`](docs/guide.md) にまとめています。

| 機能 | 操作 |
|---|---|
| [ファイルツリー](docs/guide.md#ファイルツリー) | 左のツリーからファイルを選ぶ。⊞ / ⊟ で全部開く / 閉じる |
| [ファイル検索](docs/guide.md#ファイル検索) | `Ctrl/Cmd+P`。ファイル名・パスで絞り込んで `Enter` |
| [目次](docs/guide.md#目次) | 「📖 目次」または `Ctrl/Cmd+Shift+O` |
| [リンク](docs/guide.md#リンク) | md へのリンクは yomi の中で移動。外部の URL は確認を挟んで新しいタブで開く |
| [画像](docs/guide.md#画像) | 相対パスの画像を表示。クリックで原寸を新しいタブで開く |
| [画像を zip で保存](docs/guide.md#画像を-zip-で保存) | 「画像 zip」で、記事が参照している画像をまとめて保存 |
| [添付ファイル](docs/guide.md#添付ファイル) | リンクした PDF は表示、`.csv` などはダウンロード |
| [テキストファイル](docs/guide.md#テキストファイル) | `.json` / `.ts` などを読み取り専用で表示 |
| [表示の切替](docs/guide.md#表示の切替) | プレビュー / 並列 / MD。並列ではスクロールが左右で連動する |
| [URL と履歴](docs/guide.md#url-と履歴) | 開いているファイルが URL に入る。戻る / 進む、リロード、URL の共有ができる |
| [タスクリスト](docs/guide.md#タスクリスト) | `- [ ]` をクリックで切り替え、ファイルにも保存される |
| [コードのコピー](docs/guide.md#コードのコピー) | コードブロックの ⧉ で中身をコピー |
| [編集](docs/guide.md#編集) | 「編集」で書き換え、`Ctrl/Cmd+S` で保存。他で更新されていたら差分を見て選べる |
| [新規作成・削除](docs/guide.md#新規作成と削除) | ツリーの「＋」「×」。削除は取り消せない |
| [除外設定](docs/guide.md#除外設定-yomiignore) | ⚙ で `.yomiignore` を編集。除外したものは読み書きもできない |
| [表示言語・テーマ](docs/guide.md#表示言語とテーマ) | トップバーで 自動 / ライト / ダーク、自動 / EN / 日本語 |

## LAN の別端末から見る

```bash
yomi --share
```

起動時に表示される LAN の URL（例: `http://192.168.0.100:3939`）を、同じネットワークのスマホや別の PC で開きます。

⚠️ **`--share` には認証がありません。** 同じ LAN にいる人は誰でも、ファイルを読むだけでなく、**編集・作成・削除や、除外設定の書き換え**もできます。信頼できるネットワークでのみ使ってください。何ができて何が拒否されるかは [`docs/security.md`](docs/security.md) にあります。

## 困ったとき

- **`ファイル監視の上限に達しました (ENOSPC)` と出る**（Linux）: ディスクの空きではなく、ファイル監視の上限です。[上限の引き上げ方](docs/guide.md#ファイル監視の上限に達したlinux)
- **長時間動かした yomi が応答しなくなった**: 60 秒応答が無いと yomi が自分で終了するので、起動し直してください。表示されたメッセージを [#91](https://github.com/ef-tech/yomi/issues/91) に貼ってもらえると原因の調査に役立ちます。[詳しく](docs/guide.md#応答しなくなったとき)

## ドキュメント

- [`docs/guide.md`](docs/guide.md): 機能ごとの詳しい使い方
- [`docs/security.md`](docs/security.md): `--share` で公開したときにできること・拒否されること
- [`CHANGELOG.md`](CHANGELOG.md): 変更履歴
- [`CONTRIBUTING.md`](CONTRIBUTING.md): 開発の手順（テスト・E2E など）

## ライセンス

MIT — 詳細は [`LICENSE`](LICENSE) を参照。
