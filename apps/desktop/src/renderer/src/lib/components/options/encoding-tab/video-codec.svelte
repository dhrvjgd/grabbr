<script lang="ts">
  import {
    DEFAULT_VAAPI_CONFIG,
    DEFAULT_VIDEOTOOLBOX_CONFIG,
    FFmpegEncoderEnum,
    FFmpegVCodecAMFEnum,
    FFmpegVCodecCPUEnum,
    FFmpegVCodecNVIDIAEnum,
    FFmpegVCodecQSVEnum,
    FFmpegVCodecVAAPIEnum,
    FFmpegVCodecVideoToolboxEnum,
    getContainerCompatibility,
    videoCodecFamily,
  } from "@grabbr/shared/ffmpeg";

  import { ToggleGroup, ToggleGroupItem } from "#lib/components/ui/toggle-group";
  import { preferences } from "#lib/preferences.svelte";

  const CODECS = {
    [FFmpegEncoderEnum.CPU]: [
      { label: "H264", value: FFmpegVCodecCPUEnum.LIBX264 },
      { label: "H265", value: FFmpegVCodecCPUEnum.LIBX265 },
      { label: "AV1", value: FFmpegVCodecCPUEnum.LIBSVTAV1 },
    ],
    [FFmpegEncoderEnum.NVIDIA]: [
      { label: "H264", value: FFmpegVCodecNVIDIAEnum.H264_NVENC },
      { label: "H265", value: FFmpegVCodecNVIDIAEnum.HEVC_NVENC },
      { label: "AV1", value: FFmpegVCodecNVIDIAEnum.AV1_NVENC },
    ],
    [FFmpegEncoderEnum.AMD]: [
      { label: "H264", value: FFmpegVCodecAMFEnum.H264_AMF },
      { label: "H265", value: FFmpegVCodecAMFEnum.HEVC_AMF },
      { label: "AV1", value: FFmpegVCodecAMFEnum.AV1_AMF },
    ],
    [FFmpegEncoderEnum.INTEL]: [
      { label: "H264", value: FFmpegVCodecQSVEnum.H264_QSV },
      { label: "H265", value: FFmpegVCodecQSVEnum.HEVC_QSV },
      { label: "AV1", value: FFmpegVCodecQSVEnum.AV1_QSV },
    ],
    [FFmpegEncoderEnum.VIDEOTOOLBOX]: [
      { label: "H264", value: FFmpegVCodecVideoToolboxEnum.H264_VIDEOTOOLBOX },
      { label: "H265", value: FFmpegVCodecVideoToolboxEnum.HEVC_VIDEOTOOLBOX },
    ],
    [FFmpegEncoderEnum.VAAPI]: [
      { label: "H264", value: FFmpegVCodecVAAPIEnum.H264_VAAPI },
      { label: "H265", value: FFmpegVCodecVAAPIEnum.HEVC_VAAPI },
      { label: "AV1", value: FFmpegVCodecVAAPIEnum.AV1_VAAPI },
    ],
  } as const;

  const container = $derived(preferences.data.video.custom.videoFormat.mergeOutputFormat);
  const compat = $derived(getContainerCompatibility(container));
  const ppArgs = $derived(preferences.data.video.custom.postProcessing.postProcessorArgs);
  const enabled = $derived(ppArgs.enabled);
  const activeEncoder = $derived(ppArgs.encoder);
  const vCodec = $derived.by(() => {
    switch (activeEncoder) {
      case FFmpegEncoderEnum.VIDEOTOOLBOX:
        return (ppArgs.videotoolbox ?? DEFAULT_VIDEOTOOLBOX_CONFIG).videoCodec;
      case FFmpegEncoderEnum.VAAPI:
        return (ppArgs.vaapi ?? DEFAULT_VAAPI_CONFIG).videoCodec;
      default:
        return ppArgs[activeEncoder].videoCodec;
    }
  });
  const options = $derived(CODECS[activeEncoder]);
  const incompatible = $derived(!compat.videoFamilies.includes(videoCodecFamily(vCodec)));
</script>

<div class="space-y-1.5">
  <div class={["text-sm font-medium", !enabled && "opacity-50"]}>Video Codec</div>
  <ToggleGroup
    type="single"
    size="sm"
    spacing={1}
    class="max-w-full flex-wrap"
    disabled={!enabled}
    value={vCodec}
    onValueChange={(value) => {
      if (!value) return;
      void preferences.update(
        `video.custom.postProcessing.postProcessorArgs.${activeEncoder}.videoCodec`,
        value as never,
      );
    }}
  >
    {#each options as { label, value } (value)}
      {const allowed = $derived(compat.videoFamilies.includes(videoCodecFamily(value)))}
      <ToggleGroupItem {value} disabled={!enabled || !allowed}>{label}</ToggleGroupItem>
    {/each}
  </ToggleGroup>
  {#if enabled && incompatible}
    <p class="text-destructive text-xs">
      {vCodec} is incompatible with {container.toUpperCase()}. Pick a supported codec or switch to
      MKV.
    </p>
  {/if}
</div>
