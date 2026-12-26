# Grabbr

Desktop media downloader built on Electron, `yt-dlp`, and `FFmpeg`.

## Features

- Audio and video queues run up to 3 concurrent downloads. Each card shows progress, speed, ETA, and a thumbnail, with pause, resume, retry, cancel, and taskbar progress sync. Linux and macOS pause with `SIGSTOP`; Windows resumes from the `.part` file.
- Drag or paste any supported URL into the window, including multi-line batches. Filter the queue (`All`, `Active`, `Done`, `Failed`), search items once four or more are listed, retry or clear failed items in bulk, and right-click cards for Open File, Show in Folder, Copy File Path, Copy URL, Copy Error, Retry, and Dismiss or Remove.
- Playlist links download the full playlist with item counters (`Item 3/12`). Click `Select Items` to preview a playlist and pick specific entries before starting. Single-video links with a `list` parameter download only that video.
- SponsorBlock is a collapsible section in Video settings where each YouTube category (`Sponsor`, `Self-promo`, `Interaction`, `Intro`, `Outro`, `Filler`, `Hook`, `Preview`, `Non-music`) can be set independently to `Off`, `Mark` (embeds as chapter markers without cutting), or `Remove` (cuts the segment out of the file). All categories default to `Off`.
- Audio defaults to best-quality `MP3` with thumbnail, chapter, and metadata embedding, and supports `FLAC`, `ALAC`, `WAV`, `OPUS`, `M4A`, `MP3`, and `VORBIS` with bitrate selection.
- Video defaults to best quality in `MP4` with thumbnail, chapter, subtitle, and metadata embedding, and supports resolutions from `144p` to `8K` in `MP4`, `MKV`, or `WEBM`.
- Stream sorting handles video codec (`AV1`, `VP9.2`, `VP9`, `H265`, `H264`), audio codec (`Opus`, `AAC`, `FLAC`, `MP3`), dynamic range (`SDR`, `HDR10`, `HDR10+`, `Dolby Vision`), max FPS, smaller file size, and custom priority order.
- Re-encoding in Video settings shows live conversion progress. Choose an encoder (`CPU`, `NVIDIA`, `AMD`, `Intel`, `Apple` VideoToolbox, or `VAAPI`), video codec (including `AV1` where supported), audio codec, and quality tier. `Keep HDR` preserves HDR when present; turning it off tone-maps HDR to SDR using `zscale` while leaving SDR video unchanged.
- Experimental options include YouTube `player_client` selection, network proxy, speed limit, concurrent fragments, cookies from browser, session-only `cookies.txt` held in memory rather than SQLite, custom `yt-dlp` arguments (with `--exec` and credential warnings), and a live command preview.
- Duplicate output files follow `Skip`, `Keep Both`, or `Replace`. Restarting the app restores the queue and marks interrupted downloads as failed so Retry resumes from `.part` files.
- Grabbr checks connectivity before starting downloads and shows online/offline notifications without hard-blocking local or proxy-routed URLs.
- Errors show plain messages by default. Custom Args mode shows raw `yt-dlp` output.
- General settings cover light, dark, and system themes, ask-each-time or fixed output folders, download history limits, and preference reset with confirmation.
- First-run setup downloads and verifies `FFmpeg`, `ffprobe`, and `yt-dlp` with live progress into the folder shared with PostKit (`~/.local/bin` on Linux and macOS, or `%LOCALAPPDATA%\ffmpeg\bin` on Windows), or lets you pick another folder or existing `FFmpeg` binary.
- `yt-dlp` checks for updates 5 seconds after launch and every 24 hours when idle. Updates settings also check for app updates and show whether the installed `FFmpeg` build supports `zscale` HDR tone mapping. Grabbr locks new downloads during binary updates and locks updates while downloads run.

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
├── packaging/
│   └── aur/          # grabbr-bin PKGBUILD for Arch Linux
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

Pull requests, pushes to `main`, and manual dispatches trigger [ci.yml](.github/workflows/ci.yml). It typechecks, lints, runs the full test suite on Linux and macOS plus the cross-platform subset on Windows, builds the web app on `ubuntu-latest`, and builds Electron installers across all five matrix targets (`ubuntu-latest`, `ubuntu-24.04-arm`, `macos-26`, `macos-26-intel`, and `windows-latest`) with 7-day artifact retention.

Pushing a tag matching `v*.*.*` triggers [release.yml](.github/workflows/release.yml). It runs typechecks, lint, tests, and platform builds, then merges and verifies update manifests (including SHA-512 digests, expected tag version, blockmaps, Linux `.deb` packages, and a generated `SHA256SUMS.txt`) before creating a draft GitHub Release with generated release notes. Publishing a stable release triggers [aur.yml](.github/workflows/aur.yml) to update `grabbr-bin` on the AUR.

Grabbr does not code-sign or notarize release artifacts, so macOS Gatekeeper and Windows SmartScreen warn on first launch. The website deploys through Cloudflare on pushes to `main`, or manually via `bunx wrangler deploy` from `apps/web`.

Setup fetches macOS `FFmpeg` and `ffprobe` from `evermeet.cx`, which publishes x86_64 builds with no checksum manifest. Apple Silicon Macs need Rosetta 2 to run those binaries unless you point Settings to a native arm64 `FFmpeg` install. All other downloads must pass SHA-256 verification before installation.

## License

Grabbr is released under the terms in [LICENSE](LICENSE). The Arch Linux AUR package in `packaging/aur/grabbr-bin/PKGBUILD` installs the prebuilt `.deb` artifact with `LICENSE` included alongside Electron and Chromium license notices.

## Disclaimer

Grabbr is not affiliated with, endorsed by, or sponsored by YouTube, Google LLC, Instagram, Meta Platforms, Inc., or any other supported site. All product names and trademarks belong to their respective owners. You are responsible for complying with applicable laws and the terms of service of the sites you access.
