<script lang="ts">
  import {
    hasJsRuntimeFlag,
    hasUnbalancedQuotes,
    parseCustomYtDlpArgs,
    PlayerClientEnum,
    stripJsRuntimeFlags,
  } from "@grabbr/shared/ytdlp";
  import { LinkSquare02Icon } from "@hugeicons/core-free-icons";
  import { HugeiconsIcon } from "@hugeicons/svelte";
  import { onDestroy, onMount } from "svelte";
  import { toast } from "svelte-sonner";

  import { Button } from "#lib/components/ui/button";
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

  const cookiesPath = $derived(preferences.data.base.filesystem.cookies ?? "");
  const playerClient = $derived(
    preferences.data.base.extractor?.playerClient ?? PlayerClientEnum.DEFAULT,
  );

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

  const savedCustomArgs = $derived(preferences.data.base.general.customArgs ?? "");
  let customArgsDraft = $state("");
  let saveArgsTimer: ReturnType<typeof setTimeout> | undefined;

  // Only sync the draft when the saved value changes externally (load,
  // reset). Syncing on our own saves would clobber in-progress typing and
  // jump the textarea cursor.
  let lastFlushed = "";
  $effect(() => {
    if (savedCustomArgs !== lastFlushed) {
      lastFlushed = savedCustomArgs;
      customArgsDraft = savedCustomArgs;
    }
  });

  const flushCustomArgs = (raw: string): void => {
    clearTimeout(saveArgsTimer);
    saveArgsTimer = undefined;
    const normalized = raw.trim();
    if (normalized === savedCustomArgs) return;
    lastFlushed = normalized;
    void preferences.update("base.general.customArgs", normalized);
  };

  const scheduleCustomArgsSave = (raw: string): void => {
    clearTimeout(saveArgsTimer);
    saveArgsTimer = setTimeout(() => {
      flushCustomArgs(raw);
    }, 150);
  };

  const unclosedQuote = $derived(hasUnbalancedQuotes(customArgsDraft));
  const parsedCustomArgs = $derived(parseCustomYtDlpArgs(customArgsDraft));
  const jsRuntimeIgnored = $derived(hasJsRuntimeFlag(parsedCustomArgs));
  const customArgsActive = $derived(stripJsRuntimeFlags(parsedCustomArgs).length > 0);

  onMount(() => {
    const flushPending = () => {
      if (saveArgsTimer) {
        flushCustomArgs(customArgsDraft);
      }
    };
    window.addEventListener("pagehide", flushPending);
    return () => {
      window.removeEventListener("pagehide", flushPending);
    };
  });

  onDestroy(() => {
    if (saveArgsTimer) {
      flushCustomArgs(customArgsDraft);
    }
  });

  const openLink = async (url: string) => {
    try {
      await rpc.request.openExternalUrl({ url });
    } catch {
      toast.error("Failed to open link");
    }
  };
</script>

<div class="space-y-4">
  <div class={["space-y-1.5", customArgsActive && "opacity-50"]}>
    <div class="space-y-0.5">
      <div class="font-medium">YouTube Player Client</div>
      <p class="text-muted-foreground text-xs leading-relaxed">
        Choose which YouTube client yt-dlp requests formats from. Keep Default unless a download
        hits 403 blocks or missing formats.
      </p>
    </div>
    <ToggleGroup
      type="single"
      spacing={1}
      class="max-w-full flex-wrap"
      disabled={customArgsActive}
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
  <div class={["space-y-2", customArgsActive && "opacity-50"]}>
    <div class="space-y-0.5">
      <div class="font-medium">Custom Cookies</div>
      <p class="text-muted-foreground text-xs leading-relaxed">
        For security, selected cookies.txt is remembered for this session only.
      </p>
    </div>
    <div class="flex min-w-0 items-center gap-2">
      <Button
        variant="outline"
        class="w-fit shrink-0"
        disabled={customArgsActive}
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
            "https://chrome.google.com/webstore/detail/get-cookiestxt-locally/cclelndahbckbenkjhflpdbgdldlbecc",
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
  <div class="space-y-2">
    <div class="space-y-0.5">
      <div class="flex items-center justify-between gap-2">
        <div class="font-medium">Custom yt-dlp Args</div>
        {#if customArgsDraft}
          <Button
            variant="ghost"
            size="sm"
            class="text-muted-foreground hover:text-foreground h-6 px-2 text-xs"
            onclick={() => {
              customArgsDraft = "";
              flushCustomArgs("");
            }}
          >
            Clear
          </Button>
        {/if}
      </div>
      <p class="text-muted-foreground text-xs leading-relaxed">
        Ignores all app preferences and runs yt-dlp with only these flags. Leave empty to use app
        settings. Warning: flags such as <span class="font-mono">--exec</span> run shell commands on this
        device.
      </p>
    </div>
    <textarea
      rows={3}
      spellcheck={false}
      aria-invalid={unclosedQuote}
      class="dark:bg-input/30 border-input aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive dark:aria-invalid:border-destructive/50 placeholder:text-muted-foreground max-h-36 min-h-[72px] w-full min-w-0 resize-y rounded-lg border bg-transparent px-2.5 py-2 font-mono text-xs leading-relaxed transition-colors outline-none aria-invalid:ring-3"
      placeholder={'-f "bv+ba/best"\n--merge-output-format mkv\n--concurrent-fragments 4'}
      bind:value={customArgsDraft}
      oninput={() => {
        scheduleCustomArgsSave(customArgsDraft);
      }}
      onblur={() => {
        flushCustomArgs(customArgsDraft);
      }}
      onkeydown={(event) => {
        if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
          flushCustomArgs(customArgsDraft);
        }
      }}></textarea>
    {#if unclosedQuote}
      <p class="text-destructive text-xs">Unclosed quote detected in custom arguments.</p>
    {/if}
    {#if jsRuntimeIgnored}
      <p class="text-muted-foreground text-xs">
        <span class="font-mono">--js-runtimes</span> and
        <span class="font-mono">--no-js-runtimes</span> are ignored. Grabbr always uses its
        bundled Node runtime.
      </p>
    {/if}
  </div>
</div>
