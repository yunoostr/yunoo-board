import {
  groupPullRequestTimelineConversations,
  type PullRequestTimelineEvent,
  type PullRequestTimelineRow,
} from "../../pullRequest/pullRequestDetail.logic";

export type ReviewTimelineRow =
  | { readonly kind: "day"; readonly start: number }
  | ((
      | PullRequestTimelineRow
      | { readonly kind: "commits"; readonly events: ReadonlyArray<PullRequestTimelineEvent> }
    ) & {
      /** A line goes down to the next row: the day goes on. */
      readonly joined: boolean;
    });

const author = (event: PullRequestTimelineEvent) => event.commitAuthors[0]?.login ?? null;

/** What happened day by day, with the changes one person sent in a row as one item. */
export function reviewTimelineRows(
  events: ReadonlyArray<PullRequestTimelineEvent>,
): ReadonlyArray<ReviewTimelineRow> {
  const days: Array<{ readonly start: number; readonly events: PullRequestTimelineEvent[] }> = [];
  for (const event of events) {
    const start = new Date(event.at).setHours(0, 0, 0, 0);
    const day = days.at(-1);
    if (day?.start === start) day.events.push(event);
    else days.push({ start, events: [event] });
  }
  return days.flatMap(({ start, events: sameDay }) => {
    const rows: Array<
      | PullRequestTimelineRow
      | { readonly kind: "commits"; readonly events: PullRequestTimelineEvent[] }
    > = [];
    for (const row of groupPullRequestTimelineConversations(sameDay)) {
      if (row.kind !== "event" || row.event.kind !== "commit") {
        rows.push(row);
        continue;
      }
      const last = rows.at(-1);
      const previous = last?.kind === "commits" ? last.events[0] : undefined;
      if (
        last?.kind === "commits" &&
        previous !== undefined &&
        author(previous) === author(row.event)
      ) {
        last.events.push(row.event);
      } else {
        rows.push({ kind: "commits", events: [row.event] });
      }
    }
    return [
      { kind: "day" as const, start },
      ...rows.map((row, index) => ({ ...row, joined: index < rows.length - 1 })),
    ];
  });
}
