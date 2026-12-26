<script lang="ts">
  import { COMMON_LANGUAGE_OPTIONS, FormatSortHdrEnum } from "@grabbr/shared/ytdlp";

  import { Select, SelectContent, SelectItem, SelectTrigger } from "#lib/components/ui/select";
  import { Switch } from "#lib/components/ui/switch";
  import { ToggleGroup, ToggleGroupItem } from "#lib/components/ui/toggle-group";
  import { preferences } from "#lib/preferences.svelte";

  const AUTO = "auto";
  const AUTO_LANG = "__auto__";

  const HDR_MODES = [
    { value: AUTO, name: "Auto" },
    { value: FormatSortHdrEnum.SDR, name: "SDR" },
    { value: FormatSortHdrEnum.HDR10, name: "HDR10" },
    { value: FormatSortHdrEnum.HDR10_PLUS, name: "HDR10+" },
    { value: FormatSortHdrEnum.DV, name: "Dolby Vision" },
  ] as const;

  const FPS_OPTIONS = [
    { value: AUTO, name: "Auto" },
    { value: "60", name: "60" },
    { value: "30", name: "30" },
    { value: "24", name: "24" },
  ] as const;

  const formatSort = $derived(preferences.data.video.custom.videoFormat.formatSort);
  const audioLang = $derived(preferences.data.video.custom.videoFormat.audioLang ?? "");
  const audioLangLabel = $derived.by(() => {
    if (!audioLang) return "Auto (default)";
    const found = COMMON_LANGUAGE_OPTIONS.find((l) => l.code === audioLang);
    return found ? `${found.label} (${found.code})` : audioLang;
  });

  const hdrValue = $derived(formatSort.hdr ?? AUTO);
  const fpsValue = $derived(formatSort.fps != null ? String(formatSort.fps) : AUTO);
</script>

<div class="space-y-3">
  <div class="flex items-center justify-between gap-4">
    <div class="min-w-0">
      <label for="video-audio-lang" class="text-sm font-medium">Audio Language</label>
      <p class="text-muted-foreground text-xs leading-tight">
        Prefers matching audio track when available; falls back safely if missing.
      </p>
    </div>
    <Select
      type="single"
      value={audioLang || AUTO_LANG}
      onValueChange={(value) => {
        void preferences.update(
          "video.custom.videoFormat.audioLang",
          value === AUTO_LANG ? undefined : value,
        );
      }}
    >
      <SelectTrigger id="video-audio-lang" class="min-w-[140px] shrink-0">
        <span data-slot="select-value">{audioLangLabel}</span>
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={AUTO_LANG} label="Auto (default)" />
        {#each COMMON_LANGUAGE_OPTIONS as lang (lang.code)}
          <SelectItem value={lang.code} label="{lang.label} ({lang.code})" />
        {/each}
        {#if audioLang && !COMMON_LANGUAGE_OPTIONS.some((l) => l.code === audioLang)}
          <SelectItem value={audioLang} label={audioLang} />
        {/if}
      </SelectContent>
    </Select>
  </div>
  <div class="space-y-1.5">
    <div class="text-sm font-medium">Dynamic Range</div>
    <ToggleGroup
      type="single"
      size="sm"
      spacing={1}
      class="max-w-full flex-wrap"
      value={hdrValue}
      onValueChange={(value) => {
        if (!value) return;
        void preferences.update(
          "video.custom.videoFormat.formatSort.hdr",
          value === AUTO ? null : (value as FormatSortHdrEnum),
        );
      }}
    >
      {#each HDR_MODES as mode (mode.value)}
        <ToggleGroupItem value={mode.value}>
          {mode.name}
        </ToggleGroupItem>
      {/each}
    </ToggleGroup>
  </div>

  <div class="space-y-1.5">
    <div class="text-sm font-medium">Max FPS</div>
    <ToggleGroup
      type="single"
      size="sm"
      spacing={1}
      class="max-w-full flex-wrap"
      value={fpsValue}
      onValueChange={(value) => {
        if (!value) return;
        void preferences.update(
          "video.custom.videoFormat.formatSort.fps",
          value === AUTO ? null : Number(value),
        );
      }}
    >
      {#each FPS_OPTIONS as fps (fps.value)}
        <ToggleGroupItem value={fps.value}>
          {fps.name}
        </ToggleGroupItem>
      {/each}
    </ToggleGroup>
  </div>

  <div class="flex items-center justify-between gap-4">
    <div class="min-w-0">
      <div class="text-sm font-medium">Prefer Smaller Stream</div>
      <p class="text-muted-foreground text-xs leading-tight">
        Picks the smaller version of the selected quality, e.g. 85 MB version instead of 120 MB
        version of 1080p.
      </p>
    </div>
    <Switch
      aria-label="Prefer Smaller Stream"
      checked={formatSort.preferSmallest ?? false}
      onCheckedChange={(value) => {
        void preferences.update("video.custom.videoFormat.formatSort.preferSmallest", value);
      }}
    />
  </div>
</div>
