<script lang="ts">
  import Link02Icon from "@hugeicons/core-free-icons/Link02Icon";
  import Share03Icon from "@hugeicons/core-free-icons/Share03Icon";
  import Tick02Icon from "@hugeicons/core-free-icons/Tick02Icon";
  import { onDestroy } from "svelte";

  import Icon from "./icon.svelte";

  // Only mounted after a mobile browser has been detected.
  const url = window.location.href;
  let copied = $state(false);
  let manual = $state(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  onDestroy(() => clearTimeout(timer));

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      manual = false;
      copied = true;
      clearTimeout(timer);
      timer = setTimeout(() => (copied = false), 2500);
    } catch {
      copied = false;
      manual = true;
    }
  }

  async function share() {
    try {
      await navigator.share({ title: "Download Grabbr", url });
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError")) manual = true;
    }
  }
</script>

<div class="mt-7 flex flex-wrap gap-3">
  <button class="action primary" type="button" onclick={copy} aria-live="polite">
    <Icon icon={copied ? Tick02Icon : Link02Icon} size={20} />
    {copied ? "Link copied" : "Copy link"}
  </button>
  {#if typeof navigator.share === "function"}
    <button class="action outline-action" type="button" onclick={share}>
      <Icon icon={Share03Icon} size={20} /> Share
    </button>
  {/if}
</div>

<div aria-live="polite">
  {#if manual}
    <label class="mt-5 block text-sm" for="download-link">
      Copy this link to send it to your computer.
    </label>
    <input
      id="download-link"
      type="text"
      value={url}
      readonly
      onfocus={(event) => event.currentTarget.select()}
      class="mt-2 w-full rounded-lg border border-(--rule) p-3 text-base"
    />
  {/if}
</div>
