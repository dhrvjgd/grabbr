<script lang="ts">
  import ArrowUpRight01Icon from "@hugeicons/core-free-icons/ArrowUpRight01Icon";
  import Download01Icon from "@hugeicons/core-free-icons/Download01Icon";
  import RefreshIcon from "@hugeicons/core-free-icons/RefreshIcon";
  import { onMount } from "svelte";

  import Icon from "#lib/components/icon.svelte";
  import OsIcon from "#lib/components/os-icon.svelte";
  import ShareLink from "#lib/components/share-link.svelte";
  import { detectPlatform, type PlatformDetectionResult } from "#lib/platform.js";
  import {
    buildsForOS,
    fetchLatestBuilds,
    LATEST_RELEASE_URL,
    PLATFORM_BUILDS,
    type PlatformBuild,
    preferAvailableBuild,
    RELEASES_URL,
  } from "#lib/releases.js";

  let detection = $state.raw<PlatformDetectionResult | null>(null);
  let choice = $state.raw<PlatformBuild | null>(null);
  let builds = $state.raw<readonly PlatformBuild[]>(PLATFORM_BUILDS);
  let loading = $state(false);

  const detected = $derived(detection?.build ?? null);
  const selected = $derived(preferAvailableBuild(choice ?? detected, builds));
  const variants = $derived(selected ? buildsForOS(selected.os, builds) : []);
  const releaseMissing = $derived(
    builds.every((build) => build.downloadUrl === LATEST_RELEASE_URL),
  );

  async function detect() {
    detection = null;
    choice = null;
    try {
      detection = await detectPlatform();
    } catch {
      detection = {
        os: "unknown",
        arch: "unknown",
        archConfirmed: false,
        isMobile: false,
        build: null,
      };
    }
  }

  async function loadBuilds() {
    loading = true;
    builds = await fetchLatestBuilds();
    loading = false;
  }

  onMount(() => {
    void detect();
    void loadBuilds();
  });
</script>

<svelte:head>
  <title>Download Grabbr — macOS, Windows, and Linux</title>
  <meta
    name="description"
    content="Get Grabbr for macOS, Windows, or Linux. Pick an installer for your computer or send yourself the download link."
  />
</svelte:head>

<div class="wrap downloads">
  <section aria-label="Recommended download" class="recommendation">
    <div class="label flex items-center gap-3">
      <span class="dot"></span>
      {selected ? "Desktop download" : "Grabbr for desktop"}
    </div>
    {#if selected}
      <h1 class="display">Grabbr for<br />{selected.osLabel}<span>.</span></h1>
      {#if variants.length > 1}
        <div class="variants" role="group" aria-label="Choose architecture">
          {#each variants as variant (variant.id)}
            <button
              type="button"
              aria-pressed={selected.id === variant.id}
              onclick={() => (choice = variant)}
            >
              {variant.archLabel}
            </button>
          {/each}
        </div>
      {/if}

      {#if detection && !detection.archConfirmed && variants.length > 1}
        <p class="note mt-3">Check which processor you have before downloading.</p>
      {:else if detection?.os === "windows" && detection.arch === "arm64"}
        <p class="note">On Windows ARM64, this x64 version runs through emulation.</p>
      {/if}

      <div class="mt-7 flex flex-wrap items-center gap-x-4 gap-y-3">
        {#if loading}
          <span class="action primary" role="status">Finding installer…</span>
        {:else if selected.downloadUrl === LATEST_RELEASE_URL}
          <a class="action primary" href={LATEST_RELEASE_URL}>
            Open latest release <Icon icon={ArrowUpRight01Icon} size={22} />
          </a>
        {:else}
          <a
            class="action primary"
            href={selected.downloadUrl}
            aria-label="Download Grabbr for {selected.osLabel} {selected.archLabel}"
          >
            <Icon icon={Download01Icon} size={22} />
            Download Grabbr
          </a>
        {/if}
        <span class="file" aria-live="polite">
          {selected.formatLabel}
          {selected.downloadUrl === LATEST_RELEASE_URL ? "" : ` · ${selected.size}`}
        </span>
      </div>
      <div class="instructions">
        {#if selected.downloadUrl !== LATEST_RELEASE_URL}
          <p class="file mb-3">{selected.filename}</p>
        {:else if !loading}
          <p class="mb-3">
            Look for the {selected.osLabel}
            {selected.archLabel}
            {selected.formatLabel} file in the GitHub release assets.
          </p>
        {/if}
        <p>{selected.installHint}</p>
        {#if selected.os !== "linux"}
          <p class="mt-2">
            Grabbr is unsigned. {selected.os === "macos"
              ? "macOS Gatekeeper"
              : "Windows SmartScreen"} may show a warning on first launch.
          </p>
        {/if}
      </div>
    {:else if detection?.isMobile}
      <h1 class="display">Send it to<br />your desktop<span>.</span></h1>
      <p class="lead">Open this link on a Mac, Windows PC, or Linux computer to download Grabbr.</p>
      <ShareLink />
    {:else}
      <h1 class="display">Download<br />Grabbr<span>.</span></h1>
      {#if detection}
        <p class="lead">
          {detection.os === "unknown"
            ? "We couldn’t detect your system. Choose an installer from the list or try again."
            : detection.os === "macos" && detection.arch === "x64"
              ? "Grabbr for macOS requires Apple Silicon (M1 or newer)."
              : "There’s no matching installer for this processor. Check the available 64-bit builds."}
        </p>
        <button class="action outline-action mt-7" type="button" onclick={detect}>
          <Icon icon={RefreshIcon} size={20} /> Detect again
        </button>
      {:else}
        <p class="lead" role="status">Choose the installer for your computer.</p>
      {/if}
    {/if}
  </section>

  <section aria-labelledby="all-platforms">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <h2 id="all-platforms">All platforms</h2>
      <a class="text-link" href={RELEASES_URL} target="_blank" rel="noopener noreferrer">
        Releases <Icon icon={ArrowUpRight01Icon} size={20} />
      </a>
    </div>
    <ul aria-busy={loading}>
      {#each builds as build (build.id)}
        {const fallback = $derived(build.downloadUrl === LATEST_RELEASE_URL)}
        <li>
          <a href={build.downloadUrl} class="build">
            <OsIcon os={build.os} size={27} />
            <div class="min-w-0">
              <h3>{build.osLabel} <span>{build.archLabel}</span></h3>
              <p>{build.requirement} · {build.formatLabel}{fallback ? "" : ` · ${build.size}`}</p>
            </div>
            {#if build.id === detected?.id && detection?.archConfirmed && detection.arch === build.arch}
              <span class="label detected">Detected</span>
            {/if}
            <span class="arrow">
              <span class="sr-only">{fallback ? "Open on GitHub" : "Download"}</span>
              <Icon icon={fallback ? ArrowUpRight01Icon : Download01Icon} size={21} />
            </span>
          </a>
        </li>
      {/each}
    </ul>
    {#if releaseMissing && !loading}
      <div class="note mt-4 flex flex-wrap items-center justify-between gap-2" role="status">
        <p>Installer links open the latest release on GitHub.</p>
        {#if detection}
          <button type="button" class="text-link" onclick={loadBuilds}>
            <Icon icon={RefreshIcon} size={16} /> Retry
          </button>
        {/if}
      </div>
    {/if}
  </section>
</div>

<style>
  .downloads {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    gap: clamp(2.5rem, 6vw, 6rem);
    align-items: start;
    padding-block: clamp(4rem, 7.3vw, 7rem);
  }

  .dot {
    width: 0.625rem;
    height: 0.625rem;
    background: var(--orange);
    border-radius: 50%;
  }
  h1 {
    font-size: clamp(4rem, 7.1vw, 6.375rem);
    margin-block: 0.26em 0.34em;
  }
  h1 span {
    color: var(--accent);
  }
  .lead,
  .note,
  .file,
  .instructions,
  .build p {
    color: var(--muted);
  }
  .lead {
    font-size: 1.2rem;
    letter-spacing: -0.025em;
    line-height: 1.55;
    max-width: 25rem;
  }
  .variants {
    display: inline-flex;
    gap: 0.25rem;
    border: 1px solid var(--rule);
    padding: 0.25rem;
    border-radius: 99px;
  }
  .variants button {
    padding: 0.6rem 1.25rem;
    border-radius: 99px;
    font-weight: 600;
    letter-spacing: -0.02em;
    font-size: 0.95rem;
    transition:
      background-color 150ms ease,
      color 150ms ease;
  }
  .variants button[aria-pressed="true"] {
    background: var(--ink);
    color: var(--paper);
  }
  .instructions {
    margin-top: 1.375rem;
    max-width: 26rem;
    font-size: 0.94rem;
    line-height: 1.5;
  }
  .file {
    font: 500 0.8rem/1.5 var(--font-mono);
    overflow-wrap: anywhere;
  }
  .note {
    font-size: 0.9rem;
  }

  h2 {
    font-size: 2rem;
    font-weight: 730;
    letter-spacing: -0.055em;
    line-height: 1.15;
  }
  .text-link {
    font-size: 0.925rem;
  }
  ul {
    border-top: 1px solid var(--ink);
    margin-top: 1.5rem;
  }
  li {
    border-bottom: 1px solid var(--rule);
  }
  .build {
    display: flex;
    align-items: center;
    gap: 1.25rem;
    padding: 1.35rem 0.25rem;
  }
  .build > div {
    flex: 1;
  }
  .build > :global(*) {
    flex-shrink: 0;
  }
  .build h3 {
    font-size: 1.16rem;
    font-weight: 690;
    letter-spacing: -0.035em;
  }
  h3 span {
    font-size: 0.95em;
    font-weight: 480;
    color: var(--muted);
    margin-left: 0.25em;
  }
  .build p {
    margin-top: 0.1rem;
    font-size: 0.84rem;
  }
  .arrow {
    width: 2.55rem;
    height: 2.55rem;
    border-radius: 50%;
    border: 1px solid var(--rule);
    display: grid;
    place-items: center;
    transition:
      background-color 160ms ease,
      border-color 160ms ease,
      color 160ms ease;
  }
  .detected {
    font-size: 0.625rem;
    padding: 0.2rem 0.4rem;
    border-radius: 0.3rem;
    background: color-mix(in srgb, var(--orange) 16%, var(--paper));
    color: var(--focus);
  }
  @media (hover: hover) and (pointer: fine) {
    .build:hover .arrow {
      background: var(--orange);
      border-color: var(--orange);
      color: #191815;
    }
    .variants button[aria-pressed="false"]:hover {
      background: var(--soft);
    }
  }
  @media (max-width: 68rem) {
    .build {
      gap: 0.75rem;
    }
    .detected {
      font-size: 0.58rem;
    }
    .build p {
      font-size: 0.78rem;
    }
  }
  @media (max-width: 56rem) {
    .downloads {
      grid-template-columns: minmax(0, 1fr);
      padding-block: 3.5rem;
      gap: 4rem;
    }
    h1 {
      font-size: clamp(2.5rem, 12.65vw, 5.25rem);
    }
    .build {
      padding-block: 1.2rem;
    }
    h2 {
      font-size: 1.75rem;
    }
  }
  @media (max-width: 32rem) {
    .downloads {
      padding-block: 2.75rem;
      gap: 3rem;
    }
    .lead {
      font-size: 1.08rem;
    }
    .build {
      padding-inline: 0;
      gap: 0.7rem;
    }
    .build h3 {
      font-size: 1.04rem;
    }
    .arrow {
      border: none;
      width: 1.6rem;
    }
    .detected {
      position: absolute;
      clip-path: inset(50%);
    }
    .variants button {
      padding-inline: 1rem;
    }
  }
</style>
