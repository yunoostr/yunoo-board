import { describe, expect, it } from "vite-plus/test";

import type { PullRequestTimelineEvent } from "../../pullRequest/pullRequestDetail.logic";
import { reviewTimelineRows } from "./reviewTimeline.logic";

const event = (
  id: string,
  kind: PullRequestTimelineEvent["kind"],
  at: Date,
  login: string | null = "colette",
): PullRequestTimelineEvent => ({
  id,
  at: at.toISOString(),
  kind,
  title: id,
  body: id,
  markdown: false,
  url: null,
  actor: null,
  commitAuthors: login === null ? [] : [{ login, name: null, avatarUrl: null }],
  additions: null,
  deletions: null,
  path: null,
  reviewState: null,
  reactions: [],
});

const said = (rows: ReturnType<typeof reviewTimelineRows>) =>
  rows.map((row) =>
    row.kind === "day"
      ? "day"
      : `${row.kind === "event" ? row.event.id : row.events.map((entry) => entry.id).join("+")}${row.joined ? "|" : ""}`,
  );

describe("reviewTimelineRows", () => {
  it("puts the changes one person sent in a row together", () => {
    const at = (minute: number) => new Date(2026, 11, 30, 10, minute);
    expect(
      said(
        reviewTimelineRows([
          event("opened", "opened", at(0)),
          event("a", "commit", at(1)),
          event("b", "commit", at(2)),
          event("c", "commit", at(3), "marin"),
          event("note", "comment", at(4)),
          event("d", "commit", at(5), "marin"),
        ]),
      ),
    ).toEqual(["day", "opened|", "a+b|", "c|", "note|", "d"]);
  });

  it("starts again with each day, and joins nothing across it", () => {
    expect(
      said(
        reviewTimelineRows([
          event("a", "commit", new Date(2026, 11, 29, 23, 59)),
          event("b", "commit", new Date(2026, 11, 30, 0, 1)),
          event("x", "comment", new Date(2026, 11, 30, 9)),
          event("y", "comment", new Date(2026, 11, 31, 9)),
        ]),
      ),
    ).toEqual(["day", "a", "day", "b|", "x", "day", "y"]);
  });

  it("has nothing for no event", () => {
    expect(reviewTimelineRows([])).toEqual([]);
  });
});
