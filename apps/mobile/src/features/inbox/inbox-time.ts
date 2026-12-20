const sameDay = (left: Date, right: Date) =>
  left.getFullYear() === right.getFullYear() &&
  left.getMonth() === right.getMonth() &&
  left.getDate() === right.getDate();

/** The time of day for today, the short date before. */
export function formatInboxTime(iso: string, locale: string, now: Date = new Date()): string {
  const at = new Date(iso);
  return sameDay(at, now)
    ? at.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" })
    : at.toLocaleDateString(locale, { day: "numeric", month: "short" });
}
