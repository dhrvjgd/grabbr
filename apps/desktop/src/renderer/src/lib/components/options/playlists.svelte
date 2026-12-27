<script lang="ts">
  import { ArrowDown01Icon } from "@hugeicons/core-free-icons";
  import { HugeiconsIcon } from "@hugeicons/svelte";
  import { toast } from "svelte-sonner";

  import { Button } from "#lib/components/ui/button";
  import { Input } from "#lib/components/ui/input";
  import { Switch } from "#lib/components/ui/switch";
  import { preferences } from "#lib/preferences.svelte";
  import { rpc } from "#lib/rpc";

  let open = $state(false);
  let filtersOpen = $state(false);
  let resetting = $state(false);

  const sel = $derived(preferences.data.base.videoSelection);
  const dl = $derived(preferences.data.base.download);
  const playlistFolder = $derived(preferences.data.base.filesystem.playlistFolder !== false);
  const useArchive = $derived(Boolean(sel.useDownloadArchive && !sel.noDownloadArchive));
  const playlistReverse = $derived(Boolean(sel.playlistReverse));
  const playlistRandom = $derived(Boolean(dl?.playlistRandom));
  const breakOnExisting = $derived(Boolean(sel.breakOnExisting && !sel.noBreakOnExisting));

  let dateAfterDraft = $state("");
  let dateBeforeDraft = $state("");
  let minSizeDraft = $state("");
  let maxSizeDraft = $state("");
  $effect(() => {
    dateAfterDraft = sel.dateafter ?? "";
  });
  $effect(() => {
    dateBeforeDraft = sel.datebefore ?? "";
  });
  $effect(() => {
    minSizeDraft = sel.minFilesize ?? "";
  });
  $effect(() => {
    maxSizeDraft = sel.maxFilesize ?? "";
  });

  const activeCount = $derived(
    [
      useArchive,
      playlistReverse,
      playlistRandom,
      useArchive && breakOnExisting,
      Boolean(sel.maxDownloads),
      Boolean(sel.dateafter),
      Boolean(sel.datebefore),
      Boolean(sel.minFilesize),
      Boolean(sel.maxFilesize),
      Boolean(sel.skipPlaylistAfterErrors),
    ].filter(Boolean).length,
  );

  const resetArchive = async () => {
    if (resetting) return;
    resetting = true;
    try {
      await rpc.request.resetDownloadArchive();
      toast.success("Download archive cleared");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to clear download archive");
    } finally {
      resetting = false;
    }
  };

  const savePositiveInt = (
    input: HTMLInputElement,
    key: "maxDownloads" | "skipPlaylistAfterErrors",
  ) => {
    const value = input.value ? input.valueAsNumber : undefined;
    if (!input.validity.valid || (value !== undefined && !Number.isSafeInteger(value))) {
      input.value = String(sel[key] ?? "");
      toast.error("Enter a positive whole number or leave the field empty.");
      return;
    }
    if (value !== sel[key]) void preferences.update(`base.videoSelection.${key}`, value);
  };
</script>

<div>
  <button
    type="button"
    class="flex w-full cursor-pointer items-center justify-between gap-2 text-left"
    aria-expanded={open}
    aria-controls="playlists-panel"
    onclick={() => {
      open = !open;
    }}
  >
    <div class="min-w-0">
      <div class="flex items-center gap-1.5">
        <span class="font-medium">Playlists</span>
        {#if activeCount > 0}
          <span
            class="border-border text-muted-foreground rounded border px-1.5 py-0.5 text-[10px] leading-none"
          >
            {activeCount} active
          </span>
        {/if}
      </div>
      <p class="text-muted-foreground text-xs leading-tight">
        Subfolders, skip already downloaded items, order, and filters.
      </p>
    </div>
    <HugeiconsIcon
      icon={ArrowDown01Icon}
      size={15}
      class="text-muted-foreground shrink-0 transition-transform duration-150 {open
        ? 'rotate-180'
        : ''}"
    />
  </button>

  {#if open}
    <div id="playlists-panel" class="space-y-3 pt-3">
      <div class="flex items-start justify-between gap-4">
        <div class="min-w-0">
          <div class="text-sm font-medium">Playlist subfolders</div>
          <p class="text-muted-foreground text-xs leading-tight">
            Saves playlist items inside a named subfolder. Single videos stay flat.
          </p>
        </div>
        <Switch
          aria-label="Playlist Subfolders"
          class="mt-0.5"
          checked={playlistFolder}
          onCheckedChange={(value) => {
            void preferences.update("base.filesystem.playlistFolder", value);
          }}
        />
      </div>

      <div class="space-y-1.5">
        <div class="flex items-start justify-between gap-4">
          <div class="min-w-0">
            <div class="text-sm font-medium">Skip already downloaded</div>
            <p class="text-muted-foreground text-xs leading-tight">
              Tracks finished video IDs across sessions so re-running a playlist skips them.
            </p>
          </div>
          <Switch
            aria-label="Skip already downloaded"
            class="mt-0.5"
            checked={useArchive}
            onCheckedChange={(value) => {
              void preferences.updateMany([
                { key: "base.videoSelection.useDownloadArchive", value },
                { key: "base.videoSelection.noDownloadArchive", value: !value },
              ]);
            }}
          />
        </div>
        {#if useArchive}
          <div class="flex items-center justify-between gap-2 pl-2">
            <span class="text-muted-foreground text-[11px]">Stop playlist on first existing</span>
            <Switch
              aria-label="Stop playlist on first existing"
              checked={breakOnExisting}
              onCheckedChange={(value) => {
                void preferences.updateMany([
                  { key: "base.videoSelection.breakOnExisting", value },
                  { key: "base.videoSelection.noBreakOnExisting", value: !value },
                ]);
              }}
            />
          </div>
          <div class="pl-2">
            <Button
              variant="outline"
              size="sm"
              disabled={resetting}
              onclick={() => void resetArchive()}
            >
              {resetting ? "Clearing..." : "Reset archive history"}
            </Button>
          </div>
        {/if}
      </div>

      <div class="flex items-start justify-between gap-4">
        <div class="min-w-0">
          <div class="text-sm font-medium">Reverse order</div>
          <p class="text-muted-foreground text-xs leading-tight">
            Downloads playlists from the last item back to the first.
          </p>
        </div>
        <Switch
          aria-label="Reverse playlist order"
          class="mt-0.5"
          checked={playlistReverse}
          onCheckedChange={(value) => {
            void preferences.updateMany([
              { key: "base.videoSelection.playlistReverse", value },
              ...(value && playlistRandom
                ? [{ key: "base.download" as const, value: { ...dl, playlistRandom: false } }]
                : []),
            ]);
          }}
        />
      </div>

      <div class="border-border/60 border-t pt-2">
        <button
          type="button"
          class="text-muted-foreground hover:text-foreground flex w-full cursor-pointer items-center justify-between text-xs font-medium"
          aria-expanded={filtersOpen}
          onclick={() => {
            filtersOpen = !filtersOpen;
          }}
        >
          <span>More filters</span>
          <HugeiconsIcon
            icon={ArrowDown01Icon}
            size={13}
            class="transition-transform duration-150 {filtersOpen ? 'rotate-180' : ''}"
          />
        </button>

        {#if filtersOpen}
          <div class="space-y-2.5 pt-2.5">
            <div class="flex items-center justify-between gap-4">
              <div class="text-xs font-medium">Shuffle order</div>
              <Switch
                aria-label="Shuffle playlist order"
                checked={playlistRandom}
                onCheckedChange={(value) => {
                  void preferences.updateMany([
                    { key: "base.download", value: { ...dl, playlistRandom: value } },
                    ...(value && playlistReverse
                      ? [{ key: "base.videoSelection.playlistReverse" as const, value: false }]
                      : []),
                  ]);
                }}
              />
            </div>

            <div class="grid grid-cols-2 gap-2">
              <div class="space-y-1">
                <label for="pl-max-dl" class="text-muted-foreground text-[11px]">
                  Max downloads
                </label>
                <Input
                  id="pl-max-dl"
                  type="number"
                  min="1"
                  placeholder="Unlimited"
                  class="h-7 rounded-[min(var(--radius-md),12px)] font-mono text-xs"
                  value={sel.maxDownloads ?? ""}
                  onblur={(event) => savePositiveInt(event.currentTarget, "maxDownloads")}
                />
              </div>
              <div class="space-y-1">
                <label for="pl-skip-err" class="text-muted-foreground text-[11px]">
                  Skip after errors
                </label>
                <Input
                  id="pl-skip-err"
                  type="number"
                  min="1"
                  placeholder="Never"
                  class="h-7 rounded-[min(var(--radius-md),12px)] font-mono text-xs"
                  value={sel.skipPlaylistAfterErrors ?? ""}
                  onblur={(event) =>
                    savePositiveInt(event.currentTarget, "skipPlaylistAfterErrors")}
                />
              </div>
            </div>

            <div class="grid grid-cols-2 gap-2">
              <div class="space-y-1">
                <label for="pl-date-after" class="text-muted-foreground text-[11px]">
                  Uploaded after
                </label>
                <Input
                  id="pl-date-after"
                  placeholder="YYYYMMDD"
                  class="h-7 rounded-[min(var(--radius-md),12px)] font-mono text-xs"
                  bind:value={dateAfterDraft}
                  onblur={() => {
                    void preferences.update(
                      "base.videoSelection.dateafter",
                      dateAfterDraft.trim() || undefined,
                    );
                  }}
                />
              </div>
              <div class="space-y-1">
                <label for="pl-date-before" class="text-muted-foreground text-[11px]">
                  Uploaded before
                </label>
                <Input
                  id="pl-date-before"
                  placeholder="YYYYMMDD"
                  class="h-7 rounded-[min(var(--radius-md),12px)] font-mono text-xs"
                  bind:value={dateBeforeDraft}
                  onblur={() => {
                    void preferences.update(
                      "base.videoSelection.datebefore",
                      dateBeforeDraft.trim() || undefined,
                    );
                  }}
                />
              </div>
            </div>

            <div class="grid grid-cols-2 gap-2">
              <div class="space-y-1">
                <label for="pl-min-size" class="text-muted-foreground text-[11px]">
                  Min file size
                </label>
                <Input
                  id="pl-min-size"
                  placeholder="e.g. 5M"
                  class="h-7 rounded-[min(var(--radius-md),12px)] font-mono text-xs"
                  bind:value={minSizeDraft}
                  onblur={() => {
                    void preferences.update(
                      "base.videoSelection.minFilesize",
                      minSizeDraft.trim() || undefined,
                    );
                  }}
                />
              </div>
              <div class="space-y-1">
                <label for="pl-max-size" class="text-muted-foreground text-[11px]">
                  Max file size
                </label>
                <Input
                  id="pl-max-size"
                  placeholder="e.g. 500M"
                  class="h-7 rounded-[min(var(--radius-md),12px)] font-mono text-xs"
                  bind:value={maxSizeDraft}
                  onblur={() => {
                    void preferences.update(
                      "base.videoSelection.maxFilesize",
                      maxSizeDraft.trim() || undefined,
                    );
                  }}
                />
              </div>
            </div>
          </div>
        {/if}
      </div>
    </div>
  {/if}
</div>
