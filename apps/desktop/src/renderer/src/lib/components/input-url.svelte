<script lang="ts">
  import { parseMediaUrls } from "@grabbr/shared/url";
  import { Cancel01Icon, ClipboardPaste } from "@hugeicons/core-free-icons";
  import { HugeiconsIcon } from "@hugeicons/svelte";
  import { toast } from "svelte-sonner";

  import {
    ContextMenu,
    ContextMenuContent,
    ContextMenuItem,
    ContextMenuTrigger,
  } from "./ui/context-menu";
  import { Input } from "./ui/input";

  let {
    url = $bindable(""),
    onSubmit,
    disabled = false,
  }: { url: string; onSubmit?: () => void; disabled?: boolean } = $props();

  const setLinks = (text: string) => {
    const urls = parseMediaUrls(text);
    if (!urls.length) {
      toast.warning("No valid URLs found", { id: "invalid-url", richColors: true });
      return;
    }
    url = urls.join(" ");
  };

  const pasteLink = async () => {
    try {
      const rawText = (await navigator.clipboard.readText()).trim();
      if (!rawText) return;
      setLinks(rawText);
    } catch {
      const isMac = typeof navigator !== "undefined" && /mac/i.test(navigator.platform);
      toast.warning(`Could not read clipboard. Press ${isMac ? "Cmd" : "Ctrl"}+V instead.`, {
        id: "invalid-url",
        richColors: true,
      });
    }
  };
</script>

<ContextMenu>
  <ContextMenuTrigger class="block w-full">
    <div class="relative flex items-center">
      <Input
        id="url"
        aria-label="Media URL"
        placeholder="Enter or paste a video, audio, or playlist URL"
        class="h-8 rounded-[12px] border-black/10 bg-white/80 pr-16 font-mono text-xs font-medium shadow-sm backdrop-blur-xl md:text-xs dark:border-white/12 dark:bg-neutral-900/75"
        {disabled}
        bind:value={url}
        onpaste={(event) => {
          const text = event.clipboardData?.getData("text/plain");
          if (text && /[\r\n]/.test(text)) {
            event.preventDefault();
            setLinks(text);
          }
        }}
        onkeydown={(event) => {
          if (event.key === "Enter" && url.trim().length > 0) {
            event.preventDefault();
            onSubmit?.();
          }
        }}
      />
      <div class="absolute right-1 flex items-center gap-0.5">
        {#if url.length > 0 && !disabled}
          <button
            type="button"
            aria-label="Clear URL"
            class="text-muted-foreground hover:text-foreground inline-flex size-6 items-center justify-center rounded-md hover:bg-black/5 dark:hover:bg-white/10"
            onclick={() => {
              url = "";
            }}
          >
            <HugeiconsIcon icon={Cancel01Icon} size={13} />
          </button>
        {/if}
        <button
          type="button"
          aria-label="Paste URL"
          {disabled}
          class="text-muted-foreground hover:text-foreground inline-flex size-6 items-center justify-center rounded-md hover:bg-black/5 disabled:opacity-50 dark:hover:bg-white/10"
          onclick={() => void pasteLink()}
        >
          <HugeiconsIcon icon={ClipboardPaste} size={13} />
        </button>
      </div>
    </div>
  </ContextMenuTrigger>
  <ContextMenuContent class="min-w-24">
    <ContextMenuItem {disabled} onSelect={pasteLink}>
      <HugeiconsIcon icon={ClipboardPaste} /> Paste
    </ContextMenuItem>
  </ContextMenuContent>
</ContextMenu>
