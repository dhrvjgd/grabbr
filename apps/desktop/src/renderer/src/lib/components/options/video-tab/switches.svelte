<script lang="ts">
  import { THUMB_EMBED_VIDEO_FMTS } from "@grabbr/shared/ytdlp";

  import { Switch } from "#lib/components/ui/switch";
  import { preferences } from "#lib/preferences.svelte";

  const mergeOutputFormat = $derived(preferences.data.video.custom.videoFormat.mergeOutputFormat);
  const postProcessing = $derived(preferences.data.video.custom.postProcessing);
  const liveFromStart = $derived(
    Boolean(
      preferences.data.base.general.liveFromStart && !preferences.data.base.general.noLiveFromStart,
    ),
  );

  const isThumbnailConfigurable = $derived(THUMB_EMBED_VIDEO_FMTS.includes(mergeOutputFormat));
</script>

<div class={["flex items-start justify-between gap-4", !isThumbnailConfigurable && "opacity-50"]}>
  <div class="min-w-0">
    <div class="font-medium">Embed Thumbnail</div>
    <p class="text-muted-foreground text-xs leading-tight">
      Supported containers: {THUMB_EMBED_VIDEO_FMTS.join(", ").toUpperCase()}
    </p>
  </div>
  <Switch
    aria-label="Embed Thumbnail"
    class="mt-0.5"
    checked={postProcessing.embedThumbnail}
    onCheckedChange={(value) => {
      void preferences.update("video.custom.postProcessing.embedThumbnail", value);
    }}
    disabled={!isThumbnailConfigurable}
  />
</div>
<div class="flex items-start justify-between gap-4">
  <div class="min-w-0">
    <div class="font-medium">Embed Chapters</div>
    <p class="text-muted-foreground text-xs leading-tight">
      Adds the video&apos;s timestamped sections
    </p>
  </div>
  <Switch
    aria-label="Embed Chapters"
    class="mt-0.5"
    checked={postProcessing.embedChapters}
    onCheckedChange={(value) => {
      void preferences.update("video.custom.postProcessing.embedChapters", value);
    }}
  />
</div>
<div class="flex items-center justify-between gap-4">
  <div class="font-medium">Embed Metadata</div>
  <Switch
    aria-label="Embed Metadata"
    checked={postProcessing.embedMetadata}
    onCheckedChange={(value) => {
      void preferences.update("video.custom.postProcessing.embedMetadata", value);
    }}
  />
</div>
<div class="flex items-start justify-between gap-4">
  <div class="min-w-0">
    <div class="font-medium">Livestreams from start</div>
    <p class="text-muted-foreground text-xs leading-tight">
      Downloads live streams from the start, if the source allows rewinding.
    </p>
  </div>
  <Switch
    aria-label="Livestreams from start"
    class="mt-0.5"
    checked={liveFromStart}
    onCheckedChange={(value) => {
      void preferences.updateMany([
        { key: "base.general.liveFromStart", value },
        { key: "base.general.noLiveFromStart", value: !value },
      ]);
    }}
  />
</div>
