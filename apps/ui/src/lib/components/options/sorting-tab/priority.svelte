<script lang="ts">
  import { FormatSortFieldEnum, normalizeFormatSortOrder } from "@grabbr/shared/ytdlp";
  import { ArrowDown01Icon, ArrowUp01Icon } from "@hugeicons/core-free-icons";
  import { HugeiconsIcon } from "@hugeicons/svelte";

  import { preferences } from "#lib/preferences.svelte";

  const FIELD_LABELS: Record<FormatSortFieldEnum, string> = {
    [FormatSortFieldEnum.VCODEC]: "Video Codec",
    [FormatSortFieldEnum.ACODEC]: "Audio Codec",
    [FormatSortFieldEnum.FPS]: "FPS",
    [FormatSortFieldEnum.HDR]: "HDR",
    [FormatSortFieldEnum.RES]: "Resolution",
    [FormatSortFieldEnum.SIZE]: "File Size",
  };

  const isVideoCustom = $derived(preferences.data.video.preset === "custom");
  const formatSort = $derived(preferences.data.video.custom.videoFormat.formatSort);
  const active = $derived(isVideoCustom);

  const fullOrder = $derived(normalizeFormatSortOrder(formatSort.order));
  const activeRules = $derived(
    fullOrder.filter((field) => {
      if (field === FormatSortFieldEnum.RES) return true;
      if (field === FormatSortFieldEnum.VCODEC) {
        return formatSort.vcodecEnabled ?? formatSort.enabled;
      }
      if (field === FormatSortFieldEnum.ACODEC) return Boolean(formatSort.acodec);
      if (field === FormatSortFieldEnum.FPS) return formatSort.fps != null;
      if (field === FormatSortFieldEnum.HDR) return Boolean(formatSort.hdr);
      if (field === FormatSortFieldEnum.SIZE) return Boolean(formatSort.preferSmallest);
      return false;
    }),
  );
  const hasMultipleRules = $derived(activeRules.length > 1);

  const moveRule = (index: number, delta: -1 | 1): void => {
    const targetIndex = index + delta;
    const fromField = activeRules[index];
    const toField = activeRules[targetIndex];
    if (!fromField || !toField) return;

    const next = [...fullOrder];
    const fullFrom = next.indexOf(fromField);
    const fullTo = next.indexOf(toField);
    if (fullFrom === -1 || fullTo === -1) return;

    next[fullFrom] = toField;
    next[fullTo] = fromField;
    void preferences.update("video.custom.videoFormat.formatSort.order", next);
  };
</script>

<div class="space-y-1.5">
  <div class={["text-sm font-medium", !active && "opacity-50"]}>Priority Order</div>

  {#if !hasMultipleRules}
    <p class={["text-muted-foreground text-xs", !active && "opacity-50"]}>
      All sorting rules are Auto — default yt-dlp order applies.
    </p>
  {:else}
    <div class={["flex flex-col gap-1", !active && "opacity-50"]}>
      {#each activeRules as field, index (field)}
        <div
          class="bg-muted/60 border-border/70 flex items-center justify-between rounded-md border px-2.5 py-1 text-xs"
        >
          <span class="font-medium">{index + 1}. {FIELD_LABELS[field]}</span>
          <div class="flex items-center gap-0.5">
            <button
              type="button"
              class="text-muted-foreground hover:text-foreground cursor-pointer rounded p-0.5 disabled:pointer-events-none disabled:opacity-30"
              aria-label={`Move ${FIELD_LABELS[field]} up`}
              disabled={!active || index === 0}
              onclick={() => moveRule(index, -1)}
            >
              <HugeiconsIcon icon={ArrowUp01Icon} size={13} />
            </button>
            <button
              type="button"
              class="text-muted-foreground hover:text-foreground cursor-pointer rounded p-0.5 disabled:pointer-events-none disabled:opacity-30"
              aria-label={`Move ${FIELD_LABELS[field]} down`}
              disabled={!active || index === activeRules.length - 1}
              onclick={() => moveRule(index, 1)}
            >
              <HugeiconsIcon icon={ArrowDown01Icon} size={13} />
            </button>
          </div>
        </div>
      {/each}
    </div>
  {/if}
</div>
