<script lang="ts">
  import { DefaultPreferences, DownloadModeEnum } from "@grabbr/shared/preferences";
  import { DEFAULT_FILENAME_SEPARATOR, DEFAULT_FILENAME_TOKENS } from "@grabbr/shared/ytdlp";
  import { ArrowDown01Icon, Tick02Icon } from "@hugeicons/core-free-icons";
  import { HugeiconsIcon } from "@hugeicons/svelte";
  import { mode, setMode, userPrefersMode } from "mode-watcher";
  import { flushSync, onDestroy } from "svelte";
  import { toast } from "svelte-sonner";

  import FilenameBuilder from "#lib/components/filename-builder.svelte";
  import Playlists from "#lib/components/options/playlists.svelte";
  import { Button } from "#lib/components/ui/button";
  import { Select, SelectContent, SelectItem, SelectTrigger } from "#lib/components/ui/select";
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

  const HISTORY_PRESETS = [
    { value: "0", label: "Don't keep" },
    { value: "10", label: "10 items" },
    { value: "25", label: "25 items" },
    { value: "50", label: "50 items" },
    { value: "100", label: "100 items" },
  ] as const;

  let prefReset = $state(false);
  let confirmReset = $state(false);
  let confirmZeroLimit = $state(false);
  let namingOpen = $state(false);
  let resetTimer: ReturnType<typeof setTimeout> | undefined;
  let confirmResetTimer: ReturnType<typeof setTimeout> | undefined;

  const historyLimit = $derived(preferences.data.downloadHistoryLimit);
  const historyLimitLabel = $derived.by(() => {
    const found = HISTORY_PRESETS.find((p) => Number(p.value) === historyLimit);
    return found ? found.label : `${historyLimit} items`;
  });

  const fs = $derived(preferences.data.base.filesystem);
  const filenameTokens = $derived(fs.filenameTokens ?? [...DEFAULT_FILENAME_TOKENS]);
  const filenameSeparator = $derived(fs.filenameSeparator ?? DEFAULT_FILENAME_SEPARATOR);
  const restrictFilenames = $derived(Boolean(fs.restrictFilenames && !fs.noRestrictFilenames));
  const useMtime = $derived(Boolean(fs.mtime && !fs.noMtime));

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

  onDestroy(() => {
    clearTimeout(resetTimer);
    clearTimeout(confirmResetTimer);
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
        const saved = await preferences.updateMany([
          { key: "base.filesystem.output", value: selectedPath },
          ...(downloadMode !== DownloadModeEnum.SELECT
            ? [{ key: "downloadMode" as const, value: DownloadModeEnum.SELECT }]
            : []),
        ]);
        if (saved) toast.success("Download Location Selected");
      }
    } catch {
      toast.error("Failed to select download location");
    }
  };

  const armResetConfirm = () => {
    clearTimeout(confirmResetTimer);
    confirmReset = true;
    confirmResetTimer = setTimeout(() => {
      confirmReset = false;
    }, 4000);
  };

  const resetPreferences = async () => {
    try {
      clearTimeout(resetTimer);
      clearTimeout(confirmResetTimer);
      confirmReset = false;
      if (!(await preferences.reset())) return;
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
    await preferences.update("downloadHistoryLimit", limit);
    downloads.trimHistory(preferences.data.downloadHistoryLimit);
  };

  const selectHistoryLimit = async (raw: string) => {
    if (!raw) return;
    const limit = Number(raw);
    if (limit === historyLimit) return;
    if (limit === 0 && historyLimit > 0 && (downloads.hasCompleted || downloads.hasFailed)) {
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
  <div class="space-y-1.5">
    <div class="flex items-center justify-between gap-3">
      <div class="min-w-0">
        <label for="download-history-limit" class="font-medium">Download History</label>
        <p class="text-muted-foreground text-xs leading-tight">
          Active items are always kept (default {DefaultPreferences.downloadHistoryLimit}).
        </p>
      </div>
      <Select
        type="single"
        value={String(historyLimit)}
        onValueChange={(value) => {
          void selectHistoryLimit(value);
        }}
      >
        <SelectTrigger id="download-history-limit" class="h-7 min-w-[116px] shrink-0 text-xs">
          <span data-slot="select-value">{historyLimitLabel}</span>
        </SelectTrigger>
        <SelectContent>
          {#each HISTORY_PRESETS as preset (preset.value)}
            <SelectItem value={preset.value} label={preset.label} />
          {/each}
          {#if !HISTORY_PRESETS.some((p) => Number(p.value) === historyLimit)}
            <SelectItem value={String(historyLimit)} label="{historyLimit} items" />
          {/if}
        </SelectContent>
      </Select>
    </div>
    {#if confirmZeroLimit}
      <div class="flex items-center gap-2">
        <span class="text-muted-foreground text-xs"
          >Clear completed and failed downloads from history?</span
        >
        <Button size="sm" variant="destructive" onclick={() => void applyHistoryLimit(0)}>
          Confirm
        </Button>
        <Button
          size="sm"
          variant="outline"
          onclick={() => {
            confirmZeroLimit = false;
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
    <Button
      variant={confirmReset ? "destructive" : "default"}
      size="sm"
      class="shrink-0 transition-none"
      onclick={() => {
        if (confirmReset) {
          void resetPreferences();
        } else {
          armResetConfirm();
        }
      }}
      disabled={prefReset}
    >
      {#if prefReset}
        <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} /> Reset complete
      {:else if confirmReset}
        Confirm?
      {:else}
        Reset
      {/if}
    </Button>
  </div>
  <div class="border-border/70 border-t pt-3">
    <button
      type="button"
      class="flex w-full cursor-pointer items-center justify-between gap-2 text-left"
      aria-expanded={namingOpen}
      aria-controls="file-naming-panel"
      onclick={() => {
        namingOpen = !namingOpen;
      }}
    >
      <div class="min-w-0">
        <div class="font-medium">File Naming</div>
        <p class="text-muted-foreground text-xs leading-tight">
          Drag parts to customize filenames, safe characters, and file dates.
        </p>
      </div>
      <HugeiconsIcon
        icon={ArrowDown01Icon}
        size={15}
        class="text-muted-foreground shrink-0 transition-transform duration-150 {namingOpen
          ? 'rotate-180'
          : ''}"
      />
    </button>
    {#if namingOpen}
      <div id="file-naming-panel" class="space-y-3 pt-3">
        <FilenameBuilder
          tokens={filenameTokens}
          ext={preferences.data.type === "audio"
            ? preferences.data.audio.custom.postProcessing.audioFormat
            : preferences.data.video.custom.videoFormat.mergeOutputFormat}
          separator={filenameSeparator}
          onChange={({ tokens, separator }) => {
            void preferences.updateMany([
              { key: "base.filesystem.filenameTokens", value: tokens },
              { key: "base.filesystem.filenameSeparator", value: separator },
            ]);
          }}
        />
        <div class="flex items-start justify-between gap-4">
          <div class="min-w-0">
            <div class="text-sm font-medium">ASCII-only filenames</div>
            <p class="text-muted-foreground text-xs leading-tight">
              Replaces spaces and special characters with underscores.
            </p>
          </div>
          <Switch
            aria-label="ASCII-only filenames"
            class="mt-0.5"
            checked={restrictFilenames}
            onCheckedChange={(value) => {
              void preferences.updateMany([
                { key: "base.filesystem.restrictFilenames", value },
                { key: "base.filesystem.noRestrictFilenames", value: !value },
              ]);
            }}
          />
        </div>
        <div class="flex items-start justify-between gap-4">
          <div class="min-w-0">
            <div class="text-sm font-medium">Keep the source modification time</div>
            <p class="text-muted-foreground text-xs leading-tight">
              Uses the last modified date reported by the server, when available.
            </p>
          </div>
          <Switch
            aria-label="Keep the source modification time"
            class="mt-0.5"
            checked={useMtime}
            onCheckedChange={(value) => {
              void preferences.updateMany([
                { key: "base.filesystem.mtime", value },
                { key: "base.filesystem.noMtime", value: !value },
              ]);
            }}
          />
        </div>
      </div>
    {/if}
  </div>
  <div class="border-border/70 border-t pt-3">
    <Playlists />
  </div>
</div>
