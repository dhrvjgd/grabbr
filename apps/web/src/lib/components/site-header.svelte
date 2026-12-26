<script lang="ts">
  import { resolve } from "$app/paths";
  import { page } from "$app/state";
  import GithubIcon from "@hugeicons/core-free-icons/GithubIcon";
  import Moon02Icon from "@hugeicons/core-free-icons/Moon02Icon";
  import Sun02Icon from "@hugeicons/core-free-icons/Sun02Icon";
  import { mode, setMode } from "mode-watcher";
  import { flushSync } from "svelte";

  import grabbrIcon from "#lib/assets/grabbr-icon.png";
  import Icon from "#lib/components/icon.svelte";
  import { Button } from "#lib/components/ui/button/index.js";
  import { REPO_URL } from "#lib/releases.js";

  const pathname = $derived(page.url.pathname);
  const isDownload = $derived(pathname === "/download" || pathname.startsWith("/download/"));

  // Circle-reveal theme toggle: the new theme expands as a clip-path circle
  // from the click point (1600ms ease-out). Falls back to an instant swap
  // without View Transitions or with reduced motion.
  const toggleTheme = (event: MouseEvent): void => {
    const next = mode.current === "light" ? "dark" : "light";
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduceMotion || !document.startViewTransition) {
      setMode(next);
      return;
    }
    const x = event.clientX;
    const y = event.clientY;
    const transition = document.startViewTransition(() => {
      flushSync(() => setMode(next));
    });
    transition.ready
      .then(() => {
        const radius = Math.hypot(
          Math.max(x, window.innerWidth - x),
          Math.max(y, window.innerHeight - y),
        );
        document.documentElement.animate(
          {
            clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`],
          },
          {
            duration: 1600,
            easing: "cubic-bezier(0.22, 1, 0.36, 1)",
            pseudoElement: "::view-transition-new(root)",
          },
        );
      })
      .catch(() => {
        // Transition was interrupted; the theme already swapped.
      });
  };
</script>

<header class="border-border bg-background/85 sticky top-0 z-40 border-b backdrop-blur-md">
  <div class="mx-auto flex h-16 w-full max-w-7xl items-center justify-between gap-4 px-5 sm:px-10">
    <a
      href={resolve("/")}
      class="inline-flex items-center gap-2.5 transition-opacity hover:opacity-75"
    >
      <img src={grabbrIcon} alt="" width="28" height="28" class="size-7 rounded-sm" />
      <span class="font-mono text-[15px] font-bold tracking-tight uppercase">
        Grabbr<span class="sr-only">&nbsp;home</span>
      </span>
    </a>

    <div class="flex items-center gap-1.5">
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={mode.current === "light" ? "Switch to dark theme" : "Switch to light theme"}
        onclick={toggleTheme}
        class="text-muted-foreground hover:text-foreground"
      >
        {#if mode.current === "light"}
          <Icon icon={Moon02Icon} />
        {:else}
          <Icon icon={Sun02Icon} />
        {/if}
      </Button>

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

      {#if !isDownload}
        <Button href={resolve("/download")} variant="brand" size="sm" class="ml-2">Download</Button>
      {/if}
    </div>
  </div>
</header>
