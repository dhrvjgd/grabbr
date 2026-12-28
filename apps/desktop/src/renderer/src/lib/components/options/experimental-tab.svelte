<script lang="ts">
  import { COOKIE_BROWSERS, PlayerClientEnum } from "@grabbr/shared/ytdlp";
  import { ArrowDown01Icon, LinkSquare02Icon } from "@hugeicons/core-free-icons";
  import { HugeiconsIcon } from "@hugeicons/svelte";
  import { toast } from "svelte-sonner";

  import { Button } from "#lib/components/ui/button";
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
  import { Spinner } from "#lib/components/ui/spinner";
  import { Switch } from "#lib/components/ui/switch";
  import { ToggleGroup, ToggleGroupItem } from "#lib/components/ui/toggle-group";
  import { Tooltip, TooltipContent, TooltipTrigger } from "#lib/components/ui/tooltip";
  import { preferences } from "#lib/preferences.svelte";
  import { rpc } from "#lib/rpc";

  const CLIENTS = [
    { value: PlayerClientEnum.DEFAULT, name: "Default" },
    { value: PlayerClientEnum.ANDROID, name: "Android" },
    { value: PlayerClientEnum.ANDROID_VR, name: "Android VR" },
    { value: PlayerClientEnum.IOS, name: "iOS" },
    { value: PlayerClientEnum.MWEB, name: "Mobile Web" },
    { value: PlayerClientEnum.TV, name: "TV" },
    { value: PlayerClientEnum.TV_SIMPLY, name: "TV Simply" },
    { value: PlayerClientEnum.VISIONOS, name: "visionOS" },
    { value: PlayerClientEnum.WEB, name: "Web" },
  ] as const;

  const REMOTE_COMPONENTS = [
    { value: "off", label: "Off" },
    { value: "ejs:npm", label: "ejs:npm" },
    { value: "ejs:github", label: "ejs:github" },
  ] as const;

  const IP_MODES = [
    { value: "auto", label: "Auto" },
    { value: "ipv4", label: "IPv4" },
    { value: "ipv6", label: "IPv6" },
  ] as const;

  const DOWNLOADERS = [
    { value: "", label: "Built-in" },
    { value: "aria2c", label: "aria2c" },
  ] as const;

  let extractorOpen = $state(false);
  let networkOpen = $state(false);
  let engineOpen = $state(false);
  let cookiesOpen = $state(false);
  let waitOpen = $state(false);

  const general = $derived(preferences.data.base.general);
  const net = $derived(preferences.data.base.network);
  const geo = $derived(preferences.data.base.geoRestriction);
  const dl = $derived(preferences.data.base.download);
  const work = $derived(preferences.data.base.workarounds);
  const sb = $derived(preferences.data.base.sponsorblock);
  const ext = $derived(preferences.data.base.extractor);
  const fs = $derived(preferences.data.base.filesystem);

  const cookiesPath = $derived(fs.cookies ?? "");
  const rawBrowserCookie = $derived(fs.cookiesFromBrowser ?? "");
  const selectedBrowser = $derived.by(() => {
    if (!rawBrowserCookie) return "";
    const match = /^([a-z]+)/i.exec(rawBrowserCookie);
    const id = match?.[1]?.toLowerCase() ?? "";
    return COOKIE_BROWSERS.some((b) => b.value === id) ? id : "";
  });
  const browserSuffix = $derived(
    selectedBrowser && rawBrowserCookie.startsWith(selectedBrowser)
      ? rawBrowserCookie.slice(selectedBrowser.length)
      : "",
  );

  const playerClient = $derived(ext?.playerClient ?? PlayerClientEnum.DEFAULT);
  const remoteComponent = $derived(general.remoteComponents ?? "off");
  const ipMode = $derived(net?.forceIpv6 ? "ipv6" : net?.forceIpv4 ? "ipv4" : "auto");
  const concurrentFragments = $derived(dl?.concurrentFragments ?? 1);
  const downloader = $derived(dl?.downloader ?? "");

  let sbApiDraft = $state("");
  let sbTitleDraft = $state("");
  let proxyDraft = $state("");
  let geoProxyDraft = $state("");
  let xffDraft = $state("");
  let impersonateDraft = $state("");
  let userAgentDraft = $state("");
  let refererDraft = $state("");
  let limitRateDraft = $state("");
  let throttledRateDraft = $state("");
  let httpChunkDraft = $state("");
  let retriesDraft = $state("");
  let fragRetriesDraft = $state("");
  let retrySleepDraft = $state("");
  let downloaderArgsDraft = $state("");
  let browserSuffixDraft = $state("");
  let waitForVideoDraft = $state("");

  $effect(() => {
    sbApiDraft = sb?.sponsorblockApi ?? "";
  });
  $effect(() => {
    sbTitleDraft = sb?.sponsorblockChapterTitle ?? "";
  });
  $effect(() => {
    proxyDraft = net?.proxy ?? "";
  });
  $effect(() => {
    geoProxyDraft = geo?.geoVerificationProxy ?? "";
  });
  $effect(() => {
    xffDraft = geo?.xff ?? "";
  });
  $effect(() => {
    impersonateDraft = net?.impersonate ?? "";
  });
  $effect(() => {
    userAgentDraft = net?.userAgent ?? "";
  });
  $effect(() => {
    refererDraft = net?.referer ?? "";
  });
  $effect(() => {
    limitRateDraft = dl?.limitRate ?? "";
  });
  $effect(() => {
    throttledRateDraft = dl?.throttledRate ?? "";
  });
  $effect(() => {
    httpChunkDraft = dl?.httpChunkSize ?? "";
  });
  $effect(() => {
    retriesDraft = dl?.retries !== undefined ? String(dl.retries) : "";
  });
  $effect(() => {
    fragRetriesDraft = dl?.fragmentRetries !== undefined ? String(dl.fragmentRetries) : "";
  });
  $effect(() => {
    retrySleepDraft = dl?.retrySleep ?? "";
  });
  $effect(() => {
    downloaderArgsDraft = dl?.downloaderArgs ?? "";
  });
  $effect(() => {
    browserSuffixDraft = browserSuffix;
  });
  $effect(() => {
    waitForVideoDraft = general.waitForVideo ?? "";
  });

  const isDev = import.meta.env.DEV;
  let commandPreview = $state("");
  let previewLoading = $state(false);
  let previewOpen = $state(false);

  const saveRetries = (raw: string, field: "retries" | "fragmentRetries") => {
    const trimmed = raw.trim().toLowerCase();
    if (!trimmed) {
      void preferences.update("base.download", { ...dl, [field]: undefined });
      return;
    }
    if (trimmed === "infinite") {
      void preferences.update("base.download", { ...dl, [field]: "infinite" });
      return;
    }
    const parsed = Number(trimmed);
    if (!/^\d+$/.test(trimmed) || !Number.isSafeInteger(parsed)) {
      toast.error("Enter a whole number or infinite.");
      return;
    }
    void preferences.update("base.download", { ...dl, [field]: parsed });
  };

  const saveOptionalNumber = (input: HTMLInputElement, fn: (n: number | undefined) => void) => {
    if (!input.reportValidity()) return;
    fn(input.value === "" ? undefined : input.valueAsNumber);
  };

  const saveBrowserCookie = (browser: string, suffix: string) => {
    if (!browser) {
      void preferences.update("base.filesystem.cookiesFromBrowser", undefined);
      return;
    }
    void preferences.update("base.filesystem.cookiesFromBrowser", `${browser}${suffix.trim()}`);
  };

  const chooseCookiesFilePath = async () => {
    try {
      const selectedFilePath = await rpc.request.selectFile({ extensions: ["txt"] });
      if (selectedFilePath) {
        const saved = await preferences.update("base.filesystem.cookies", selectedFilePath);
        if (saved) toast.success("Cookies File Selected");
      }
    } catch {
      toast.error("Failed to select cookies file");
    }
  };

  const removeCookiesFilePath = async () => {
    await preferences.update("base.filesystem.cookies", "");
  };

  const loadCommandPreview = async () => {
    if (previewLoading) return;
    previewLoading = true;
    try {
      commandPreview = await rpc.request.previewCommand({
        url: "https://example.com/watch?v=VIDEO_ID",
      });
      previewOpen = true;
    } catch {
      toast.error("Could not generate command preview");
    } finally {
      previewLoading = false;
    }
  };

  const copyCommandPreview = async () => {
    if (!commandPreview) return;
    try {
      await navigator.clipboard.writeText(commandPreview);
      toast.success("Command copied");
    } catch {
      toast.error("Failed to copy command");
    }
  };

  const openLink = async (url: string) => {
    try {
      await rpc.request.openExternalUrl({ url });
    } catch {
      toast.error("Failed to open link");
    }
  };

  const extractorActive = $derived(
    playerClient !== PlayerClientEnum.DEFAULT ||
      Boolean(general.remoteComponents) ||
      Boolean(sb?.sponsorblockApi) ||
      Boolean(sb?.sponsorblockChapterTitle),
  );
  const networkActive = $derived(
    Boolean(
      net?.proxy ||
      net?.impersonate ||
      net?.userAgent ||
      net?.referer ||
      net?.forceIpv4 ||
      net?.forceIpv6 ||
      net?.socketTimeout ||
      geo?.geoVerificationProxy ||
      geo?.xff ||
      work?.noCheckCertificates ||
      work?.sleepRequests ||
      work?.sleepInterval ||
      work?.maxSleepInterval ||
      work?.sleepSubtitles,
    ),
  );
  const engineActive = $derived(
    Boolean(
      dl?.limitRate ||
      dl?.throttledRate ||
      (dl?.concurrentFragments && dl.concurrentFragments > 1) ||
      dl?.httpChunkSize ||
      dl?.retries !== undefined ||
      dl?.fragmentRetries !== undefined ||
      dl?.retrySleep ||
      dl?.skipUnavailableFragments ||
      dl?.downloader ||
      preferences.data.video.custom.postProcessing.keepVideo,
    ),
  );
  const cookiesActive = $derived(Boolean(selectedBrowser || cookiesPath));
  const waitActive = $derived(Boolean(general.waitForVideo));
</script>

<div class="space-y-3">
  <div>
    <button
      type="button"
      class="flex w-full cursor-pointer items-center justify-between gap-2 text-left"
      aria-expanded={cookiesOpen}
      aria-controls="adv-cookies-panel"
      onclick={() => {
        cookiesOpen = !cookiesOpen;
      }}
    >
      <div class="min-w-0">
        <div class="flex items-center gap-1.5">
          <span class="font-medium">Cookies & Auth</span>
          {#if cookiesActive}
            <span
              class="border-border text-muted-foreground rounded border px-1.5 py-0.5 text-[10px] leading-none"
            >
              Active
            </span>
          {/if}
        </div>
        <p class="text-muted-foreground text-xs leading-tight">
          Read cookies from any supported browser or use a session-only cookies.txt file.
        </p>
      </div>
      <HugeiconsIcon
        icon={ArrowDown01Icon}
        size={15}
        class="text-muted-foreground shrink-0 transition-transform duration-150 {cookiesOpen
          ? 'rotate-180'
          : ''}"
      />
    </button>
    {#if cookiesOpen}
      <div id="adv-cookies-panel" class="space-y-3 pt-3">
        <div class="space-y-1.5">
          <span class="text-muted-foreground text-xs">From browser:</span>
          <ToggleGroup
            type="single"
            size="sm"
            spacing={1}
            class="max-w-full flex-wrap"
            value={selectedBrowser}
            onValueChange={(value) => {
              saveBrowserCookie(value, browserSuffixDraft);
            }}
          >
            {#each COOKIE_BROWSERS as b (b.value)}
              <ToggleGroupItem value={b.value}>{b.label}</ToggleGroupItem>
            {/each}
          </ToggleGroup>
        </div>

        {#if selectedBrowser}
          <div class="space-y-1">
            <label for="adv-browser-suffix" class="text-muted-foreground text-[11px]">
              Optional profile / keyring (e.g. <span class="font-mono">:Default</span> or
              <span class="font-mono">+kwallet</span>)
            </label>
            <Input
              id="adv-browser-suffix"
              placeholder=":Profile 1"
              class="h-7 rounded-[min(var(--radius-md),12px)] font-mono text-xs"
              bind:value={browserSuffixDraft}
              onblur={() => saveBrowserCookie(selectedBrowser, browserSuffixDraft)}
            />
          </div>
        {/if}

        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex min-w-0 items-center gap-2">
            <Button
              variant={cookiesPath ? "outline" : "default"}
              size="sm"
              class="w-fit shrink-0"
              onclick={() => {
                if (!cookiesPath) {
                  void chooseCookiesFilePath();
                } else {
                  void removeCookiesFilePath();
                }
              }}
            >
              {!cookiesPath ? "Select Cookies File" : "Remove Cookies File"}
            </Button>
            {#if cookiesPath}
              <Tooltip>
                <TooltipTrigger>
                  {#snippet child({ props })}
                    <span
                      {...props}
                      class="text-muted-foreground min-w-0 truncate font-mono text-xs"
                    >
                      {cookiesPath}
                    </span>
                  {/snippet}
                </TooltipTrigger>
                <TooltipContent>
                  <p>{cookiesPath}</p>
                </TooltipContent>
              </Tooltip>
            {/if}
          </div>
          <div class="ml-auto flex shrink-0 flex-wrap items-center gap-4">
            <Button
              variant="link"
              size="sm"
              class="text-muted-foreground hover:text-foreground decoration-foreground/50 h-auto px-0 py-0.5 text-xs underline-offset-4 hover:underline"
              onclick={() => {
                void openLink(
                  "https://chromewebstore.google.com/detail/get-cookiestxt-locally/cclelndahbckbenkjhflpdbgdldlbecc",
                );
              }}
            >
              <HugeiconsIcon icon={LinkSquare02Icon} size={15} /> Chrome Extension
            </Button>
            <Button
              variant="link"
              size="sm"
              class="text-muted-foreground hover:text-foreground decoration-foreground/50 h-auto px-0 py-0.5 text-xs underline-offset-4 hover:underline"
              onclick={() => {
                void openLink("https://addons.mozilla.org/en-US/firefox/addon/cookies-txt/");
              }}
            >
              <HugeiconsIcon icon={LinkSquare02Icon} size={15} /> Firefox Extension
            </Button>
          </div>
        </div>
      </div>
    {/if}
  </div>

  <div class="border-border/70 border-t pt-3">
    <button
      type="button"
      class="flex w-full cursor-pointer items-center justify-between gap-2 text-left"
      aria-expanded={extractorOpen}
      aria-controls="adv-extractor-panel"
      onclick={() => {
        extractorOpen = !extractorOpen;
      }}
    >
      <div class="min-w-0">
        <div class="flex items-center gap-1.5">
          <span class="font-medium">YouTube & Extractor</span>
          {#if extractorActive}
            <span
              class="border-border text-muted-foreground rounded border px-1.5 py-0.5 text-[10px] leading-none"
            >
              Active
            </span>
          {/if}
        </div>
        <p class="text-muted-foreground text-xs leading-tight">
          Player client, challenge solver, and SponsorBlock server.
        </p>
      </div>
      <HugeiconsIcon
        icon={ArrowDown01Icon}
        size={15}
        class="text-muted-foreground shrink-0 transition-transform duration-150 {extractorOpen
          ? 'rotate-180'
          : ''}"
      />
    </button>
    {#if extractorOpen}
      <div id="adv-extractor-panel" class="space-y-3 pt-3">
        <div class="space-y-1.5">
          <div class="text-sm font-medium">YouTube Player Client</div>
          <p class="text-muted-foreground text-xs leading-tight">
            {#if playerClient !== PlayerClientEnum.DEFAULT}
              Grabbr combines formats from this client and the default YouTube clients.
            {:else}
              Keep Default unless a download hits 403 blocks or missing formats.
            {/if}
          </p>
          <ToggleGroup
            type="single"
            size="sm"
            spacing={1}
            class="max-w-full flex-wrap"
            value={playerClient}
            onValueChange={(value) => {
              if (!value) return;
              void preferences.update("base.extractor.playerClient", value as PlayerClientEnum);
            }}
          >
            {#each CLIENTS as client (client.value)}
              <ToggleGroupItem value={client.value}>{client.name}</ToggleGroupItem>
            {/each}
          </ToggleGroup>
        </div>

        <div class="space-y-1.5">
          <div class="text-sm font-medium">Remote Challenge Solver</div>
          <ToggleGroup
            type="single"
            size="sm"
            spacing={1}
            value={remoteComponent}
            onValueChange={(value) => {
              if (!value) return;
              void preferences.update(
                "base.general.remoteComponents",
                value === "off" ? undefined : (value as "ejs:npm" | "ejs:github"),
              );
            }}
          >
            {#each REMOTE_COMPONENTS as rc (rc.value)}
              <ToggleGroupItem value={rc.value}>{rc.label}</ToggleGroupItem>
            {/each}
          </ToggleGroup>
        </div>

        <div class="border-border/60 space-y-2 border-t pt-2.5">
          <div class="text-sm font-medium">SponsorBlock Server</div>
          <Input
            aria-label="SponsorBlock API URL"
            placeholder="https://sponsor.ajay.app (default)"
            class="h-7 rounded-[min(var(--radius-md),12px)] font-mono text-xs"
            bind:value={sbApiDraft}
            onblur={() => {
              const trimmed = sbApiDraft.trim();
              void preferences.update("base.sponsorblock", {
                ...sb,
                sponsorblockApi: trimmed || undefined,
              });
            }}
          />
          <Input
            aria-label="SponsorBlock chapter title template"
            placeholder="Chapter title template (optional)"
            class="h-7 rounded-[min(var(--radius-md),12px)] font-mono text-xs"
            bind:value={sbTitleDraft}
            onblur={() => {
              const trimmed = sbTitleDraft.trim();
              void preferences.update("base.sponsorblock", {
                ...sb,
                sponsorblockChapterTitle: trimmed || undefined,
              });
            }}
          />
        </div>
      </div>
    {/if}
  </div>

  <div class="border-border/70 border-t pt-3">
    <button
      type="button"
      class="flex w-full cursor-pointer items-center justify-between gap-2 text-left"
      aria-expanded={waitOpen}
      aria-controls="adv-wait-panel"
      onclick={() => {
        waitOpen = !waitOpen;
      }}
    >
      <div class="min-w-0">
        <div class="flex items-center gap-1.5">
          <span class="font-medium">Wait & Scheduled Streams</span>
          {#if waitActive}
            <span
              class="border-border text-muted-foreground rounded border px-1.5 py-0.5 text-[10px] leading-none"
            >
              Active
            </span>
          {/if}
        </div>
        <p class="text-muted-foreground text-xs leading-tight">
          Wait for scheduled premieres or livestreams to begin before downloading.
        </p>
      </div>
      <HugeiconsIcon
        icon={ArrowDown01Icon}
        size={15}
        class="text-muted-foreground shrink-0 transition-transform duration-150 {waitOpen
          ? 'rotate-180'
          : ''}"
      />
    </button>
    {#if waitOpen}
      <div id="adv-wait-panel" class="space-y-1.5 pt-3">
        <label for="adv-wait-video" class="text-muted-foreground text-[11px]">
          Retry interval in seconds (e.g. <span class="font-mono">60</span> or
          <span class="font-mono">30-120</span>)
        </label>
        <Input
          id="adv-wait-video"
          placeholder="Off"
          class="h-7 rounded-[min(var(--radius-md),12px)] font-mono text-xs"
          bind:value={waitForVideoDraft}
          onblur={() => {
            void preferences.update(
              "base.general.waitForVideo",
              waitForVideoDraft.trim() || undefined,
            );
          }}
        />
      </div>
    {/if}
  </div>

  <div class="border-border/70 border-t pt-3">
    <button
      type="button"
      class="flex w-full cursor-pointer items-center justify-between gap-2 text-left"
      aria-expanded={engineOpen}
      aria-controls="adv-engine-panel"
      onclick={() => {
        engineOpen = !engineOpen;
      }}
    >
      <div class="min-w-0">
        <div class="flex items-center gap-1.5">
          <span class="font-medium">Download Engine & Retries</span>
          {#if engineActive}
            <span
              class="border-border text-muted-foreground rounded border px-1.5 py-0.5 text-[10px] leading-none"
            >
              Active
            </span>
          {/if}
        </div>
        <p class="text-muted-foreground text-xs leading-tight">
          Speed limits, parallel fragments, retries, external downloader, and raw file retention.
        </p>
      </div>
      <HugeiconsIcon
        icon={ArrowDown01Icon}
        size={15}
        class="text-muted-foreground shrink-0 transition-transform duration-150 {engineOpen
          ? 'rotate-180'
          : ''}"
      />
    </button>
    {#if engineOpen}
      <div id="adv-engine-panel" class="space-y-3 pt-3">
        <div class="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <div class="space-y-1">
            <label for="adv-limit" class="text-muted-foreground text-[11px]">Speed limit</label>
            <Input
              id="adv-limit"
              placeholder="e.g. 5M"
              class="h-7 rounded-[min(var(--radius-md),12px)] font-mono text-xs"
              bind:value={limitRateDraft}
              onblur={() => {
                void preferences.update("base.download", {
                  ...dl,
                  limitRate: limitRateDraft.trim() || undefined,
                });
              }}
            />
          </div>
          <div class="space-y-1">
            <label for="adv-throttled" class="text-muted-foreground text-[11px]">
              Throttled rate
            </label>
            <Input
              id="adv-throttled"
              placeholder="e.g. 100K"
              class="h-7 rounded-[min(var(--radius-md),12px)] font-mono text-xs"
              bind:value={throttledRateDraft}
              onblur={() => {
                void preferences.update("base.download", {
                  ...dl,
                  throttledRate: throttledRateDraft.trim() || undefined,
                });
              }}
            />
          </div>
          <div class="space-y-1">
            <label for="adv-chunk" class="text-muted-foreground text-[11px]">HTTP chunk size</label>
            <Input
              id="adv-chunk"
              placeholder="e.g. 10M"
              class="h-7 rounded-[min(var(--radius-md),12px)] font-mono text-xs"
              bind:value={httpChunkDraft}
              onblur={() => {
                void preferences.update("base.download", {
                  ...dl,
                  httpChunkSize: httpChunkDraft.trim() || undefined,
                });
              }}
            />
          </div>
        </div>

        <div class="flex flex-wrap items-center justify-between gap-2">
          <span class="text-sm font-medium">Concurrent fragments</span>
          <ToggleGroup
            type="single"
            size="sm"
            spacing={1}
            value={String(concurrentFragments)}
            onValueChange={(value) => {
              if (!value) return;
              void preferences.update("base.download", {
                ...dl,
                concurrentFragments: Number(value),
              });
            }}
          >
            {#each ["1", "4", "8", "16"] as n (n)}
              <ToggleGroupItem value={n}>{n}</ToggleGroupItem>
            {/each}
          </ToggleGroup>
        </div>

        <div class="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <div class="space-y-1">
            <label for="adv-retries" class="text-muted-foreground text-[11px]">Retries</label>
            <Input
              id="adv-retries"
              placeholder="10 or infinite"
              class="h-7 rounded-[min(var(--radius-md),12px)] font-mono text-xs"
              bind:value={retriesDraft}
              onblur={() => saveRetries(retriesDraft, "retries")}
            />
          </div>
          <div class="space-y-1">
            <label for="adv-frag-retries" class="text-muted-foreground text-[11px]">
              Fragment retries
            </label>
            <Input
              id="adv-frag-retries"
              placeholder="10 or infinite"
              class="h-7 rounded-[min(var(--radius-md),12px)] font-mono text-xs"
              bind:value={fragRetriesDraft}
              onblur={() => saveRetries(fragRetriesDraft, "fragmentRetries")}
            />
          </div>
          <div class="space-y-1">
            <label for="adv-retry-sleep" class="text-muted-foreground text-[11px]"
              >Retry sleep</label
            >
            <Input
              id="adv-retry-sleep"
              placeholder="e.g. 5 or exp=1:20"
              class="h-7 rounded-[min(var(--radius-md),12px)] font-mono text-xs"
              bind:value={retrySleepDraft}
              onblur={() => {
                void preferences.update("base.download", {
                  ...dl,
                  retrySleep: retrySleepDraft.trim() || undefined,
                });
              }}
            />
          </div>
        </div>

        <div class="space-y-2">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <span class="text-sm font-medium">External downloader</span>
            <ToggleGroup
              type="single"
              size="sm"
              spacing={1}
              value={downloader}
              onValueChange={(value) => {
                void preferences.update("base.download", {
                  ...dl,
                  downloader: value || undefined,
                });
              }}
            >
              {#each DOWNLOADERS as d (d.value)}
                <ToggleGroupItem value={d.value}>{d.label}</ToggleGroupItem>
              {/each}
            </ToggleGroup>
          </div>
          {#if downloader}
            <Input
              aria-label="External downloader arguments"
              placeholder="Downloader args (e.g. -x 8 -k 1M)"
              class="h-7 rounded-[min(var(--radius-md),12px)] font-mono text-xs"
              bind:value={downloaderArgsDraft}
              onblur={() => {
                void preferences.update("base.download", {
                  ...dl,
                  downloaderArgs: downloaderArgsDraft.trim() || undefined,
                });
              }}
            />
          {/if}
        </div>

        <div class="flex items-center justify-between gap-4">
          <div class="text-sm font-medium">Skip unavailable fragments</div>
          <Switch
            aria-label="Skip unavailable fragments"
            checked={dl?.skipUnavailableFragments !== false && !dl?.abortOnUnavailableFragments}
            onCheckedChange={(value) => {
              void preferences.update("base.download", {
                ...dl,
                skipUnavailableFragments: value,
                abortOnUnavailableFragments: !value,
              });
            }}
          />
        </div>

        <div class="flex items-center justify-between gap-4">
          <div class="min-w-0">
            <div class="text-sm font-medium">Keep intermediate video files</div>
            <p class="text-muted-foreground text-[11px] leading-tight">
              Keeps original streams after merging or converting.
            </p>
          </div>
          <Switch
            aria-label="Keep intermediate video files"
            checked={Boolean(
              preferences.data.video.custom.postProcessing.keepVideo &&
              !preferences.data.video.custom.postProcessing.noKeepVideo,
            )}
            onCheckedChange={(value) => {
              void preferences.updateMany([
                { key: "video.custom.postProcessing.keepVideo", value },
                { key: "video.custom.postProcessing.noKeepVideo", value: !value },
                { key: "audio.custom.postProcessing.keepVideo", value },
                { key: "audio.custom.postProcessing.noKeepVideo", value: !value },
              ]);
            }}
          />
        </div>
      </div>
    {/if}
  </div>

  <div class="border-border/70 border-t pt-3">
    <button
      type="button"
      class="flex w-full cursor-pointer items-center justify-between gap-2 text-left"
      aria-expanded={networkOpen}
      aria-controls="adv-network-panel"
      onclick={() => {
        networkOpen = !networkOpen;
      }}
    >
      <div class="min-w-0">
        <div class="flex items-center gap-1.5">
          <span class="font-medium">Network & Anti-bot</span>
          {#if networkActive}
            <span
              class="border-border text-muted-foreground rounded border px-1.5 py-0.5 text-[10px] leading-none"
            >
              Active
            </span>
          {/if}
        </div>
        <p class="text-muted-foreground text-xs leading-tight">
          Proxy, TLS impersonation, geo-bypass, headers, IP version, and request delays.
        </p>
      </div>
      <HugeiconsIcon
        icon={ArrowDown01Icon}
        size={15}
        class="text-muted-foreground shrink-0 transition-transform duration-150 {networkOpen
          ? 'rotate-180'
          : ''}"
      />
    </button>
    {#if networkOpen}
      <div id="adv-network-panel" class="space-y-3 pt-3">
        <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <div class="space-y-1">
            <label for="adv-proxy" class="text-muted-foreground text-[11px]">Proxy URL</label>
            <Input
              id="adv-proxy"
              placeholder="http://127.0.0.1:8080"
              class="h-7 rounded-[min(var(--radius-md),12px)] font-mono text-xs"
              bind:value={proxyDraft}
              onblur={() => {
                void preferences.update("base.network", {
                  ...net,
                  proxy: proxyDraft.trim() || undefined,
                });
              }}
            />
          </div>
          <div class="space-y-1">
            <label for="adv-impersonate" class="text-muted-foreground text-[11px]">
              Impersonate browser
            </label>
            <Input
              id="adv-impersonate"
              placeholder="e.g. chrome or firefox"
              class="h-7 rounded-[min(var(--radius-md),12px)] font-mono text-xs"
              bind:value={impersonateDraft}
              onblur={() => {
                void preferences.update("base.network", {
                  ...net,
                  impersonate: impersonateDraft.trim() || undefined,
                });
              }}
            />
          </div>
        </div>

        <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <div class="space-y-1">
            <label for="adv-geo-proxy" class="text-muted-foreground text-[11px]">
              Geo verification proxy
            </label>
            <Input
              id="adv-geo-proxy"
              placeholder="http://proxy:port"
              class="h-7 rounded-[min(var(--radius-md),12px)] font-mono text-xs"
              bind:value={geoProxyDraft}
              onblur={() => {
                void preferences.update("base.geoRestriction", {
                  ...geo,
                  geoVerificationProxy: geoProxyDraft.trim() || undefined,
                });
              }}
            />
          </div>
          <div class="space-y-1">
            <label for="adv-xff" class="text-muted-foreground text-[11px]">
              X-Forwarded-For / country
            </label>
            <Input
              id="adv-xff"
              placeholder="e.g. default or US"
              class="h-7 rounded-[min(var(--radius-md),12px)] font-mono text-xs"
              bind:value={xffDraft}
              onblur={() => {
                void preferences.update("base.geoRestriction", {
                  ...geo,
                  xff: xffDraft.trim() || undefined,
                });
              }}
            />
          </div>
        </div>

        <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <div class="space-y-1">
            <label for="adv-ua" class="text-muted-foreground text-[11px]">User-Agent</label>
            <Input
              id="adv-ua"
              placeholder="Custom User-Agent"
              class="h-7 rounded-[min(var(--radius-md),12px)] font-mono text-xs"
              bind:value={userAgentDraft}
              onblur={() => {
                void preferences.update("base.network", {
                  ...net,
                  userAgent: userAgentDraft.trim() || undefined,
                });
              }}
            />
          </div>
          <div class="space-y-1">
            <label for="adv-referer" class="text-muted-foreground text-[11px]">Referer</label>
            <Input
              id="adv-referer"
              placeholder="https://example.com/"
              class="h-7 rounded-[min(var(--radius-md),12px)] font-mono text-xs"
              bind:value={refererDraft}
              onblur={() => {
                void preferences.update("base.network", {
                  ...net,
                  referer: refererDraft.trim() || undefined,
                });
              }}
            />
          </div>
        </div>

        <div class="flex flex-wrap items-center justify-between gap-2">
          <span class="text-sm font-medium">IP version</span>
          <ToggleGroup
            type="single"
            size="sm"
            spacing={1}
            value={ipMode}
            onValueChange={(value) => {
              if (!value) return;
              void preferences.update("base.network", {
                ...net,
                forceIpv4: value === "ipv4" ? true : undefined,
                forceIpv6: value === "ipv6" ? true : undefined,
              });
            }}
          >
            {#each IP_MODES as m (m.value)}
              <ToggleGroupItem value={m.value}>{m.label}</ToggleGroupItem>
            {/each}
          </ToggleGroup>
        </div>

        <div class="grid grid-cols-2 gap-2 sm:grid-cols-5">
          <div class="space-y-1">
            <label for="adv-timeout" class="text-muted-foreground text-[11px]">Timeout (s)</label>
            <Input
              id="adv-timeout"
              type="number"
              min="1"
              placeholder="Auto"
              class="h-7 rounded-[min(var(--radius-md),12px)] font-mono text-xs"
              step="any"
              value={net?.socketTimeout ?? ""}
              onblur={(event) =>
                saveOptionalNumber(event.currentTarget, (n) => {
                  void preferences.update("base.network", { ...net, socketTimeout: n });
                })}
            />
          </div>
          <div class="space-y-1">
            <label for="adv-sleep-req" class="text-muted-foreground text-[11px]">Req sleep</label>
            <Input
              id="adv-sleep-req"
              type="number"
              min="0"
              placeholder="0"
              class="h-7 rounded-[min(var(--radius-md),12px)] font-mono text-xs"
              step="any"
              value={work?.sleepRequests ?? ""}
              onblur={(event) =>
                saveOptionalNumber(event.currentTarget, (n) => {
                  void preferences.update("base.workarounds", { ...work, sleepRequests: n });
                })}
            />
          </div>
          <div class="space-y-1">
            <label for="adv-sleep-int" class="text-muted-foreground text-[11px]">Min delay</label>
            <Input
              id="adv-sleep-int"
              type="number"
              min="0"
              placeholder="0"
              class="h-7 rounded-[min(var(--radius-md),12px)] font-mono text-xs"
              step="any"
              value={work?.sleepInterval ?? ""}
              onblur={(event) =>
                saveOptionalNumber(event.currentTarget, (n) => {
                  void preferences.update("base.workarounds", { ...work, sleepInterval: n });
                })}
            />
          </div>
          <div class="space-y-1">
            <label for="adv-sleep-max" class="text-muted-foreground text-[11px]">Max delay</label>
            <Input
              id="adv-sleep-max"
              type="number"
              min="0"
              placeholder="0"
              class="h-7 rounded-[min(var(--radius-md),12px)] font-mono text-xs"
              step="any"
              value={work?.maxSleepInterval ?? ""}
              onblur={(event) =>
                saveOptionalNumber(event.currentTarget, (n) => {
                  void preferences.update("base.workarounds", { ...work, maxSleepInterval: n });
                })}
            />
          </div>
          <div class="space-y-1">
            <label for="adv-sleep-sub" class="text-muted-foreground text-[11px]">Sub delay</label>
            <Input
              id="adv-sleep-sub"
              type="number"
              min="0"
              placeholder="0"
              class="h-7 rounded-[min(var(--radius-md),12px)] font-mono text-xs"
              step="any"
              value={work?.sleepSubtitles ?? ""}
              onblur={(event) =>
                saveOptionalNumber(event.currentTarget, (n) => {
                  void preferences.update("base.workarounds", { ...work, sleepSubtitles: n });
                })}
            />
          </div>
        </div>

        <div class="flex items-center justify-between gap-4">
          <div class="text-sm font-medium">Ignore SSL certificate errors</div>
          <Switch
            aria-label="Ignore SSL certificate errors"
            checked={Boolean(work?.noCheckCertificates)}
            onCheckedChange={(value) => {
              void preferences.update("base.workarounds", {
                ...work,
                noCheckCertificates: value,
              });
            }}
          />
        </div>
      </div>
    {/if}
  </div>

  {#if isDev}
    <div class="border-border/70 border-t pt-3">
      <div class="flex items-center justify-between gap-3">
        <div class="min-w-0">
          <div class="font-medium">Command Preview</div>
          <p class="text-muted-foreground text-xs leading-tight">
            View the exact yt-dlp command built from your current preferences.
          </p>
        </div>
        <Button
          size="sm"
          class="shrink-0"
          disabled={previewLoading}
          onclick={() => void loadCommandPreview()}
        >
          {#if previewLoading}
            <Spinner class="size-3.5" />
          {:else}
            Preview
          {/if}
        </Button>
      </div>
    </div>
  {/if}
</div>

{#if isDev}
  <Dialog
    open={previewOpen}
    onOpenChange={(next) => {
      previewOpen = next;
    }}
  >
    <DialogContent class="sm:max-w-xl">
      <DialogHeader>
        <DialogTitle>Command Preview</DialogTitle>
        <DialogDescription class="text-xs leading-tight">
          Preview with a sample URL. Proxy credentials, browser profiles, cookies and downloader
          arguments are hidden.
        </DialogDescription>
      </DialogHeader>
      <ScrollArea
        type="scroll"
        class="border-border bg-muted/40 rounded-lg border"
        viewportClass="max-h-72"
      >
        <pre
          class="text-muted-foreground p-3 font-mono text-[11px] leading-snug break-all whitespace-pre-wrap">{commandPreview}</pre>
      </ScrollArea>
      <DialogFooter>
        <Button variant="outline" size="sm" onclick={() => void copyCommandPreview()}>Copy</Button>
        <Button
          size="sm"
          onclick={() => {
            previewOpen = false;
          }}
        >
          Close
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
{/if}
