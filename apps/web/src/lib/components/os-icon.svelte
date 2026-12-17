<script lang="ts">
  import AppleIcon from "@hugeicons/core-free-icons/AppleIcon";
  import ComputerTerminal01Icon from "@hugeicons/core-free-icons/ComputerTerminal01Icon";
  import SmartPhone01Icon from "@hugeicons/core-free-icons/SmartPhone01Icon";
  import WindowsNewIcon from "@hugeicons/core-free-icons/WindowsNewIcon";

  import Icon from "#lib/components/icon.svelte";
  import type { DetectedOS } from "#lib/platform.js";

  let {
    os,
    class: className = "size-5",
  }: {
    os: DetectedOS;
    class?: string;
  } = $props();

  const icon = $derived.by(() => {
    switch (os) {
      case "macos":
        return AppleIcon;
      case "windows":
        return WindowsNewIcon;
      case "linux":
        return ComputerTerminal01Icon;
      case "mobile":
        return SmartPhone01Icon;
      default:
        return ComputerTerminal01Icon;
    }
  });
</script>

<Icon {icon} class={className} />
