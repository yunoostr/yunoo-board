import { useGT } from "gt-react";
import { ChevronDownIcon, FileTextIcon } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "~/lib/utils";
import { SharedTooltipTrigger } from "../../ui/shared-tooltip";
import { TooltipPath } from "../../ui/tooltip";

/** The file a remark is about, with its folder in gray, and the line. */
export function RemarkPlace({
  path,
  line,
  onOpen,
}: {
  readonly path: string;
  readonly line: number | null;
  /** Shows the file among the changes. */
  readonly onOpen?: ((path: string) => void) | undefined;
}) {
  const gt = useGT();
  const name = path.slice(path.lastIndexOf("/") + 1);
  const label = (
    <span className="flex min-w-0">
      <span className="min-w-0 truncate text-nd-text-muted">
        {path.slice(0, path.length - name.length)}
      </span>
      <span className="max-w-full shrink-0 truncate font-medium">{name}</span>
    </span>
  );
  return (
    <span className="flex min-w-0 items-center gap-2">
      <FileTextIcon aria-hidden className="size-4 shrink-0 text-nd-text-muted" />
      <SharedTooltipTrigger
        render={
          onOpen === undefined ? (
            <span className="min-w-0" />
          ) : (
            <button
              type="button"
              aria-label={gt`Open ${{ path }} in the changes`}
              onClick={() => onOpen(path)}
              className="min-w-0 cursor-pointer rounded-sm outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            />
          )
        }
        label={<TooltipPath>{path}</TooltipPath>}
      >
        {label}
      </SharedTooltipTrigger>
      {line === null ? null : (
        <span className="shrink-0 text-nd-text-muted">{gt`line ${{ line }}`}</span>
      )}
    </span>
  );
}

export function RemarkState({
  tone = "muted",
  children,
}: {
  readonly tone?: "muted" | "waiting";
  readonly children: ReactNode;
}) {
  return (
    <span
      className={cn(
        "shrink-0 text-xs",
        tone === "waiting" ? "text-warning-foreground" : "text-nd-text-muted",
      )}
    >
      {children}
    </span>
  );
}

/** One remark: where it is, who wrote it, what it says, and what can be done about it. */
export function RemarkCard({
  place,
  state,
  who,
  actions,
  fold,
  replies,
  children,
}: {
  /** Left out for a remark about the whole pull request. */
  readonly place: ReactNode;
  readonly state: ReactNode;
  /** Left out where the line around the card says it. */
  readonly who: ReactNode;
  readonly actions: ReactNode;
  /** A settled remark waits folded, with the start of its text. */
  readonly fold?:
    | {
        readonly open: boolean;
        readonly preview: string | null;
        readonly onOpenChange: (open: boolean) => void;
      }
    | undefined;
  readonly replies?: ReactNode;
  /** What it says. */
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const open = fold === undefined || fold.open;
  const toggle =
    fold === undefined ? null : (
      <button
        type="button"
        aria-expanded={fold.open}
        aria-label={fold.open ? gt`Fold the remark` : gt`Show the remark`}
        onClick={() => fold.onOpenChange(!fold.open)}
        className="grid size-6 shrink-0 cursor-pointer place-items-center rounded-nd-control text-nd-text-muted outline-none hover:text-nd-text focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        <ChevronDownIcon aria-hidden className={cn("size-3.5", fold.open && "rotate-180")} />
      </button>
    );
  return (
    <article className="group overflow-hidden rounded-nd-item border border-nd-line [contain-intrinsic-block-size:140px] [content-visibility:auto]">
      {place ? (
        <div className="flex min-h-10 items-center gap-2.5 border-b border-nd-line bg-nd-hover px-3.5 py-1.5">
          <div className="min-w-0 flex-1">{place}</div>
          {state}
          {toggle}
        </div>
      ) : null}
      <div className="flex min-w-0 flex-col gap-2 px-3.5 py-3">
        {who || !place ? (
          <div className="flex min-w-0 items-center gap-2">
            <div className="min-w-0 flex-1">{who}</div>
            {place ? null : state}
            {place ? null : toggle}
          </div>
        ) : null}
        {open ? (
          children
        ) : fold?.preview ? (
          <p className="truncate text-nd-text-muted">{fold.preview}</p>
        ) : null}
        {open && replies ? (
          <div className="flex flex-col gap-3 border-s border-nd-line ps-3.5">{replies}</div>
        ) : null}
        {open ? actions : null}
      </div>
    </article>
  );
}
