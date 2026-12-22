<script lang="ts">
  import { ScrollArea as ScrollAreaPrimitive } from "bits-ui";

  import { cn, type WithoutChild } from "#lib/utils.js";

  let {
    ref = $bindable(null),
    class: className,
    orientation = "vertical",
    children,
    ...restProps
  }: WithoutChild<ScrollAreaPrimitive.ScrollbarProps> = $props();
</script>

<ScrollAreaPrimitive.Scrollbar
  bind:ref
  data-slot="scroll-area-scrollbar"
  data-orientation={orientation}
  {orientation}
  class={cn(
    "data-[state=visible]:animate-in data-[state=visible]:fade-in-0 data-[state=hidden]:animate-out data-[state=hidden]:fade-out-0 flex touch-none p-px transition-colors duration-150 select-none",
    orientation === "vertical" && "h-full w-2 border-l border-l-transparent py-2.5",
    orientation === "horizontal" && "h-2 flex-col border-t border-t-transparent px-2.5",
    className,
  )}
  {...restProps}
>
  {@render children?.()}
  <ScrollAreaPrimitive.Thumb
    data-slot="scroll-area-thumb"
    class="bg-foreground/20 hover:bg-foreground/35 relative flex-1 rounded-full transition-colors"
  />
</ScrollAreaPrimitive.Scrollbar>
