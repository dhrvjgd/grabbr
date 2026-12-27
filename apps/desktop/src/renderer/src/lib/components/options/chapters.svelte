<script lang="ts">
  import { ArrowDown01Icon } from "@hugeicons/core-free-icons";
  import { HugeiconsIcon } from "@hugeicons/svelte";

  import { Input } from "#lib/components/ui/input";
  import { Switch } from "#lib/components/ui/switch";
  import { preferences } from "#lib/preferences.svelte";

  let { scope }: { scope: "video" | "audio" } = $props();
  let open = $state(false);

  const postProcessing = $derived(
    scope === "video"
      ? preferences.data.video.custom.postProcessing
      : preferences.data.audio.custom.postProcessing,
  );
  const embedChapters = $derived(
    Boolean(postProcessing.embedChapters && !postProcessing.noEmbedChapters),
  );
  const splitChapters = $derived(
    Boolean(postProcessing.splitChapters && !postProcessing.noSplitChapters),
  );
  const removeChapters = $derived(postProcessing.removeChapters ?? "");

  let removeDraft = $state("");
  $effect(() => {
    removeDraft = removeChapters;
  });

  const badgeLabel = $derived.by(() => {
    const parts: string[] = [];
    if (embedChapters) parts.push("Embed");
    if (splitChapters) parts.push("Split");
    if (removeChapters.trim()) parts.push("Remove");
    return parts.join(" · ");
  });

  const prefix = $derived(
    scope === "video" ? "video.custom.postProcessing" : "audio.custom.postProcessing",
  );

  const setEmbed = (value: boolean) => {
    void preferences.updateMany([
      { key: `${prefix}.embedChapters` as const, value },
      { key: `${prefix}.noEmbedChapters` as const, value: !value },
    ]);
  };

  const setSplit = (value: boolean) => {
    void preferences.updateMany([
      { key: `${prefix}.splitChapters` as const, value },
      { key: `${prefix}.noSplitChapters` as const, value: !value },
    ]);
  };

  const saveRemoveChapters = () => {
    const trimmed = removeDraft.trim();
    if (trimmed === removeChapters) return;
    void preferences.update(`${prefix}.removeChapters` as const, trimmed || undefined);
  };
</script>

<div>
  <button
    type="button"
    class="flex w-full cursor-pointer items-center justify-between gap-2 text-left"
    aria-expanded={open}
    aria-controls="{scope}-chapters-panel"
    onclick={() => {
      open = !open;
    }}
  >
    <div class="min-w-0">
      <div class="flex items-center gap-1.5">
        <span class="font-medium">Chapters</span>
        {#if badgeLabel}
          <span
            class="border-border text-muted-foreground rounded border px-1.5 py-0.5 text-[10px] leading-none"
          >
            {badgeLabel}
          </span>
        {/if}
      </div>
      <p class="text-muted-foreground text-xs leading-tight">
        Embed markers, split into separate {scope === "video" ? "videos" : "tracks"}, or strip
        chapters by name.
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
    <div id="{scope}-chapters-panel" class="space-y-3 pt-3">
      <div class="flex items-start justify-between gap-4">
        <div class="min-w-0">
          <div class="text-sm font-medium">Embed chapter markers</div>
          <p class="text-muted-foreground text-xs leading-tight">
            Adds timestamped sections inside the media file.
          </p>
        </div>
        <Switch
          aria-label="Embed chapter markers"
          class="mt-0.5"
          checked={embedChapters}
          onCheckedChange={setEmbed}
        />
      </div>

      <div class="flex items-start justify-between gap-4">
        <div class="min-w-0">
          <div class="text-sm font-medium">
            Split into separate {scope === "video" ? "videos" : "tracks"}
          </div>
          <p class="text-muted-foreground text-xs leading-tight">
            Saves each chapter as its own {scope === "video" ? "video" : "track"} using chapter titles.
          </p>
        </div>
        <Switch
          aria-label="Split into separate files"
          class="mt-0.5"
          checked={splitChapters}
          onCheckedChange={setSplit}
        />
      </div>

      <div class="space-y-1">
        <label for="{scope}-remove-chapters" class="text-sm font-medium">
          Remove chapters matching
        </label>
        <p class="text-muted-foreground text-[11px] leading-tight">
          Regex or name pattern (e.g. <span class="font-mono">intro|outro</span>). Leave empty to
          keep all.
        </p>
        <Input
          id="{scope}-remove-chapters"
          placeholder="e.g. intro|sponsor|outro"
          class="h-7 rounded-[min(var(--radius-md),12px)] font-mono text-xs"
          bind:value={removeDraft}
          onblur={saveRemoveChapters}
          onkeydown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
          }}
        />
      </div>
    </div>
  {/if}
</div>
