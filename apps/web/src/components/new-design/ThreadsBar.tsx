import { useGT } from "gt-react";
import { HistoryIcon, PinIcon } from "lucide-react";

import { ListRow } from "./ListRow";

/** The title above the pinned threads, in the bar that lists the threads. */
export function PinnedTitle() {
  const gt = useGT();
  return (
    <li
      data-testid="threads-bar-pinned"
      className="flex h-7.5 shrink-0 list-none items-center gap-2 ps-2.25 pe-2.5 text-xs text-nd-text-muted"
    >
      <PinIcon aria-hidden className="mx-0.5 size-3.5 shrink-0" />
      {gt({ context: "sidebar section" })`Pinned`}
    </li>
  );
}

/** The bar's last row: shows the settled and snoozed threads at the end of the list. */
export function ParkedThreadsRow(props: {
  readonly expanded: boolean;
  readonly onToggle: () => void;
}) {
  const gt = useGT();
  return (
    <div className="shrink-0 px-(--sidebar-content-inset) pb-(--sidebar-content-inset)">
      <ListRow
        data-testid="threads-bar-parked"
        aria-expanded={props.expanded}
        onClick={props.onToggle}
        icon={<HistoryIcon aria-hidden />}
        label={gt`Settled and snoozed threads`}
        className="text-nd-text-muted hover:text-nd-text"
      />
    </div>
  );
}
