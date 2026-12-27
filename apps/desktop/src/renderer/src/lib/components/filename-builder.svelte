<script lang="ts">
  import {
    DEFAULT_FILENAME_SEPARATOR,
    DEFAULT_FILENAME_TOKENS,
    FILENAME_SEPARATORS,
    FILENAME_TOKEN_META,
    type FilenameSeparator,
    type FilenameTokenId,
    previewFilename,
  } from "@grabbr/shared/ytdlp";
  import { ArrowLeft01Icon, ArrowRight01Icon, Cancel01Icon } from "@hugeicons/core-free-icons";
  import { HugeiconsIcon } from "@hugeicons/svelte";

  import { ToggleGroup, ToggleGroupItem } from "#lib/components/ui/toggle-group";
  import { preferences } from "#lib/preferences.svelte";

  let {
    tokens = [...DEFAULT_FILENAME_TOKENS],
    separator = DEFAULT_FILENAME_SEPARATOR,
    isPlaylist = false,
    ext = "mp4",
    clipLabel,
    onChange,
  }: {
    tokens: readonly FilenameTokenId[];
    separator: FilenameSeparator;
    isPlaylist?: boolean;
    ext?: string;
    clipLabel?: string;
    onChange: (next: { tokens: FilenameTokenId[]; separator: FilenameSeparator }) => void;
  } = $props();

  let draggedIndex = $state<number | null>(null);
  let dragOverIndex = $state<number | null>(null);

  const activeTokens = $derived(tokens.length > 0 ? [...tokens] : [...DEFAULT_FILENAME_TOKENS]);
  const unusedTokens = $derived(
    FILENAME_TOKEN_META.filter((item) => !activeTokens.includes(item.id)),
  );
  const labelFor = (id: FilenameTokenId): string =>
    FILENAME_TOKEN_META.find((item) => item.id === id)?.label ?? id;

  const fs = $derived(preferences.data.base.filesystem);
  const restricted = $derived(fs.restrictFilenames && !fs.noRestrictFilenames);
  const singlePreview = $derived(
    previewFilename(activeTokens, separator, { isPlaylist: false, ext, clipLabel, restricted }),
  );
  const playlistPreview = $derived(
    previewFilename(activeTokens, separator, { isPlaylist: true, ext, clipLabel, restricted }),
  );

  const emitTokens = (next: FilenameTokenId[]): void => {
    const safe = next.length > 0 ? next : [...DEFAULT_FILENAME_TOKENS];
    onChange({ tokens: safe, separator });
  };

  const moveToken = (from: number, to: number): void => {
    if (
      from === to ||
      from < 0 ||
      to < 0 ||
      from >= activeTokens.length ||
      to >= activeTokens.length
    ) {
      return;
    }
    const next = [...activeTokens];
    const [moved] = next.splice(from, 1);
    if (!moved) return;
    next.splice(to, 0, moved);
    emitTokens(next);
  };

  const canRemove = (index: number) =>
    activeTokens.some(
      (id, i) => i !== index && !FILENAME_TOKEN_META.find((part) => part.id === id)?.optional,
    );

  const removeToken = (index: number): void => {
    if (!canRemove(index)) return;
    const next = activeTokens.filter((_, i) => i !== index);
    emitTokens(next);
  };

  const addToken = (id: FilenameTokenId): void => {
    if (activeTokens.includes(id)) return;
    emitTokens([...activeTokens, id]);
  };

  const DRAG_MIME = "application/x-grabbr-filename-token";

  const handleDragStart = (event: DragEvent, index: number): void => {
    event.stopPropagation();
    draggedIndex = index;
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData(DRAG_MIME, String(index));
    }
  };

  const handleDragOver = (event: DragEvent, index: number): void => {
    event.preventDefault();
    event.stopPropagation();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = "move";
    }
    dragOverIndex = index;
  };

  const handleDrop = (event: DragEvent, targetIndex: number): void => {
    event.preventDefault();
    event.stopPropagation();
    const raw = event.dataTransfer?.getData(DRAG_MIME);
    const from = draggedIndex ?? (raw ? Number(raw) : NaN);
    draggedIndex = null;
    dragOverIndex = null;
    if (Number.isInteger(from)) {
      moveToken(from, targetIndex);
    }
  };

  const handleDragEnd = (): void => {
    draggedIndex = null;
    dragOverIndex = null;
  };
</script>

<div class="space-y-2.5">
  <div class="space-y-1.5">
    <div class="text-muted-foreground text-[11px]">
      Drag to reorder. Keep at least one part that applies to every file.
    </div>
    <div
      class="border-border bg-muted/30 flex min-h-9 flex-wrap items-center gap-1.5 rounded-lg border p-2"
      role="list"
      aria-label="Filename parts"
    >
      {#each activeTokens as token, index (token)}
        <div
          role="listitem"
          draggable="true"
          ondragstart={(e) => handleDragStart(e, index)}
          ondragover={(e) => handleDragOver(e, index)}
          ondragleave={() => {
            if (dragOverIndex === index) dragOverIndex = null;
          }}
          ondrop={(e) => handleDrop(e, index)}
          ondragend={handleDragEnd}
          class={[
            "bg-background border-border flex cursor-grab items-center gap-0.5 rounded-md border px-1.5 py-0.5 text-xs font-medium shadow-xs select-none active:cursor-grabbing",
            draggedIndex === index && "opacity-50",
            dragOverIndex === index && draggedIndex !== index && "ring-primary ring-2",
          ]}
        >
          <span class="px-0.5">{labelFor(token)}</span>
          <button
            type="button"
            class="text-muted-foreground hover:text-foreground rounded p-0.5 disabled:opacity-25"
            aria-label="Move {labelFor(token)} left"
            disabled={index === 0}
            onclick={() => moveToken(index, index - 1)}
          >
            <HugeiconsIcon icon={ArrowLeft01Icon} size={11} />
          </button>
          <button
            type="button"
            class="text-muted-foreground hover:text-foreground rounded p-0.5 disabled:opacity-25"
            aria-label="Move {labelFor(token)} right"
            disabled={index === activeTokens.length - 1}
            onclick={() => moveToken(index, index + 1)}
          >
            <HugeiconsIcon icon={ArrowRight01Icon} size={11} />
          </button>
          {#if canRemove(index)}
            <button
              type="button"
              class="text-muted-foreground hover:text-destructive rounded p-0.5"
              aria-label="Remove {labelFor(token)}"
              onclick={() => removeToken(index)}
            >
              <HugeiconsIcon icon={Cancel01Icon} size={11} />
            </button>
          {/if}
        </div>
      {/each}
    </div>
  </div>

  {#if unusedTokens.length > 0}
    <div class="flex flex-wrap items-center gap-1.5">
      <span class="text-muted-foreground text-[11px]">Add:</span>
      {#each unusedTokens as item (item.id)}
        <button
          type="button"
          class="border-border hover:bg-muted text-muted-foreground hover:text-foreground cursor-pointer rounded-md border border-dashed px-2 py-0.5 text-[11px] transition-colors"
          onclick={() => addToken(item.id)}
        >
          + {item.label}
        </button>
      {/each}
    </div>
  {/if}

  <div class="flex flex-wrap items-center justify-between gap-2">
    <span class="text-muted-foreground text-xs">Separator</span>
    <ToggleGroup
      type="single"
      size="sm"
      spacing={1}
      value={separator}
      onValueChange={(value) => {
        if (!value) return;
        onChange({ tokens: activeTokens, separator: value as FilenameSeparator });
      }}
    >
      {#each FILENAME_SEPARATORS as sep (sep.value)}
        <ToggleGroupItem value={sep.value}>{sep.label.split(" ")[0]}</ToggleGroupItem>
      {/each}
    </ToggleGroup>
  </div>

  <div
    class="bg-muted/40 border-border/70 space-y-0.5 rounded-md border px-2.5 py-1.5 font-mono text-[11px]"
  >
    {#if isPlaylist}
      <div class="truncate" title={playlistPreview}>
        <span class="text-muted-foreground">Preview:</span>
        {playlistPreview}
      </div>
    {:else}
      <div class="truncate" title={singlePreview}>
        <span class="text-muted-foreground">Single:</span>
        {singlePreview}
      </div>
      {#if activeTokens.includes("playlist_index")}
        <div class="truncate" title={playlistPreview}>
          <span class="text-muted-foreground">Playlist:</span>
          {playlistPreview}
        </div>
      {/if}
    {/if}
  </div>
</div>
