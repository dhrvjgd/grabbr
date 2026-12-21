<script lang="ts">
  import Download01Icon from "@hugeicons/core-free-icons/Download01Icon";
  import Link02Icon from "@hugeicons/core-free-icons/Link02Icon";
  import RefreshIcon from "@hugeicons/core-free-icons/RefreshIcon";
  import Share03Icon from "@hugeicons/core-free-icons/Share03Icon";
  import Tick02Icon from "@hugeicons/core-free-icons/Tick02Icon";
  import { onDestroy, onMount } from "svelte";

  import Icon from "#lib/components/icon.svelte";
  import OsIcon from "#lib/components/os-icon.svelte";
  import { Button } from "#lib/components/ui/button/index.js";
  import { Skeleton } from "#lib/components/ui/skeleton/index.js";
  import { detectPlatform, type PlatformDetectionResult } from "#lib/platform.js";
  import {
    buildsForOS,
    fetchLatestBuilds,
    PLATFORM_BUILDS,
    type PlatformBuild,
    preferAvailableBuild,
  } from "#lib/releases.js";

  let detection = $state<PlatformDetectionResult | null>(null);
  let selectedBuild = $state<PlatformBuild | null>(null);
  let allBuilds = $state<readonly PlatformBuild[]>(PLATFORM_BUILDS);
  let canShare = $state(false);
  let copied = $state(false);
  let copyTimer: ReturnType<typeof setTimeout> | undefined;

  const runDetection = async (): Promise<PlatformDetectionResult> => {
    try {
      return await detectPlatform();
    } catch {
      return {
        os: "unknown",
        arch: "unknown",
        archConfirmed: false,
        isMobile: false,
        build: null,
      };
    }
  };

  onMount(() => {
    let cancelled = false;
    canShare = typeof navigator.share === "function";

    void runDetection().then((result) => {
      if (cancelled) return;
      detection = result;
      selectedBuild = preferAvailableBuild(result.build, allBuilds);
    });

    void fetchLatestBuilds().then((builds) => {
      if (cancelled) return;
      allBuilds = builds;
      selectedBuild = preferAvailableBuild(selectedBuild, builds);
    });

    return () => {
      cancelled = true;
    };
  });

  onDestroy(() => {
    clearTimeout(copyTimer);
  });

  const redetect = (): void => {
    detection = null;
    selectedBuild = null;
    void runDetection().then((result) => {
      detection = result;
      selectedBuild = preferAvailableBuild(result.build, allBuilds);
    });
  };

  const copyDownloadLink = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      copied = true;
      clearTimeout(copyTimer);
      copyTimer = setTimeout(() => {
        copied = false;
      }, 2500);
    } catch {
      // Ignore clipboard permission denials.
    }
  };

  const shareDownloadLink = async (): Promise<void> => {
    if (typeof navigator.share !== "function") return;
    try {
      await navigator.share({
        title: "Download Grabbr",
        text: "Grabbr desktop downloader for YouTube and Instagram",
        url: window.location.href,
      });
    } catch {
      // User dismissed share sheet.
    }
  };

  const osVariants = $derived(selectedBuild ? buildsForOS(selectedBuild.os, allBuilds) : []);
</script>

<svelte:head>
  <title>Download Grabbr</title>
  <meta name="description" content="Download Grabbr for macOS, Windows, and Linux." />
</svelte:head>

<section
  class="mx-auto flex min-h-[calc(100dvh-10rem)] w-full max-w-6xl items-center px-6 py-10 sm:px-10 sm:py-14"
>
  <div class="grid w-full gap-14 lg:grid-cols-12 lg:items-start lg:gap-12">
    <!-- Left: Prerendered Skeleton -> Detected OS Stage -->
    <div aria-label="Recommended download" class="lg:col-span-7">
      {#if !detection}
        <div
          aria-busy="true"
          aria-label="Detecting your operating system"
          class="flex flex-col items-start"
        >
          <Skeleton class="size-12 rounded-2xl" />
          <Skeleton class="mt-6 h-4 w-32 rounded-full" />
          <Skeleton class="mt-4 h-12 w-56 rounded-lg sm:w-72" />
          <Skeleton class="mt-4 h-4 w-44" />
          <Skeleton class="mt-8 h-11 w-48 rounded-full" />
          <Skeleton class="mt-4 h-3.5 w-64" />
          <span class="sr-only">Detecting your operating system…</span>
        </div>
      {:else if detection.isMobile}
        <div class="bg-card flex size-12 items-center justify-center rounded-2xl border">
          <OsIcon os="mobile" class="size-5" />
        </div>
        <p class="text-muted-foreground mt-6 text-xs tracking-wide">Mobile device</p>
        <h1
          class="mt-2 text-[clamp(2.4rem,5vw,3.75rem)] leading-[1.0] font-medium tracking-[-0.04em]"
        >
          Desktop only.
        </h1>
        <p class="text-muted-foreground mt-4 max-w-sm text-sm leading-relaxed">
          Grabbr runs on macOS, Windows, and Linux. Send this link to your computer to install.
        </p>

        <div class="mt-8 flex flex-wrap items-center gap-3">
          <Button variant="brand" size="lg" onclick={copyDownloadLink}>
            <Icon icon={copied ? Tick02Icon : Link02Icon} data-icon="inline-start" />
            {copied ? "Link copied" : "Copy link"}
          </Button>
          {#if canShare}
            <Button variant="outline" size="lg" onclick={shareDownloadLink}>
              <Icon icon={Share03Icon} data-icon="inline-start" />
              Share
            </Button>
          {/if}
        </div>
      {:else if selectedBuild}
        <div class="bg-card flex size-12 items-center justify-center rounded-2xl border">
          <OsIcon os={selectedBuild.os} class="size-5" />
        </div>

        <p class="text-muted-foreground mt-6 inline-flex items-center gap-2 text-xs">
          <span class="bg-brand size-1.5 rounded-full"></span>
          Detected for your system
        </p>

        <h1
          class="mt-2 text-[clamp(2.5rem,5.5vw,4rem)] leading-[0.98] font-medium tracking-[-0.04em]"
        >
          {selectedBuild.osLabel}
        </h1>

        {#if osVariants.length > 1}
          <div
            class="bg-card mt-5 inline-flex items-center gap-1 rounded-full border p-1"
            role="group"
            aria-label="Choose architecture"
          >
            {#each osVariants as variant (variant.id)}
              <button
                type="button"
                aria-pressed={selectedBuild.id === variant.id}
                onclick={() => (selectedBuild = variant)}
                class="rounded-full px-3.5 py-1 text-xs font-medium transition-colors {selectedBuild.id ===
                variant.id
                  ? 'bg-foreground text-background'
                  : 'text-muted-foreground hover:text-foreground'}"
              >
                {variant.shortLabel}
              </button>
            {/each}
          </div>
        {:else}
          <p class="text-muted-foreground mt-3 text-sm">{selectedBuild.requirement}</p>
        {/if}

        <div class="mt-8 flex flex-wrap items-center gap-4">
          <Button href={selectedBuild.downloadUrl} variant="brand" size="lg">
            <Icon icon={Download01Icon} data-icon="inline-start" />
            Download Grabbr
          </Button>
          <span class="text-muted-foreground font-mono text-xs">
            {selectedBuild.formatLabel} · {selectedBuild.size}
          </span>
        </div>

        <p class="text-muted-foreground mt-4 text-xs">
          {selectedBuild.installHint} Media tools install automatically on first launch.
        </p>
      {:else}
        <p class="text-muted-foreground text-xs">Platform not detected</p>
        <h1
          class="mt-2 text-[clamp(2.4rem,5vw,3.75rem)] leading-[1.0] font-medium tracking-[-0.04em]"
        >
          Choose a build.
        </h1>
        <p class="text-muted-foreground mt-4 text-sm">
          Pick the installer for your computer from the list.
        </p>
        <div class="mt-7">
          <Button variant="outline" size="sm" onclick={redetect}>
            <Icon icon={RefreshIcon} data-icon="inline-start" />
            Detect again
          </Button>
        </div>
      {/if}
    </div>

    <!-- Right: Quiet Hairline All-Builds Index -->
    <div
      aria-labelledby="all-platforms-heading"
      class="border-border/60 border-t pt-8 lg:col-span-5 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-12"
    >
      <h2
        id="all-platforms-heading"
        class="text-muted-foreground mb-4 text-xs font-medium tracking-wide"
      >
        All platforms
      </h2>

      <div class="divide-border/50 border-border/50 divide-y border-t border-b">
        {#each allBuilds as build (build.id)}
          {const isSelected = $derived(selectedBuild?.id === build.id)}
          <a
            href={build.downloadUrl}
            class="group flex items-center justify-between gap-4 py-3.5 transition-colors"
          >
            <div class="flex min-w-0 items-center gap-3">
              <OsIcon
                os={build.os}
                class="text-muted-foreground group-hover:text-foreground size-4 shrink-0 transition-colors"
              />
              <span class="truncate text-sm font-medium">
                {build.osLabel} · {build.archLabel}
              </span>
              {#if isSelected}
                <span class="bg-brand size-1.5 shrink-0 rounded-full" aria-label="Recommended"
                ></span>
              {/if}
            </div>

            <div class="text-muted-foreground flex shrink-0 items-center gap-3 font-mono text-xs">
              <span>{build.size}</span>
              <Icon
                icon={Download01Icon}
                class="group-hover:text-foreground size-3.5 transition-colors"
              />
            </div>
          </a>
        {/each}
      </div>

      <p class="text-muted-foreground/80 mt-4 text-xs leading-relaxed">
        Free and open source for macOS 13+, Windows 10/11, and 64-bit / ARM64 Linux.
      </p>
    </div>
  </div>
</section>
