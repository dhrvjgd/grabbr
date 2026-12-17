<script lang="ts">
  import { resolve } from "$app/paths";
  import { page } from "$app/state";
  import GithubIcon from "@hugeicons/core-free-icons/GithubIcon";
  import Moon02Icon from "@hugeicons/core-free-icons/Moon02Icon";
  import Sun02Icon from "@hugeicons/core-free-icons/Sun02Icon";
  import { mode, toggleMode } from "mode-watcher";

  import grabbrIcon from "#lib/assets/grabbr-icon.png";
  import Icon from "#lib/components/icon.svelte";
  import { Button } from "#lib/components/ui/button/index.js";
  import { REPO_URL } from "#lib/releases.js";

  const pathname = $derived(page.url.pathname);
  const isDownload = $derived(pathname === "/download" || pathname.startsWith("/download/"));
</script>

<header class="w-full">
  <div class="mx-auto flex max-w-6xl items-center justify-between px-6 py-6 sm:px-10">
    <a
      href={resolve("/")}
      class="inline-flex items-center gap-2.5 transition-opacity hover:opacity-75"
    >
      <img
        src={grabbrIcon}
        alt="Grabbr"
        width="24"
        height="24"
        class="size-6 rounded-[6px]"
      />
      <span class="text-sm font-medium tracking-tight">Grabbr</span>
    </a>

    <div class="flex items-center gap-1">
      <Button
        href={REPO_URL}
        target="_blank"
        rel="noopener noreferrer"
        variant="ghost"
        size="icon-sm"
        aria-label="Grabbr on GitHub"
        class="text-muted-foreground hover:text-foreground"
      >
        <Icon icon={GithubIcon} />
      </Button>

      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Toggle color theme"
        onclick={toggleMode}
        class="text-muted-foreground hover:text-foreground"
      >
        {#if mode.current === "light"}
          <Icon icon={Moon02Icon} />
        {:else}
          <Icon icon={Sun02Icon} />
        {/if}
      </Button>

      {#if !isDownload}
        <Button href={resolve("/download")} size="sm" class="ml-2">
          Download
        </Button>
      {/if}
    </div>
  </div>
</header>
