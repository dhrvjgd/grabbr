<script lang="ts">
  import { normalizeVideoFormatSelector } from "@grabbr/shared/ytdlp";

  import { ToggleGroup, ToggleGroupItem } from "#lib/components/ui/toggle-group";
  import { preferences } from "#lib/preferences.svelte";

  const QUALITIES = [
    { value: "bv+ba/best", name: "Best" },
    { value: "bv[height<=4320]+ba/b[height<=4320]/best", name: "8K" },
    { value: "bv[height<=2160]+ba/b[height<=2160]/best", name: "4K" },
    { value: "bv[height<=1440]+ba/b[height<=1440]/best", name: "2K" },
    { value: "bv[height<=1080]+ba/b[height<=1080]/best", name: "1080p" },
    { value: "bv[height<=720]+ba/b[height<=720]/best", name: "720p" },
    { value: "bv[height<=480]+ba/b[height<=480]/best", name: "480p" },
    { value: "bv[height<=360]+ba/b[height<=360]/best", name: "360p" },
    { value: "bv[height<=240]+ba/b[height<=240]/best", name: "240p" },
    { value: "bv[height<=144]+ba/b[height<=144]/best", name: "144p" },
  ] as const;

  const format = $derived(
    normalizeVideoFormatSelector(preferences.data.video.custom.videoFormat.format),
  );
  const isBest = $derived(preferences.data.video.preset === "best");
</script>

<div class="space-y-1.5">
  <div class={["font-medium", isBest && "opacity-50"]}>Quality</div>
  <ToggleGroup
    type="single"
    spacing={1}
    class="max-w-full flex-wrap"
    disabled={isBest}
    value={format}
    onValueChange={(value) => {
      if (!value) return;
      void preferences.update("video.custom.videoFormat.format", value);
    }}
  >
    {#each QUALITIES as quality (quality.value)}
      <ToggleGroupItem value={quality.value}>{quality.name}</ToggleGroupItem>
    {/each}
  </ToggleGroup>
</div>
