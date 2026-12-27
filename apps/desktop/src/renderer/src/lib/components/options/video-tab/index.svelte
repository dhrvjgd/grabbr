<script lang="ts">
  import { ArrowDown01Icon } from "@hugeicons/core-free-icons";
  import { HugeiconsIcon } from "@hugeicons/svelte";

  import Chapters from "#lib/components/options/chapters.svelte";
  import EncodingTab from "#lib/components/options/encoding-tab/index.svelte";
  import SaveExtras from "#lib/components/options/save-extras.svelte";
  import SortingTab from "#lib/components/options/sorting-tab/index.svelte";
  import SponsorBlock from "#lib/components/options/sponsorblock.svelte";
  import { preferences } from "#lib/preferences.svelte";

  import Container from "./container.svelte";
  import Quality from "./quality.svelte";
  import Subtitles from "./subtitles.svelte";
  import Switches from "./switches.svelte";

  const formatSort = $derived(preferences.data.video.custom.videoFormat.formatSort);
  const audioLang = $derived(preferences.data.video.custom.videoFormat.audioLang ?? "");
  const hasPreferredStreamRules = $derived(
    Boolean(
      audioLang ||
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
  <Quality />
  <Container />
  <Switches />

  <div class="border-border/70 border-t pt-3">
    <Subtitles />
  </div>

  <div class="border-border/70 border-t pt-3">
    <Chapters scope="video" />
  </div>

  <div class="border-border/70 border-t pt-3">
    <SponsorBlock />
  </div>

  <div class="border-border/70 border-t pt-3">
    <button
      type="button"
      class="flex w-full cursor-pointer items-center justify-between gap-2 text-left"
      aria-expanded={preferredStreamOpen}
      aria-controls="preferred-stream-panel"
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
        <p class="text-muted-foreground text-xs leading-tight">
          Pick audio language, codec, FPS, HDR, or smaller size from the source (no re-encoding).
        </p>
      </div>
      <HugeiconsIcon
        icon={ArrowDown01Icon}
        size={15}
        class="text-muted-foreground shrink-0 transition-transform duration-150 {preferredStreamOpen
          ? 'rotate-180'
          : ''}"
      />
    </button>
    {#if preferredStreamOpen}
      <div id="preferred-stream-panel" class="pt-3">
        <SortingTab />
      </div>
    {/if}
  </div>

  <div class="border-border/70 border-t pt-3">
    <button
      type="button"
      class="flex w-full cursor-pointer items-center justify-between gap-2 text-left"
      aria-expanded={reencodeOpen}
      aria-controls="reencode-panel"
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
        <p class="text-muted-foreground text-xs leading-tight">
          Convert the file locally after downloading (slower, keeps quality).
        </p>
      </div>
      <HugeiconsIcon
        icon={ArrowDown01Icon}
        size={15}
        class="text-muted-foreground shrink-0 transition-transform duration-150 {reencodeOpen
          ? 'rotate-180'
          : ''}"
      />
    </button>
    {#if reencodeOpen}
      <div id="reencode-panel" class="pt-3">
        <EncodingTab />
      </div>
    {/if}
  </div>

  <div class="border-border/70 border-t pt-3">
    <SaveExtras />
  </div>
</div>
