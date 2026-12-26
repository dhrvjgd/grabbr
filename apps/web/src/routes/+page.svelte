<script lang="ts">
  import { resolve } from "$app/paths";
  import Download01Icon from "@hugeicons/core-free-icons/Download01Icon";
  import GithubIcon from "@hugeicons/core-free-icons/GithubIcon";

  import appDark from "#lib/assets/screenshots/app-dark.png?enhanced";
  import appLight from "#lib/assets/screenshots/app-light.png?enhanced";
  import Icon from "#lib/components/icon.svelte";
  import { Button } from "#lib/components/ui/button/index.js";
  import { REPO_URL } from "#lib/releases.js";
</script>

<svelte:head>
  <title>Grabbr | Desktop Media Downloader</title>
  <meta
    name="description"
    content="Grabbr is a free desktop media downloader built on yt-dlp and FFmpeg. Lossless audio, video up to 8K, playlists, SponsorBlock, no accounts."
  />
  <meta property="og:title" content="Grabbr | Desktop Media Downloader" />
  <meta
    property="og:description"
    content="Save videos, audio, and playlists straight to disk with yt-dlp and FFmpeg."
  />
  <meta property="og:type" content="website" />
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
        Grabbr saves videos, audio, and playlists straight to your disk. Lossless audio, video up to
        8K, SponsorBlock, no accounts.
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
      <enhanced:img
        src={appLight}
        sizes="(min-width: 1024px) 820px, 100vw"
        fetchpriority="high"
        loading="eager"
        alt="Grabbr app with a completed FLAC download, an 8K video downloading, and a paused download"
        class="block h-auto w-full dark:hidden"
      />
      <enhanced:img
        src={appDark}
        sizes="(min-width: 1024px) 820px, 100vw"
        fetchpriority="high"
        loading="eager"
        alt="Grabbr app with a completed FLAC download, an 8K video downloading, and a paused download"
        class="hidden h-auto w-full dark:block"
      />
    </div>
  </div>
</section>
