import { part, plural, T, useGT, useLocale, Var } from "gt-react";
import { ChevronDownIcon, ChevronRightIcon, GitCommitHorizontalIcon } from "lucide-react";
import { useState, type ReactNode } from "react";

import { useNowMinute } from "~/hooks/useNowMinute";
import { useClientSettings } from "~/hooks/useSettings";
import { cn } from "~/lib/utils";
import { formatShortTimestamp } from "~/timestampFormat";
import { daysAgo } from "../../atelier/apps/appHistory.logic";
import type { PullRequestTimelineEvent } from "../../pullRequest/pullRequestDetail.logic";
import { PullRequestDiffStat } from "../../pullRequest/pullRequestPresentation";

export function TimelineDay({ start }: { readonly start: number }) {
  const gt = useGT();
  const locale = useLocale();
  const ago = daysAgo(start, Date.parse(`${useNowMinute()}:00Z`));
  return (
    <h3 className="pt-3 pb-3 font-medium first-letter:uppercase">
      {ago <= 0
        ? gt({ context: "a day, above a list" })`Today`
        : ago === 1
          ? gt({ context: "the day before today, in a list" })`Yesterday`
          : new Date(start).toLocaleDateString(locale, {
              weekday: "long",
              day: "numeric",
              month: "long",
              ...(ago > 300 ? { year: "numeric" } : {}),
            })}
    </h3>
  );
}

/** One thing that happened: its mark on the line, a sentence with its time, and what it holds. */
export function TimelineItem({
  mark,
  round = false,
  sentence,
  at,
  joined,
  children,
}: {
  readonly mark: ReactNode;
  /** The picture of who did it, rather than an icon in a square. */
  readonly round?: boolean;
  readonly sentence: ReactNode;
  readonly at: string;
  /** A line goes down to the next one. */
  readonly joined: boolean;
  readonly children?: ReactNode;
}) {
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  return (
    <div className="relative flex gap-3 pb-4">
      {joined ? (
        <span aria-hidden className="absolute top-8 bottom-0 left-3.5 w-px bg-nd-line-selected" />
      ) : null}
      <span
        aria-hidden
        className={cn(
          "grid size-7 shrink-0 place-items-center text-nd-text-muted [&>svg]:size-3.5",
          !round && "rounded-nd-control border border-nd-line-selected",
        )}
      >
        {mark}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <h4 className="flex min-h-7 min-w-0 flex-wrap items-center gap-x-2">
          <span className="min-w-0 wrap-anywhere">{sentence}</span>
          <time dateTime={at} className="shrink-0 text-xs text-nd-text-faint tabular-nums">
            {formatShortTimestamp(at, timestampFormat)}
          </time>
        </h4>
        {children}
      </div>
    </div>
  );
}

/** The frame around what was written. */
export function TimelineCard({ children }: { readonly children: ReactNode }) {
  return (
    <div className="flex flex-col divide-y divide-nd-line overflow-hidden rounded-nd-item border border-nd-line">
      {children}
    </div>
  );
}

const FOLD_ROW_CLASS =
  "flex min-h-9 w-full min-w-0 cursor-pointer items-center gap-2.5 px-3.5 py-1.5 text-start outline-none hover:bg-nd-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-nd-text-muted";

/** The first row of a card that folds. */
export function TimelineFold({
  open,
  onOpenChange,
  children,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-expanded={open}
      onClick={() => onOpenChange(!open)}
      className={FOLD_ROW_CLASS}
    >
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {open ? <ChevronDownIcon aria-hidden /> : <ChevronRightIcon aria-hidden />}
    </button>
  );
}

/** More changes than this wait folded. */
const COMMITS_SHOWN = 3;

export function TimelineCommits({
  events,
  joined,
  saved,
  onOpenChange,
  onOpenCommit,
}: {
  readonly events: ReadonlyArray<PullRequestTimelineEvent>;
  readonly joined: boolean;
  /** Whether the person opened or folded it before. */
  readonly saved: boolean | undefined;
  readonly onOpenChange: (open: boolean) => void;
  readonly onOpenCommit: (oid: string) => void;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(saved ?? events.length <= COMMITS_SHOWN);
  const first = events[0];
  if (first === undefined) return null;
  const count = events.length;
  const login = first.commitAuthors[0]?.login;
  const headline = first.body ?? gt`Untitled commit`;
  const last = events[count - 1] ?? first;
  return (
    <TimelineItem
      mark={<GitCommitHorizontalIcon />}
      at={Date.parse(last.at) > Date.parse(first.at) ? last.at : first.at}
      joined={joined}
      sentence={
        login === undefined ? (
          gt`${plural(
            { count },
            {
              one: part`${{ count }} change sent`,
              other: part`${{ count }} changes sent`,
            },
          )}`
        ) : (
          <T>
            <Var>
              <span className="font-semibold">{login}</span>
            </Var>{" "}
            sent{" "}
            <Var>
              {gt({ context: "after: who sent" })`${plural(
                { count },
                { one: part`${{ count }} change`, other: part`${{ count }} changes` },
              )}`}
            </Var>
          </T>
        )
      }
    >
      <TimelineCard>
        {count === 1 ? null : (
          <TimelineFold
            open={open}
            onOpenChange={(next) => {
              setOpen(next);
              onOpenChange(next);
            }}
          >
            {open
              ? headline
              : gt`${{ headline }}, and ${plural(
                  { count: count - 1 },
                  {
                    one: part`${{ count: count - 1 }} other`,
                    other: part`${{ count: count - 1 }} others`,
                  },
                )}`}
          </TimelineFold>
        )}
        {count === 1 || open
          ? events.map((event) => (
              <button
                key={event.id}
                type="button"
                aria-label={gt`View commit ${{ sha: event.id }}`}
                onClick={() => onOpenCommit(event.id)}
                className={FOLD_ROW_CLASS}
              >
                <GitCommitHorizontalIcon aria-hidden />
                <span className="min-w-0 flex-1 truncate">{event.body ?? gt`Untitled commit`}</span>
                {event.additions !== null && event.deletions !== null ? (
                  <PullRequestDiffStat
                    additions={event.additions}
                    deletions={event.deletions}
                    className="shrink-0 font-mono text-xs"
                  />
                ) : null}
                <code className="shrink-0 font-mono text-xs text-nd-text-muted">
                  {event.id.slice(0, 7)}
                </code>
              </button>
            ))
          : null}
      </TimelineCard>
    </TimelineItem>
  );
}
