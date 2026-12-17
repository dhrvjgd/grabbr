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
    sourceForUrl,
    summaryForPreferences,
  } from "#lib/downloads.svelte";
  import { registerListeners } from "#lib/listeners";
  import { preferences } from "#lib/preferences.svelte";
  import { rpc } from "#lib/rpc";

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
    const unregisterListeners = registerListeners();
    void preferences.load().then(() => {
      activeSection = preferences.data.type;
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
      unregisterListeners();
    };
  });

  let url = $state("");
  let binariesReady = $state(false);
  let binariesChecked = $state(false);
  let initialBinariesStatus = $state<BinariesStatus | null>(null);
  let activeSection = $state<PillSection>("audio");

  const addDownload = async () => {
    try {
      const rawUrl = url.trim();
      if (!isValidUrl(rawUrl)) {
        toast.warning("Invalid URL", { richColors: true });
        return;
      }
      const normalizedUrl = normalizeMediaUrl(rawUrl);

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
    <div class="relative flex h-dvh flex-col">
      <div class="mx-auto flex min-h-0 w-full max-w-[700px] flex-1 flex-col gap-3 px-4 pt-6 pb-28">
        <div class="flex items-center gap-2">
          <div class="min-w-0 flex-1">
            <InputUrl bind:url onSubmit={addDownload} />
          </div>
          <ToggleGroup
            type="single"
            size="sm"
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
                  <ToggleGroupItem {...props} value={MediaTypeEnum.AUDIO} aria-label="Audio">
                    <HugeiconsIcon icon={MusicNote04Icon} />
                  </ToggleGroupItem>
                {/snippet}
              </TooltipTrigger>
              <TooltipContent>Audio</TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger>
                {#snippet child({ props })}
                  <ToggleGroupItem {...props} value={MediaTypeEnum.VIDEO} aria-label="Video">
                    <HugeiconsIcon icon={FlimSlateIcon} />
                  </ToggleGroupItem>
                {/snippet}
              </TooltipTrigger>
              <TooltipContent>Video</TooltipContent>
            </Tooltip>
          </ToggleGroup>
          <Button
            size="sm"
            disabled={!isValidUrl(url.trim())}
            onclick={addDownload}
            class="px-3 text-xs"
          >
            Download
          </Button>
        </div>
        <DownloadsList />
      </div>
      <OptionsPill bind:activeSection />
    </div>
  </TooltipProvider>
{/if}
