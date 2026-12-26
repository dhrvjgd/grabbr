<script lang="ts">
  import { PlayerClientEnum } from "@grabbr/shared/ytdlp";
  import { LinkSquare02Icon } from "@hugeicons/core-free-icons";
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

  const BROWSERS = [
    { value: "", label: "None" },
    { value: "chrome", label: "Chrome" },
    { value: "firefox", label: "Firefox" },
    { value: "edge", label: "Edge" },
    { value: "brave", label: "Brave" },
    { value: "safari", label: "Safari" },
  ] as const;

  const cookiesPath = $derived(preferences.data.base.filesystem.cookies ?? "");
  const cookiesFromBrowser = $derived(preferences.data.base.filesystem.cookiesFromBrowser ?? "");
  const playerClient = $derived(
    preferences.data.base.extractor?.playerClient ?? PlayerClientEnum.DEFAULT,
  );
  const proxyValue = $derived(preferences.data.base.network?.proxy ?? "");
  const limitRateValue = $derived(preferences.data.base.download?.limitRate ?? "");
  const concurrentFragments = $derived(preferences.data.base.download?.concurrentFragments ?? 1);

  let proxyDraft = $state("");
  let limitRateDraft = $state("");
  let commandPreview = $state("");
  let previewLoading = $state(false);
  let previewOpen = $state(false);

  $effect(() => {
    proxyDraft = proxyValue;
  });
  $effect(() => {
    limitRateDraft = limitRateValue;
  });

  const chooseCookiesFilePath = async () => {
    try {
      const selectedFilePath = await rpc.request.selectFile({
        extensions: ["txt"],
      });
      if (selectedFilePath) {
        await preferences.update("base.filesystem.cookies", selectedFilePath);
        toast.success("Cookies File Selected");
      }
    } catch {
      toast.error("Failed to select cookies file");
    }
  };

  const removeCookiesFilePath = async () => {
    await preferences.update("base.filesystem.cookies", "");
  };

  const saveProxy = () => {
    const trimmed = proxyDraft.trim();
    if (trimmed === proxyValue) return;
    void preferences.update("base.network", {
      ...preferences.data.base.network,
      proxy: trimmed || undefined,
    });
  };

  const saveLimitRate = () => {
    const trimmed = limitRateDraft.trim();
    if (trimmed === limitRateValue) return;
    void preferences.update("base.download", {
      ...preferences.data.base.download,
      limitRate: trimmed || undefined,
    });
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
</script>

<div class="space-y-4">
  <div class="space-y-1.5">
    <div>
      <div class="font-medium">YouTube Player Client</div>
      <p class="text-muted-foreground text-xs leading-tight">
        Choose which YouTube client yt-dlp requests formats from. Keep Default unless a download
        hits 403 blocks or missing formats.
      </p>
    </div>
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

  <div class="space-y-2 border-t pt-4">
    <div>
      <div class="font-medium">Network & Speed</div>
      <p class="text-muted-foreground text-xs leading-tight">
        Optional proxy URL, bandwidth cap (e.g. <span class="font-mono">2M</span>,
        <span class="font-mono">500K</span>), and parallel fragments.
      </p>
    </div>
    <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
      <Input
        aria-label="Proxy URL"
        placeholder="http://127.0.0.1:8080"
        class="h-7 rounded-[min(var(--radius-md),12px)] font-mono text-xs"
        bind:value={proxyDraft}
        onblur={saveProxy}
        onkeydown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
      />
      <Input
        aria-label="Speed limit"
        placeholder="Limit rate (e.g. 5M)"
        class="h-7 rounded-[min(var(--radius-md),12px)] font-mono text-xs"
        bind:value={limitRateDraft}
        onblur={saveLimitRate}
        onkeydown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
      />
    </div>
    <div class="flex items-center gap-2">
      <span class="text-muted-foreground text-xs">Concurrent fragments:</span>
      <ToggleGroup
        type="single"
        size="sm"
        spacing={1}
        value={String(concurrentFragments)}
        onValueChange={(value) => {
          if (!value) return;
          void preferences.update("base.download", {
            ...preferences.data.base.download,
            concurrentFragments: Number(value),
          });
        }}
      >
        {#each ["1", "4", "8", "16"] as n (n)}
          <ToggleGroupItem value={n}>{n}</ToggleGroupItem>
        {/each}
      </ToggleGroup>
    </div>
  </div>

  <div class="space-y-2 border-t pt-4">
    <div>
      <div class="font-medium">Cookies</div>
      <p class="text-muted-foreground text-xs leading-tight">
        Read cookies directly from a browser, or select a cookies.txt file (remembered for this
        session only for security).
      </p>
    </div>
    <div class="space-y-1">
      <span class="text-muted-foreground text-xs">From browser:</span>
      <ToggleGroup
        type="single"
        size="sm"
        spacing={1}
        class="max-w-full flex-wrap"
        value={cookiesFromBrowser}
        onValueChange={(value) => {
          void preferences.update("base.filesystem.cookiesFromBrowser", value || undefined);
        }}
      >
        {#each BROWSERS as b (b.value)}
          <ToggleGroupItem value={b.value}>{b.label}</ToggleGroupItem>
        {/each}
      </ToggleGroup>
    </div>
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
              <span {...props} class="text-muted-foreground min-w-0 truncate font-mono text-xs">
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
    <div class="flex flex-wrap gap-4">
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
  <div class="border-t pt-4">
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
</div>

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
        Exact yt-dlp command for your current preferences (uses a placeholder URL; proxy passwords
        are redacted).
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
