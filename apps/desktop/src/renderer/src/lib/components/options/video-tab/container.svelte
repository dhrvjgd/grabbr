<script lang="ts">
  import { VideoMergeOutputFormatEnum } from "@grabbr/shared/ytdlp";

  import { ToggleGroup, ToggleGroupItem } from "#lib/components/ui/toggle-group";
  import { Tooltip, TooltipContent, TooltipTrigger } from "#lib/components/ui/tooltip";
  import { preferences } from "#lib/preferences.svelte";

  const mergeOutputFormat = $derived(preferences.data.video.custom.videoFormat.mergeOutputFormat);

  const CONTAINERS = [
    {
      value: VideoMergeOutputFormatEnum.MP4,
      name: "MP4",
      title: "MPEG-4 Part 14",
      compatibility: "Plays everywhere",
      bestFor: "Everyday playback and sharing",
    },
    {
      value: VideoMergeOutputFormatEnum.MKV,
      name: "MKV",
      title: "Matroska Video",
      compatibility: "VLC and modern players",
      bestFor: "Multiple subtitles and audio tracks",
    },
    {
      value: VideoMergeOutputFormatEnum.WEBM,
      name: "WEBM",
      title: "WebM (VP9/AV1 + Opus)",
      compatibility: "Browsers and modern players",
      bestFor: "Smaller files for browsers and modern apps",
    },
  ] as const;
</script>

<div class="space-y-1.5">
  <div class="font-medium">Container</div>
  <ToggleGroup
    type="single"
    size="sm"
    spacing={1}
    class="max-w-full flex-wrap"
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
            <ToggleGroupItem {...props} value={container.value}>
              {container.name}
            </ToggleGroupItem>
          {/snippet}
        </TooltipTrigger>
        <TooltipContent>
          <p class="decoration-muted-foreground mb-1 font-medium underline underline-offset-4">
            {container.title}
          </p>
          <p>Compatibility: {container.compatibility}</p>
          <p>Best for: {container.bestFor}</p>
        </TooltipContent>
      </Tooltip>
    {/each}
  </ToggleGroup>
</div>
