<script lang="ts">
  import apple from "simple-icons/icons/apple.svg?inline";
  import linux from "simple-icons/icons/linux.svg?inline";

  import type { PlatformOS } from "#lib/releases.js";

  let { os, size = 21 }: { os: PlatformOS; size?: number } = $props();
</script>

{#if os === "windows"}
  <svg aria-hidden="true" width={size} height={size} fill="currentColor" viewBox="0 0 24 24">
    <path
      d="M1 1h10.25v10.25H1zm11.75 0H23v10.25H12.75zM1 12.75h10.25V23H1zm11.75 0H23V23H12.75z"
    />
  </svg>
{:else}
  <span
    aria-hidden="true"
    style:width="{size}px"
    style:height="{size}px"
    style:mask-image={'url("' + (os === "macos" ? apple : linux) + '")'}
  ></span>
{/if}

<style>
  span {
    display: block;
    background: currentColor;
    mask-size: contain;
    mask-repeat: no-repeat;
    mask-position: center;
  }
</style>
