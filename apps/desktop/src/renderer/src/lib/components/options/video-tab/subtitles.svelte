<script lang="ts">
  import {
    COMMON_LANGUAGE_OPTIONS,
    normalizeSubtitleLangs,
    SUB_EMBED_VIDEO_FMTS,
  } from "@grabbr/shared/ytdlp";
  import { ArrowDown01Icon } from "@hugeicons/core-free-icons";
  import { HugeiconsIcon } from "@hugeicons/svelte";

  import { Button } from "#lib/components/ui/button";
  import { Select, SelectContent, SelectItem, SelectTrigger } from "#lib/components/ui/select";
  import { Switch } from "#lib/components/ui/switch";
  import { ToggleGroup, ToggleGroupItem } from "#lib/components/ui/toggle-group";
  import { preferences } from "#lib/preferences.svelte";

  type SubtitleMode = "off" | "embed" | "save" | "embed_save";
  type ConvertFormat = "none" | "srt" | "vtt" | "ass" | "lrc";

  const CONVERT_FORMATS: ReadonlyArray<{ value: ConvertFormat; label: string }> = [
    { value: "none", label: "Original" },
    { value: "srt", label: "SRT" },
    { value: "vtt", label: "VTT" },
    { value: "ass", label: "ASS" },
    { value: "lrc", label: "LRC" },
  ];

  let open = $state(false);

  const video = $derived(preferences.data.video.custom);
  const subtitle = $derived(video.subtitle);
  const postProcessing = $derived(video.postProcessing);
  const canEmbedSubs = $derived(SUB_EMBED_VIDEO_FMTS.includes(video.videoFormat.mergeOutputFormat));

  const subtitleMode = $derived.by<SubtitleMode>(() => {
    const embed = Boolean(postProcessing.embedSubs && !postProcessing.noEmbedSubs && canEmbedSubs);
    const keepSubs = Boolean(subtitle?.writeSubs && !subtitle.noWriteSubs);
    if (embed && keepSubs) return "embed_save";
    if (embed) return "embed";
    if (keepSubs) return "save";
    return "off";
  });

  const savedSubLangs = $derived(subtitle?.subLangs ?? "");
  const isAllSubLangs = $derived(savedSubLangs === "all");
  const selectedSubCodes = $derived.by(() => {
    if (!savedSubLangs || isAllSubLangs) return [] as string[];
    const normalized = normalizeSubtitleLangs(savedSubLangs);
    return normalized ? normalized.split(",") : [];
  });
  const langLabelFor = (code: string): string =>
    COMMON_LANGUAGE_OPTIONS.find((l) => l.code === code)?.label ?? code;
  const extraSavedCodes = $derived(
    selectedSubCodes.filter((code) => !COMMON_LANGUAGE_OPTIONS.some((l) => l.code === code)),
  );
  const selectedSubLabel = $derived.by(() => {
    if (isAllSubLangs) return "All languages";
    if (selectedSubCodes.length === 0) return "Default (English)";
    if (selectedSubCodes.length === 1) return langLabelFor(selectedSubCodes[0]!);
    if (selectedSubCodes.length === 2) {
      return selectedSubCodes.map(langLabelFor).join(", ");
    }
    return `${selectedSubCodes.length} selected`;
  });

  const writeAutoSubs = $derived(Boolean(subtitle?.writeAutoSubs && !subtitle.noWriteAutoSubs));
  const convertSubs = $derived<ConvertFormat>(
    postProcessing.convertSubs && postProcessing.convertSubs !== "none"
      ? postProcessing.convertSubs
      : "none",
  );

  const badgeLabel = $derived.by(() => {
    if (subtitleMode === "off") return "";
    const modeLabel: Record<Exclude<SubtitleMode, "off">, string> = {
      embed: "Embed",
      save: "Save",
      embed_save: "Embed + Save",
    };
    const parts = [modeLabel[subtitleMode]];
    if (isAllSubLangs) {
      parts.push("All");
    } else if (selectedSubCodes.length === 1) {
      parts.push(langLabelFor(selectedSubCodes[0]!));
    } else if (selectedSubCodes.length > 1) {
      parts.push(`${selectedSubCodes.length} langs`);
    }
    if (writeAutoSubs) parts.push("Auto");
    if (convertSubs !== "none") parts.push(convertSubs.toUpperCase());
    return parts.join(" · ");
  });

  const setSubtitleMode = (nextMode: SubtitleMode): void => {
    if (nextMode === "off") {
      void preferences.updateMany([
        { key: "video.custom.postProcessing.embedSubs", value: false },
        { key: "video.custom.postProcessing.noEmbedSubs", value: true },
        {
          key: "video.custom.subtitle",
          value: {
            ...subtitle,
            writeSubs: false,
            noWriteSubs: true,
            writeAutoSubs: false,
            noWriteAutoSubs: true,
          },
        },
      ]);
      return;
    }
    const embed = nextMode === "embed" || nextMode === "embed_save";
    const keepSubs = nextMode === "save" || nextMode === "embed_save";
    void preferences.updateMany([
      { key: "video.custom.postProcessing.embedSubs", value: embed },
      { key: "video.custom.postProcessing.noEmbedSubs", value: !embed },
      {
        key: "video.custom.subtitle",
        value: {
          ...subtitle,
          writeSubs: keepSubs,
          noWriteSubs: !keepSubs,
        },
      },
    ]);
  };

  const setSubLangs = (raw: string): void => {
    const trimmed = raw.trim();
    const normalized = trimmed ? normalizeSubtitleLangs(trimmed) : undefined;
    void preferences.update("video.custom.subtitle", {
      ...subtitle,
      subLangs: normalized,
    });
  };

  const setAutoSubs = (enabled: boolean): void => {
    void preferences.update("video.custom.subtitle", {
      ...subtitle,
      writeAutoSubs: enabled,
      noWriteAutoSubs: !enabled,
    });
  };

  const setConvertSubs = (format: ConvertFormat): void => {
    void preferences.update(
      "video.custom.postProcessing.convertSubs",
      format === "none" ? undefined : format,
    );
  };
</script>

<div>
  <button
    type="button"
    class="flex w-full cursor-pointer items-center justify-between gap-2 text-left"
    aria-expanded={open}
    aria-controls="subtitles-panel"
    onclick={() => {
      open = !open;
    }}
  >
    <div class="min-w-0">
      <div class="flex items-center gap-1.5">
        <span class="font-medium">Subtitles</span>
        {#if badgeLabel}
          <span
            class="border-border text-muted-foreground rounded border px-1.5 py-0.5 text-[10px] leading-none"
          >
            {badgeLabel}
          </span>
        {/if}
      </div>
      <p class="text-muted-foreground text-xs leading-tight">
        Embed captions or save subtitle files, pick languages, and include auto-captions.
      </p>
    </div>
    <HugeiconsIcon
      icon={ArrowDown01Icon}
      size={15}
      class="text-muted-foreground shrink-0 transition-transform duration-150 {open
        ? 'rotate-180'
        : ''}"
    />
  </button>

  {#if open}
    <div id="subtitles-panel" class="space-y-3 pt-3">
      <div class="space-y-1.5">
        <div class="text-sm font-medium">Mode</div>
        <ToggleGroup
          type="single"
          size="sm"
          spacing={1}
          value={subtitleMode}
          onValueChange={(value) => {
            if (!value) return;
            setSubtitleMode(value as SubtitleMode);
          }}
        >
          <ToggleGroupItem value="off">Off</ToggleGroupItem>
          <ToggleGroupItem value="embed" disabled={!canEmbedSubs}>Embed</ToggleGroupItem>
          <ToggleGroupItem value="save">Save</ToggleGroupItem>
          <ToggleGroupItem value="embed_save" disabled={!canEmbedSubs}>
            Embed + Save
          </ToggleGroupItem>
        </ToggleGroup>
        {#if !canEmbedSubs}
          <p class="text-muted-foreground text-xs leading-tight">
            Embedding supports {SUB_EMBED_VIDEO_FMTS.join(", ").toUpperCase()}. Save works with any
            container.
          </p>
        {/if}
      </div>

      {#if subtitleMode !== "off"}
        <div class="flex items-center justify-between gap-4">
          <div class="min-w-0">
            <div class="text-sm font-medium">Languages</div>
            <p class="text-muted-foreground text-xs leading-tight">
              Pick one or more languages, or {subtitleMode === "embed"
                ? "embed"
                : subtitleMode === "save"
                  ? "save"
                  : "include"} all available.
            </p>
          </div>
          <div class="flex shrink-0 items-center gap-1.5">
            {#if !isAllSubLangs}
              <Select
                type="multiple"
                value={selectedSubCodes}
                onValueChange={(values) => {
                  setSubLangs(values.join(","));
                }}
              >
                <SelectTrigger aria-label="Subtitle languages" class="min-w-[150px]">
                  <span data-slot="select-value">{selectedSubLabel}</span>
                </SelectTrigger>
                <SelectContent class="max-h-60">
                  {#each COMMON_LANGUAGE_OPTIONS as lang (lang.code)}
                    <SelectItem value={lang.code} label={lang.label} />
                  {/each}
                  {#each extraSavedCodes as code (code)}
                    <SelectItem value={code} label={code} />
                  {/each}
                </SelectContent>
              </Select>
            {/if}
            <Button
              variant={isAllSubLangs ? "default" : "outline"}
              size="sm"
              onclick={() => {
                setSubLangs(isAllSubLangs ? "" : "all");
              }}
            >
              {isAllSubLangs ? "All ✓" : "All"}
            </Button>
          </div>
        </div>

        <div class="flex items-start justify-between gap-4">
          <div class="min-w-0">
            <div class="text-sm font-medium">Auto-generated captions</div>
            <p class="text-muted-foreground text-xs leading-tight">
              Include automatic captions when manual subtitles aren&apos;t available.
            </p>
          </div>
          <Switch
            aria-label="Auto-generated captions"
            class="mt-0.5"
            checked={writeAutoSubs}
            onCheckedChange={setAutoSubs}
          />
        </div>

        <div class="space-y-1.5">
          <div class="text-sm font-medium">Convert format</div>
          <ToggleGroup
            type="single"
            size="sm"
            spacing={1}
            class="max-w-full flex-wrap"
            value={convertSubs}
            onValueChange={(value) => {
              if (!value) return;
              setConvertSubs(value as ConvertFormat);
            }}
          >
            {#each CONVERT_FORMATS as fmt (fmt.value)}
              <ToggleGroupItem value={fmt.value}>{fmt.label}</ToggleGroupItem>
            {/each}
          </ToggleGroup>
        </div>
      {/if}
    </div>
  {/if}
</div>
