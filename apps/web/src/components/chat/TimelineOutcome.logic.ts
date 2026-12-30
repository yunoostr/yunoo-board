import type { MessagesTimelineRow } from "./MessagesTimeline.logic";

export {
  errorCardDetail,
  errorCardText,
  errorHasTimelineCard,
  stopLineText,
} from "@yunoo/client-runtime/work-log/run-outcome";

/** The error or stop a row shows, null for any other row. */
export function outcomeItemId(row: MessagesTimelineRow | undefined): string | null {
  if (row?.kind === "event") {
    const { item } = row.projectedItem;
    return item.type === "run_interrupt_result" ? item.id : null;
  }
  if (row?.kind !== "work" || row.groupedEntries.length !== 1) return null;
  const item = row.groupedEntries[0]?.projectedItem?.item;
  return item?.type === "error" && item.status === "failed" ? item.id : null;
}
