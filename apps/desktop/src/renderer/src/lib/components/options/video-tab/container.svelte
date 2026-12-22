<script lang="ts">
  import { VideoMergeOutputFormatEnum } from "@grabbr/shared/ytdlp";

  import { ToggleGroup, ToggleGroupItem } from "#lib/components/ui/toggle-group";
  import { Tooltip, TooltipContent, TooltipTrigger } from "#lib/components/ui/tooltip";
  import { preferences } from "#lib/preferences.svelte";

  const mergeOutputFormat = $derived(preferences.data.video.custom.videoFormat.mergeOutputFormat);
  const isBest = $derived(preferences.data.video.preset === "best");

  const CONTAINERS = [
    {
      value: VideoMergeOutputFormatEnum.MP4,
      name: "MP4",
      title: "MPEG-4 Part 14",
      compatibility: "Universal",
      flexibility: "Good",
    },
    {
      value: VideoMergeOutputFormatEnum.MKV,
      name: "MKV",
      title: "Matroska Video",
      compatibility: "Moderate",
      flexibility: "Excellent",
    },
  ] as const;
</script>

<div class="space-y-1.5">
  <div class={["font-medium", isBest && "opacity-50"]}>Container</div>
  <ToggleGroup
    type="single"
    spacing={1}
    class="max-w-full flex-wrap"
    disabled={isBest}
    value={mergeOutputFormat}
    onValueChange={(value) => {
      if (!value) return;
      void preferences.update(
        "video.custom.videoFormat.mergeOutputFormat",
        value as VideoMergeOutputFormatEnum,
      );
    }}
  >
    {#each CONTAINERS as container (container.value)}
      <Tooltip>
        <TooltipTrigger>
          {#snippet child({ props })}
            {const { tabindex: _tabindex, ...triggerProps } = $derived(props)}
            <span
              {...isBest ? triggerProps : props}
              class={isBest ? "inline-flex cursor-not-allowed" : "inline-flex"}
            >
              <ToggleGroupItem value={container.value} disabled={isBest}>
                {container.name}
              </ToggleGroupItem>
            </span>
          {/snippet}
        </TooltipTrigger>
        <TooltipContent>
          <p class="decoration-muted-foreground mb-1 font-medium underline underline-offset-4">
            {container.title}
          </p>
          <p>Compatibility: {container.compatibility}</p>
          <p>Flexibility: {container.flexibility}</p>
        </TooltipContent>
      </Tooltip>
    {/each}
  </ToggleGroup>
</div>
