/** The text of the Inbox tab's badge: null at zero, "99+" past 99. */
export function inboxBadgeLabel(count: number): string | null {
  if (count <= 0) return null;
  return count > 99 ? "99+" : String(count);
}

export const INBOX_BADGE_COLOR = "#fbbf24";
export const INBOX_BADGE_TEXT_COLOR = "#18181b";
