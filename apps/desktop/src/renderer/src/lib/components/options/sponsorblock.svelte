<script lang="ts">
  import {
    SPONSORBLOCK_CATEGORIES,
    type SponsorBlockSelectableCategory,
  } from "@grabbr/shared/ytdlp";
  import { ArrowDown01Icon } from "@hugeicons/core-free-icons";
  import { HugeiconsIcon } from "@hugeicons/svelte";

  import { ToggleGroup, ToggleGroupItem } from "#lib/components/ui/toggle-group";
  import { preferences } from "#lib/preferences.svelte";

  type CategoryAction = "off" | "mark" | "remove";

  let { disabled = false }: { disabled?: boolean } = $props();
  let open = $state(false);

  const sponsorblock = $derived(preferences.data.base.sponsorblock);
  const markSet = $derived(new Set<string>(sponsorblock?.sponsorblockMark ?? []));
  const removeSet = $derived(new Set<string>(sponsorblock?.sponsorblockRemove ?? []));

  const actionFor = (category: SponsorBlockSelectableCategory): CategoryAction => {
    if (removeSet.has(category)) return "remove";
    if (markSet.has(category)) return "mark";
    return "off";
  };

  const activeCount = $derived(
    SPONSORBLOCK_CATEGORIES.filter((cat) => actionFor(cat.id) !== "off").length,
  );

  const setCategoryAction = (category: SponsorBlockSelectableCategory, action: CategoryAction) => {
    const nextMark = (sponsorblock?.sponsorblockMark ?? []).filter((c) => c !== category);
    const nextRemove = (sponsorblock?.sponsorblockRemove ?? []).filter((c) => c !== category);

    if (action === "mark") {
      nextMark.push(category);
    } else if (action === "remove" && category !== "poi_highlight" && category !== "chapter") {
      nextRemove.push(category);
    }

    const nextExtra = {
      ...(sponsorblock?.sponsorblockApi ? { sponsorblockApi: sponsorblock.sponsorblockApi } : {}),
      ...(sponsorblock?.sponsorblockChapterTitle
        ? { sponsorblockChapterTitle: sponsorblock.sponsorblockChapterTitle }
        : {}),
    };

    if (nextMark.length === 0 && nextRemove.length === 0 && Object.keys(nextExtra).length === 0) {
      void preferences.update("base.sponsorblock", undefined);
      return;
    }

    void preferences.update("base.sponsorblock", {
      ...nextExtra,
      ...(nextMark.length > 0 ? { sponsorblockMark: nextMark } : {}),
      ...(nextRemove.length > 0 ? { sponsorblockRemove: nextRemove } : {}),
    });
  };

  const resetAll = () => {
    const nextExtra = {
      ...(sponsorblock?.sponsorblockApi ? { sponsorblockApi: sponsorblock.sponsorblockApi } : {}),
      ...(sponsorblock?.sponsorblockChapterTitle
        ? { sponsorblockChapterTitle: sponsorblock.sponsorblockChapterTitle }
        : {}),
    };
    void preferences.update(
      "base.sponsorblock",
      Object.keys(nextExtra).length > 0 ? nextExtra : undefined,
    );
  };
</script>

<div>
  <button
    type="button"
    class="flex w-full cursor-pointer items-center justify-between gap-2 text-left disabled:cursor-not-allowed disabled:opacity-50"
    {disabled}
    aria-expanded={!disabled && open}
    aria-controls="sponsorblock-panel"
    onclick={() => {
      open = !open;
    }}
  >
    <div class="min-w-0">
      <div class="flex items-center gap-1.5">
        <span class="font-medium">SponsorBlock</span>
        {#if !disabled && activeCount > 0}
          <span
            class="border-border text-muted-foreground rounded border px-1.5 py-0.5 text-[10px] leading-none"
          >
            {activeCount} active
          </span>
        {/if}
      </div>
      <p class="text-muted-foreground text-xs leading-tight">
        Mark YouTube segments as chapters or remove them (uses SponsorBlock API).
      </p>
    </div>
    <HugeiconsIcon
      icon={ArrowDown01Icon}
      size={15}
      class="text-muted-foreground shrink-0 transition-transform duration-150 {!disabled && open
        ? 'rotate-180'
        : ''}"
    />
  </button>

  {#if !disabled && open}
    <div id="sponsorblock-panel" class="space-y-1.5 pt-3">
      {#each SPONSORBLOCK_CATEGORIES as cat (cat.id)}
        {const action = $derived(actionFor(cat.id))}
        <div
          class="flex items-center justify-between gap-2 rounded-lg px-1 py-0.5"
          title={cat.description}
        >
          <span class="min-w-0 truncate text-xs font-medium">{cat.label}</span>
          <ToggleGroup
            type="single"
            size="sm"
            spacing={1}
            class="shrink-0"
            value={action}
            aria-label="{cat.label} SponsorBlock action"
            onValueChange={(value) => {
              if (!value) return;
              setCategoryAction(cat.id, value as CategoryAction);
            }}
          >
            <ToggleGroupItem value="off">Off</ToggleGroupItem>
            <ToggleGroupItem value="mark">Mark</ToggleGroupItem>
            {#if !cat.markOnly}
              <ToggleGroupItem value="remove">Remove</ToggleGroupItem>
            {/if}
          </ToggleGroup>
        </div>
      {/each}
      {#if activeCount > 0}
        <div class="flex justify-end pt-1">
          <button
            type="button"
            class="text-muted-foreground hover:text-foreground text-[11px] underline-offset-2 hover:underline"
            onclick={resetAll}
          >
            Reset all
          </button>
        </div>
      {/if}
    </div>
  {/if}
</div>
