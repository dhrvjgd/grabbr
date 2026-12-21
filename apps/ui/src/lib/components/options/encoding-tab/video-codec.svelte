<script lang="ts">
  import {
    FFmpegEncoderEnum,
    FFmpegVCodecAMFEnum,
    FFmpegVCodecCPUEnum,
    FFmpegVCodecNVIDIAEnum,
    FFmpegVCodecQSVEnum,
  } from "@grabbr/shared/ffmpeg";

  import { ToggleGroup, ToggleGroupItem } from "#lib/components/ui/toggle-group";
  import { preferences } from "#lib/preferences.svelte";

  const CODECS = {
    [FFmpegEncoderEnum.CPU]: [
      { label: "H264", value: FFmpegVCodecCPUEnum.LIBX264 },
      { label: "H265", value: FFmpegVCodecCPUEnum.LIBX265 },
    ],
    [FFmpegEncoderEnum.NVIDIA]: [
      { label: "H264", value: FFmpegVCodecNVIDIAEnum.H264_NVENC },
      { label: "H265", value: FFmpegVCodecNVIDIAEnum.HEVC_NVENC },
    ],
    [FFmpegEncoderEnum.AMD]: [
      { label: "H264", value: FFmpegVCodecAMFEnum.H264_AMF },
      { label: "H265", value: FFmpegVCodecAMFEnum.HEVC_AMF },
    ],
    [FFmpegEncoderEnum.INTEL]: [
      { label: "H264", value: FFmpegVCodecQSVEnum.H264_QSV },
      { label: "H265", value: FFmpegVCodecQSVEnum.HEVC_QSV },
    ],
  } as const;

  const isVideoCustom = $derived(preferences.data.video.preset === "custom");
  const ppArgs = $derived(preferences.data.video.custom.postProcessing.postProcessorArgs);
  const enabled = $derived(isVideoCustom && ppArgs.enabled);
  const activeEncoder = $derived(ppArgs.encoder);
  const vCodec = $derived(ppArgs[activeEncoder].videoCodec);
  const options = $derived(CODECS[activeEncoder]);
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
      <ToggleGroupItem {value}>{label}</ToggleGroupItem>
    {/each}
  </ToggleGroup>
</div>
