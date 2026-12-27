/**
 * Whether a waiting run waits for a person: not for its bot, a delay, a workflow or its turn.
 * `type` is the type of the step it is on, when known.
 */
export const waitsForPerson = (status: string, detail: string | null, type?: string) =>
  status === "waiting" &&
  type !== "wait" &&
  type !== "workflow" &&
  !/^(agent|away|sleep|queue) /.test(detail ?? "");

/** How many whole days before `now` a moment was, on this phone's calendar. */
export function daysAgo(iso: string, now: number): number {
  const midnight = (at: Date) => Date.UTC(at.getFullYear(), at.getMonth(), at.getDate());
  return Math.round((midnight(new Date(now)) - midnight(new Date(iso))) / 86_400_000);
}
