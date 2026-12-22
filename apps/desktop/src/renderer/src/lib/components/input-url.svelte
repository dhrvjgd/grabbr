<script lang="ts">
  import { isValidUrl, normalizeMediaUrl } from "@grabbr/shared/url";
  import { ClipboardPaste } from "@hugeicons/core-free-icons";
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

  const pasteLink = async () => {
    try {
      const rawText = (await navigator.clipboard.readText()).trim();
      if (!isValidUrl(rawText)) {
        toast.warning("Invalid URL", { id: "invalid-url", richColors: true });
        return;
      }

      url = normalizeMediaUrl(rawText);
    } catch {
      toast.warning("Could not read clipboard — try Cmd/Ctrl+V", {
        id: "invalid-url",
        richColors: true,
      });
    }
  };
</script>

<ContextMenu>
  <ContextMenuTrigger>
    <Input
      id="url"
      placeholder="Enter or Paste YouTube/Instagram URL"
      class="h-8 rounded-[12px] border-black/10 bg-white/80 font-mono text-xs font-medium shadow-sm backdrop-blur-xl md:text-xs dark:border-white/12 dark:bg-neutral-900/75"
      {disabled}
      bind:value={url}
      onkeydown={(event) => {
        if (event.key === "Enter" && url.trim().length > 0) {
          event.preventDefault();
          onSubmit?.();
        }
      }}
    />
  </ContextMenuTrigger>
  <ContextMenuContent>
    <ContextMenuItem {disabled} onSelect={pasteLink}>
      <HugeiconsIcon icon={ClipboardPaste} /> Paste
    </ContextMenuItem>
  </ContextMenuContent>
</ContextMenu>
