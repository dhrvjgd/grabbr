<script lang="ts">
  import type { BinariesStatus } from "@grabbr/contracts/rpc";
  import {
    ArrowUpDownIcon,
    CpuIcon,
    FlimSlateIcon,
    MusicNote04Icon,
    Settings01Icon,
    Wrench01Icon,
  } from "@hugeicons/core-free-icons";
  import { HugeiconsIcon } from "@hugeicons/svelte";
  import { onDestroy } from "svelte";

  import AudioTab from "#lib/components/options/audio-tab/index.svelte";
  import EncodingTab from "#lib/components/options/encoding-tab/index.svelte";
  import ExperimentalTab from "#lib/components/options/experimental-tab.svelte";
  import GeneralTab from "#lib/components/options/general-tab.svelte";
  import SortingTab from "#lib/components/options/sorting-tab/index.svelte";
  import UpdatesTab from "#lib/components/options/updates-tab.svelte";
  import VideoTab from "#lib/components/options/video-tab/index.svelte";
  import { ScrollArea } from "#lib/components/ui/scroll-area";

  export type PillSection = "audio" | "video" | "sorting" | "encoding" | "advanced" | "general";

  let {
    activeSection = $bindable<PillSection>("audio"),
    onBinariesRemoved,
  }: {
    activeSection?: PillSection;
    onBinariesRemoved?: (status: BinariesStatus) => void;
  } = $props();

  const SECTIONS = [
    { key: "audio", label: "Audio", icon: MusicNote04Icon },
    { key: "video", label: "Video", icon: FlimSlateIcon },
    { key: "sorting", label: "Sorting", icon: ArrowUpDownIcon },
    { key: "encoding", label: "Encoding", icon: CpuIcon },
    { key: "advanced", label: "Advanced", icon: Wrench01Icon },
    { key: "general", label: "General", icon: Settings01Icon },
  ] as const;

  let cardOpen = $state(false);
  let hovered = $state(false);
  let themeTransitioning = false;
  let containerEl = $state<HTMLDivElement | null>(null);
  let cardEl = $state<HTMLDivElement | null>(null);
  let viewportEl = $state<HTMLElement | null>(null);
  let closeTimer: ReturnType<typeof setTimeout> | undefined;
  let hoverIntentTimer: ReturnType<typeof setTimeout> | undefined;

  const resetScroll = (): void => {
    const vp =
      viewportEl ?? cardEl?.querySelector<HTMLElement>('[data-slot="scroll-area-viewport"]');
    if (vp) vp.scrollTop = 0;
  };

  $effect(() => {
    void activeSection;
    resetScroll();
  });

  const activeLabel = $derived(
    SECTIONS.find((section) => section.key === activeSection)?.label ?? "",
  );

  const clearCloseTimer = (): void => {
    if (closeTimer) {
      clearTimeout(closeTimer);
      closeTimer = undefined;
    }
  };

  const clearHoverIntentTimer = (): void => {
    if (hoverIntentTimer) {
      clearTimeout(hoverIntentTimer);
      hoverIntentTimer = undefined;
    }
  };

  onDestroy(() => {
    clearCloseTimer();
    clearHoverIntentTimer();
  });

  const openCard = (): void => {
    clearCloseTimer();
    cardOpen = true;
  };

  const closeCard = (): void => {
    cardOpen = false;
    const active = document.activeElement;
    if (active instanceof HTMLElement && cardEl?.contains(active)) {
      active.blur();
    }
  };

  const closeNow = (): void => {
    clearCloseTimer();
    closeCard();
  };

  const scheduleClose = (): void => {
    clearCloseTimer();
    closeTimer = setTimeout(() => {
      closeCard();
    }, 350);
  };

  const handleMouseEnter = (): void => {
    hovered = true;
    clearCloseTimer();
  };

  const handleThemeTransition = (done: Promise<unknown>): void => {
    themeTransitioning = true;
    clearCloseTimer();
    void done.finally(() => {
      themeTransitioning = false;
    });
  };

  const handleMouseLeave = (): void => {
    hovered = false;
    if (themeTransitioning) return;
    scheduleClose();
  };

  const handleFocusIn = (): void => {
    openCard();
  };

  const handleFocusOut = (event: FocusEvent): void => {
    const next = event.relatedTarget as Node | null;
    if (next && containerEl?.contains(next)) return;
    if (hovered || themeTransitioning) return;
    scheduleClose();
  };

  const select = (key: PillSection): void => {
    clearHoverIntentTimer();
    activeSection = key;
    openCard();
  };

  const scheduleHoverSelect = (key: PillSection): void => {
    clearHoverIntentTimer();
    if (!cardOpen) {
      activeSection = key;
      openCard();
      return;
    }
    // Wait briefly so diagonal mouse movement into the card doesn't switch tabs mid-move.
    hoverIntentTimer = setTimeout(() => {
      hoverIntentTimer = undefined;
      activeSection = key;
      openCard();
    }, 90);
  };

  const handleClick = (key: PillSection): void => {
    clearHoverIntentTimer();
    if (cardOpen && activeSection === key) {
      closeNow();
      return;
    }
    select(key);
  };
</script>

<div class="pointer-events-none absolute inset-x-0 bottom-8 z-40 flex justify-center">
  <div
    bind:this={containerEl}
    class="pointer-events-none relative flex flex-col items-center"
    onmouseenter={handleMouseEnter}
    onmouseleave={handleMouseLeave}
    onfocusin={handleFocusIn}
    onfocusout={handleFocusOut}
    onkeydown={(event) => {
      if (event.key === "Escape") {
        closeNow();
      }
    }}
    role="presentation"
  >
    <div
      bind:this={cardEl}
      class={[
        "opt-card text-foreground w-[min(460px,calc(100vw-2rem))] rounded-2xl border border-black/10 bg-white/85 text-sm shadow-xl shadow-black/10 backdrop-blur-xl dark:border-white/12 dark:bg-neutral-900/80 dark:shadow-2xl dark:shadow-black/50",
        cardOpen && "opt-open",
      ]}
      aria-hidden={!cardOpen}
    >
      <ScrollArea
        type="scroll"
        bind:viewportRef={viewportEl}
        class="h-[min(523px,calc(100dvh-8.5rem))] rounded-2xl"
        viewportClass="overscroll-contain"
      >
        <div class="p-4">
          {#if activeSection === "audio"}
            <AudioTab />
          {:else if activeSection === "video"}
            <VideoTab />
          {:else if activeSection === "sorting"}
            <SortingTab />
          {:else if activeSection === "encoding"}
            <EncodingTab />
          {:else if activeSection === "general"}
            <div class="space-y-4">
              <GeneralTab onThemeTransition={handleThemeTransition} />
              <div class="border-border/70 border-t pt-4">
                <UpdatesTab {onBinariesRemoved} />
              </div>
            </div>
          {:else}
            <ExperimentalTab />
          {/if}
        </div>
      </ScrollArea>
    </div>
    <nav
      aria-label="Options"
      class="pointer-events-auto flex gap-1 rounded-2xl border border-black/10 bg-white/80 p-1.5 shadow-lg shadow-black/8 backdrop-blur-xl dark:border-white/12 dark:bg-neutral-900/75 dark:shadow-xl dark:shadow-black/40"
    >
      {#each SECTIONS as section (section.key)}
        <button
          type="button"
          aria-label={section.label}
          aria-pressed={cardOpen && activeSection === section.key}
          class="pill-btn inline-flex h-[30px] w-9 items-center justify-center rounded-[11px] {cardOpen &&
          activeSection === section.key
            ? 'bg-foreground text-background'
            : 'text-muted-foreground hover:text-foreground hover:bg-black/5 dark:hover:bg-white/10'}"
          onmouseenter={() => scheduleHoverSelect(section.key)}
          onmouseleave={clearHoverIntentTimer}
          onfocus={() => select(section.key)}
          onclick={() => handleClick(section.key)}
        >
          <HugeiconsIcon icon={section.icon} class="size-[18px]" />
        </button>
      {/each}
    </nav>
    <div
      class={[
        "opt-label text-muted-foreground pointer-events-none text-xs font-medium tracking-wide whitespace-nowrap",
        cardOpen && "opt-label-open",
      ]}
      aria-hidden={!cardOpen}
    >
      {activeLabel}
    </div>
  </div>
</div>

<style>
  .opt-card {
    position: absolute;
    bottom: calc(100% + 10px);
    left: 50%;
    opacity: 0;
    visibility: hidden;
    pointer-events: none;
    transform: translateX(-50%) translateY(10px) scale(0.97);
    transition:
      opacity 0.18s ease,
      transform 0.34s cubic-bezier(0.34, 1.3, 0.64, 1),
      visibility 0s linear 0.18s;
  }
  .opt-card.opt-open {
    opacity: 1;
    visibility: visible;
    pointer-events: auto;
    transform: translateX(-50%) translateY(0) scale(1);
    transition:
      opacity 0.22s ease,
      transform 0.34s cubic-bezier(0.34, 1.3, 0.64, 1),
      visibility 0s;
  }
  .opt-card.opt-open::before {
    content: "";
    position: absolute;
    left: 0;
    right: 0;
    top: 100%;
    height: 12px;
  }
  .pill-btn {
    transition:
      transform 0.34s cubic-bezier(0.34, 1.3, 0.64, 1),
      background-color 0.2s ease,
      color 0.2s ease;
  }
  .pill-btn:hover {
    transform: scale(1.08);
  }
  .pill-btn:active {
    transform: scale(0.94);
  }
  .opt-label {
    position: absolute;
    top: calc(100% + 6px);
    left: 50%;
    opacity: 0;
    transform: translateX(-50%) translateY(-4px);
    transition:
      opacity 0.18s ease,
      transform 0.34s cubic-bezier(0.34, 1.3, 0.64, 1);
  }
  .opt-label.opt-label-open {
    opacity: 1;
    transform: translateX(-50%) translateY(0);
  }
</style>
