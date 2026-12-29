import { cn } from "~/lib/utils";
import { BundledLogo, isBundled } from "../atelier/apps/AppLogo";

/** The apps the window shows as examples, in order. */
export const SHOWN_LOGOS: ReadonlyArray<string> = [
  "gmail",
  "slack",
  "notion",
  "hubspot",
  "googledrive",
  "googlecalendar",
  "figma",
  "salesforce",
];

/** Composio's blue mark on its black tile. */
export function ComposioTile(props: { readonly className?: string }) {
  return <BundledLogo slug="composio" className={cn("shrink-0", props.className)} />;
}

/** The mark at the size of a menu's line icons, which menus only size when they are an svg. */
export function ComposioIcon(props: { readonly className?: string }) {
  return <ComposioTile className={cn("size-4", props.className)} />;
}

/** An app's logo on a tile, or its initial when Yunoo has no logo for it. */
export function AppTile(props: {
  readonly slug: string;
  /** Needed for an app outside `SHOWN_LOGOS`. */
  readonly name?: string;
  readonly className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "flex size-9 shrink-0 items-center justify-center rounded-lg border bg-background text-sm font-medium text-muted-foreground",
        props.className,
      )}
    >
      {isBundled(props.slug) ? (
        <BundledLogo slug={props.slug} className="size-5" />
      ) : (
        (Array.from(props.name ?? props.slug)[0] ?? "").toUpperCase()
      )}
    </span>
  );
}
