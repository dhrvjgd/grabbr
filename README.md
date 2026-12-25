# Grabbr

Desktop YouTube and Instagram downloader built on Electron, `yt-dlp`, and `FFmpeg`.

## Features

- Audio and video queues run up to 3 concurrent downloads. Each item shows progress, speed, ETA, and a thumbnail. You can retry, cancel, pause, or resume a download. Linux and macOS pause with `SIGSTOP`; Windows resumes from the `.part` file.
- Drag a YouTube or Instagram link onto the window, or press Cmd/Ctrl+V outside the URL input, to start a download.
- YouTube playlist links download the full playlist. Single-video links with a `list` parameter download only that video.
- Grabbr checks connectivity before starting downloads and shows online/offline toast notifications.
- Errors show plain messages by default. Custom Args mode shows raw `yt-dlp` output.
- Restarting the app restores the queue and marks interrupted items as failed so Retry resumes from `.part` files.
- If a download's output file already exists, choose `Skip`, `Keep Both`, or `Replace`. `Keep Both` uses the next available numbered filename. Skipped items do not add another history entry.
- `Show in Folder` checks whether the file still exists first and shows an error toast if someone moved or deleted it.
- Audio presets cover `Best` and `Custom` modes for `FLAC`, `ALAC`, `WAV`, `OPUS`, `M4A`, `MP3`, and `VORBIS`, with bitrate selection plus thumbnail, chapter, and metadata embedding.
- Video presets cover `Best` and `Custom` modes from `144p` to `8K` in `MP4` or `MKV`, with thumbnail, chapter, and metadata embedding.
- Stream sorting supports video codec (`AV1`, `VP9.2`, `VP9`, `H265`, `H264`), audio codec (`Opus`, `AAC`, `FLAC`, `MP3`), dynamic range (`SDR`, `HDR10`, `HDR10+`, `Dolby Vision`), max FPS, smaller file size, and custom priority order.
- In video `Custom` mode, Grabbr can re-encode a downloaded file and show conversion progress. Choose an encoder (`CPU`, `NVIDIA`, `AMD`, or `Intel`), video and audio codecs, and one of five quality levels: `Lossless`, `High`, `Balanced`, `Compact`, or `Small`. Encoder speed follows the quality choice. `Keep HDR` preserves HDR when present. Turn it off to convert HDR video to SDR. Grabbr leaves SDR video unchanged.
- Advanced options include YouTube `player_client` selection, session-only `cookies.txt` held in memory rather than SQLite, and custom `yt-dlp` CLI arguments.
- General settings include light, dark, and system themes, ask-each-time or fixed output folders, download history limits, and preference reset.
- First-run setup downloads and verifies `FFmpeg`, `ffprobe`, and `yt-dlp` with live progress. Setting `MIN_BINARY_VERSIONS` blocks startup if installed binaries fall below the minimum.
- Grabbr downloads FFmpeg and ffprobe to the shared folder used by PostKit: `~/.local/bin` on Linux and macOS, or `%LOCALAPPDATA%\ffmpeg\bin` on Windows. Settings can install them in another chosen location or use an existing FFmpeg executable with `ffprobe` beside it.
- `yt-dlp` checks for updates 5 seconds after launch and every 24 hours when idle. Settings lets you update `yt-dlp` and `FFmpeg`. Grabbr blocks new downloads during an update and blocks updates while downloads are active.

## Tech stack

| Layer         | Technology                                                                                                                                           |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Desktop shell | [Electron](https://www.electronjs.org/) + `electron-vite` + `electron-builder` + `electron-updater`                                                  |
| Main process  | [Effect](https://effect.website/), `node:sqlite`, `node:child_process`                                                                               |
| Renderer      | [Svelte 5](https://svelte.dev/), [Vite](https://vite.dev/), [shadcn-svelte](https://shadcn-svelte.com/), [Tailwind CSS v4](https://tailwindcss.com/) |
| Tooling       | [Bun](https://bun.sh/) (`install`, `check`, `lint`, `test`, `fmt`), [`tsrs`](https://github.com/oxc-project/tsrs)                                    |
| Media tools   | [yt-dlp](https://github.com/yt-dlp/yt-dlp), [FFmpeg](https://ffmpeg.org/)                                                                            |

## Project structure

```text
grabbr/
├── apps/
│   ├── desktop/      # Electron main, preload, Svelte 5 renderer, build config, tests
│   └── web/          # SvelteKit website
├── packages/
│   ├── config/       # Shared TypeScript config
│   ├── contracts/    # IPC channel definitions and payload schemas
│   └── shared/       # Binary version checks, preferences schema, URL validation, FFmpeg & yt-dlp enums
├── bunfig.toml
└── package.json
```

## Prerequisites

- [Bun](https://bun.sh/) `1.5.0+`

## Getting started

```bash
bun install
bun run dev
```

## Scripts

| Command               | Description                                          |
| --------------------- | ---------------------------------------------------- |
| `bun run dev`         | Start the Electron desktop app in dev mode           |
| `bun run dev:web`     | Start the web app dev server                         |
| `bun run build`       | Typecheck and build the Electron desktop app         |
| `bun run build:web`   | Build the web app                                    |
| `bun run check-types` | Typecheck workspace packages                         |
| `bun run lint`        | Lint `.ts` and `.js` files with `bun lint`           |
| `bun run test`        | Run tests across shared, desktop, renderer, and web  |
| `bun fmt`             | Format workspace files                               |
| `bun run clean`       | Remove build outputs, `bun.lock`, and `node_modules` |

Packaging commands live in `apps/desktop/package.json`: `build:unpack`, `build:linux`, `build:mac`, and `build:win`.

## Releases

Pushing a tag matching `v*.*.*` triggers [release.yml](.github/workflows/release.yml). It typechecks, runs the test suite on Linux and macOS plus the cross-platform subset on Windows, builds Electron installers for `ubuntu-latest`, `ubuntu-24.04-arm`, `macos-26`, `macos-26-intel`, and `windows-latest`, and uploads them with update manifests to a draft GitHub Release.

Pull requests and pushes to `main` trigger [ci.yml](.github/workflows/ci.yml), which runs typechecks, lint, the full test suite on Linux, and the cross-platform subset on Windows.

Grabbr does not code-sign or notarize release artifacts, so macOS Gatekeeper and Windows SmartScreen warn on first launch. The website deploys automatically via Cloudflare on pushes to `main`, or manually via `bunx wrangler deploy` from `apps/web`.

Setup fetches macOS `FFmpeg` and `ffprobe` from `evermeet.cx`, which publishes no checksum manifest. All other downloads must pass SHA-256 verification before installation.

## Disclaimer

Grabbr is not affiliated with, endorsed by, or sponsored by YouTube, Google LLC, Instagram, or Meta Platforms, Inc. All product names and trademarks belong to their respective owners. Users are responsible for complying with applicable laws and the terms of service of the sites they access.
