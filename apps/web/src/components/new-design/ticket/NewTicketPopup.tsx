import { EllipsisIcon } from "lucide-react";
import { T, useGT } from "gt-react";
import type { FormEventHandler, KeyboardEventHandler, ReactNode } from "react";

import { cn } from "~/lib/utils";
import { Button } from "../../ui/button";
import { DialogPopup, DialogTitle } from "../../ui/dialog";
import { Menu, MenuPopup, MenuTrigger } from "../../ui/menu";

/** A new issue: where it goes, its text, its fields, then what creating it does. */
export function NewTicketPopup({
  expanded,
  onSubmit,
  onKeyDown,
  source,
  windowControls,
  title,
  description,
  properties,
  note,
  moreWays,
  canCreate,
}: {
  readonly expanded: boolean;
  readonly onSubmit: FormEventHandler;
  readonly onKeyDown: KeyboardEventHandler;
  readonly source: ReactNode;
  readonly windowControls: ReactNode;
  readonly title: ReactNode;
  readonly description: ReactNode;
  readonly properties: ReactNode;
  readonly note: string | null;
  readonly moreWays: ReactNode;
  readonly canCreate: boolean;
}) {
  const gt = useGT();
  return (
    <DialogPopup
      showCloseButton={false}
      className={cn("sm:max-w-2xl", expanded && "sm:h-[85dvh] sm:max-w-5xl")}
    >
      <form className="flex min-h-0 flex-1 flex-col" onSubmit={onSubmit} onKeyDown={onKeyDown}>
        <header className="flex items-center gap-2.5 border-b border-nd-line p-2.5">
          {source}
          <div className="min-w-0 flex-1">
            <DialogTitle>
              <span className="block truncate text-nd-body font-normal text-nd-text-muted">
                <T>New issue</T>
              </span>
            </DialogTitle>
          </div>
          <div className="flex shrink-0 items-center gap-1">{windowControls}</div>
        </header>
        <div className="flex min-h-0 flex-1 flex-col gap-3 px-5 pt-4 pb-3">
          {title}
          {description}
        </div>
        <div className="flex flex-wrap items-center gap-1.5 px-3 pb-3">{properties}</div>
        <footer className="flex items-center gap-2 border-t border-nd-line p-2.5">
          <p className="min-w-0 flex-1 truncate px-1 text-nd-body text-nd-text-muted">{note}</p>
          <Menu>
            <MenuTrigger
              aria-label={gt`More ways to create`}
              disabled={!canCreate}
              render={<Button type="button" size="icon-sm" variant="ghost-muted" />}
            >
              <EllipsisIcon aria-hidden />
            </MenuTrigger>
            <MenuPopup align="end">{moreWays}</MenuPopup>
          </Menu>
          <Button type="submit" size="sm" disabled={!canCreate}>
            <T>Create issue</T>
          </Button>
        </footer>
      </form>
    </DialogPopup>
  );
}
