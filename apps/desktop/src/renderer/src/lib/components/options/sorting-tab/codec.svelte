<script lang="ts">
  import { FormatSortAudioCodecEnum, VideoCodecEnum } from "@grabbr/shared/ytdlp";

  import { ToggleGroup, ToggleGroupItem } from "#lib/components/ui/toggle-group";
  import { preferences } from "#lib/preferences.svelte";

  const AUTO = "auto";

  const VIDEO_CODECS = [
    { value: AUTO, name: "Auto" },
    { value: VideoCodecEnum.AV01, name: "AV1" },
    { value: VideoCodecEnum.VP9_2, name: "VP9.2" },
    { value: VideoCodecEnum.VP9, name: "VP9" },
    { value: VideoCodecEnum.H265, name: "H265" },
    { value: VideoCodecEnum.H264, name: "H264" },
  ] as const;

  const AUDIO_CODECS = [
    { value: AUTO, name: "Auto" },
    { value: FormatSortAudioCodecEnum.OPUS, name: "Opus" },
    { value: FormatSortAudioCodecEnum.AAC, name: "AAC" },
    { value: FormatSortAudioCodecEnum.FLAC, name: "FLAC" },
    { value: FormatSortAudioCodecEnum.MP3, name: "MP3" },
  ] as const;

  const formatSort = $derived(preferences.data.video.custom.videoFormat.formatSort);
  const vcodecEnabled = $derived(formatSort.vcodecEnabled ?? formatSort.enabled);
  const videoCodecValue = $derived(vcodecEnabled ? formatSort.vcodec : AUTO);
  const audioCodecValue = $derived(formatSort.acodec ?? AUTO);

  const handleVideoCodecChange = async (value: string): Promise<void> => {
    if (!value) return;
    if (value === AUTO) {
      await preferences.update("video.custom.videoFormat.formatSort.vcodecEnabled", false);
      return;
    }
    await preferences.updateMany([
      ...(formatSort.vcodecEnabled !== true
        ? [{ key: "video.custom.videoFormat.formatSort.vcodecEnabled" as const, value: true }]
        : []),
      { key: "video.custom.videoFormat.formatSort.vcodec", value: value as VideoCodecEnum },
    ]);
  };

  const handleAudioCodecChange = async (value: string): Promise<void> => {
    if (!value) return;
    await preferences.update(
      "video.custom.videoFormat.formatSort.acodec",
      value === AUTO ? null : (value as FormatSortAudioCodecEnum),
    );
  };
</script>

<div class="space-y-3">
  <div class="space-y-1.5">
    <div class="text-sm font-medium">Video Codec</div>
    <ToggleGroup
      type="single"
      size="sm"
      spacing={1}
      class="max-w-full flex-wrap"
      value={videoCodecValue}
      onValueChange={(value) => {
        void handleVideoCodecChange(value);
      }}
    >
      {#each VIDEO_CODECS as codec (codec.value)}
        <ToggleGroupItem value={codec.value}>
          {codec.name}
        </ToggleGroupItem>
      {/each}
    </ToggleGroup>
  </div>

  <div class="space-y-1.5">
    <div class="text-sm font-medium">Audio Codec</div>
    <ToggleGroup
      type="single"
      size="sm"
      spacing={1}
      class="max-w-full flex-wrap"
      value={audioCodecValue}
      onValueChange={(value) => {
        void handleAudioCodecChange(value);
      }}
    >
      {#each AUDIO_CODECS as codec (codec.value)}
        <ToggleGroupItem value={codec.value}>
          {codec.name}
        </ToggleGroupItem>
      {/each}
    </ToggleGroup>
  </div>
</div>
