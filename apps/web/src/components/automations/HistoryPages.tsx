import { Link, type LinkProps } from "@tanstack/react-router";
import { T, useGT, useLocale } from "gt-react";
import {
  HistoryIcon,
  LoaderCircleIcon,
  MinusIcon,
  TriangleAlertIcon,
  UserCheckIcon,
  XIcon,
} from "~/icons";
import type { AsyncResult, Atom } from "effect/reactivity";
import { Fragment, type ReactNode, useEffect, useEffectEvent, useState } from "react";

import { useNowMinute } from "~/hooks/useNowMinute";
import { cn } from "~/lib/utils";
import { useEnvironmentQuery } from "~/state/query";
import { parseTimestampDate } from "~/timestampFormat";
import { ThreadDot } from "../ThreadDot";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import {
  hasOlder,
  type HistoryEntry,
  type HistoryPage,
  type HistoryRange,
  type HistoryResult,
  isSettled,
  LATEST,
  linesOf,
  withOlder,
  withRead,
} from "@yunoo/client-runtime/historyPages";
import { type LineTone, useMoments } from "./automationRunText";

/** The column beside a canvas; over it in a narrow window, where both do not fit. */
export const SIDE_PANEL =
  "flex w-[400px] shrink-0 flex-col border-l bg-background max-md:absolute max-md:inset-0 max-md:z-20 max-md:w-full max-md:border-l-0";

const LINE = "flex items-start gap-3 rounded-lg px-2 py-2 text-sm";

function Mark(props: { readonly tone: LineTone }) {
  const gt = useGT();
  const look = "mt-0.5 size-3.5 shrink-0";
  if (props.tone === "done" || props.tone === "failed") {
    return (
      <span className="mt-0.5 flex shrink-0">
        <ThreadDot
          state={{ dot: props.tone, detail: null, connection: null }}
          label={
            props.tone === "done"
              ? gt({ context: "how a run ended" })`Finished`
              : gt({ context: "how a run ended" })`Failed`
          }
        />
      </span>
    );
  }
  switch (props.tone) {
    case "waiting":
      return <UserCheckIcon aria-hidden className={cn(look, "text-warning-foreground")} />;
    case "warning":
      return (
        <TriangleAlertIcon
          role="img"
          aria-label={gt`Warning`}
          className={cn(look, "text-warning-foreground")}
        />
      );
    case "running":
      return (
        <LoaderCircleIcon aria-hidden className={cn(look, "motion-safe:animate-spin text-info")} />
      );
    case "nothing":
      return <MinusIcon aria-hidden className={cn(look, "text-muted-foreground")} />;
  }
}

const startOf = (entry: HistoryEntry) =>
  entry.kind === "run" ? entry.startedAt : entry.event.lastAt;

const keyOf = (entry: HistoryEntry) =>
  entry.kind === "run" ? `run:${entry.runId}` : `event:${entry.id}`;

export interface HistoryLine {
  readonly tone: LineTone;
  readonly text: string;
  /** What it opens. A line with none opens nothing. */
  readonly link?: LinkProps;
  /** The one on screen, marked in the list. */
  readonly isCurrent?: boolean;
}

/** Entries grouped by the day they are of. */
export function HistoryLines<Entry extends HistoryEntry>(props: {
  readonly entries: ReadonlyArray<Entry>;
  readonly lineOf: (entry: Entry) => HistoryLine;
}) {
  const { day, time } = useMoments();
  const locale = useLocale();
  const shortDay = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short" });
  const today = new Date(`${useNowMinute()}Z`).toDateString();
  /** At the end of a line, which has no day over it: the hour today, else the day. */
  const shortly = (iso: string) => {
    const date = parseTimestampDate(iso);
    return date === null || date.toDateString() === today ? time(iso) : shortDay.format(date);
  };
  const days: Array<{ readonly title: string; readonly entries: Array<Entry> }> = [];
  for (const entry of props.entries) {
    const title = day(startOf(entry));
    const known = days.at(-1);
    if (known?.title === title) known.entries.push(entry);
    else days.push({ title, entries: [entry] });
  }
  return (
    <>
      {days.map(({ title, entries: ofDay }) => (
        <section key={title} aria-label={title} className="flex flex-col">
          <ul>
            {ofDay.map((entry) => {
              const { tone, text, link, isCurrent = false } = props.lineOf(entry);
              const className = cn(
                LINE,
                "gap-2 rounded-nd-row border border-transparent px-2 py-1.5",
                tone === "nothing" && "text-muted-foreground",
              );
              const children = (
                <>
                  <Mark tone={tone} />
                  <span className="block min-w-0 flex-1 break-words">{text}</span>
                  <span className="mt-px shrink-0 text-xs text-muted-foreground tabular-nums">
                    {shortly(startOf(entry))}
                  </span>
                </>
              );
              return link === undefined ? (
                <li key={keyOf(entry)} className={className}>
                  {children}
                </li>
              ) : (
                <li key={keyOf(entry)}>
                  <Link
                    {...link}
                    aria-current={isCurrent ? "true" : undefined}
                    className={cn(
                      className,
                      "hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                      isCurrent && "border-nd-line-selected bg-nd-selected-in-panel",
                    )}
                  >
                    {children}
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </>
  );
}

/** The pages of a history, and what each read of one gives. */
interface HistorySource<Entry extends HistoryEntry, Data, Failure> {
  readonly pageOf: (range: HistoryRange) => Atom.Atom<AsyncResult.AsyncResult<Data, Failure>>;
  readonly resultOf: (data: Data) => HistoryResult<Entry>;
}

/**
 * Reads a page as long as it can change. Shows its first read, and when a page has lines to show
 * that a read never gave: some of its own may be missing above them.
 */
function PageRead<Entry extends HistoryEntry, Data, Failure>(
  props: HistorySource<Entry, Data, Failure> & {
    readonly page: HistoryPage<Entry>;
    readonly onRead: (range: HistoryRange, result: HistoryResult<Entry>) => void;
  },
) {
  const gt = useGT();
  const { before, until, entries, isRead } = props.page;
  const query = useEnvironmentQuery(props.pageOf(props.page));
  const { data } = query;
  const read = useEffectEvent((range: HistoryRange, given: Data) =>
    props.onRead(range, props.resultOf(given)),
  );
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- a page read may become two, which only the list of them knows
  useEffect(() => {
    if (data === null) return;
    read(
      {
        ...(before === undefined ? {} : { before }),
        ...(until === undefined ? {} : { until }),
      },
      data,
    );
  }, [data, before, until]);
  if (data !== null || (entries !== null && (isRead || query.error === null))) return null;
  return query.error === null || query.isPending ? (
    <div className="flex justify-center py-6">
      <Spinner tone="muted" size="md" />
    </div>
  ) : (
    <div role="alert" className="flex items-center gap-3 px-2 py-4 text-sm">
      <span className="min-w-0 flex-1 text-muted-foreground">
        {before === undefined
          ? gt`The history could not be read.`
          : entries === null
            ? gt`The older ones could not be read.`
            : gt`Some of what happened here could not be read.`}
      </span>
      <Button size="xs" variant="outline" onClick={query.refresh}>
        <T>Try again</T>
      </Button>
    </div>
  );
}

/** A history read a page at a time, the latest first. */
export function HistoryPages<Entry extends HistoryEntry, Data, Failure>(
  props: HistorySource<Entry, Data, Failure> & {
    readonly lineOf: (entry: Entry) => HistoryLine;
    /** Shown in place of a history that has no entry. */
    readonly empty: ReactNode;
    /** Under its oldest entry, once there is no older one to show. */
    readonly endText?: (oldest: HistoryPage<Entry>) => string | null;
    /** Why there is nothing left to read, from how reading the latest failed. */
    readonly goneText?: (failure: Failure | null) => string | null;
    /** Over the entries, from what the latest read gave. */
    readonly top?: (latest: Data) => ReactNode;
  },
) {
  const [pages, setPages] = useState<ReadonlyArray<HistoryPage<Entry>>>(LATEST);
  const latest = useEnvironmentQuery(props.pageOf(pages[0] ?? {}));
  const gone = props.goneText?.(latest.failure) ?? null;
  if (gone !== null) {
    return (
      <p role="status" className="px-2 py-4 text-sm text-muted-foreground">
        {gone}
      </p>
    );
  }
  const lines = linesOf(pages);
  const isOlderLeft = hasOlder(pages);
  const last = pages.at(-1);
  const endText = last === undefined ? null : (props.endText?.(last) ?? null);
  const isEmpty = lines.every((page) => page.length === 0);
  return (
    <>
      {latest.data === null ? null : props.top?.(latest.data)}
      {pages.map((page, index) => (
        <Fragment key={page.before ?? ""}>
          {isSettled(page) ? null : (
            <PageRead
              pageOf={props.pageOf}
              resultOf={props.resultOf}
              page={page}
              onRead={(range, result) => setPages((now) => withRead(now, range, result))}
            />
          )}
          <HistoryLines entries={lines[index] ?? []} lineOf={props.lineOf} />
        </Fragment>
      ))}
      {last === undefined || last.entries === null ? null : !isOlderLeft && isEmpty ? (
        <p className="px-2 py-4 text-sm text-muted-foreground">{props.empty}</p>
      ) : isOlderLeft ? (
        <Button
          variant="ghost-muted"
          size="sm"
          className="mt-2 self-start"
          onClick={() => setPages(withOlder)}
        >
          <T>Show older ones</T>
        </Button>
      ) : endText === null ? null : (
        <p className="px-2 pt-5 text-xs text-muted-foreground">{endText}</p>
      )}
    </>
  );
}

/** The column a history shows in, beside what it is the history of. */
export function HistoryPanel(props: {
  readonly children: ReactNode;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  return (
    <aside aria-label={gt`History`} className={SIDE_PANEL}>
      {/* Beside the steps, the tab says it. */}
      <header className="flex items-start gap-3 px-5 pt-4 pb-2 md:hidden">
        <span
          aria-hidden
          className="flex size-10 shrink-0 items-center justify-center rounded-lg border text-muted-foreground"
        >
          <HistoryIcon className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-semibold">
            <T>History</T>
          </h2>
          <p className="text-sm text-muted-foreground">
            <T>Each time it started</T>
          </p>
        </div>
        <Button variant="ghost" size="icon-sm" aria-label={gt`Close`} onClick={props.onClose}>
          <XIcon />
        </Button>
      </header>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-2! pt-2 pb-6">
        {props.children}
      </div>
    </aside>
  );
}
