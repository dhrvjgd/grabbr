<script lang="ts">
  import { resolve } from "$app/paths";
  import ArrowUpRight01Icon from "@hugeicons/core-free-icons/ArrowUpRight01Icon";
  import Download01Icon from "@hugeicons/core-free-icons/Download01Icon";
  import { mode } from "mode-watcher";

  import optionsDark from "#lib/assets/screenshots/options-dark.png?enhanced";
  import optionsLight from "#lib/assets/screenshots/options-light.png?enhanced";
  import screenDark from "#lib/assets/screenshots/screen-dark.png?enhanced";
  import screenLight from "#lib/assets/screenshots/screen-light.png?enhanced";
  import Icon from "#lib/components/icon.svelte";
  import { Button } from "#lib/components/ui/button/index.js";
  import { REPO_URL } from "#lib/releases.js";

  type DeckView = "queue" | "options";
  let front = $state<DeckView>("queue");
  const isLight = $derived(mode.current === "light");

  const NOTES = [
    {
      label: "Audio",
      detail: "FLAC, ALAC, WAV, OPUS, M4A, MP3, Vorbis — cover art & tags included",
    },
    {
      label: "Video",
      detail: "MP4 or MKV up to 8K, with subtitles embedded",
    },
    {
      label: "Private",
      detail: "Local desktop app — no accounts, no analytics, no ads",
    },
  ] as const;

  const swapDeck = (): void => {
    front = front === "queue" ? "options" : "queue";
  };
</script>

<svelte:head>
  <title>Grabbr — Save YouTube & Instagram media</title>
  <meta
    name="description"
    content="Minimal desktop downloader for YouTube and Instagram. Lossless audio, up to 8K video, no accounts."
  />
</svelte:head>

<section
  class="mx-auto flex min-h-[calc(100dvh-10rem)] w-full max-w-6xl items-center px-6 py-8 sm:px-10 sm:py-12"
>
  <div class="grid w-full items-center gap-12 lg:grid-cols-12 lg:gap-14">
    <!-- Left Rail: Sculptural Copy + Hairline Spec List -->
    <div class="flex flex-col justify-between gap-10 lg:col-span-5">
      <div>
        <p class="text-muted-foreground mb-5 inline-flex items-center gap-2 text-xs">
          <span class="bg-brand size-1.5 rounded-full"></span>
          YouTube & Instagram
        </p>

        <h1 class="text-[clamp(2.5rem,5.2vw,4rem)] leading-[0.98] font-medium tracking-[-0.04em]">
          Save audio
          <br />
          &amp; video
          <br />
          <span class="text-muted-foreground">straight to disk.</span>
        </h1>

        <p class="text-muted-foreground mt-5 max-w-sm text-sm leading-relaxed sm:text-[15px]">
          Paste a link, pick a format, keep the file. Clean desktop downloads without sketchy sites
          or browser clutter.
        </p>

        <div class="mt-7 flex flex-wrap items-center gap-4">
          <Button href={resolve("/download")} variant="brand" size="lg">
            <Icon icon={Download01Icon} data-icon="inline-start" />
            Download
          </Button>
          <a
            href={REPO_URL}
            target="_blank"
            rel="noopener noreferrer"
            class="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-sm transition-colors"
          >
            Source
            <Icon icon={ArrowUpRight01Icon} class="size-3.5 opacity-60" />
          </a>
        </div>
      </div>

      <!-- Hairline Spec Rows -->
      <dl class="border-border/60 divide-border/50 divide-y border-t text-xs">
        {#each NOTES as note (note.label)}
          <div class="flex items-baseline justify-between gap-6 py-3">
            <dt class="text-foreground shrink-0 font-medium">{note.label}</dt>
            <dd class="text-muted-foreground text-right leading-relaxed">{note.detail}</dd>
          </div>
        {/each}
      </dl>
    </div>

    <!-- Right Stage: Tactile Interactive Stacked Real-UI Deck -->
    <div class="lg:col-span-7">
      <div class="pt-5 pr-4 sm:pt-7 sm:pr-7">
        <div class="relative">
          <!-- Card A: Queue Screenshot -->
          <div
            class="bg-card overflow-hidden rounded-2xl border transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] {front ===
            'queue'
              ? 'relative z-20 translate-x-0 translate-y-0 scale-100 opacity-100 shadow-[0_24px_70px_-20px_rgba(0,0,0,0.35)] dark:shadow-[0_28px_80px_-20px_rgba(0,0,0,0.75)]'
              : 'absolute inset-0 z-10 translate-x-3 -translate-y-4 scale-[0.96] opacity-40 hover:opacity-65 sm:translate-x-6 sm:-translate-y-6'}"
          >
            {#if isLight}
              <enhanced:img
                src={screenLight}
                sizes="(min-width: 1024px) 620px, 100vw"
                alt="Grabbr desktop queue showing active, completed, and paused downloads in light theme"
                class="block h-auto w-full"
              />
            {:else}
              <enhanced:img
                src={screenDark}
                sizes="(min-width: 1024px) 620px, 100vw"
                alt="Grabbr desktop queue showing active, completed, and paused downloads in dark theme"
                class="block h-auto w-full"
              />
            {/if}
            {#if front !== "queue"}
              <button
                type="button"
                aria-label="Bring Download Queue screenshot to front"
                onclick={() => (front = "queue")}
                class="absolute inset-0 z-30"
              ></button>
            {/if}
          </div>

          <!-- Card B: Options Dock Screenshot -->
          <div
            class="bg-card overflow-hidden rounded-2xl border transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] {front ===
            'options'
              ? 'relative z-20 translate-x-0 translate-y-0 scale-100 opacity-100 shadow-[0_24px_70px_-20px_rgba(0,0,0,0.35)] dark:shadow-[0_28px_80px_-20px_rgba(0,0,0,0.75)]'
              : 'absolute inset-0 z-10 translate-x-3 -translate-y-4 scale-[0.96] opacity-40 hover:opacity-65 sm:translate-x-6 sm:-translate-y-6'}"
          >
            {#if isLight}
              <enhanced:img
                src={optionsLight}
                sizes="(min-width: 1024px) 620px, 100vw"
                alt="Grabbr options dock showing format and quality presets in light theme"
                class="block h-auto w-full"
              />
            {:else}
              <enhanced:img
                src={optionsDark}
                sizes="(min-width: 1024px) 620px, 100vw"
                alt="Grabbr options dock showing format and quality presets in dark theme"
                class="block h-auto w-full"
              />
            {/if}
            {#if front !== "options"}
              <button
                type="button"
                aria-label="Bring Format Dock screenshot to front"
                onclick={() => (front = "options")}
                class="absolute inset-0 z-30"
              ></button>
            {/if}
          </div>
        </div>
      </div>

      <!-- Minimal Deck Controls -->
      <div class="mt-5 flex items-center justify-between gap-4">
        <div class="inline-flex items-center gap-1" role="tablist" aria-label="App screenshots">
          <button
            type="button"
            role="tab"
            aria-selected={front === "queue"}
            onclick={() => (front = "queue")}
            class="rounded-full px-3 py-1 text-xs font-medium transition-colors {front === 'queue'
              ? 'bg-foreground text-background'
              : 'text-muted-foreground hover:text-foreground'}"
          >
            Queue
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={front === "options"}
            onclick={() => (front = "options")}
            class="rounded-full px-3 py-1 text-xs font-medium transition-colors {front === 'options'
              ? 'bg-foreground text-background'
              : 'text-muted-foreground hover:text-foreground'}"
          >
            Formats
          </button>
        </div>

        <button
          type="button"
          onclick={swapDeck}
          class="text-muted-foreground hover:text-foreground font-mono text-[11px] transition-colors"
        >
          {front === "queue" ? "01 / 02" : "02 / 02"} · click back card to flip
        </button>
      </div>
    </div>
  </div>
</section>
