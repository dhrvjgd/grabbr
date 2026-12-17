<script lang="ts">
  import type { SVGAttributes } from "svelte/elements";

  export type IconSvgObject =
    | readonly (readonly [string, { readonly [key: string]: string | number }])[]
    | [string, { [key: string]: string | number }][];

  interface Props extends SVGAttributes<SVGSVGElement> {
    icon: IconSvgObject;
    size?: string | number;
    class?: string;
  }

  let { icon, size = 24, class: className = "", ...restProps }: Props = $props();

  const toSvgAttrs = (raw: {
    readonly [key: string]: string | number;
  }): Record<string, string | number> => {
    const out: Record<string, string | number> = {};
    for (const [k, v] of Object.entries(raw)) {
      if (k === "key") continue;
      const kebab = k.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();
      out[kebab] = v;
    }
    return out;
  };
</script>

<svg
  xmlns="http://www.w3.org/2000/svg"
  width={size}
  height={size}
  viewBox="0 0 24 24"
  fill="none"
  color="currentColor"
  class={className}
  aria-hidden="true"
  {...restProps}
>
  {#each icon as [tag, attrs], index (attrs["key"] ?? index)}
    <svelte:element this={tag} {...toSvgAttrs(attrs)} />
  {/each}
</svg>
