<script lang="ts">
  import type {
    ConvertSubsFormat,
    DownloadOverrides,
    MediaProbeResult,
    SponsorBlockOverrideMode,
    SubtitleMode,
  } from "@grabbr/contracts/rpc";
  import { MediaTypeEnum } from "@grabbr/shared/preferences";
  import {
    AudioFormatEnum,
    AudioQualityEnum,
    buildDownloadSectionArg,
    COMMON_LANGUAGE_OPTIONS,
    DEFAULT_FILENAME_SEPARATOR,
    DEFAULT_FILENAME_TOKENS,
    type FilenameSeparator,
    type FilenameTokenId,
    isValidPlaylistItemsRange,
    normalizeSubtitleLangs,
    normalizeVideoFormatSelector,
    QLTY_CHNG_AUDIO_FMTS,
    SUB_EMBED_VIDEO_FMTS,
    VideoMergeOutputFormatEnum,
  } from "@grabbr/shared/ytdlp";
  import { ArrowDown01Icon, FlimSlateIcon, MusicNote04Icon } from "@hugeicons/core-free-icons";
  import { HugeiconsIcon } from "@hugeicons/svelte";
  import { SvelteSet } from "svelte/reactivity";

  import FilenameBuilder from "#lib/components/filename-builder.svelte";
  import { AUDIO_FORMATS, AUDIO_QUALITIES } from "#lib/components/options/audio-tab/constants";
  import { Button } from "#lib/components/ui/button";
  import { Checkbox } from "#lib/components/ui/checkbox";
  import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
  } from "#lib/components/ui/dialog";
  import { Input } from "#lib/components/ui/input";
  import { ScrollArea } from "#lib/components/ui/scroll-area";
  import { Select, SelectContent, SelectItem, SelectTrigger } from "#lib/components/ui/select";
  import { Spinner } from "#lib/components/ui/spinner";
  import { Switch } from "#lib/components/ui/switch";
  import { ToggleGroup, ToggleGroupItem } from "#lib/components/ui/toggle-group";
  import { formatDuration } from "#lib/format";
  import { preferences } from "#lib/preferences.svelte";
  import { rpc } from "#lib/rpc";

  let {
    probe,
    submitting = false,
    onClose,
    onConfirm,
  }: {
    probe: MediaProbeResult;
    submitting?: boolean;
    onClose: () => void;
    onConfirm: (payload: { overrides?: DownloadOverrides; playlistItems?: string }) => void;
  } = $props();

  const STANDARD_HEIGHTS = [4320, 2160, 1440, 1080, 720, 480, 360, 240, 144];

  const CONTAINERS = [
    { value: VideoMergeOutputFormatEnum.MP4, name: "MP4" },
    { value: VideoMergeOutputFormatEnum.MKV, name: "MKV" },
    { value: VideoMergeOutputFormatEnum.WEBM, name: "WEBM" },
  ] as const;

  const CONVERT_SUB_OPTIONS: ReadonlyArray<{ value: "none" | ConvertSubsFormat; label: string }> = [
    { value: "none", label: "Original" },
    { value: "srt", label: "SRT" },
    { value: "vtt", label: "VTT" },
    { value: "ass", label: "ASS" },
    { value: "lrc", label: "LRC" },
  ];

  // Snapshot defaults once on open so editing never touches saved preferences.
  const getDefaultSubtitleMode = (): SubtitleMode => {
    const pp = preferences.data.video.custom.postProcessing;
    const sub = preferences.data.video.custom.subtitle;
    const embed = Boolean(pp.embedSubs && !pp.noEmbedSubs);
    const keepSubs = Boolean(sub?.writeSubs && !sub.noWriteSubs);
    if (embed && keepSubs) return "embed_save";
    if (embed) return "embed";
    if (keepSubs) return "save";
    return "off";
  };

  const defaultMode = preferences.data.type;
  const defaultVideoFormat = normalizeVideoFormatSelector(
    preferences.data.video.custom.videoFormat.format,
  );
  const qualityOptions = $derived.by(() => {
    const heights = probe.availableHeights;
    const options = (heights?.length ? heights : STANDARD_HEIGHTS).map((height) => ({
      height,
      value: `bv[height<=${height}]+ba/b[height<=${height}]/best`,
      name: `${height}p`,
    }));
    if (!heights?.length) {
      options.unshift({ height: Infinity, value: "bv+ba/best", name: "Highest" });
    }
    return options;
  });
  const initialVideoFormat = $derived.by(() => {
    const limit = Number(/height<=(\d+)/.exec(defaultVideoFormat)?.[1] ?? Infinity);
    return (qualityOptions.find((option) => option.height <= limit) ?? qualityOptions.at(-1)!)
      .value;
  });
  const defaultContainer = preferences.data.video.custom.videoFormat.mergeOutputFormat;
  const defaultAudioFormat = preferences.data.audio.custom.postProcessing.audioFormat;
  const defaultAudioQuality = preferences.data.audio.custom.postProcessing.audioQuality;
  const defaultVideoAudioLang = preferences.data.video.custom.videoFormat.audioLang ?? "";
  const defaultAudioAudioLang = preferences.data.audio.custom.audioLang ?? "";
  const defaultAudioLang =
    defaultMode === MediaTypeEnum.AUDIO ? defaultAudioAudioLang : defaultVideoAudioLang;
  const defaultSubtitleMode = getDefaultSubtitleMode();
  const defaultWriteAutoSubs = Boolean(
    preferences.data.video.custom.subtitle?.writeAutoSubs &&
    !preferences.data.video.custom.subtitle?.noWriteAutoSubs,
  );
  const defaultSubLangs = preferences.data.video.custom.subtitle?.subLangs ?? "";
  const defaultConvertSubs: "none" | ConvertSubsFormat =
    preferences.data.video.custom.postProcessing.convertSubs &&
    preferences.data.video.custom.postProcessing.convertSubs !== "none"
      ? preferences.data.video.custom.postProcessing.convertSubs
      : "none";
  const defaultLiveFromStart = Boolean(
    preferences.data.base.general.liveFromStart && !preferences.data.base.general.noLiveFromStart,
  );
  const defaultPlaylistFolder = preferences.data.base.filesystem.playlistFolder !== false;
  const defaultPlaylistReverse = Boolean(preferences.data.base.videoSelection.playlistReverse);
  const defaultFilenameTokens: FilenameTokenId[] = [
    ...(preferences.data.base.filesystem.filenameTokens ?? DEFAULT_FILENAME_TOKENS),
  ];
  const defaultFilenameSeparator: FilenameSeparator =
    preferences.data.base.filesystem.filenameSeparator ?? DEFAULT_FILENAME_SEPARATOR;
  const modeDefaults = (type: MediaTypeEnum) => {
    const pp = preferences.data[type].custom.postProcessing;
    return {
      embedChapters: Boolean(pp.embedChapters && !pp.noEmbedChapters),
      splitChapters: Boolean(pp.splitChapters && !pp.noSplitChapters),
      removeChapters: pp.removeChapters ?? "",
      forceKeyframesAtCuts: Boolean(pp.forceKeyframesAtCuts && !pp.noForceKeyframesAtCuts),
    };
  };
  const defaults = {
    video: modeDefaults(MediaTypeEnum.VIDEO),
    audio: modeDefaults(MediaTypeEnum.AUDIO),
  };
  const drafts = $state({ video: { ...defaults.video }, audio: { ...defaults.audio } });

  const AUTO_LANG = "__auto__";

  let mode = $state<MediaTypeEnum>(defaultMode);
  const draft = $derived(drafts[mode]);
  const currentDefaults = $derived(defaults[mode]);
  let videoFormatOverride = $state<string | null>(null);
  const videoFormat = $derived(videoFormatOverride ?? initialVideoFormat);
  let mergeOutputFormat = $state<VideoMergeOutputFormatEnum>(defaultContainer);
  let audioFormat = $state<AudioFormatEnum>(defaultAudioFormat);
  let audioQuality = $state<AudioQualityEnum>(defaultAudioQuality);
  let audioLang = $state(defaultAudioLang);
  let subtitleMode = $state<SubtitleMode>(defaultSubtitleMode);
  let writeAutoSubs = $state(defaultWriteAutoSubs);
  let subLangsInput = $state(defaultSubLangs);
  let convertSubs = $state<"none" | ConvertSubsFormat>(defaultConvertSubs);
  let clipStart = $state("");
  let clipEnd = $state("");
  let liveFromStart = $state(defaultLiveFromStart);
  let playlistFolder = $state(defaultPlaylistFolder);
  let playlistReverse = $state(defaultPlaylistReverse);
  let playlistRangeInput = $state("");
  let filenameTokens = $state<FilenameTokenId[]>([...defaultFilenameTokens]);
  let filenameSeparator = $state<FilenameSeparator>(defaultFilenameSeparator);
  let sponsorblockMode = $state<SponsorBlockOverrideMode>("default");
  let selectedVideoStreamId = $state("");
  let selectedAudioStreamIds = $state<string[]>([]);
  let namingOpen = $state(false);
  let chaptersOpen = $state(false);
  let exactStreamsOpen = $state(false);
  let lastPage = $state.raw<MediaProbeResult | null>(null);
  const loadedEntries = $derived((lastPage ?? probe).entries ?? []);
  const nextPlaylistStart = $derived((lastPage ?? probe).nextPlaylistStart);
  const entryCount = $derived(lastPage?.entryCount ?? probe.entryCount);
  let loadingMoreEntries = $state(false);
  let loadMoreError = $state("");
  // A null selection means the whole playlist, including unseen pages. Once the
  // user picks individual rows, loading a page must not silently add more picks.
  let selectedIndices = $state<SvelteSet<number> | null>(null);
  const selectionCount = $derived(selectedIndices?.size ?? loadedEntries.length);
  const toggleEntry = (index: number, checked: boolean) => {
    selectedIndices ??= new SvelteSet(loadedEntries.map((entry) => entry.index));
    if (checked) selectedIndices.add(index);
    else selectedIndices.delete(index);
  };
  const videoStreamOptions = $derived(
    (probe.formats ?? []).filter((f) => f.kind === "video" || f.kind === "muxed"),
  );
  const audioStreamOptions = $derived((probe.formats ?? []).filter((f) => f.kind === "audio"));
  const exactVideo = $derived.by(() => {
    if (selectedVideoStreamId) {
      return videoStreamOptions.find((stream) => stream.formatId === selectedVideoStreamId);
    }
    if (!selectedAudioStreamIds.length) return;
    // Exact audio replaces the preset's audio, never its video. Probe results are
    // ordered by descending quality within each stream kind.
    const limit = qualityOptions.find((q) => q.value === videoFormat)?.height ?? Infinity;
    return (
      videoStreamOptions.find((stream) => (stream.height ?? Infinity) <= limit) ??
      videoStreamOptions[0]
    );
  });
  const exactFormatSelector = $derived(
    exactVideo ? [exactVideo.formatId, ...selectedAudioStreamIds].join("+") : "",
  );
  const manualRange = $derived(playlistRangeInput.trim());
  const playlistRangeError = $derived(
    probe.isPlaylist && manualRange && !isValidPlaylistItemsRange(manualRange)
      ? "Use ranges like 1-5, 8, 12- or ::-1."
      : "",
  );

  const loadMorePlaylistEntries = async () => {
    if (loadingMoreEntries || !nextPlaylistStart) return;
    loadingMoreEntries = true;
    loadMoreError = "";
    try {
      const current = loadedEntries;
      const nextStart = nextPlaylistStart;
      const nextEnd = nextStart + 49;
      const page = await rpc.request.probeUrl({
        url: probe.url,
        playlistStart: nextStart,
        playlistEnd: nextEnd,
      });
      lastPage = { ...page, entries: [...current, ...(page.entries ?? [])] };
    } catch (error) {
      loadMoreError = error instanceof Error ? error.message : "Could not load more items.";
    } finally {
      loadingMoreEntries = false;
    }
  };

  const canEmbedSubs = $derived(SUB_EMBED_VIDEO_FMTS.includes(mergeOutputFormat));
  const effectiveSubtitleMode = $derived<SubtitleMode>(
    (subtitleMode === "embed" || subtitleMode === "embed_save") && !canEmbedSubs
      ? "save"
      : subtitleMode,
  );
  const isAudioQualityConfigurable = $derived(QLTY_CHNG_AUDIO_FMTS.includes(audioFormat));

  const audioLanguageChoices = $derived.by(() => {
    const probed = probe.audioLanguages ?? [];
    if (probed.length > 0) {
      return probed.map((opt) => ({
        code: opt.code,
        label: opt.label && opt.label !== opt.code ? `${opt.label} (${opt.code})` : opt.code,
      }));
    }
    return COMMON_LANGUAGE_OPTIONS.map((opt) => ({
      code: opt.code,
      label: `${opt.label} (${opt.code})`,
    }));
  });

  const showAudioLanguage = $derived(
    (probe.audioLanguages?.length ?? 0) > 1 || Boolean(audioLang) || Boolean(defaultAudioLang),
  );
  const audioLangLabel = $derived.by(() => {
    if (!audioLang) return "Default";
    const found = audioLanguageChoices.find((o) => o.code === audioLang);
    return found ? found.label : audioLang;
  });

  const availableSubtitleOptions = $derived.by(() => {
    const manual = probe.subtitleLanguages ?? [];
    const auto = writeAutoSubs ? (probe.autoSubtitleLanguages ?? []) : [];
    const merged = new Map<string, { code: string; label: string; autoOnly: boolean }>();
    for (const item of manual) {
      merged.set(item.code, {
        code: item.code,
        label: item.label ?? item.code,
        autoOnly: false,
      });
    }
    for (const item of auto) {
      if (!merged.has(item.code)) {
        merged.set(item.code, {
          code: item.code,
          label: item.label ?? item.code,
          autoOnly: true,
        });
      }
    }
    return [...merged.values()];
  });

  const selectedSubCodes = $derived.by(() => {
    const normalized = normalizeSubtitleLangs(subLangsInput);
    if (!normalized) return [] as string[];
    return normalized.split(",");
  });

  const selectedSubLabel = $derived.by(() => {
    if (selectedSubCodes.length === 0) return "Default (en)";
    if (selectedSubCodes.length === 1) {
      const code = selectedSubCodes[0]!;
      const opt = availableSubtitleOptions.find((o) => o.code === code);
      return opt ? (opt.autoOnly ? `${opt.label} (auto)` : opt.label) : code;
    }
    if (selectedSubCodes.length === 2) {
      return selectedSubCodes
        .map((code) => availableSubtitleOptions.find((o) => o.code === code)?.label ?? code)
        .join(", ");
    }
    return `${selectedSubCodes.length} selected`;
  });

  const subLangsError = $derived.by(() => {
    if (mode !== MediaTypeEnum.VIDEO || effectiveSubtitleMode === "off") return "";
    const trimmed = subLangsInput.trim();
    if (!trimmed) return "";
    return normalizeSubtitleLangs(trimmed)
      ? ""
      : "Use comma-separated codes like en, es, ja, or all.";
  });

  const clipValidation = $derived(
    !probe.isPlaylist && !probe.isLive ? buildDownloadSectionArg(clipStart, clipEnd) : {},
  );
  const clipDurationWarning = $derived.by(() => {
    if (!probe.duration || !clipValidation.endSeconds) return "";
    if (clipValidation.endSeconds > probe.duration + 1) {
      return `End time is past video duration (${formatDuration(probe.duration)}).`;
    }
    return "";
  });
  const hasClipRange = $derived(Boolean(clipStart.trim() || clipEnd.trim()));

  const filenameChanged = $derived(
    filenameSeparator !== defaultFilenameSeparator ||
      filenameTokens.length !== defaultFilenameTokens.length ||
      filenameTokens.some((tok, idx) => tok !== defaultFilenameTokens[idx]),
  );

  const isDirty = $derived(
    (mode === MediaTypeEnum.VIDEO
      ? videoFormat !== initialVideoFormat ||
        mergeOutputFormat !== defaultContainer ||
        audioLang !== defaultVideoAudioLang ||
        effectiveSubtitleMode !== defaultSubtitleMode ||
        Boolean(exactFormatSelector) ||
        sponsorblockMode !== "default" ||
        (effectiveSubtitleMode !== "off" &&
          (writeAutoSubs !== defaultWriteAutoSubs ||
            subLangsInput.trim() !== defaultSubLangs ||
            convertSubs !== defaultConvertSubs))
      : audioFormat !== defaultAudioFormat ||
        audioQuality !== defaultAudioQuality ||
        audioLang !== defaultAudioAudioLang) ||
      filenameChanged ||
      draft.embedChapters !== currentDefaults.embedChapters ||
      draft.splitChapters !== currentDefaults.splitChapters ||
      draft.removeChapters.trim() !== currentDefaults.removeChapters ||
      (!probe.isPlaylist &&
        !probe.isLive &&
        (hasClipRange || draft.forceKeyframesAtCuts !== currentDefaults.forceKeyframesAtCuts)) ||
      (probe.isLive && liveFromStart !== defaultLiveFromStart) ||
      (probe.isPlaylist &&
        (playlistFolder !== defaultPlaylistFolder ||
          playlistReverse !== defaultPlaylistReverse ||
          selectedIndices !== null ||
          Boolean(manualRange))),
  );

  const resetToDefaults = (): void => {
    if (mode === MediaTypeEnum.VIDEO) {
      videoFormatOverride = null;
      mergeOutputFormat = defaultContainer;
      audioLang = defaultVideoAudioLang;
      subtitleMode = defaultSubtitleMode;
      writeAutoSubs = defaultWriteAutoSubs;
      subLangsInput = defaultSubLangs;
      convertSubs = defaultConvertSubs;
      selectedVideoStreamId = "";
      selectedAudioStreamIds = [];
      sponsorblockMode = "default";
    } else {
      audioFormat = defaultAudioFormat;
      audioQuality = defaultAudioQuality;
      audioLang = defaultAudioAudioLang;
    }
    filenameTokens = [...defaultFilenameTokens];
    filenameSeparator = defaultFilenameSeparator;
    drafts[mode] = { ...currentDefaults };
    selectedIndices = null;
    clipStart = "";
    clipEnd = "";
    liveFromStart = defaultLiveFromStart;
    playlistFolder = defaultPlaylistFolder;
    playlistReverse = defaultPlaylistReverse;
    playlistRangeInput = "";
  };

  const buildOverrides = (): DownloadOverrides | undefined => {
    const out: { -readonly [K in keyof DownloadOverrides]: DownloadOverrides[K] } = {};

    if (mode !== defaultMode) out.type = mode;

    if (mode === MediaTypeEnum.VIDEO) {
      if (exactFormatSelector) {
        out.exactFormat = exactFormatSelector;
        if (selectedAudioStreamIds.length + (exactVideo?.kind === "muxed" ? 1 : 0) > 1) {
          out.audioMultistreams = true;
        }
      } else if (videoFormat !== initialVideoFormat) {
        out.videoFormat = videoFormat;
      }
      if (mergeOutputFormat !== defaultContainer) out.mergeOutputFormat = mergeOutputFormat;
      if (!exactFormatSelector && audioLang !== defaultVideoAudioLang)
        out.audioLang = audioLang || null;

      if (effectiveSubtitleMode !== defaultSubtitleMode) {
        out.subtitleMode = effectiveSubtitleMode;
      }
      if (effectiveSubtitleMode !== "off") {
        if (writeAutoSubs !== defaultWriteAutoSubs) {
          out.writeAutoSubs = writeAutoSubs;
        }
        const normalizedSubs = subLangsInput.trim()
          ? normalizeSubtitleLangs(subLangsInput)
          : undefined;
        if ((normalizedSubs ?? "") !== defaultSubLangs) {
          out.subLangs = normalizedSubs ?? null;
        }
        if (convertSubs !== defaultConvertSubs) {
          out.convertSubs = convertSubs === "none" ? null : convertSubs;
        }
      }
      if (sponsorblockMode !== "default") {
        out.sponsorblockMode = sponsorblockMode;
      }
    } else {
      if (audioFormat !== defaultAudioFormat) out.audioFormat = audioFormat;
      if (audioQuality !== defaultAudioQuality) out.audioQuality = audioQuality;
      if (audioLang !== defaultAudioAudioLang) out.audioLang = audioLang || null;
    }

    if (filenameChanged) {
      out.filenameTokens = [...filenameTokens];
      out.filenameSeparator = filenameSeparator;
    }
    if (draft.embedChapters !== currentDefaults.embedChapters)
      out.embedChapters = draft.embedChapters;
    if (draft.splitChapters !== currentDefaults.splitChapters)
      out.splitChapters = draft.splitChapters;
    if (draft.removeChapters.trim() !== currentDefaults.removeChapters) {
      out.removeChapters = draft.removeChapters.trim() || null;
    }

    if (!probe.isPlaylist && !probe.isLive && hasClipRange) {
      out.clipStart = clipStart.trim() || null;
      out.clipEnd = clipEnd.trim() || null;
      if (draft.forceKeyframesAtCuts !== currentDefaults.forceKeyframesAtCuts) {
        out.forceKeyframesAtCuts = draft.forceKeyframesAtCuts;
      }
    }

    if (probe.isLive && liveFromStart !== defaultLiveFromStart) {
      out.liveFromStart = liveFromStart;
    }

    if (probe.isPlaylist) {
      if (playlistFolder !== defaultPlaylistFolder) out.playlistFolder = playlistFolder;
      if (playlistReverse !== defaultPlaylistReverse) out.playlistReverse = playlistReverse;
    }

    return Object.keys(out).length > 0 ? out : undefined;
  };

  const submitLabel = $derived.by(() => {
    if (!probe.isPlaylist) return "Download";
    if (manualRange) return "Download Range";
    if (selectedIndices === null) return entryCount ? `Download All ${entryCount}` : "Download All";
    return `Download ${selectionCount} Selected`;
  });

  const canSubmit = $derived(
    !submitting &&
      !clipValidation.error &&
      !subLangsError &&
      !playlistRangeError &&
      (!probe.isPlaylist || Boolean(manualRange) || selectedIndices === null || selectionCount > 0),
  );

  const handleSubmit = (): void => {
    if (!canSubmit) return;
    const playlistItems = probe.isPlaylist
      ? manualRange || (selectedIndices && [...selectedIndices].sort((a, b) => a - b).join(","))
      : undefined;
    onConfirm({
      overrides: buildOverrides(),
      ...(playlistItems ? { playlistItems } : {}),
    });
  };
</script>

<Dialog
  open={true}
  onOpenChange={(next) => {
    if (!next && !submitting) onClose();
  }}
>
  <DialogContent
    class="flex h-[min(585px,85vh)] flex-col gap-0 overflow-hidden p-0 sm:max-w-xl"
    closeButtonClass="top-4 right-4"
  >
    <DialogHeader class="border-border/70 flex-none border-b px-5 pt-5 pb-3.5">
      <div class="flex items-start gap-3 pr-6">
        {#if probe.thumbnail && /^https?:\/\//i.test(probe.thumbnail)}
          <img
            src={probe.thumbnail}
            alt=""
            class="bg-muted h-12 w-20 shrink-0 rounded-md object-cover"
          />
        {/if}
        <div class="min-w-0 flex-1 space-y-1">
          <DialogTitle class="line-clamp-2 text-sm leading-snug">{probe.title}</DialogTitle>
          <DialogDescription class="flex flex-wrap items-center gap-1.5 text-[11.5px]">
            <span>{probe.source}</span>
            {#if probe.isLive}
              <span>·</span>
              <span class="font-medium text-red-500">Live</span>
            {:else if probe.isPlaylist}
              <span>·</span>
              <span
                >{entryCount === undefined
                  ? `${loadedEntries.length} loaded`
                  : `${entryCount} items`}</span
              >
            {:else if probe.duration}
              <span>·</span>
              <span class="font-mono">{formatDuration(probe.duration)}</span>
            {/if}
          </DialogDescription>
        </div>
      </div>
    </DialogHeader>

    <div
      class="border-border/70 flex flex-none items-center justify-between gap-3 border-b px-5 py-3 text-sm"
    >
      <div class="font-medium">Type</div>
      <ToggleGroup
        type="single"
        size="sm"
        spacing={1}
        value={mode}
        onValueChange={(value) => {
          if (!value) return;
          const nextMode = value as MediaTypeEnum;
          const prevDefaultLang =
            mode === MediaTypeEnum.AUDIO ? defaultAudioAudioLang : defaultVideoAudioLang;
          const nextDefaultLang =
            nextMode === MediaTypeEnum.AUDIO ? defaultAudioAudioLang : defaultVideoAudioLang;
          if (audioLang === prevDefaultLang) {
            audioLang = nextDefaultLang;
          }
          mode = nextMode;
        }}
      >
        <ToggleGroupItem value={MediaTypeEnum.AUDIO} class="gap-1.5 px-3">
          <HugeiconsIcon icon={MusicNote04Icon} size={14} /> Audio
        </ToggleGroupItem>
        <ToggleGroupItem value={MediaTypeEnum.VIDEO} class="gap-1.5 px-3">
          <HugeiconsIcon icon={FlimSlateIcon} size={14} /> Video
        </ToggleGroupItem>
      </ToggleGroup>
    </div>

    <ScrollArea type="scroll" class="min-h-0 flex-1" viewportClass="overscroll-contain">
      <div class="space-y-4 px-5 py-4 text-sm">
        <div class="space-y-4">
          {#if mode === MediaTypeEnum.VIDEO}
            <div class="space-y-1.5">
              <div class="flex items-baseline gap-2">
                <span class="font-medium">Quality</span>
                {#if probe.availableHeights?.length}
                  <span class="text-muted-foreground text-[11px]">
                    (Max {Math.max(...probe.availableHeights)}p detected)
                  </span>
                {/if}
              </div>
              <ToggleGroup
                type="single"
                size="sm"
                spacing={1}
                class="max-w-full flex-wrap"
                value={videoFormat}
                disabled={Boolean(selectedVideoStreamId)}
                onValueChange={(value) => {
                  if (!value) return;
                  videoFormatOverride = value;
                }}
              >
                {#each qualityOptions as quality (quality.value)}
                  <ToggleGroupItem value={quality.value}>{quality.name}</ToggleGroupItem>
                {/each}
              </ToggleGroup>
            </div>

            <div class="flex items-center justify-between gap-3">
              <span class="font-medium">Container</span>
              <ToggleGroup
                type="single"
                size="sm"
                spacing={1}
                value={mergeOutputFormat}
                onValueChange={(value) => {
                  if (!value) return;
                  mergeOutputFormat = value as VideoMergeOutputFormatEnum;
                }}
              >
                {#each CONTAINERS as container (container.value)}
                  <ToggleGroupItem value={container.value}>{container.name}</ToggleGroupItem>
                {/each}
              </ToggleGroup>
            </div>
          {:else}
            <div class="space-y-1.5">
              <div class="font-medium">Format</div>
              <ToggleGroup
                type="single"
                size="sm"
                spacing={1}
                class="max-w-full flex-wrap"
                value={audioFormat}
                onValueChange={(value) => {
                  if (!value) return;
                  audioFormat = value as AudioFormatEnum;
                }}
              >
                {#each AUDIO_FORMATS as format (format.value)}
                  <ToggleGroupItem value={format.value}>{format.name}</ToggleGroupItem>
                {/each}
              </ToggleGroup>
            </div>

            <div class={["space-y-1.5", !isAudioQualityConfigurable && "opacity-50"]}>
              <div class="font-medium">Quality</div>
              <ToggleGroup
                type="single"
                size="sm"
                spacing={1}
                class="max-w-full flex-wrap"
                disabled={!isAudioQualityConfigurable}
                value={audioQuality}
                onValueChange={(value) => {
                  if (!value) return;
                  audioQuality = value as AudioQualityEnum;
                }}
              >
                <ToggleGroupItem value="0">Original</ToggleGroupItem>
                {#each AUDIO_QUALITIES as quality (quality.value)}
                  <ToggleGroupItem value={quality.value}>{quality.name}</ToggleGroupItem>
                {/each}
              </ToggleGroup>
            </div>
          {/if}

          {#if showAudioLanguage && (mode !== MediaTypeEnum.VIDEO || !exactFormatSelector)}
            <div class="border-border/70 flex items-center justify-between gap-3 border-t pt-3">
              <div class="min-w-0">
                <label for="dl-opt-audio-lang" class="font-medium">Audio Track</label>
                <p class="text-muted-foreground text-xs leading-tight">
                  Prefers selected language; falls back if unavailable.
                </p>
              </div>
              <Select
                type="single"
                value={audioLang || AUTO_LANG}
                onValueChange={(value) => {
                  audioLang = value === AUTO_LANG ? "" : value;
                }}
              >
                <SelectTrigger id="dl-opt-audio-lang" class="max-w-[200px] min-w-[160px] shrink-0">
                  <span data-slot="select-value">{audioLangLabel}</span>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={AUTO_LANG} label="Default" />
                  {#each audioLanguageChoices as opt (opt.code)}
                    <SelectItem value={opt.code} label={opt.label} />
                  {/each}
                  {#if audioLang && !audioLanguageChoices.some((o) => o.code === audioLang)}
                    <SelectItem value={audioLang} label={audioLang} />
                  {/if}
                </SelectContent>
              </Select>
            </div>
          {/if}

          {#if mode === MediaTypeEnum.VIDEO}
            <div class="border-border/70 space-y-2.5 border-t pt-3">
              <div class="flex items-center justify-between gap-3">
                <span class="font-medium">Subtitles</span>
                <ToggleGroup
                  type="single"
                  size="sm"
                  spacing={1}
                  value={effectiveSubtitleMode}
                  onValueChange={(value) => {
                    if (!value) return;
                    subtitleMode = value as SubtitleMode;
                  }}
                >
                  <ToggleGroupItem value="off">Off</ToggleGroupItem>
                  <ToggleGroupItem value="embed" disabled={!canEmbedSubs}>Embed</ToggleGroupItem>
                  <ToggleGroupItem value="save">Save</ToggleGroupItem>
                  <ToggleGroupItem value="embed_save" disabled={!canEmbedSubs}>
                    Embed + Save
                  </ToggleGroupItem>
                </ToggleGroup>
              </div>

              {#if effectiveSubtitleMode !== "off"}
                <div class="flex items-center justify-between gap-3">
                  <div class="min-w-0">
                    <div class="text-xs font-medium">Include auto-generated captions</div>
                  </div>
                  <Switch
                    aria-label="Include auto-generated captions"
                    checked={writeAutoSubs}
                    onCheckedChange={(value) => {
                      writeAutoSubs = value;
                    }}
                  />
                </div>

                {#if availableSubtitleOptions.length > 0}
                  <div class="flex items-center justify-between gap-3">
                    <span class="text-xs font-medium">Languages</span>
                    <div class="flex min-w-0 items-center gap-1.5">
                      <Select
                        type="multiple"
                        value={selectedSubCodes}
                        onValueChange={(values) => {
                          subLangsInput = values.join(",");
                        }}
                      >
                        <SelectTrigger
                          aria-label="Subtitle languages"
                          class="max-w-[220px] min-w-[160px] shrink-0"
                        >
                          <span data-slot="select-value">{selectedSubLabel}</span>
                        </SelectTrigger>
                        <SelectContent class="max-h-60">
                          {#each availableSubtitleOptions as opt (opt.code)}
                            <SelectItem
                              value={opt.code}
                              label={opt.autoOnly ? `${opt.label} (auto)` : opt.label}
                            />
                          {/each}
                        </SelectContent>
                      </Select>
                      {#if selectedSubCodes.length > 0}
                        <Button
                          variant="ghost"
                          size="sm"
                          onclick={() => {
                            subLangsInput = "";
                          }}
                        >
                          Clear
                        </Button>
                      {/if}
                    </div>
                  </div>
                {:else}
                  <div class="space-y-1">
                    <label for="dl-opt-sub-langs" class="text-muted-foreground text-xs">
                      Languages (leave empty for default)
                    </label>
                    <Input
                      id="dl-opt-sub-langs"
                      placeholder="e.g. en,es,ja or all"
                      class="h-7 rounded-[min(var(--radius-md),12px)] font-mono text-xs"
                      bind:value={subLangsInput}
                    />
                  </div>
                {/if}

                {#if subLangsError}
                  <p class="text-destructive text-xs">{subLangsError}</p>
                {/if}

                {#if effectiveSubtitleMode === "save" || effectiveSubtitleMode === "embed_save"}
                  <div class="flex items-center justify-between gap-3">
                    <span class="text-xs font-medium">File format</span>
                    <ToggleGroup
                      type="single"
                      size="sm"
                      spacing={1}
                      value={convertSubs}
                      onValueChange={(value) => {
                        if (!value) return;
                        convertSubs = value as "none" | ConvertSubsFormat;
                      }}
                    >
                      {#each CONVERT_SUB_OPTIONS as fmt (fmt.value)}
                        <ToggleGroupItem value={fmt.value}>{fmt.label}</ToggleGroupItem>
                      {/each}
                    </ToggleGroup>
                  </div>
                {/if}
              {/if}
            </div>
          {/if}

          {#if !probe.isPlaylist && !probe.isLive}
            <div class="border-border/70 space-y-2 border-t pt-3">
              <div class="flex items-center justify-between gap-2">
                <span class="font-medium">Clip Range</span>
                {#if probe.duration}
                  <span class="text-muted-foreground font-mono text-[11px]">
                    00:00 – {formatDuration(probe.duration)}
                  </span>
                {/if}
              </div>
              <div class="grid grid-cols-2 gap-2">
                <div class="space-y-1">
                  <label for="dl-opt-clip-start" class="text-muted-foreground text-xs">Start</label>
                  <Input
                    id="dl-opt-clip-start"
                    placeholder="00:00"
                    class="h-7 rounded-[min(var(--radius-md),12px)] font-mono text-xs"
                    bind:value={clipStart}
                  />
                </div>
                <div class="space-y-1">
                  <label for="dl-opt-clip-end" class="text-muted-foreground text-xs">End</label>
                  <Input
                    id="dl-opt-clip-end"
                    placeholder={probe.duration ? formatDuration(probe.duration) : "End"}
                    class="h-7 rounded-[min(var(--radius-md),12px)] font-mono text-xs"
                    bind:value={clipEnd}
                  />
                </div>
              </div>
              {#if clipValidation.error}
                <p class="text-destructive text-xs">{clipValidation.error}</p>
              {:else if clipDurationWarning}
                <p class="text-xs text-amber-500">{clipDurationWarning}</p>
              {/if}
              <div class="flex items-start justify-between gap-3 pt-0.5">
                <div class="min-w-0">
                  <div class="text-xs font-medium">Exact cuts</div>
                  <p class="text-muted-foreground text-[11px]">
                    Re-encodes cut boundaries for frame-accurate trimming.
                  </p>
                </div>
                <Switch
                  aria-label="Exact cuts"
                  disabled={!hasClipRange}
                  checked={draft.forceKeyframesAtCuts}
                  onCheckedChange={(value) => {
                    draft.forceKeyframesAtCuts = value;
                  }}
                />
              </div>
            </div>
          {/if}

          {#if probe.isLive}
            <div class="border-border/70 flex items-start justify-between gap-3 border-t pt-3">
              <div class="min-w-0">
                <div class="font-medium">Download from start</div>
                <p class="text-muted-foreground text-xs leading-tight">
                  Starts from the beginning instead of live, if the stream allows rewinding.
                </p>
              </div>
              <Switch
                aria-label="Download from start"
                checked={liveFromStart}
                onCheckedChange={(value) => {
                  liveFromStart = value;
                }}
              />
            </div>
          {/if}

          {#if mode === MediaTypeEnum.VIDEO && !probe.isPlaylist && videoStreamOptions.length > 0}
            <div class="border-border/70 border-t pt-3">
              <button
                type="button"
                class="flex w-full cursor-pointer items-center justify-between gap-2 text-left"
                aria-expanded={exactStreamsOpen}
                onclick={() => {
                  exactStreamsOpen = !exactStreamsOpen;
                }}
              >
                <div class="flex min-w-0 items-center gap-1.5">
                  <span class="shrink-0 font-medium">Pick exact streams</span>
                  {#if exactFormatSelector}
                    <span
                      class="border-border text-muted-foreground truncate rounded border px-1.5 py-0.5 font-mono text-[10px]"
                      title={exactFormatSelector}
                    >
                      {exactFormatSelector}
                    </span>
                  {/if}
                </div>
                <HugeiconsIcon
                  icon={ArrowDown01Icon}
                  size={15}
                  class="text-muted-foreground shrink-0 transition-transform duration-150 {exactStreamsOpen
                    ? 'rotate-180'
                    : ''}"
                />
              </button>
              {#if exactStreamsOpen}
                <div class="space-y-2.5 pt-2.5">
                  <div class="space-y-1">
                    <div class="text-muted-foreground text-xs font-medium">Video stream</div>
                    <ScrollArea
                      type="scroll"
                      class="border-border rounded-lg border"
                      viewportClass="max-h-32"
                    >
                      <div class="space-y-0.5 p-1">
                        <label
                          class="hover:bg-muted/60 flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-xs"
                        >
                          <input
                            type="radio"
                            name="dl-exact-video"
                            checked={selectedVideoStreamId === ""}
                            onchange={() => {
                              selectedVideoStreamId = "";
                            }}
                          />
                          <span>Auto (use quality preset)</span>
                        </label>
                        {#each videoStreamOptions as stream (stream.formatId)}
                          <label
                            class="hover:bg-muted/60 flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-xs"
                          >
                            <input
                              type="radio"
                              name="dl-exact-video"
                              checked={selectedVideoStreamId === stream.formatId}
                              onchange={() => {
                                selectedVideoStreamId = stream.formatId;
                              }}
                            />
                            <span class="text-muted-foreground font-mono text-[11px]"
                              >{stream.formatId}</span
                            >
                            <span class="truncate">{stream.label}</span>
                          </label>
                        {/each}
                      </div>
                    </ScrollArea>
                  </div>
                  {#if audioStreamOptions.length > 0}
                    <div class="space-y-1">
                      <div class="text-muted-foreground text-xs font-medium">
                        Audio tracks
                        {#if exactVideo?.kind === "video" && !selectedAudioStreamIds.length}
                          · Choose a track to include sound
                        {:else if exactVideo?.kind === "muxed"}
                          · The video already includes audio
                        {/if}
                      </div>
                      <ScrollArea
                        type="scroll"
                        class="border-border rounded-lg border"
                        viewportClass="max-h-32"
                      >
                        <div class="space-y-0.5 p-1">
                          {#each audioStreamOptions as stream (stream.formatId)}
                            <label
                              class="hover:bg-muted/60 flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-xs"
                            >
                              <Checkbox
                                checked={selectedAudioStreamIds.includes(stream.formatId)}
                                onCheckedChange={(checked) => {
                                  if (checked) {
                                    if (!selectedAudioStreamIds.includes(stream.formatId)) {
                                      selectedAudioStreamIds = [
                                        ...selectedAudioStreamIds,
                                        stream.formatId,
                                      ];
                                    }
                                  } else {
                                    selectedAudioStreamIds = selectedAudioStreamIds.filter(
                                      (id) => id !== stream.formatId,
                                    );
                                  }
                                }}
                              />
                              <span class="text-muted-foreground font-mono text-[11px]"
                                >{stream.formatId}</span
                              >
                              <span class="truncate">{stream.label}</span>
                            </label>
                          {/each}
                        </div>
                      </ScrollArea>
                    </div>
                  {/if}
                </div>
              {/if}
            </div>
          {/if}

          {#if mode === MediaTypeEnum.VIDEO}
            <div class="border-border/70 flex items-center justify-between gap-3 border-t pt-3">
              <span class="font-medium">SponsorBlock</span>
              <ToggleGroup
                type="single"
                size="sm"
                spacing={1}
                value={sponsorblockMode}
                onValueChange={(value) => {
                  if (!value) return;
                  sponsorblockMode = value as SponsorBlockOverrideMode;
                }}
              >
                <ToggleGroupItem value="default">Default</ToggleGroupItem>
                <ToggleGroupItem value="off">Off</ToggleGroupItem>
                <ToggleGroupItem value="mark_all">Mark all</ToggleGroupItem>
                <ToggleGroupItem value="remove_all">Remove all</ToggleGroupItem>
              </ToggleGroup>
            </div>
          {/if}

          <div class="border-border/70 border-t pt-3">
            <button
              type="button"
              class="flex w-full cursor-pointer items-center justify-between gap-2 text-left"
              aria-expanded={chaptersOpen}
              onclick={() => {
                chaptersOpen = !chaptersOpen;
              }}
            >
              <span class="font-medium">Chapters</span>
              <HugeiconsIcon
                icon={ArrowDown01Icon}
                size={15}
                class="text-muted-foreground shrink-0 transition-transform duration-150 {chaptersOpen
                  ? 'rotate-180'
                  : ''}"
              />
            </button>
            {#if chaptersOpen}
              <div class="space-y-2.5 pt-2.5">
                <div class="flex items-center justify-between gap-3">
                  <span class="text-xs font-medium">Embed chapter markers</span>
                  <Switch
                    aria-label="Embed chapter markers"
                    checked={draft.embedChapters}
                    onCheckedChange={(value) => {
                      draft.embedChapters = value;
                    }}
                  />
                </div>
                <div class="flex items-center justify-between gap-3">
                  <span class="text-xs font-medium">
                    Split into separate {mode === MediaTypeEnum.VIDEO ? "videos" : "tracks"}
                  </span>
                  <Switch
                    aria-label="Split into separate files"
                    checked={draft.splitChapters}
                    onCheckedChange={(value) => {
                      draft.splitChapters = value;
                    }}
                  />
                </div>
                <div class="space-y-1">
                  <label for="dl-opt-rm-chapters" class="text-muted-foreground text-xs">
                    Remove chapters matching
                  </label>
                  <Input
                    id="dl-opt-rm-chapters"
                    placeholder="e.g. intro|outro"
                    class="h-7 rounded-[min(var(--radius-md),12px)] font-mono text-xs"
                    bind:value={draft.removeChapters}
                  />
                </div>
              </div>
            {/if}
          </div>

          <div class="border-border/70 border-t pt-3">
            <button
              type="button"
              class="flex w-full cursor-pointer items-center justify-between gap-2 text-left"
              aria-expanded={namingOpen}
              onclick={() => {
                namingOpen = !namingOpen;
              }}
            >
              <div class="flex items-center gap-1.5">
                <span class="font-medium">Filename</span>
                {#if filenameChanged}
                  <span
                    class="border-border text-muted-foreground rounded border px-1.5 py-0.5 text-[10px]"
                  >
                    Custom
                  </span>
                {/if}
              </div>
              <HugeiconsIcon
                icon={ArrowDown01Icon}
                size={15}
                class="text-muted-foreground shrink-0 transition-transform duration-150 {namingOpen
                  ? 'rotate-180'
                  : ''}"
              />
            </button>
            {#if namingOpen}
              <div class="pt-2.5">
                <FilenameBuilder
                  tokens={filenameTokens}
                  separator={filenameSeparator}
                  isPlaylist={probe.isPlaylist}
                  ext={mode === MediaTypeEnum.VIDEO ? mergeOutputFormat : audioFormat}
                  clipLabel={clipValidation.label}
                  onChange={({ tokens, separator }) => {
                    filenameTokens = tokens;
                    filenameSeparator = separator;
                  }}
                />
              </div>
            {/if}
          </div>

          {#if probe.isPlaylist}
            <div class="border-border/70 space-y-2.5 border-t pt-3">
              <div class="flex items-start justify-between gap-3">
                <div class="min-w-0">
                  <div class="font-medium">Save in playlist folder</div>
                  <p class="text-muted-foreground text-xs leading-tight">
                    Puts all items inside a folder named after this playlist.
                  </p>
                </div>
                <Switch
                  aria-label="Save in playlist folder"
                  checked={playlistFolder}
                  onCheckedChange={(value) => {
                    playlistFolder = value;
                  }}
                />
              </div>

              <div class="flex items-start justify-between gap-3">
                <div class="min-w-0">
                  <div class="text-sm font-medium">Reverse order</div>
                  <p class="text-muted-foreground text-xs leading-tight">
                    Downloads from the last item back to the first.
                  </p>
                </div>
                <Switch
                  aria-label="Reverse playlist order"
                  checked={playlistReverse}
                  onCheckedChange={(value) => {
                    playlistReverse = value;
                  }}
                />
              </div>

              <div class="space-y-1">
                <label for="dl-opt-playlist-range" class="text-muted-foreground text-xs">
                  Custom range (optional — overrides checkboxes below)
                </label>
                <Input
                  id="dl-opt-playlist-range"
                  placeholder="e.g. 1-5, 8, 12- or ::-1"
                  class="h-7 rounded-[min(var(--radius-md),12px)] font-mono text-xs"
                  bind:value={playlistRangeInput}
                />
                {#if playlistRangeError}
                  <p class="text-destructive text-xs">{playlistRangeError}</p>
                {/if}
              </div>

              {#if loadedEntries.length > 0 || nextPlaylistStart}
                <div class="space-y-1.5">
                  <div class="flex items-center justify-between gap-2">
                    <span class="text-muted-foreground text-xs">
                      {selectionCount} of {loadedEntries.length} loaded items selected
                    </span>
                    <div class="flex items-center gap-1.5">
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={Boolean(manualRange)}
                        onclick={() => {
                          selectedIndices = null;
                        }}
                      >
                        All
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={Boolean(manualRange)}
                        onclick={() => {
                          selectedIndices = new SvelteSet<number>();
                        }}
                      >
                        None
                      </Button>
                    </div>
                  </div>
                  <ScrollArea
                    type="scroll"
                    class="border-border rounded-lg border"
                    viewportClass="max-h-52"
                  >
                    <div class="space-y-0.5 p-1.5">
                      {#each loadedEntries as entry (entry.index)}
                        <label
                          class="hover:bg-muted/60 flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-1 text-xs"
                        >
                          <Checkbox
                            disabled={Boolean(manualRange)}
                            checked={selectedIndices === null || selectedIndices.has(entry.index)}
                            onCheckedChange={(checked) => toggleEntry(entry.index, checked)}
                          />
                          <span class="text-muted-foreground w-6 shrink-0 font-mono text-[11px]">
                            {entry.index}
                          </span>
                          <span class="min-w-0 flex-1 truncate">{entry.title}</span>
                          {#if entry.duration}
                            <span class="text-muted-foreground shrink-0 font-mono text-[11px]">
                              {formatDuration(entry.duration)}
                            </span>
                          {/if}
                        </label>
                      {/each}
                    </div>
                  </ScrollArea>
                  {#if nextPlaylistStart}
                    <div class="flex items-center justify-between gap-2 pt-1">
                      {#if loadMoreError}
                        <span class="text-destructive text-xs">{loadMoreError}</span>
                      {:else}
                        <span></span>
                      {/if}
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={loadingMoreEntries}
                        onclick={() => void loadMorePlaylistEntries()}
                      >
                        {#if loadingMoreEntries}
                          <Spinner class="size-3.5" />
                        {:else}
                          Load more items
                        {/if}
                      </Button>
                    </div>
                  {/if}
                </div>
              {/if}
            </div>
          {/if}
        </div>
      </div>
    </ScrollArea>

    <DialogFooter
      class="border-border/70 mx-0 mb-0 flex-none flex-row items-center justify-between border-t px-5 py-3 sm:justify-between"
    >
      <div>
        {#if isDirty}
          <Button variant="ghost" size="sm" class="-ml-2.5" onclick={resetToDefaults}>
            Reset to Defaults
          </Button>
        {/if}
      </div>
      <div class="flex items-center gap-2">
        <Button variant="outline" size="sm" disabled={submitting} onclick={onClose}>Cancel</Button>
        <Button size="sm" disabled={!canSubmit} onclick={handleSubmit}>
          {#if submitting}
            <Spinner class="size-3.5" />
          {:else}
            {submitLabel}
          {/if}
        </Button>
      </div>
    </DialogFooter>
  </DialogContent>
</Dialog>
