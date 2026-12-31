import { mergeProps } from "@base-ui/react/merge-props";
import { useRender } from "@base-ui/react/use-render";
import { ArrowUpRightIcon } from "~/icons";
import {
  createContext,
  use,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type CSSProperties,
  type ReactNode,
} from "react";

import { cn } from "~/lib/utils";
import { ContextChip } from "../ContextChip";
import { drawLateName, type DrawnName, freeName, freeNameOnResize } from "./lateLinkNames";

/** How the links of a list of messages were drawn. Lives as long as the list. */
export interface DrawnLinks {
  /** What each was first drawn with. */
  readonly first: Map<string, string | null>;
  /** The name each badge shows now. */
  readonly names: Map<string, DrawnName>;
}

export const newDrawnLinks = (): DrawnLinks => ({ first: new Map(), names: new Map() });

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
    const known = list.drawn.first.get(key);
    if (known !== undefined) return known;
    const value = draw();
    list.drawn.first.set(key, value);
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
 * The name to draw. One known when the badge first shows is drawn as it is. One that comes later
 * goes through `drawLateName`, also when it came while the message was out of view: its list still
 * holds the height of the name before.
 */
function useDrawnName(name: string, place: string | undefined) {
  const list = use(LinkBadgesContext);
  const key = place === undefined || list === null ? null : `${list.row} ${place}`;
  const label = useRef<HTMLSpanElement>(null);
  const [drawn, setDrawn] = useState(() => {
    const known = key === null ? undefined : list?.drawn.names.get(key);
    if (known !== undefined) return known;
    const first = freeName(name);
    if (key !== null) list?.drawn.names.set(key, first);
    return first;
  });
  const isLate = drawn.name !== name;
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- Only the laid-out paragraph tells how much room a late name can take.
  useLayoutEffect(() => {
    if (!isLate || label.current === null) return;
    return drawLateName({
      label: label.current,
      name,
      draw: (next) => {
        if (key !== null) list?.drawn.names.set(key, next);
        setDrawn(next);
      },
    });
  }, [isLate, name, key, list]);
  const { column } = drawn;
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- Watches the message's width, which only the laid-out page tells.
  useLayoutEffect(() => {
    if (column === null || label.current === null) return;
    return freeNameOnResize(label.current, column, () => {
      const free = freeName(drawn.name);
      if (key !== null) list?.drawn.names.set(key, free);
      setDrawn(free);
    });
  }, [column, drawn.name, key, list]);
  return { label, drawn };
}

/**
 * A link in a message: what it leads to by its name, then its number in grey. The name is always
 * one Yunoo gave it, never the message's own text. The frame always fits what it holds.
 */
export function LinkBadge({
  icon,
  name,
  number,
  place,
  leavesApp = false,
  style,
  ...props
}: Omit<ComponentProps<typeof ContextChip>, "shape" | "children"> & {
  icon: ReactNode;
  name: string;
  number?: string | null | undefined;
  /** Tells it from the other links of its message. For a badge whose name can come late. */
  place?: string | undefined;
  /** It leads to a web page: an arrow shows on hover. */
  leavesApp?: boolean;
}) {
  const { label, drawn } = useDrawnName(name, place);
  return (
    <ContextChip
      shape="badge"
      aria-label={number ? `${name}, ${number}` : name}
      style={
        {
          ...style,
          ...(number ? { "--link-badge-number": number.length } : {}),
          ...(drawn.nameWidth === null ? {} : { "--link-badge-name": `${drawn.nameWidth}px` }),
          ...(drawn.gap === 0 ? {} : { "--link-badge-gap": `${drawn.gap}px` }),
        } as CSSProperties
      }
      {...props}
    >
      <span aria-hidden className="link-badge-icon">
        {icon}
        {leavesApp ? <ArrowUpRightIcon className="link-badge-arrow" /> : null}
      </span>
      <span ref={label} className="link-badge-name" data-slot="context-chip-label">
        {drawn.name}
      </span>
      {number ? <span className="link-badge-number">{number}</span> : null}
    </ContextChip>
  );
}
