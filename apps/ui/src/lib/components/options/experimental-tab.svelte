<script lang="ts">
  import { PlayerClientEnum } from "@grabbr/shared/ytdlp";
  import { LinkSquare02Icon } from "@hugeicons/core-free-icons";
  import { HugeiconsIcon } from "@hugeicons/svelte";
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
        name: "Text File",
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
    <div class="space-y-0.5">
      <div class="font-medium">Spoof YouTube Client</div>
      <p class="text-muted-foreground text-xs leading-relaxed">
        Fixes playback issues for most users by requesting a compatible video stream. If you are a
        YouTube Premium user, this setting may not be required.
      </p>
    </div>
    <ToggleGroup
      type="single"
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
  <div class="space-y-2">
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
</div>
