<script lang="ts">
  import type { BinariesStatus } from "@grabbr/contracts/rpc";
  import { MediaTypeEnum } from "@grabbr/shared/preferences";
  import { isValidUrl, normalizeMediaUrl } from "@grabbr/shared/url";
  import { FlimSlateIcon, MusicNote04Icon } from "@hugeicons/core-free-icons";
  import { HugeiconsIcon } from "@hugeicons/svelte";
  import { ModeWatcher } from "mode-watcher";
  import { onMount } from "svelte";
  import { toast } from "svelte-sonner";

  import DownloadsList from "#lib/components/downloads-list.svelte";
  import InputUrl from "#lib/components/input-url.svelte";
  import OptionsPill, { type PillSection } from "#lib/components/options-pill.svelte";
  import SetupDialog from "#lib/components/setup-dialog.svelte";
  import { Button } from "#lib/components/ui/button";
  import { Toaster } from "#lib/components/ui/sonner";
  import { Spinner } from "#lib/components/ui/spinner";
  import { ToggleGroup, ToggleGroupItem } from "#lib/components/ui/toggle-group";
  import {
    Tooltip,
    TooltipContent,
    TooltipProvider,
    TooltipTrigger,
  } from "#lib/components/ui/tooltip";
  import {
    downloads,
    ensureOutputDirectory,
    loadPersistedDownloads,
    sourceForUrl,
    summaryForPreferences,
  } from "#lib/downloads.svelte";
  import { registerListeners } from "#lib/listeners";
  import { preferences } from "#lib/preferences.svelte";
  import { rpc } from "#lib/rpc";
  import {
    applyFetchedBinaryUpdateState,
    getBinaryUpdateStateRevision,
    isAnyBinaryUpdating,
    updatingBinaryLabel,
  } from "#lib/update-state.svelte";

  onMount(() => {
    const preventContextMenu = (event: MouseEvent) => {
      const target = event.target;
      const isEditable =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        (target instanceof HTMLElement && target.isContentEditable);
      const hasSelection = (window.getSelection()?.toString().length ?? 0) > 0;
      if (isEditable || hasSelection) return;
      event.preventDefault();
    };
    document.addEventListener("contextmenu", preventContextMenu);
    const onPasteGo = (event: KeyboardEvent) => {
      if (isAnyBinaryUpdating() || !binariesReady || preferences.loading) return;
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "v") return;
      const target = event.target;
      const isEditable =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        (target instanceof HTMLElement && target.isContentEditable);
      if (isEditable) return;
      void (async () => {
        try {
          const text = (await navigator.clipboard.readText()).trim();
          if (text && isValidUrl(text)) submitCandidate(text);
        } catch {
          // Clipboard unavailable; the input's own paste still works.
        }
      })();
    };
    document.addEventListener("keydown", onPasteGo);
    const unregisterListeners = registerListeners();
    const rev = getBinaryUpdateStateRevision();
    void rpc.request
      .getBinaryUpdateState()
      .then((state) => {
        applyFetchedBinaryUpdateState(state, rev);
      })
      .catch(() => undefined);
    const restoredItems = loadPersistedDownloads();
    if (restoredItems.length > 0 && downloads.items.length === 0) {
      downloads.items = restoredItems;
    }
    const onOnline = () => {
      isOnline = true;
      toast.success("Back online", { richColors: true });
    };
    const onOffline = () => {
      isOnline = false;
      toast.warning("You're offline", {
        description: "Downloads won't work until the connection returns.",
        richColors: true,
      });
    };
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    if (!isOnline) {
      toast.warning("You're offline", {
        description: "Downloads won't work until the connection returns.",
        richColors: true,
      });
    }
    void preferences.load().then(() => {
      activeSection = preferences.data.type;
      downloads.trimHistory(preferences.data.downloadHistoryLimit);
    });
    void (async () => {
      try {
        const status = await rpc.request.getBinariesStatus();
        initialBinariesStatus = status;
        binariesReady = status.ffmpeg && status.ytDlp;
      } catch {
        initialBinariesStatus = { ffmpeg: false, ytDlp: false };
        binariesReady = false;
      } finally {
        binariesChecked = true;
      }
    })();

    return () => {
      document.removeEventListener("contextmenu", preventContextMenu);
      document.removeEventListener("keydown", onPasteGo);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      unregisterListeners();
    };
  });

  let url = $state("");
  let binariesReady = $state(false);
  let binariesChecked = $state(false);
  let initialBinariesStatus = $state<BinariesStatus | null>(null);
  let activeSection = $state<PillSection>("audio");
  let dragActive = $state(false);
  let isOnline = $state(typeof navigator === "undefined" ? true : navigator.onLine);
  let dragDepth = 0;

  const submitCandidate = (candidate: string) => {
    if (isAnyBinaryUpdating() || !binariesReady || preferences.loading) return;
    const trimmed = candidate.trim();
    if (!trimmed) return;
    if (!isValidUrl(trimmed)) {
      toast.warning("Invalid URL", { richColors: true });
      return;
    }
    url = normalizeMediaUrl(trimmed);
    void addDownload(url);
  };

  const onDragEnter = (event: DragEvent) => {
    event.preventDefault();
    if (isAnyBinaryUpdating()) return;
    dragDepth += 1;
    dragActive = true;
  };

  const onDragLeave = () => {
    dragDepth -= 1;
    if (dragDepth <= 0) {
      dragDepth = 0;
      dragActive = false;
    }
  };

  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    dragDepth = 0;
    dragActive = false;
    if (isAnyBinaryUpdating()) return;
    const types = event.dataTransfer;
    const uriList = types?.getData("text/uri-list")?.trim();
    const uri = uriList?.split(/\r?\n/).find((line) => line && !line.startsWith("#"));
    submitCandidate(types?.getData("text/plain") ?? uri ?? "");
  };

  const addDownload = async (input?: string) => {
    if (isAnyBinaryUpdating()) {
      const label = updatingBinaryLabel();
      toast.info(`${label ?? "A tool"} is updating`, {
        description: "Try again when the update finishes.",
      });
      return;
    }
    try {
      const rawUrl = (input ?? url).trim();
      if (!isValidUrl(rawUrl)) {
        toast.warning("Invalid URL", { richColors: true });
        return;
      }
      const normalizedUrl = normalizeMediaUrl(rawUrl);

      if (!isOnline) {
        toast.error("No internet connection", {
          description: "Connect to the internet and try again.",
          richColors: true,
        });
        return;
      }

      if (!(await ensureOutputDirectory(true))) {
        return;
      }

      const mediaType = preferences.data.type;
      const summary = summaryForPreferences(preferences.data);
      const id = await rpc.request.startDownload({ url: normalizedUrl });
      downloads.add({
        id,
        url: normalizedUrl,
        title: normalizedUrl,
        status: downloads.activeCountExcluding(id) >= 3 ? "waiting" : "downloading",
        mediaType,
        source: sourceForUrl(normalizedUrl),
        summary,
        downloadedBytes: 0,
        vertical: false,
      });
      url = "";
    } catch (error) {
      toast.error(
        error instanceof Error && error.message ? error.message : "Something went wrong",
        {
          richColors: true,
        },
      );
    }
  };
</script>

<ModeWatcher defaultMode="dark" />
<Toaster />
{#if preferences.loading || !binariesChecked}
  <div class="flex min-h-dvh flex-col items-center justify-center">
    <Spinner />
  </div>
{:else if !binariesReady}
  <SetupDialog
    initialStatus={initialBinariesStatus}
    onReady={() => {
      binariesReady = true;
    }}
  />
{:else}
  <TooltipProvider>
    <div
      class="relative flex h-dvh flex-col"
      role="region"
      aria-label="Download area. Drop a YouTube or Instagram link here to download it."
      ondragover={(event) => event.preventDefault()}
      ondragenter={onDragEnter}
      ondragleave={onDragLeave}
      ondrop={onDrop}
    >
      {#if dragActive && !isAnyBinaryUpdating()}
        <div
          class="pointer-events-none absolute inset-0 z-50 flex items-center justify-center bg-black/30 backdrop-blur-[2px]"
        >
          <div
            class="border-foreground/40 text-foreground rounded-2xl border-2 border-dashed bg-white/80 px-6 py-4 text-sm font-medium shadow-xl dark:bg-neutral-900/80"
          >
            Drop a YouTube or Instagram link to download
          </div>
        </div>
      {/if}
      <div class="mx-auto flex min-h-0 w-full max-w-[700px] flex-1 flex-col gap-3 px-4 pt-6 pb-36">
        <DownloadsList />
      </div>
      <div class="pointer-events-none absolute inset-x-0 bottom-[88px] z-30 flex justify-center">
        <div class="pointer-events-auto flex w-full max-w-[700px] flex-col gap-1.5 px-4">
          {#if isAnyBinaryUpdating()}
            <p class="text-muted-foreground text-xs">
              Downloads are paused while {updatingBinaryLabel()} updates.
            </p>
          {/if}
          <div class="flex items-center gap-2">
            <div class="min-w-0 flex-1">
              <InputUrl bind:url onSubmit={addDownload} disabled={isAnyBinaryUpdating()} />
            </div>
            <ToggleGroup
              type="single"
              spacing={1}
              class="h-8 rounded-[12px] border border-black/10 bg-white/80 p-0.5 shadow-sm backdrop-blur-xl dark:border-white/12 dark:bg-neutral-900/75"
              value={preferences.data.type}
              onValueChange={(value) => {
                if (!value) return;
                activeSection = value as PillSection;
                void preferences.update("type", value as MediaTypeEnum);
              }}
            >
              <Tooltip>
                <TooltipTrigger>
                  {#snippet child({ props })}
                    <ToggleGroupItem
                      {...props}
                      value={MediaTypeEnum.AUDIO}
                      aria-label="Audio"
                      class="aria-pressed:bg-foreground aria-pressed:text-background aria-pressed:hover:bg-foreground/90 data-[state=on]:bg-foreground data-[state=on]:text-background data-[state=on]:hover:bg-foreground/90 dark:aria-pressed:bg-foreground dark:aria-pressed:text-background dark:data-[state=on]:bg-foreground dark:data-[state=on]:text-background h-full min-w-7 rounded-[9px] border-0 px-2 hover:bg-black/5 dark:hover:bg-white/10"
                    >
                      <HugeiconsIcon icon={MusicNote04Icon} />
                    </ToggleGroupItem>
                  {/snippet}
                </TooltipTrigger>
                <TooltipContent>Audio</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger>
                  {#snippet child({ props })}
                    <ToggleGroupItem
                      {...props}
                      value={MediaTypeEnum.VIDEO}
                      aria-label="Video"
                      class="aria-pressed:bg-foreground aria-pressed:text-background aria-pressed:hover:bg-foreground/90 data-[state=on]:bg-foreground data-[state=on]:text-background data-[state=on]:hover:bg-foreground/90 dark:aria-pressed:bg-foreground dark:aria-pressed:text-background dark:data-[state=on]:bg-foreground dark:data-[state=on]:text-background h-full min-w-7 rounded-[9px] border-0 px-2 hover:bg-black/5 dark:hover:bg-white/10"
                    >
                      <HugeiconsIcon icon={FlimSlateIcon} />
                    </ToggleGroupItem>
                  {/snippet}
                </TooltipTrigger>
                <TooltipContent>Video</TooltipContent>
              </Tooltip>
            </ToggleGroup>
            <Button
              disabled={isAnyBinaryUpdating() || !isValidUrl(url.trim())}
              onclick={() => addDownload()}
              class="bg-foreground text-background hover:bg-foreground/90 h-8 rounded-[12px] px-3 pt-px text-[13px] leading-none shadow-sm"
            >
              Download
            </Button>
          </div>
        </div>
      </div>
      <OptionsPill
        bind:activeSection
        onBinariesRemoved={(status) => {
          initialBinariesStatus = status;
          if (!status.ffmpeg || !status.ytDlp) {
            binariesReady = false;
          }
        }}
      />
    </div>
  </TooltipProvider>
{/if}
