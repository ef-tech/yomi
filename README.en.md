# yomi (読み)

[日本語](README.md) | **English**

[![CI](https://github.com/ef-tech/yomi/actions/workflows/ci.yml/badge.svg)](https://github.com/ef-tech/yomi/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

A local Markdown viewer. A command-line tool that collects the `.md` files under the current directory and lets you read them in a two-pane browser screen (left: tree, right: preview). The `.json` / `.csv` / config files / code next to your md files can be opened read-only from the same tree.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/dark-preview.png">
  <img alt="yomi preview screen" src="docs/screenshots/light-preview.png">
</picture>

## What you can do

- Start with `cd <your docs> && yomi` and read in the browser
- Saving a file redraws the preview automatically (live reload), keeping your place in the document
- Mermaid diagrams, a GitHub-like look, dark / light themes
- Editing in the browser (`Ctrl/Cmd+S` to save), creating and deleting files
- Table of contents, file search (`Ctrl/Cmd+P`), browser back / forward, sharing by URL
- Showing images, and saving an article's images as a zip
- Reading text files other than Markdown (`.json` / `.ts` / `Dockerfile` and more)
- Only your own machine can open it by default. With `--share`, other devices on the same LAN can too
- Screen language: 日本語 / English

| Split view (Markdown + preview) | Mermaid diagram (dark) |
|---|---|
| ![split view](docs/screenshots/light-split.png) | ![mermaid in dark](docs/screenshots/dark-mermaid.png) |

## Installation

Requires [Bun](https://bun.sh) 1.4.0 or later. If yours is older, update it with `bun upgrade` (check your version with `bun --version`).

```bash
bun install -g github:ef-tech/yomi
```

### Updating

Remove yomi first, then install it again. If you run it in the background, stop it with `yomi down --all` beforehand.

```bash
bun remove -g yomi
bun install -g github:ef-tech/yomi            # latest main
bun install -g github:ef-tech/yomi#v0.26.0    # a specific version (tag, branch, or commit)
```

**With Bun older than 1.4.0, installing a different version over the current one fails** (confirmed with 1.3.12; it works with 1.4.0 and 1.4.5). If you see `error: Package "yomi@github:ef-tech/yomi#…" has a dependency loop` (`DependencyLoop`), run `bun remove -g yomi` and install again. Removing yomi does not delete the `.yomiignore` files in your directories or the display settings stored in your browser.

### Uninstall

```bash
bun remove -g yomi
bun pm ls -g | grep yomi    # check the installed version
```

## Usage

```bash
cd /path/to/docs
yomi
```

The browser opens automatically.

```
yomi [options]        open the current directory (same as yomi up)
yomi up [options]     start (-d to run in the background)
yomi down [options]   stop a yomi started in the background
yomi list             list the yomi instances running in the background

yomi up [options]
  -d, --detach    run in the background and free the terminal
  --port <n>      port to use (default: the first free one from 3939)
  --no-open       do not open the browser
  --open          open the browser (-d does not open it; this overrides that)
  --host <addr>   address to listen on (default: 127.0.0.1, your machine only)
  --share         let other devices on the same LAN open it (listen on 0.0.0.0)
                  cannot be combined with --host
  --depth <n>, -L <n>
                  limit how deep to read and watch (counted like tree -L)
  --help, -h      help

yomi down [options]
  (none)          stop the yomi started in the current directory
  --all           stop every running yomi
  --port <n>      stop the yomi on the given port
```

`--depth` is for faster startup, not a way to hide files. To hide files, use the [exclude settings (`.yomiignore`)](docs/guide.md#除外設定-yomiignore). Running in the background is covered in the [guide](docs/guide.md#バックグラウンドで動かす).

## Features on screen

The detailed guide is in [`docs/guide.md`](docs/guide.md) (Japanese only).

| Feature | How |
|---|---|
| [File tree](docs/guide.md#ファイルツリー) | Pick a file from the tree on the left. "Expand all" / "Collapse all" (⊞ / ⊟) |
| [File search](docs/guide.md#ファイル検索) | `Ctrl/Cmd+P`. Narrow down by file name or path and press `Enter` |
| [Table of contents](docs/guide.md#目次) | "📖 TOC" or `Ctrl/Cmd+Shift+O` |
| [Links](docs/guide.md#リンク) | Links to md files move within yomi. External URLs open in a new tab after a confirmation |
| [Images](docs/guide.md#画像) | Images with relative paths are shown. Click one to open it at full size in a new tab |
| [Save images as a zip](docs/guide.md#画像を-zip-で保存) | "Images zip" saves the images the article refers to |
| [Attached files](docs/guide.md#添付ファイル) | Linked PDFs are shown; `.csv` and similar files are downloaded |
| [Text files](docs/guide.md#テキストファイル) | `.json` / `.ts` and more are shown read-only |
| [Views](docs/guide.md#表示の切替) | Preview / Split / MD. In Split, the two sides scroll together |
| [URLs and history](docs/guide.md#url-と履歴) | The open file is in the URL. Back / forward, reload, and sharing the URL work |
| [Task lists](docs/guide.md#タスクリスト) | Click `- [ ]` to toggle it; the change is saved to the file |
| [Copying code](docs/guide.md#コードのコピー) | ⧉ on a code block copies its contents |
| [Editing](docs/guide.md#編集) | "Edit" to rewrite, `Ctrl/Cmd+S` to save. If the file changed elsewhere, you can compare and choose |
| [Creating and deleting](docs/guide.md#新規作成と削除) | "＋" / "×" in the tree. Deleting cannot be undone |
| [Exclude settings](docs/guide.md#除外設定-yomiignore) | ⚙ edits `.yomiignore`. Excluded files cannot be read or written either |
| [Language and theme](docs/guide.md#表示言語とテーマ) | In the top bar: Auto / Light / Dark and Auto / EN / 日本語 |

## Opening it from another device on the LAN

```bash
yomi --share
```

Open the LAN URL shown at startup (e.g. `http://192.168.0.100:3939`) on a phone or another PC on the same network.

⚠️ **`--share` has no authentication.** Anyone on the same LAN can not only read your files but also **edit, create, and delete them, and change the exclude settings**. Use it only on networks you trust. What is allowed and what is refused is described in [`docs/security.md`](docs/security.md) (Japanese only).

## Troubleshooting

- **`ファイル監視の上限に達しました (ENOSPC)` appears** (Linux; the message is printed in Japanese): this is the file watch limit, not free disk space. See [how to raise the limit](docs/guide.md#ファイル監視の上限に達したlinux) (Japanese only)
- **yomi stopped responding after running for a long time**: yomi exits by itself after 60 seconds without responding, so start it again. Pasting the message it printed into [#91](https://github.com/ef-tech/yomi/issues/91) helps us find the cause. [Details](docs/guide.md#応答しなくなったとき) (Japanese only)

## Documentation

These are in Japanese only.

- [`docs/guide.md`](docs/guide.md): detailed guide for each feature
- [`docs/security.md`](docs/security.md): what is allowed and refused when shared with `--share`
- [`CHANGELOG.md`](CHANGELOG.md): changelog
- [`CONTRIBUTING.md`](CONTRIBUTING.md): development (tests, E2E, and more)

## License

MIT — see [`LICENSE`](LICENSE) for details.
