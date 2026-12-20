import type { InboxItem } from "@yunoo/contracts";

/** The ticket of an item as `YB-12 · Title`, or the title alone; an item without a ticket shows its thread's title. */
export function inboxTicketLine(item: InboxItem): string {
  const { ticket } = item;
  if (ticket === undefined) return item.title;
  return ticket.label === null ? ticket.title : `${ticket.label} · ${ticket.title}`;
}
