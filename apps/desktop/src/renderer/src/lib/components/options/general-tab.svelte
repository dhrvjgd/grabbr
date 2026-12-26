<script lang="ts">
  import { DefaultPreferences, DownloadModeEnum } from "@grabbr/shared/preferences";
  import { Tick02Icon } from "@hugeicons/core-free-icons";
  import { HugeiconsIcon } from "@hugeicons/svelte";
  import { mode, setMode, userPrefersMode } from "mode-watcher";
  import { flushSync, onDestroy } from "svelte";
  import { toast } from "svelte-sonner";

  import { Button } from "#lib/components/ui/button";
  import { Input } from "#lib/components/ui/input";
  import { Switch } from "#lib/components/ui/switch";
  import { ToggleGroup, ToggleGroupItem } from "#lib/components/ui/toggle-group";
  import { Tooltip, TooltipContent, TooltipTrigger } from "#lib/components/ui/tooltip";
  import { downloads } from "#lib/downloads.svelte";
  import { preferences } from "#lib/preferences.svelte";
  import { rpc } from "#lib/rpc";

  type ThemeMode = "light" | "dark" | "system";

  let {
    onThemeTransition,
  }: {
    onThemeTransition?: (done: Promise<unknown>) => void;
  } = $props();

  let prefReset = $state(false);
  let confirmReset = $state(false);
  let confirmZeroLimit = $state(false);
  let historyLimitError = $state("");
  let resetTimer: ReturnType<typeof setTimeout> | undefined;
  let historyLimitDraft = $state(String(preferences.data.downloadHistoryLimit));

  const resolvesToDark = (target: ThemeMode): boolean =>
    target === "dark" ||
    (target === "system" &&
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-color-scheme: dark)").matches);

  const changeTheme = (nextMode: ThemeMode) => {
    const prefersReducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (
      resolvesToDark(nextMode) === (mode.current === "dark") ||
      prefersReducedMotion ||
      typeof document === "undefined" ||
      !("startViewTransition" in document)
    ) {
      setMode(nextMode);
      return;
    }

    const transition = document.startViewTransition(() => {
      flushSync(() => setMode(nextMode));
    });
    onThemeTransition?.(transition.finished);
  };

  $effect(() => {
    historyLimitDraft = String(preferences.data.downloadHistoryLimit);
  });

  onDestroy(() => {
    clearTimeout(resetTimer);
  });

  const downloadMode = $derived(preferences.data.downloadMode);
  const outputDir = $derived(preferences.data.base.filesystem.output);
  const activeDownloadMode = $derived(
    downloadMode === DownloadModeEnum.SELECT && outputDir
      ? DownloadModeEnum.SELECT
      : DownloadModeEnum.ASK,
  );

  const folderLabel = (dir: string): string => {
    const name = dir.split(/[\\/]/).filter(Boolean).pop() ?? dir;
    return name.length > 18 ? `${name.slice(0, 18)}...` : name;
  };

  const selectDownloadDirectory = async () => {
    try {
      const selectedPath = await rpc.request.selectFolder();
      if (selectedPath) {
        await preferences.updateMany([
          { key: "base.filesystem.output", value: selectedPath },
          ...(downloadMode !== DownloadModeEnum.SELECT
            ? [{ key: "downloadMode" as const, value: DownloadModeEnum.SELECT }]
            : []),
        ]);
        toast.success("Download Location Selected");
      }
    } catch {
      toast.error("Failed to select download location");
    }
  };

  const resetPreferences = async () => {
    try {
      clearTimeout(resetTimer);
      confirmReset = false;
      await rpc.request.clearPreferences();
      await preferences.reload();
      downloads.trimHistory(preferences.data.downloadHistoryLimit);
      prefReset = true;
      resetTimer = setTimeout(() => {
        prefReset = false;
      }, 4000);
    } catch {
      prefReset = false;
      toast.error("Failed to reset preferences");
    }
  };

  const applyHistoryLimit = async (limit: number) => {
    confirmZeroLimit = false;
    historyLimitError = "";
    await preferences.update("downloadHistoryLimit", limit);
    historyLimitDraft = String(preferences.data.downloadHistoryLimit);
    downloads.trimHistory(preferences.data.downloadHistoryLimit);
  };

  const saveHistoryLimit = async () => {
    const raw = historyLimitDraft.trim();
    if (!/^\d+$/.test(raw)) {
      historyLimitError = "Enter a whole number from 0 to 1000.";
      historyLimitDraft = String(preferences.data.downloadHistoryLimit);
      return;
    }

    const limit = Math.min(1000, Number(raw));
    if (limit === 0 && preferences.data.downloadHistoryLimit > 0 && downloads.hasCompleted) {
      confirmZeroLimit = true;
      return;
    }
    await applyHistoryLimit(limit);
  };
</script>

<div class="space-y-4">
  <div class="space-y-1.5">
    <div class="font-medium">Theme</div>
    <ToggleGroup
      type="single"
      size="sm"
      spacing={1}
      class="max-w-full flex-wrap"
      value={userPrefersMode.current}
      onValueChange={(value) => {
        if (!value) return;
        changeTheme(value as ThemeMode);
      }}
    >
      <ToggleGroupItem value="light">Light</ToggleGroupItem>
      <ToggleGroupItem value="dark">Dark</ToggleGroupItem>
      <ToggleGroupItem value="system">System</ToggleGroupItem>
    </ToggleGroup>
  </div>
  <div class="space-y-1.5">
    <div class="font-medium">Download Directory</div>
    <div class="flex flex-wrap items-center gap-2">
      <ToggleGroup
        type="single"
        size="sm"
        spacing={1}
        class="max-w-full flex-wrap"
        bind:value={
          () => activeDownloadMode,
          (value) => {
            if (typeof value !== "string" || !value) return;
            if (value === DownloadModeEnum.SELECT) {
              void selectDownloadDirectory();
            } else {
              void preferences.update("downloadMode", value as DownloadModeEnum);
            }
          }
        }
      >
        <ToggleGroupItem value={DownloadModeEnum.ASK}>Ask Each Time</ToggleGroupItem>
        {#if downloadMode === DownloadModeEnum.SELECT && outputDir}
          <Tooltip>
            <TooltipTrigger>
              {#snippet child({ props })}
                <ToggleGroupItem {...props} value={DownloadModeEnum.SELECT}>
                  {folderLabel(outputDir)}
                </ToggleGroupItem>
              {/snippet}
            </TooltipTrigger>
            <TooltipContent>
              <p>{outputDir}</p>
            </TooltipContent>
          </Tooltip>
        {:else}
          <ToggleGroupItem value={DownloadModeEnum.SELECT}>Select</ToggleGroupItem>
        {/if}
      </ToggleGroup>
      {#if downloadMode === DownloadModeEnum.SELECT && outputDir}
        <Button size="sm" onclick={selectDownloadDirectory}>Change</Button>
      {/if}
    </div>
  </div>
  <div class="flex items-start justify-between gap-4">
    <div class="min-w-0">
      <div class="font-medium">Playlist Subfolders</div>
      <p class="text-muted-foreground text-xs leading-tight">
        Saves playlist items inside a named subfolder. Single videos stay flat.
      </p>
    </div>
    <Switch
      aria-label="Playlist Subfolders"
      class="mt-0.5"
      checked={preferences.data.base.filesystem.playlistFolder !== false}
      onCheckedChange={(value) => {
        void preferences.update("base.filesystem.playlistFolder", value);
      }}
    />
  </div>
  <div class="space-y-1.5">
    <div class="flex items-center justify-between gap-3">
      <div class="min-w-0">
        <label for="download-history-limit" class="font-medium">Download History</label>
        <p class="text-muted-foreground text-xs leading-tight">
          0 clears completed. Active items always kept (default {DefaultPreferences.downloadHistoryLimit}).
        </p>
      </div>
      <Input
        id="download-history-limit"
        class="h-7 w-20 shrink-0 rounded-[min(var(--radius-md),12px)] font-mono text-xs"
        type="number"
        min="0"
        max="1000"
        step="1"
        value={historyLimitDraft}
        oninput={(event) => {
          historyLimitDraft = event.currentTarget.value;
        }}
        onblur={saveHistoryLimit}
        onkeydown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
        }}
      />
    </div>
    {#if historyLimitError}
      <p class="text-destructive text-xs">{historyLimitError}</p>
    {/if}
    {#if confirmZeroLimit}
      <div class="flex items-center gap-2">
        <span class="text-muted-foreground text-xs">Clear all completed history?</span>
        <Button size="sm" variant="destructive" onclick={() => void applyHistoryLimit(0)}>
          Confirm
        </Button>
        <Button
          size="sm"
          variant="outline"
          onclick={() => {
            confirmZeroLimit = false;
            historyLimitDraft = String(preferences.data.downloadHistoryLimit);
          }}
        >
          Cancel
        </Button>
      </div>
    {/if}
  </div>
  <div class="flex items-center justify-between gap-3">
    <div class="min-w-0">
      <div class="font-medium">Reset Preferences</div>
      <p class="text-muted-foreground text-xs leading-tight">
        Resets all your preferences back to defaults.
      </p>
    </div>
    <div class="flex shrink-0 items-center gap-1.5">
      {#if confirmReset}
        <Button variant="destructive" size="sm" onclick={resetPreferences}>Confirm</Button>
        <Button
          variant="outline"
          size="sm"
          onclick={() => {
            confirmReset = false;
          }}
        >
          Cancel
        </Button>
      {:else}
        <Button
          size="sm"
          onclick={() => {
            confirmReset = true;
          }}
          disabled={prefReset}
        >
          {#if !prefReset}
            Reset
          {:else}
            <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} /> Reset complete
          {/if}
        </Button>
      {/if}
    </div>
  </div>
</div>
