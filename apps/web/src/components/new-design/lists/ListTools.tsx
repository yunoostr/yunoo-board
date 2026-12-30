import { ListFilterIcon, SearchIcon } from "lucide-react";
import {
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type ComponentProps,
  type ReactElement,
  type ReactNode,
  type Ref,
} from "react";

import { Button } from "../../ui/button";
import { SharedTooltipTrigger } from "../../ui/shared-tooltip";

/** An icon among a page's tools, at the end of the top row. */
export function ListTool({
  label,
  children,
  ...props
}: Omit<ComponentProps<typeof Button>, "size" | "variant" | "aria-label"> & {
  readonly label: string;
  readonly children: ReactNode;
}) {
  return (
    <SharedTooltipTrigger
      render={<Button size="icon-sm" variant="ghost-muted" aria-label={label} {...props} />}
      label={label}
      side="bottom"
    >
      {children}
    </SharedTooltipTrigger>
  );
}

export interface ListSearchHandle {
  /** Opens the field and selects what it holds. */
  readonly focus: () => void;
}

function focusField(box: HTMLElement | null) {
  const input = box?.querySelector("input");
  input?.focus();
  input?.select();
}

/** The search of a list: an icon until it is opened or holds a text. */
export function ListSearch({
  ref,
  label,
  value,
  children,
}: {
  readonly ref?: Ref<ListSearchHandle>;
  readonly label: string;
  readonly value: string;
  /** The field itself. */
  readonly children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  useImperativeHandle(ref, () => ({
    focus: () => {
      setOpen(true);
      focusField(boxRef.current);
    },
  }));
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- focuses the field that opening just mounted
  useEffect(() => {
    if (open) focusField(boxRef.current);
  }, [open]);
  if (!open && value.length === 0) {
    return (
      <ListTool label={label} onClick={() => setOpen(true)}>
        <SearchIcon aria-hidden />
      </ListTool>
    );
  }
  return (
    <div
      ref={boxRef}
      className="w-56 min-w-24 shrink **:[input]:h-(--nd-control-height)! max-md:w-32"
      onFocus={() => setOpen(true)}
      onBlur={() => setOpen(false)}
    >
      {children}
    </div>
  );
}

/** What a list's filter menu needs to be one button for filters and sort among the page's tools. */
export interface FilterTool {
  readonly trigger: ReactElement;
  readonly icon: ReactNode;
  /** Shown first in the menu. */
  readonly items: ReactNode;
}

/** The mark of the filter menu, with a dot while the list is narrowed or sorted another way. */
export function FilterIcon({ active }: { readonly active: boolean }) {
  return (
    <span className="relative flex">
      <ListFilterIcon aria-hidden />
      {active ? (
        <span aria-hidden className="absolute -end-1 -top-0.5 size-1.5 rounded-full bg-nd-text" />
      ) : null}
    </span>
  );
}
