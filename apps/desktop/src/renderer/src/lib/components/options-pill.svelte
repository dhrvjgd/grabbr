<script lang="ts">
  import type { BinariesStatus } from "@grabbr/contracts/rpc";
  import {
    CommandIcon,
    FlaskConicalIcon,
    FlimSlateIcon,
    MusicNote04Icon,
    RepairIcon,
  } from "@hugeicons/core-free-icons";
  import { HugeiconsIcon } from "@hugeicons/svelte";
  import { onDestroy } from "svelte";

  import AudioTab from "#lib/components/options/audio-tab/index.svelte";
  import ExperimentalTab from "#lib/components/options/experimental-tab.svelte";
  import GeneralTab from "#lib/components/options/general-tab.svelte";
  import UpdatesTab from "#lib/components/options/updates-tab.svelte";
  import VideoTab from "#lib/components/options/video-tab/index.svelte";
  import { ScrollArea } from "#lib/components/ui/scroll-area";
  import { isAnyBinaryUpdating } from "#lib/update-state.svelte";

  export type PillSection = "general" | "audio" | "video" | "advanced" | "updates";

  let {
    activeSection = $bindable<PillSection>("audio"),
    openTrigger = 0,
    onBinariesRemoved,
  }: {
    activeSection?: PillSection;
    openTrigger?: number;
    onBinariesRemoved?: (status: BinariesStatus) => void;
  } = $props();

  const SECTIONS = [
    { key: "general", label: "General", icon: CommandIcon },
    { key: "audio", label: "Audio", icon: MusicNote04Icon },
    { key: "video", label: "Video", icon: FlimSlateIcon },
    { key: "advanced", label: "Advanced", icon: FlaskConicalIcon },
    { key: "updates", label: "Updates", icon: RepairIcon },
  ] as const;

  let cardOpen = $state(false);
  let hovered = $state(false);
  let focusInside = $state(false);
  let themeTransitioning = false;
  let suppressNextClickKey: PillSection | null = null;
  let containerEl = $state<HTMLDivElement | null>(null);
  const EDGE_FADE_PX = 44;
  let cardEl = $state<HTMLDivElement | null>(null);
  let viewportEl = $state<HTMLElement | null>(null);
  let contentEl = $state<HTMLDivElement | null>(null);
  let topEdge = $state(0);
  let bottomEdge = $state(0);
  let closeTimer: ReturnType<typeof setTimeout> | undefined;
  let hoverIntentTimer: ReturnType<typeof setTimeout> | undefined;
  let lastTrigger = 0;

  const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));

  const updateScrollEdges = (): void => {
    const vp =
      viewportEl ?? cardEl?.querySelector<HTMLElement>('[data-slot="scroll-area-viewport"]');
    if (!vp) {
      topEdge = 0;
      bottomEdge = 0;
      return;
    }
    const maxScroll = Math.max(0, vp.scrollHeight - vp.clientHeight);
    if (maxScroll <= 1) {
      topEdge = 0;
      bottomEdge = 0;
      return;
    }
    topEdge = clamp01(vp.scrollTop / EDGE_FADE_PX);
    bottomEdge = clamp01((maxScroll - vp.scrollTop) / EDGE_FADE_PX);
  };

  const resetScroll = (): void => {
    const vp =
      viewportEl ?? cardEl?.querySelector<HTMLElement>('[data-slot="scroll-area-viewport"]');
    if (vp) vp.scrollTop = 0;
  };

  $effect(() => {
    void activeSection;
    void cardOpen;
    resetScroll();
    const raf = requestAnimationFrame(updateScrollEdges);
    return () => cancelAnimationFrame(raf);
  });

  $effect(() => {
    const vp = viewportEl;
    const content = contentEl;
    if (!vp) return;

    const onScroll = (): void => {
      updateScrollEdges();
    };
    vp.addEventListener("scroll", onScroll, { passive: true });

    const observer = new ResizeObserver(() => {
      updateScrollEdges();
    });
    observer.observe(vp);
    if (content) observer.observe(content);

    updateScrollEdges();

    return () => {
      vp.removeEventListener("scroll", onScroll);
      observer.disconnect();
    };
  });

  $effect(() => {
    if (openTrigger !== lastTrigger) {
      lastTrigger = openTrigger;
      openCard();
    }
  });

  const activeLabel = $derived(
    SECTIONS.find((section) => section.key === activeSection)?.label ?? "",
  );
  const updating = $derived(isAnyBinaryUpdating());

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
    void done
      .catch(() => undefined)
      .finally(() => {
        themeTransitioning = false;
        if (!hovered && !focusInside) {
          scheduleClose();
        }
      });
  };

  const hasOpenSelectPortal = (): boolean =>
    typeof document !== "undefined" &&
    document.querySelector('[data-slot="select-content"]') !== null;

  const handleMouseLeave = (): void => {
    hovered = false;
    if (themeTransitioning || hasOpenSelectPortal()) return;
    scheduleClose();
  };

  const handleFocusIn = (): void => {
    focusInside = true;
    openCard();
  };

  const handleFocusOut = (event: FocusEvent): void => {
    const next = event.relatedTarget as Node | null;
    if (next && containerEl?.contains(next)) return;
    if (next instanceof Element && next.closest('[data-slot="select-content"]')) return;
    focusInside = false;
    if (hovered || themeTransitioning || hasOpenSelectPortal()) return;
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
    if (suppressNextClickKey === key) {
      suppressNextClickKey = null;
      return;
    }
    if (cardOpen && activeSection === key) {
      closeNow();
      return;
    }
    select(key);
  };

  const handleGlobalKeydown = (event: KeyboardEvent): void => {
    if (event.key === "Escape" && cardOpen) {
      closeNow();
    }
  };
</script>

<svelte:window onkeydown={handleGlobalKeydown} />

<div class="pointer-events-none absolute inset-x-0 bottom-8 z-40 flex justify-center">
  <div
    bind:this={containerEl}
    class="pointer-events-none relative flex flex-col items-center"
    onmouseenter={handleMouseEnter}
    onmouseleave={handleMouseLeave}
    onfocusin={handleFocusIn}
    onfocusout={handleFocusOut}
    role="presentation"
  >
    <div
      bind:this={cardEl}
      class={[
        "opt-card text-foreground w-[min(520px,calc(100vw-2rem))] rounded-2xl border border-black/10 bg-white/85 text-sm shadow-xl shadow-black/10 backdrop-blur-xl dark:border-white/12 dark:bg-neutral-900/80 dark:shadow-2xl dark:shadow-black/50",
        cardOpen && "opt-open",
      ]}
      inert={!cardOpen}
      aria-hidden={!cardOpen}
    >
      <ScrollArea
        type="scroll"
        bind:viewportRef={viewportEl}
        class="h-[min(523px,calc(100dvh-8.5rem))] rounded-2xl"
        viewportClass="overscroll-contain"
        scrollbarYClasses="z-20"
      >
        <div bind:this={contentEl} class="p-4">
          <div role="tabpanel" hidden={activeSection !== "audio"}>
            <AudioTab />
          </div>
          <div role="tabpanel" hidden={activeSection !== "video"}>
            <VideoTab />
          </div>
          <div role="tabpanel" hidden={activeSection !== "general"}>
            <GeneralTab onThemeTransition={handleThemeTransition} />
          </div>
          <div role="tabpanel" hidden={activeSection !== "updates"}>
            <UpdatesTab {onBinariesRemoved} />
          </div>
          <div role="tabpanel" hidden={activeSection !== "advanced"}>
            <ExperimentalTab />
          </div>
        </div>
      </ScrollArea>
      <div
        class="pointer-events-none absolute inset-[-0.5px] z-10 overflow-hidden rounded-[15.5px]"
        aria-hidden="true"
      >
        <div class="edge-blur edge-blur-top" style="--edge: {topEdge};">
          <div class="edge-blur-layer edge-top-1"></div>
          <div class="edge-blur-layer edge-top-2"></div>
          <div class="edge-blur-layer edge-top-3"></div>
          <div class="edge-blur-layer edge-top-4"></div>
          <div
            class="absolute inset-0 bg-gradient-to-b from-white/55 to-transparent dark:from-neutral-900/55"
            style="opacity: {topEdge};"
          ></div>
        </div>
        <div class="edge-blur edge-blur-bottom" style="--edge: {bottomEdge};">
          <div class="edge-blur-layer edge-bottom-1"></div>
          <div class="edge-blur-layer edge-bottom-2"></div>
          <div class="edge-blur-layer edge-bottom-3"></div>
          <div class="edge-blur-layer edge-bottom-4"></div>
          <div
            class="absolute inset-0 bg-gradient-to-t from-white/55 to-transparent dark:from-neutral-900/55"
            style="opacity: {bottomEdge};"
          ></div>
        </div>
      </div>
    </div>
    <div
      role="tablist"
      aria-label="Options"
      class="pointer-events-auto flex gap-1 rounded-[15px] border border-black/10 bg-white/80 p-1 shadow-lg shadow-black/8 backdrop-blur-xl dark:border-white/12 dark:bg-neutral-900/75 dark:shadow-xl dark:shadow-black/40"
    >
      {#each SECTIONS as section (section.key)}
        <button
          type="button"
          role="tab"
          title={section.label}
          aria-label={section.label}
          aria-selected={cardOpen && activeSection === section.key}
          class="pill-btn relative inline-flex h-[30px] w-9 items-center justify-center rounded-[11px] {cardOpen &&
          activeSection === section.key
            ? 'bg-foreground text-background'
            : 'text-muted-foreground hover:text-foreground hover:bg-black/5 dark:hover:bg-white/10'}"
          onmouseenter={() => scheduleHoverSelect(section.key)}
          onmouseleave={clearHoverIntentTimer}
          onfocus={() => {
            if (!cardOpen) {
              suppressNextClickKey = section.key;
            }
            select(section.key);
          }}
          onclick={() => handleClick(section.key)}
          onkeydown={(event) => {
            const idx = SECTIONS.findIndex((s) => s.key === section.key);
            if (event.key === "ArrowRight") {
              event.preventDefault();
              select(SECTIONS[(idx + 1) % SECTIONS.length]!.key);
            } else if (event.key === "ArrowLeft") {
              event.preventDefault();
              select(SECTIONS[(idx - 1 + SECTIONS.length) % SECTIONS.length]!.key);
            }
          }}
        >
          <HugeiconsIcon
            icon={section.icon}
            class={section.key === "audio" ? "mt-[0.25px] size-[19px]" : "size-[18px]"}
          />
          {#if section.key === "updates" && updating}
            <span
              class="absolute top-1 right-1 size-1.5 rounded-full bg-amber-500"
              aria-hidden="true"
            ></span>
          {/if}
        </button>
      {/each}
    </div>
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
  .edge-blur {
    position: absolute;
    left: -2px;
    right: -2px;
    height: 46px;
    pointer-events: none;
  }
  .edge-blur-top {
    top: -2px;
  }
  .edge-blur-bottom {
    bottom: -2px;
  }
  .edge-blur-layer {
    position: absolute;
    inset: 0;
  }
  .edge-top-1 {
    backdrop-filter: blur(calc(0.75px * var(--edge, 0)));
    -webkit-mask-image: linear-gradient(to top, transparent 0%, black 35%, black 100%);
    mask-image: linear-gradient(to top, transparent 0%, black 35%, black 100%);
  }
  .edge-top-2 {
    backdrop-filter: blur(calc(2px * var(--edge, 0)));
    -webkit-mask-image: linear-gradient(to top, transparent 22%, black 58%, black 100%);
    mask-image: linear-gradient(to top, transparent 22%, black 58%, black 100%);
  }
  .edge-top-3 {
    backdrop-filter: blur(calc(4px * var(--edge, 0)));
    -webkit-mask-image: linear-gradient(to top, transparent 45%, black 78%, black 100%);
    mask-image: linear-gradient(to top, transparent 45%, black 78%, black 100%);
  }
  .edge-top-4 {
    backdrop-filter: blur(calc(8px * var(--edge, 0)));
    -webkit-mask-image: linear-gradient(to top, transparent 68%, black 100%);
    mask-image: linear-gradient(to top, transparent 68%, black 100%);
  }
  .edge-bottom-1 {
    backdrop-filter: blur(calc(0.75px * var(--edge, 0)));
    -webkit-mask-image: linear-gradient(to bottom, transparent 0%, black 35%, black 100%);
    mask-image: linear-gradient(to bottom, transparent 0%, black 35%, black 100%);
  }
  .edge-bottom-2 {
    backdrop-filter: blur(calc(2px * var(--edge, 0)));
    -webkit-mask-image: linear-gradient(to bottom, transparent 22%, black 58%, black 100%);
    mask-image: linear-gradient(to bottom, transparent 22%, black 58%, black 100%);
  }
  .edge-bottom-3 {
    backdrop-filter: blur(calc(4px * var(--edge, 0)));
    -webkit-mask-image: linear-gradient(to bottom, transparent 45%, black 78%, black 100%);
    mask-image: linear-gradient(to bottom, transparent 45%, black 78%, black 100%);
  }
  .edge-bottom-4 {
    backdrop-filter: blur(calc(8px * var(--edge, 0)));
    -webkit-mask-image: linear-gradient(to bottom, transparent 68%, black 100%);
    mask-image: linear-gradient(to bottom, transparent 68%, black 100%);
  }
</style>
