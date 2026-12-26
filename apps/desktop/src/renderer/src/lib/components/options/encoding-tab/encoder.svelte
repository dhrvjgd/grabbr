<script lang="ts">
  import { FFmpegEncoderEnum } from "@grabbr/shared/ffmpeg";

  import { ToggleGroup, ToggleGroupItem } from "#lib/components/ui/toggle-group";
  import { Tooltip, TooltipContent, TooltipTrigger } from "#lib/components/ui/tooltip";
  import { preferences } from "#lib/preferences.svelte";

  const ALL_ENCODERS = [
    FFmpegEncoderEnum.CPU,
    FFmpegEncoderEnum.NVIDIA,
    FFmpegEncoderEnum.AMD,
    FFmpegEncoderEnum.INTEL,
    FFmpegEncoderEnum.VIDEOTOOLBOX,
    FFmpegEncoderEnum.VAAPI,
  ] as const;

  const enabled = $derived(preferences.data.video.custom.postProcessing.postProcessorArgs.enabled);
  const currentEncoder = $derived(
    preferences.data.video.custom.postProcessing.postProcessorArgs.encoder,
  );
  const supportedEncoders = $derived(preferences.data.supportedEncoders);
  const detectionError = $derived(preferences.data.encoderDetectionError);
  const selectedUnsupported = $derived(
    currentEncoder !== FFmpegEncoderEnum.CPU && !supportedEncoders.includes(currentEncoder),
  );

  const labelForEncoder = (enc: FFmpegEncoderEnum): string => {
    switch (enc) {
      case FFmpegEncoderEnum.NVIDIA:
        return "NVIDIA";
      case FFmpegEncoderEnum.AMD:
        return "AMD";
      case FFmpegEncoderEnum.INTEL:
        return "Intel";
      case FFmpegEncoderEnum.VIDEOTOOLBOX:
        return "Apple";
      case FFmpegEncoderEnum.VAAPI:
        return "VAAPI";
      case FFmpegEncoderEnum.CPU:
        return "CPU";
    }
  };

  const isSupported = (enc: FFmpegEncoderEnum): boolean =>
    enc === FFmpegEncoderEnum.CPU || supportedEncoders.includes(enc);

  const tooltipForUnsupported = (enc: FFmpegEncoderEnum): string =>
    detectionError || `Unavailable: ${labelForEncoder(enc)} encoder not detected on this system`;
</script>

<div class="space-y-1.5">
  <div class={[!enabled && "opacity-50"]}>
    <div class="text-sm font-medium">Encoder</div>
    <p class="text-muted-foreground text-xs leading-tight">
      Hardware encoders are much faster; CPU gives the best compression.
    </p>
  </div>
  <ToggleGroup
    type="single"
    size="sm"
    spacing={1}
    class="max-w-full flex-wrap"
    disabled={!enabled}
    value={currentEncoder}
    onValueChange={(value) => {
      if (!value) return;
      void preferences.update(
        "video.custom.postProcessing.postProcessorArgs.encoder",
        value as FFmpegEncoderEnum,
      );
    }}
  >
    {#each ALL_ENCODERS as enc (enc)}
      {const supported = $derived(isSupported(enc))}
      {const itemDisabled = $derived(!enabled || !supported)}
      {#if supported}
        <ToggleGroupItem value={enc} disabled={itemDisabled}>
          {labelForEncoder(enc)}
        </ToggleGroupItem>
      {:else}
        <Tooltip>
          <TooltipTrigger>
            {#snippet child({ props })}
              {const { tabindex: _tabindex, ...triggerProps } = $derived(props)}
              <span {...triggerProps} class="inline-flex cursor-not-allowed">
                <ToggleGroupItem value={enc} disabled={itemDisabled}>
                  {labelForEncoder(enc)}
                </ToggleGroupItem>
              </span>
            {/snippet}
          </TooltipTrigger>
          <TooltipContent>{tooltipForUnsupported(enc)}</TooltipContent>
        </Tooltip>
      {/if}
    {/each}
  </ToggleGroup>
  {#if selectedUnsupported}
    <p class="text-xs text-amber-600 dark:text-amber-400">
      {labelForEncoder(currentEncoder)} is not currently detected; switch to CPU or verify your FFmpeg
      build.
    </p>
  {/if}
</div>
