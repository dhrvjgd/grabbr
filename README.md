# Grabbr

> Desktop YouTube and Instagram downloader built on `yt-dlp` and `FFmpeg`.

## Features

- Audio and video download queues (up to 3 concurrent) with progress, speed, ETA, thumbnails, retry, cancel, and pause/resume (freeze on Linux/macOS, stop-and-resume on Windows)
- Drag a YouTube/Instagram link onto the window, or press Cmd/Ctrl+V outside the URL input, to paste-and-download
- YouTube playlist links download the whole playlist; downloads are connectivity-checked before starting (with an Online/Offline indicator), errors are shown in plain language (raw yt-dlp output only in Custom Args mode), and the queue is restored after restarting the app — interrupted downloads become Retry items that resume from their partial (.part) files
- Audio presets (`Best` or `Custom`) for `FLAC`, `ALAC`, `WAV`, `OPUS`, `M4A`, `MP3`, and `VORBIS`, bitrate quality selection, and thumbnail/chapter/metadata embedding
- Video presets (`Best` or `Custom`) from `144p` to `8K` in `MP4` or `MKV`, plus thumbnail/chapter/metadata embedding
- Stream sorting by video codec (`AV1` / `VP9.2` / `VP9` / `H265` / `H264`), audio codec (`Opus` / `AAC` / `FLAC` / `MP3`), dynamic range (`SDR` / `HDR10` / `HDR10+` / `Dolby Vision`), max FPS, smaller file size, and custom priority order, plus optional post-download FFmpeg re-encoding (`CPU`, `NVIDIA`, `AMD`, `Intel`) with GPU detection, codec, preset, and quality controls
- YouTube `player_client` selection, session-only `cookies.txt` (kept in memory for the current run, never saved to SQLite), and an override mode for full custom `yt-dlp` CLI arguments
- Light, dark, and system themes, ask-each-time or fixed output directory, preference reset, in-app `yt-dlp` updates, and Electrobun auto-updates
- First-run setup dialog that downloads and verifies `FFmpeg` (`ffprobe`) and `yt-dlp` with live progress

## Tech Stack

| Layer              | Technology                                                                                                                                           |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Desktop shell      | [Electrobun](https://github.com/blackboardsh/electrobun) + Hutch                                                                                     |
| Backend            | [Effect](https://effect.website/), `bun:sqlite`, [TypeScript (`tsrs`)](https://github.com/nicolo-ribaudo/tsrs)                                       |
| Frontend           | [Svelte 5](https://svelte.dev/), [Vite](https://vite.dev/), [shadcn-svelte](https://shadcn-svelte.com/), [Tailwind CSS v4](https://tailwindcss.com/) |
| Runtime & monorepo | [Bun](https://bun.sh/), [Turborepo](https://turbo.build/)                                                                                            |
| Media tools        | [yt-dlp](https://github.com/yt-dlp/yt-dlp), [FFmpeg](https://ffmpeg.org/)                                                                            |

## Project Structure

```text
grabbr/
├── apps/
│   ├── desktop/      # Electrobun main process, Effect services, RPC handlers, build scripts, tests
│   ├── ui/           # Svelte 5 desktop UI
│   └── web/          # SvelteKit web app
├── packages/
│   ├── config/       # Shared TypeScript config
│   ├── contracts/    # RPC schemas
│   └── shared/       # Preferences schema, URL validation, FFmpeg & yt-dlp enums
├── bunfig.toml
├── turbo.json
└── package.json
```

## Prerequisites

- [Bun](https://bun.sh/) `1.5.0+`
- [Hutch CLI](https://hutch.blackboard.sh/) 0.31.0 (the version pinned in CI) — `curl -fsSL https://hutch.blackboard.sh/hutch/install.sh | sh -s -- --version 0.31.0` on Linux/macOS, or the PowerShell installer with `-Version 0.31.0` on Windows

## Getting Started

```bash
# Install dependencies
bun install

# Turborepo tasks run `hutch electrobun prepare` automatically
# (the `desktop#prepare-devkit` task); run it manually only if needed:
cd apps/desktop && hutch electrobun prepare && cd ../..

# Start desktop + UI in dev mode (UI runs on http://localhost:5173)
bun run dev
```

## Available Scripts

| Command                          | Description                                                  |
| -------------------------------- | ------------------------------------------------------------ |
| `bun run dev`                    | Start desktop and UI dev servers                             |
| `bun run dev:web`                | Start the web app dev server                                 |
| `bun run build`                  | Build workspace apps                                         |
| `bun run build --filter=desktop` | Build UI and package the desktop app (`stable`)              |
| `bun run check-types`            | Typecheck workspace packages                                 |
| `bun run test`                   | Run unit tests (`@grabbr/shared`, desktop, UI, and web)      |
| `bun fmt`                        | Format workspace files                                       |
| `bun run clean`                  | Remove build outputs, `.turbo`, lockfile, and `node_modules` |

## Releases

Pushing a version tag matching `v*.*.*` triggers [release.yml](.github/workflows/release.yml) to typecheck, run the full test suite on Linux and macOS plus the cross-platform test subset on Windows, build artifacts for `ubuntu-latest`, `ubuntu-24.04-arm`, `macos-26`, `macos-26-intel`, and `windows-latest`, and upload them to a draft GitHub Release.

Pull requests and pushes to `master` run typechecks and lint on Linux and Windows, the full test suite on Linux, and the cross-platform test subset on Windows via [ci.yml](.github/workflows/ci.yml).

Artifacts are not code-signed or notarized, so macOS Gatekeeper and Windows SmartScreen will warn on first launch. The website (`apps/web`) deploys manually via the `Deploy Web` workflow dispatch (requires `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` secrets) or `bunx wrangler deploy` from `apps/web`.

macOS FFmpeg/ffprobe are fetched from evermeet.cx, which publishes no checksum manifest; all other binaries are SHA-256 verified (verification failure aborts setup) before installation.
