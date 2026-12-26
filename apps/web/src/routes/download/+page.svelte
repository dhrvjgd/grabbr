<script lang="ts">
  import Download01Icon from "@hugeicons/core-free-icons/Download01Icon";
  import Link02Icon from "@hugeicons/core-free-icons/Link02Icon";
  import RefreshIcon from "@hugeicons/core-free-icons/RefreshIcon";
  import Share03Icon from "@hugeicons/core-free-icons/Share03Icon";
  import Tick02Icon from "@hugeicons/core-free-icons/Tick02Icon";
  import { onDestroy, onMount } from "svelte";

  import grabbrIcon from "#lib/assets/grabbr-icon.png";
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
  let sizesLoaded = $state(false);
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
      sizesLoaded = true;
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
        text: "Grabbr desktop media downloader built on yt-dlp and FFmpeg",
        url: window.location.href,
      });
    } catch {
      // User dismissed share sheet.
    }
  };

  const osVariants = $derived(selectedBuild ? buildsForOS(selectedBuild.os, allBuilds) : []);
  // The detected build stays fixed; only selectedBuild follows the arch pills.
  const detectedId = $derived(detection?.build?.id ?? null);
</script>

<svelte:head>
  <title>Grabbr | Download</title>
  <meta name="description" content="Download Grabbr for macOS, Windows, and Linux." />
</svelte:head>

<section class="mx-auto w-full max-w-7xl px-5 py-14 sm:px-10 sm:py-20">
  <div class="grid gap-14 lg:grid-cols-12 lg:gap-12">
    <!-- Recommended build -->
    <div aria-label="Recommended download" class="lg:col-span-7">
      {#if !detection}
        <div
          aria-busy="true"
          aria-label="Detecting your operating system"
          class="flex flex-col items-start"
        >
          <Skeleton class="size-14 rounded-md" />
          <Skeleton class="mt-8 h-4 w-40" />
          <Skeleton class="mt-4 h-16 w-60 sm:w-80" />
          <Skeleton class="mt-7 h-10 w-72 max-w-full" />
          <Skeleton class="mt-9 h-12 w-56" />
          <Skeleton class="mt-4 h-4 w-72 max-w-full" />
          <span class="sr-only">Detecting your operating system…</span>
        </div>
      {:else if detection.isMobile}
        <img src={grabbrIcon} alt="" width="56" height="56" class="size-14 rounded-md" />
        <p class="text-muted-foreground mt-8 font-mono text-[11px] tracking-[0.25em] uppercase">
          Mobile device detected
        </p>
        <h1
          class="mt-3 font-mono text-[clamp(2.6rem,6vw,4.5rem)] leading-[1.0] font-bold tracking-[-0.02em] uppercase"
        >
          Desktop only.
        </h1>
        <p class="text-muted-foreground mt-5 max-w-md leading-relaxed">
          Grabbr runs on macOS, Windows, and Linux. Send this link to your computer and install it
          there.
        </p>

        <div class="mt-9 flex flex-wrap items-center gap-3">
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
        <img src={grabbrIcon} alt="" width="56" height="56" class="size-14 rounded-md" />

        <h1
          class="mt-6 font-mono text-[clamp(2.6rem,6vw,4.5rem)] leading-[1.0] font-bold tracking-[-0.02em] uppercase"
        >
          {selectedBuild.osLabel}
        </h1>

        {#if osVariants.length > 1}
          <div
            class="border-input bg-card mt-7 inline-flex max-w-full items-center gap-1 border p-1"
            role="group"
            aria-label="Choose architecture"
          >
            {#each osVariants as variant (variant.id)}
              <button
                type="button"
                aria-pressed={selectedBuild.id === variant.id}
                onclick={() => (selectedBuild = variant)}
                class="px-4 py-2 font-mono text-[11px] tracking-[0.1em] uppercase transition-colors duration-150 {selectedBuild.id ===
                variant.id
                  ? 'bg-brand text-brand-foreground font-bold'
                  : 'text-muted-foreground hover:text-foreground'}"
              >
                {variant.shortLabel}
              </button>
            {/each}
          </div>
          {#if !detection.archConfirmed}
            <p class="text-muted-foreground mt-3 font-mono text-[11px]">
              We could not confirm your chip. Switch above if this looks wrong.
            </p>
          {/if}
        {:else}
          <p class="text-muted-foreground mt-5 font-mono text-sm">{selectedBuild.requirement}</p>
        {/if}

        <div class="mt-9 flex flex-wrap items-center gap-4">
          <Button href={selectedBuild.downloadUrl} variant="brand" size="lg">
            <Icon icon={Download01Icon} data-icon="inline-start" />
            Download Grabbr
          </Button>
          {#if sizesLoaded}
            <span class="text-muted-foreground font-mono text-xs tracking-[0.08em] uppercase">
              {selectedBuild.formatLabel} · {selectedBuild.size}
            </span>
          {:else}
            <Skeleton class="h-3.5 w-24 rounded-sm" aria-hidden="true" />
          {/if}
        </div>

        <p class="text-muted-foreground mt-3 max-w-md font-mono text-[11px] break-all">
          {selectedBuild.filename}
        </p>
        <p class="text-muted-foreground mt-2 max-w-md text-xs leading-relaxed">
          {selectedBuild.installHint}
        </p>
        {#if detection.os === "windows" && detection.arch === "arm64"}
          <p class="text-muted-foreground mt-2 max-w-md text-xs leading-relaxed">
            No native Windows ARM64 installer is published yet. This x64 build runs via Windows
            emulation.
          </p>
        {/if}
        {#if selectedBuild.os === "macos" || selectedBuild.os === "windows"}
          <p class="text-muted-foreground mt-2 max-w-md text-xs leading-relaxed">
            Builds are unsigned, so {selectedBuild.os === "macos"
              ? "macOS Gatekeeper"
              : "Windows SmartScreen"} may show a warning on first launch.
          </p>
        {/if}
      {:else}
        <img src={grabbrIcon} alt="" width="56" height="56" class="size-14 rounded-md" />
        <p class="text-muted-foreground mt-8 font-mono text-[11px] tracking-[0.25em] uppercase">
          Platform not detected
        </p>
        <h1
          class="mt-3 font-mono text-[clamp(2.6rem,6vw,4.5rem)] leading-[1.0] font-bold tracking-[-0.02em] uppercase"
        >
          Choose your system.
        </h1>
        <p class="text-muted-foreground mt-5 max-w-md leading-relaxed">
          Your browser did not give up its operating system. Pick the installer for your computer
          from the list, or try detecting again.
        </p>
        <div class="mt-9">
          <Button variant="outline" size="lg" onclick={redetect}>
            <Icon icon={RefreshIcon} data-icon="inline-start" />
            Detect again
          </Button>
        </div>
      {/if}
    </div>

    <!-- All builds -->
    <div aria-labelledby="all-platforms-heading" class="lg:col-span-5">
      <div class="flex items-center gap-3">
        <h2
          id="all-platforms-heading"
          class="font-mono text-sm font-bold tracking-[0.15em] uppercase"
        >
          All platforms
        </h2>
      </div>

      <div class="mt-5 flex flex-col gap-2.5">
        {#each allBuilds as build (build.id)}
          {const isDetected = $derived(detectedId === build.id)}
          <a
            href={build.downloadUrl}
            data-detected={isDetected ? "true" : undefined}
            class="group bg-card flex items-center gap-3 border px-4 py-3.5 transition-[border-color,background-color] duration-150 ease-out {isDetected
              ? 'border-foreground'
              : 'border-input hover:border-foreground/60'}"
          >
            <OsIcon
              os={build.os}
              class="text-muted-foreground group-hover:text-foreground size-5 shrink-0 transition-colors"
            />
            <span class="min-w-0 flex-1">
              <span class="block truncate text-sm font-medium">
                {build.osLabel} · {build.archLabel}
              </span>
              <span class="text-muted-foreground mt-0.5 block truncate font-mono text-[11px]">
                {build.formatLabel} · {build.requirement} ·
                {#if sizesLoaded}
                  {build.size}
                {:else}
                  <Skeleton
                    class="inline-block h-3 w-8 rounded-sm align-[-2px]"
                    aria-hidden="true"
                  />
                {/if}
              </span>
            </span>
            {#if isDetected}
              <span
                class="bg-brand text-brand-foreground shrink-0 px-1.5 py-0.5 font-mono text-[10px] font-bold tracking-[0.08em] uppercase"
              >
                Detected
              </span>
            {/if}
            <Icon
              icon={Download01Icon}
              class="text-muted-foreground group-hover:text-foreground size-4 shrink-0 transition-colors"
            />
          </a>
        {/each}
      </div>
    </div>
  </div>
</section>
