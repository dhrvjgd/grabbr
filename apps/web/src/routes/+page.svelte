<script lang="ts">
  import { resolve } from "$app/paths";
  import Download01Icon from "@hugeicons/core-free-icons/Download01Icon";
  import GithubIcon from "@hugeicons/core-free-icons/GithubIcon";
  import { mode } from "mode-watcher";

  import appDark from "#lib/assets/screenshots/app-dark.png?enhanced";
  import appLight from "#lib/assets/screenshots/app-light.png?enhanced";
  import Icon from "#lib/components/icon.svelte";
  import { Button } from "#lib/components/ui/button/index.js";
  import { REPO_URL } from "#lib/releases.js";

  const isLight = $derived(mode.current === "light");
</script>

<svelte:head>
  <title>Grabbr</title>
  <meta
    name="description"
    content="Grabbr is a free media downloader for YouTube and Instagram. Lossless audio, video up to 8K, no accounts."
  />
</svelte:head>

<!-- Hero -->
<section class="mx-auto w-full max-w-7xl px-5 pt-14 pb-20 sm:px-10 sm:pt-20 sm:pb-28">
  <div class="grid items-center gap-10 lg:grid-cols-12 lg:gap-14">
    <div class="lg:col-span-4">
      <h1
        class="font-mono text-[clamp(2.4rem,4.5vw,3.75rem)] leading-[1.02] font-bold tracking-[-0.02em] uppercase"
      >
        Paste it<br />
        Grab it<br />
        <span class="bg-brand text-brand-foreground inline-block px-2 leading-none">Keep it</span>
      </h1>
      <p class="text-muted-foreground mt-5 max-w-md leading-relaxed">
        Grabbr saves YouTube and Instagram links straight to your disk. Lossless audio, video up to
        8K, no accounts.
      </p>
      <div class="mt-7 flex flex-wrap items-center gap-3">
        <Button href={resolve("/download")} variant="brand" size="lg">
          <Icon icon={Download01Icon} data-icon="inline-start" />
          Download
        </Button>
        <Button
          href={REPO_URL}
          target="_blank"
          rel="noopener noreferrer"
          variant="outline"
          size="lg"
        >
          <Icon icon={GithubIcon} data-icon="inline-start" />
          GitHub
        </Button>
      </div>
    </div>

    <div class="border-border overflow-hidden rounded-[20px] border lg:col-span-8">
      {#if isLight}
        <enhanced:img
          src={appLight}
          sizes="(min-width: 1024px) 820px, 100vw"
          alt="Grabbr app with a completed FLAC download, an 8K video downloading, and a paused download"
          class="block h-auto w-full"
        />
      {:else}
        <enhanced:img
          src={appDark}
          sizes="(min-width: 1024px) 820px, 100vw"
          alt="Grabbr app with a completed FLAC download, an 8K video downloading, and a paused download"
          class="block h-auto w-full"
        />
      {/if}
    </div>
  </div>
</section>
