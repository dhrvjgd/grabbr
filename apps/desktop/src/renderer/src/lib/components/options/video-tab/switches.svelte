<script lang="ts">
  import { THUMB_EMBED_VIDEO_FMTS } from "@grabbr/shared/ytdlp";

  import { Switch } from "#lib/components/ui/switch";
  import { preferences } from "#lib/preferences.svelte";

  const mergeOutputFormat = $derived(preferences.data.video.custom.videoFormat.mergeOutputFormat);
  const postProcessing = $derived(preferences.data.video.custom.postProcessing);

  const isBest = $derived(preferences.data.video.preset === "best");
  const isThumbnailConfigurable = $derived(THUMB_EMBED_VIDEO_FMTS.includes(mergeOutputFormat));
</script>

<div
  class={[
    "flex items-start justify-between gap-4",
    (isBest || !isThumbnailConfigurable) && "opacity-50",
  ]}
>
  <div class="min-w-0 space-y-0.5">
    <div class="font-medium">Embed Thumbnail</div>
    <p class="text-muted-foreground text-xs">
      Supported containers: {THUMB_EMBED_VIDEO_FMTS.join(", ").toUpperCase()}
    </p>
  </div>
  <Switch
    class="mt-0.5"
    checked={postProcessing.embedThumbnail}
    onCheckedChange={(value) => {
      void preferences.update("video.custom.postProcessing.embedThumbnail", value);
    }}
    disabled={isBest || !isThumbnailConfigurable}
  />
</div>
<div class={["flex items-start justify-between gap-4", isBest && "opacity-50"]}>
  <div class="min-w-0 space-y-0.5">
    <div class="font-medium">Embed Chapters</div>
    <p class="text-muted-foreground text-xs">Adds the video&apos;s timestamped sections</p>
  </div>
  <Switch
    class="mt-0.5"
    checked={postProcessing.embedChapters}
    onCheckedChange={(value) => {
      void preferences.update("video.custom.postProcessing.embedChapters", value);
    }}
    disabled={isBest}
  />
</div>
<div class={["flex items-center justify-between gap-4", isBest && "opacity-50"]}>
  <div class="font-medium">Embed Metadata</div>
  <Switch
    checked={postProcessing.embedMetadata}
    onCheckedChange={(value) => {
      void preferences.update("video.custom.postProcessing.embedMetadata", value);
    }}
    disabled={isBest}
  />
</div>
