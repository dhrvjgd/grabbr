<script lang="ts">
  import { parseCustomYtDlpArgs } from "@grabbr/shared/ytdlp";
  import { ArrowDown01Icon } from "@hugeicons/core-free-icons";
  import { HugeiconsIcon } from "@hugeicons/svelte";

  import EncodingTab from "#lib/components/options/encoding-tab/index.svelte";
  import SortingTab from "#lib/components/options/sorting-tab/index.svelte";
  import { preferences } from "#lib/preferences.svelte";

  import Container from "./container.svelte";
  import Preset from "./preset.svelte";
  import Quality from "./quality.svelte";
  import Switches from "./switches.svelte";

  const hasCustomArgs = $derived(
    parseCustomYtDlpArgs(preferences.data.base.general.customArgs).length > 0,
  );
  const isCustom = $derived(preferences.data.video.preset === "custom");
  const formatSort = $derived(preferences.data.video.custom.videoFormat.formatSort);
  const hasPreferredStreamRules = $derived(
    Boolean(
      (formatSort.vcodecEnabled ?? formatSort.enabled) ||
      formatSort.acodec ||
      formatSort.fps != null ||
      formatSort.hdr ||
      formatSort.preferSmallest,
    ),
  );
  const reencodeEnabled = $derived(
    preferences.data.video.custom.postProcessing.postProcessorArgs.enabled,
  );

  let preferredStreamOpen = $state(false);
  let reencodeOpen = $state(false);
</script>

<div class="space-y-4">
  {#if hasCustomArgs}
    <p class="text-muted-foreground rounded-lg border border-dashed px-3 py-2 text-xs">
      Overridden by <span class="text-foreground font-medium">Custom yt-dlp Args</span> in Advanced.
    </p>
  {/if}
  <div class={["space-y-4", hasCustomArgs && "pointer-events-none opacity-50"]}>
    <Preset />
    <Quality />
    <Container />
    <Switches />

    <div class="border-border/70 border-t pt-3">
      <button
        type="button"
        class="flex w-full cursor-pointer items-center justify-between gap-2 text-left disabled:cursor-not-allowed disabled:opacity-50"
        disabled={!isCustom}
        aria-expanded={isCustom && preferredStreamOpen}
        onclick={() => {
          preferredStreamOpen = !preferredStreamOpen;
        }}
      >
        <div class="min-w-0">
          <div class="flex items-center gap-1.5">
            <span class="font-medium">Preferred Stream</span>
            {#if hasPreferredStreamRules}
              <span
                class="border-border text-muted-foreground rounded border px-1.5 py-0.5 text-[10px] leading-none"
              >
                Active
              </span>
            {/if}
          </div>
          <p class="text-muted-foreground text-xs">
            Which version to pick from the source (no re-encoding). This may skip the highest
            quality available.
          </p>
        </div>
        <HugeiconsIcon
          icon={ArrowDown01Icon}
          size={15}
          class="text-muted-foreground shrink-0 transition-transform duration-150 {isCustom &&
          preferredStreamOpen
            ? 'rotate-180'
            : ''}"
        />
      </button>
      {#if isCustom && preferredStreamOpen}
        <div class="pt-3">
          <SortingTab />
        </div>
      {/if}
    </div>

    <div class="border-border/70 border-t pt-3">
      <button
        type="button"
        class="flex w-full cursor-pointer items-center justify-between gap-2 text-left disabled:cursor-not-allowed disabled:opacity-50"
        disabled={!isCustom}
        aria-expanded={isCustom && reencodeOpen}
        onclick={() => {
          reencodeOpen = !reencodeOpen;
        }}
      >
        <div class="min-w-0">
          <div class="flex items-center gap-1.5">
            <span class="font-medium">Re-encode</span>
            {#if reencodeEnabled}
              <span
                class="border-border text-muted-foreground rounded border px-1.5 py-0.5 text-[10px] leading-none"
              >
                On
              </span>
            {/if}
          </div>
          <p class="text-muted-foreground text-xs">
            Convert the file locally after downloading (slower, keeps quality).
          </p>
        </div>
        <HugeiconsIcon
          icon={ArrowDown01Icon}
          size={15}
          class="text-muted-foreground shrink-0 transition-transform duration-150 {isCustom &&
          reencodeOpen
            ? 'rotate-180'
            : ''}"
        />
      </button>
      {#if isCustom && reencodeOpen}
        <div class="pt-3">
          <EncodingTab />
        </div>
      {/if}
    </div>
  </div>
</div>
