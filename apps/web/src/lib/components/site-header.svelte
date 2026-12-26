<script lang="ts">
  import { resolve } from "$app/paths";
  import { page } from "$app/state";
  import ArrowLeft02Icon from "@hugeicons/core-free-icons/ArrowLeft02Icon";
  import ArrowUpRight01Icon from "@hugeicons/core-free-icons/ArrowUpRight01Icon";
  import Moon02Icon from "@hugeicons/core-free-icons/Moon02Icon";
  import Sun02Icon from "@hugeicons/core-free-icons/Sun02Icon";

  import appIcon from "#lib/assets/grabbr-icon.png";
  import { REPO_URL } from "#lib/releases.js";

  import Icon from "./icon.svelte";

  const isDownload = $derived(page.route.id === "/download");

  function toggleTheme() {
    const dark = document.documentElement.classList.toggle("dark");
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute("content", dark ? "#1a1917" : "#f8f6ef");
    try {
      localStorage.setItem("mode-watcher-mode", dark ? "dark" : "light");
    } catch {
      // The switch still works for this visit if storage is unavailable.
    }
  }
</script>

<header class="wrap">
  <a href={resolve("/")} class="wordmark" aria-label="Grabbr home">
    <img src={appIcon} alt="" width="42" height="42" />
    Grabbr
  </a>

  <nav class="flex items-center" aria-label="Main">
    <a class="text-link anchor" href="{resolve('/')}#features">Features</a>
    <a class="text-link anchor" href="{resolve('/')}#faq">FAQ</a>
    <a class="text-link repo" href={REPO_URL} target="_blank" rel="noopener noreferrer">
      GitHub <Icon icon={ArrowUpRight01Icon} size={21} class="-mr-1" />
    </a>
    <button type="button" class="theme" onclick={toggleTheme}>
      <span class="dark:hidden">
        <Icon icon={Moon02Icon} size={20} />
        <span class="sr-only">Switch to dark theme</span>
      </span>
      <span class="hidden dark:block">
        <Icon icon={Sun02Icon} size={21} />
        <span class="sr-only">Switch to light theme</span>
      </span>
    </button>
    {#if isDownload}
      <a class="action" href={resolve("/")}>
        <Icon icon={ArrowLeft02Icon} size={18} /> Home
      </a>
    {:else}
      <a class="action" href={resolve("/download")}>Download</a>
    {/if}
  </nav>
</header>

<style>
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding-block: 1.5rem;
    border-bottom: 1px solid var(--rule);
  }

  .wordmark {
    display: inline-flex;
    align-items: center;
    gap: 0.25em;
    font-weight: 810;
    font-size: 2.05rem;
    letter-spacing: -0.055em;
    line-height: 1;
  }

  nav {
    font-size: 0.96rem;
    gap: clamp(1rem, 2.6vw, 2.6rem);
  }

  .theme {
    display: grid;
    place-items: center;
    width: 2.625rem;
    height: 2.625rem;
    border-radius: 100%;
    margin-inline: -0.5rem -1rem;
    transition: background-color 140ms ease;
  }

  .action {
    min-height: 2.625rem;
    padding: 0.6rem 1.35rem;
    font-size: 0.95rem;
    gap: 0.5rem;
  }

  @media (hover: hover) and (pointer: fine) {
    .theme:hover {
      background: var(--soft);
    }
  }

  @media (max-width: 48rem) {
    header {
      padding-block: 1rem;
    }
    .wordmark {
      font-size: 1.65rem;
    }
    .wordmark img {
      width: 2.15rem;
    }
    .action {
      font-size: 0.875rem;
      min-height: 2.5rem;
      padding-inline: 1rem;
    }
    .theme {
      margin: 0;
    }
    nav {
      gap: 0.75rem;
    }
  }

  @media (max-width: 40rem) {
    .anchor {
      display: none;
    }
  }

  @media (max-width: 32rem) {
    .repo {
      display: none;
    }
    nav {
      gap: 0.35rem;
    }
  }
</style>
