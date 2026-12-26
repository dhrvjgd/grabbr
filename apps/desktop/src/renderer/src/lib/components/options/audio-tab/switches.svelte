<script lang="ts">
  import { COMMON_LANGUAGE_OPTIONS, THUMB_EMBED_AUDIO_FMTS } from "@grabbr/shared/ytdlp";

  import { Select, SelectContent, SelectItem, SelectTrigger } from "#lib/components/ui/select";
  import { Switch } from "#lib/components/ui/switch";
  import { preferences } from "#lib/preferences.svelte";

  const AUTO_LANG = "__auto__";
  const postProcessing = $derived(preferences.data.audio.custom.postProcessing);
  const audioLang = $derived(preferences.data.audio.custom.audioLang ?? "");
  const audioLangLabel = $derived.by(() => {
    if (!audioLang) return "Auto (default)";
    const found = COMMON_LANGUAGE_OPTIONS.find((l) => l.code === audioLang);
    return found ? `${found.label} (${found.code})` : audioLang;
  });
  const isThumbnailConfigurable = $derived(
    THUMB_EMBED_AUDIO_FMTS.includes(postProcessing.audioFormat),
  );
</script>

<div class={["flex items-start justify-between gap-4", !isThumbnailConfigurable && "opacity-50"]}>
  <div class="min-w-0">
    <div class="font-medium">Embed Thumbnail</div>
    <p class="text-muted-foreground text-xs leading-tight">
      Supported formats: {THUMB_EMBED_AUDIO_FMTS.join(", ").toUpperCase()}
    </p>
  </div>
  <Switch
    aria-label="Embed Thumbnail"
    class="mt-0.5"
    checked={postProcessing.embedThumbnail}
    onCheckedChange={(value) => {
      void preferences.update("audio.custom.postProcessing.embedThumbnail", value);
    }}
    disabled={!isThumbnailConfigurable}
  />
</div>
<div class="flex items-start justify-between gap-4">
  <div class="min-w-0">
    <div class="font-medium">Embed Chapters</div>
    <p class="text-muted-foreground text-xs leading-tight">
      Adds the audio&apos;s timestamped sections
    </p>
  </div>
  <Switch
    aria-label="Embed Chapters"
    class="mt-0.5"
    checked={postProcessing.embedChapters}
    onCheckedChange={(value) => {
      void preferences.update("audio.custom.postProcessing.embedChapters", value);
    }}
  />
</div>
<div class="flex items-center justify-between gap-4">
  <div class="font-medium">Embed Metadata</div>
  <Switch
    aria-label="Embed Metadata"
    checked={postProcessing.embedMetadata}
    onCheckedChange={(value) => {
      void preferences.update("audio.custom.postProcessing.embedMetadata", value);
    }}
  />
</div>
<div class="flex items-center justify-between gap-4">
  <div class="min-w-0">
    <label for="audio-lang-default" class="font-medium">Audio Language</label>
    <p class="text-muted-foreground text-xs leading-tight">
      Prefers matching track on multi-audio videos; falls back safely.
    </p>
  </div>
  <Select
    type="single"
    value={audioLang || AUTO_LANG}
    onValueChange={(value) => {
      void preferences.update("audio.custom.audioLang", value === AUTO_LANG ? undefined : value);
    }}
  >
    <SelectTrigger id="audio-lang-default" class="min-w-[140px] shrink-0">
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
