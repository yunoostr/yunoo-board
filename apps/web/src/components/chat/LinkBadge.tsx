import { mergeProps } from "@base-ui/react/merge-props";
import { useRender } from "@base-ui/react/use-render";
import { ArrowUpRightIcon } from "~/icons";
import {
  createContext,
  use,
  useState,
  type ComponentProps,
  type CSSProperties,
  type ReactNode,
} from "react";

import { cn } from "~/lib/utils";
import { ContextChip } from "../ContextChip";

/** What each link of a list of messages was first drawn with. Lives as long as the list. */
export type DrawnLinks = Map<string, string | null>;

const LinkBadgesContext = createContext<{
  readonly row: string;
  readonly drawn: DrawnLinks;
} | null>(null);

/** Inside it, the links of a message are badges. Outside, they stay links. */
export function LinkBadges({
  row,
  drawn,
  children,
}: {
  /** The message's row in its list. */
  row: string;
  drawn: DrawnLinks;
  children: ReactNode;
}) {
  return <LinkBadgesContext value={{ row, drawn }}>{children}</LinkBadgesContext>;
}

export const useLinkBadges = () => use(LinkBadgesContext) !== null;

/**
 * What `draw` said when this link of this message was first drawn. A list unmounts the messages
 * out of view but keeps their height, so one that comes back must take the room it had, whatever
 * Yunoo learned since.
 */
export function useFirstDrawn(link: string, draw: () => string | null): string | null {
  const list = use(LinkBadgesContext);
  const [first] = useState(() => {
    if (list === null) return draw();
    const key = `${list.row} ${link}`;
    const known = list.drawn.get(key);
    if (known !== undefined) return known;
    const value = draw();
    list.drawn.set(key, value);
    return value;
  });
  return first;
}

/** A link whose author chose its text: that text, underlined, on whatever `render` opens it. */
export function ChosenTextLink({ className, render, ...props }: useRender.ComponentProps<"span">) {
  return useRender({
    defaultTagName: "span",
    props: mergeProps<"span">({ className: cn("chat-markdown-chosen-link", className) }, props),
    render,
  });
}

/**
 * A link in a message: what it leads to by its name, then its number in grey. The name is always
 * one Yunoo gave it, never the message's own text.
 */
export function LinkBadge({
  icon,
  name,
  number,
  room,
  leavesApp = false,
  className,
  style,
  ...props
}: Omit<ComponentProps<typeof ContextChip>, "shape" | "children"> & {
  icon: ReactNode;
  name: string;
  number?: string | null | undefined;
  /**
   * A name first drawn while the real one was loading. The real one takes its room, cut short if
   * need be, so the message does not move. Empty when nothing was known: a short title's room.
   */
  room?: string | null | undefined;
  /** It leads to a web page: an arrow shows on hover. */
  leavesApp?: boolean;
}) {
  return (
    <ContextChip
      shape="badge"
      aria-label={number ? `${name}, ${number}` : name}
      className={cn(room === "" && "link-badge-unnamed", className)}
      style={number ? ({ ...style, "--link-badge-number": number.length } as CSSProperties) : style}
      {...props}
    >
      <span aria-hidden className="link-badge-icon">
        {icon}
        {leavesApp ? <ArrowUpRightIcon className="link-badge-arrow" /> : null}
      </span>
      <span className="link-badge-name" data-slot="context-chip-label">
        {!room || room === name ? (
          name
        ) : (
          <>
            <span aria-hidden className="invisible">
              {room}
            </span>
            {/* Back over that room, without counting in its width. */}
            <span className="-ms-[100%] inline-block w-full overflow-x-clip text-ellipsis align-bottom contain-inline-size">
              {name}
            </span>
          </>
        )}
      </span>
      {number ? <span className="link-badge-number">{number}</span> : null}
    </ContextChip>
  );
}
