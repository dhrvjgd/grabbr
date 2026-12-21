# Grabbr

Desktop YouTube and Instagram downloader built on `yt-dlp` and `FFmpeg`.

## Features

- Audio and video queues run up to 3 concurrent downloads with progress, speed, ETA, thumbnails, retry, cancel, and pause/resume. Linux and macOS freeze the process; Windows stops and resumes from the `.part` file.
- Drag a YouTube or Instagram link onto the window, or press Cmd/Ctrl+V outside the URL input, to start a download.
- YouTube playlist links download the full playlist. Single-video links that also carry a `list` parameter download only that video.
- Grabbr checks connectivity before starting downloads and shows online/offline toast notifications.
- Errors use plain messages by default. Custom Args mode shows raw `yt-dlp` output.
- Restarting the app restores the queue and marks interrupted items as failed so Retry resumes from `.part` files.
- `Show in Folder` checks whether the file still exists first and shows an error toast if someone moved or deleted it.
- Audio presets cover `Best` and `Custom` modes for `FLAC`, `ALAC`, `WAV`, `OPUS`, `M4A`, `MP3`, and `VORBIS`, with bitrate selection and thumbnail, chapter, and metadata embedding.
- Video presets cover `Best` and `Custom` modes from `144p` to `8K` in `MP4` or `MKV`, with thumbnail, chapter, and metadata embedding.
- Stream sorting supports video codec (`AV1`, `VP9.2`, `VP9`, `H265`, `H264`), audio codec (`Opus`, `AAC`, `FLAC`, `MP3`), dynamic range (`SDR`, `HDR10`, `HDR10+`, `Dolby Vision`), max FPS, smaller file size, and custom priority order.
- Optional FFmpeg re-encoding supports `CPU`, `NVIDIA`, `AMD`, and `Intel` with GPU detection, codec, preset, and quality controls.
- Advanced options include YouTube `player_client` selection, session-only `cookies.txt` held in memory rather than SQLite, and full custom `yt-dlp` CLI arguments.
- General settings include light, dark, and system themes, ask-each-time or fixed output folders, download history limits, and preference reset.
- First-run setup downloads and verifies `FFmpeg`, `ffprobe`, and `yt-dlp` with live progress. Setting `MIN_BINARY_VERSIONS` blocks startup through the same dialog if installed binaries fall below the minimum.
- `yt-dlp` auto-checks for updates shortly after startup and every 24 hours when idle. Settings also provides manual `yt-dlp` and `FFmpeg` updates, locks downloads during updates, and locks updates during active downloads.

## Tech stack

| Layer         | Technology                                                                                                                                           |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Desktop shell | [Electrobun](https://github.com/blackboardsh/electrobun) + Hutch                                                                                     |
| Backend       | [Effect](https://effect.website/), `bun:sqlite`, [`tsrs`](https://github.com/oxc-project/tsrs) for `svelte-check` and Zed LSP                        |
| Frontend      | [Svelte 5](https://svelte.dev/), [Vite](https://vite.dev/), [shadcn-svelte](https://shadcn-svelte.com/), [Tailwind CSS v4](https://tailwindcss.com/) |
| Tooling       | [Bun](https://bun.sh/) (`install`, `check`, `lint`, `test`, `fmt`)                                                                                   |
| Media tools   | [yt-dlp](https://github.com/yt-dlp/yt-dlp), [FFmpeg](https://ffmpeg.org/)                                                                            |

## Project structure

```text
grabbr/
├── apps/
│   ├── desktop/      # Electrobun main process, Effect services, RPC handlers, build scripts, tests
│   ├── ui/           # Svelte 5 desktop UI
│   └── web/          # SvelteKit website
├── packages/
│   ├── config/       # Shared TypeScript config
│   ├── contracts/    # RPC schemas
│   └── shared/       # Binary version checks, preferences schema, URL validation, FFmpeg & yt-dlp enums
├── bunfig.toml
└── package.json
```

## Prerequisites

- [Bun](https://bun.sh/) `1.5.0+`
- [Hutch CLI](https://hutch.blackboard.sh/) `0.31.0`, matching CI. On Linux/macOS run `curl -fsSL https://hutch.blackboard.sh/hutch/install.sh | sh -s -- --version 0.31.0`. On Windows run the PowerShell installer with `-Version 0.31.0`.

## Getting started

```bash
# Install dependencies
bun install

# Scripts run `hutch electrobun prepare` via `bun run prepare-devkit`.
# Run it manually only if needed:
cd apps/desktop && hutch electrobun prepare && cd ../..

# Start desktop and UI in dev mode (UI runs on http://localhost:5173)
bun run dev
```

## Available scripts

| Command                  | Description                                          |
| ------------------------ | ---------------------------------------------------- |
| `bun run dev`            | Start desktop and UI dev servers                     |
| `bun run dev:web`        | Start the web app dev server                         |
| `bun run prepare-devkit` | Prepare the Electrobun devkit in `apps/desktop`      |
| `bun run build`          | Build desktop and web apps                           |
| `bun run build:desktop`  | Build UI and package the `stable` desktop app        |
| `bun run build:web`      | Build the web app                                    |
| `bun run check-types`    | Typecheck workspace packages                         |
| `bun run lint`           | Lint `.ts` and `.js` files with `bun lint`           |
| `bun run test`           | Run tests across shared, desktop, UI, and web        |
| `bun fmt`                | Format workspace files                               |
| `bun run clean`          | Remove build outputs, `bun.lock`, and `node_modules` |

## Releases

Pushing a tag matching `v*.*.*` triggers [release.yml](.github/workflows/release.yml). It typechecks, runs the full test suite on Linux and macOS plus the cross-platform subset on Windows, builds artifacts for `ubuntu-latest`, `ubuntu-24.04-arm`, `macos-26`, `macos-26-intel`, and `windows-latest`, and uploads them to a draft GitHub Release.

Pull requests and pushes to `master` trigger [ci.yml](.github/workflows/ci.yml), which runs typechecks, lint, the full test suite on Linux, and the cross-platform subset on Windows.

Grabbr does not code-sign or notarize release artifacts, so macOS Gatekeeper and Windows SmartScreen warn on first launch. The website deploys manually through the `Deploy Web` workflow dispatch using `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` secrets, or via `bunx wrangler deploy` from `apps/web`.

Setup fetches macOS `FFmpeg` and `ffprobe` from `evermeet.cx`, which publishes no checksum manifest. All other downloads must pass SHA-256 verification before installation.
