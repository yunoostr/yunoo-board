import { mergeProps } from "@base-ui/react/merge-props";
import { useRender } from "@base-ui/react/use-render";

import { cn } from "~/lib/utils";

/** A button of a page, as tall as its tabs. `primary` is the one thing a page is for. */
export function PageButton({
  primary = false,
  className,
  render,
  ...props
}: useRender.ComponentProps<"button"> & { readonly primary?: boolean }) {
  const defaultProps = {
    className: cn(
      "inline-flex h-(--nd-control-height) shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-nd-control border px-2.5 text-nd-control whitespace-nowrap outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-3.5 [&_svg]:shrink-0",
      primary
        ? "border-transparent bg-primary font-medium text-primary-foreground hover:bg-primary/90"
        : "border-nd-line-input bg-nd-control text-nd-text hover:bg-nd-selected",
      className,
    ),
    "data-slot": "nd-page-button",
    type: render ? undefined : ("button" as const),
  };
  return useRender({
    defaultTagName: "button",
    props: mergeProps<"button">(defaultProps, props),
    render,
  });
}
