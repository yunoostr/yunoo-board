import { automationHistoryPlace, type WorkflowRun } from "@yunoo/contracts";

/** A line of a history: a run, or a start that did not happen. */
export type HistoryEntry =
  | {
      readonly kind: "run";
      readonly runId: string;
      readonly startedAt: string;
      readonly endedAt: string | null;
    }
  | { readonly kind: "event"; readonly id: string; readonly event: { readonly lastAt: string } };

/** A run of a workflow written in code, as a line of its history. */
export const historyRun = (run: WorkflowRun) => ({
  kind: "run" as const,
  runId: run.runId,
  startedAt: run.startedAt,
  endedAt: run.endedAt,
  run,
});

/** What the server gave of a range. */
export interface HistoryResult<Entry extends HistoryEntry> {
  readonly entries: ReadonlyArray<Entry>;
  readonly next: string | null;
  readonly eventsKept?: number | undefined;
}

/** What a page of the history covers: the places after `before`, down to `until` and its entry. */
export interface HistoryRange {
  readonly before?: string;
  /** Unset while nothing is known to come after: the page then goes to the end. */
  readonly until?: string;
}

/** A page keeps its range once it is full, so what comes above never moves its lines out of it. */
export interface HistoryPage<Entry extends HistoryEntry = HistoryEntry> extends HistoryRange {
  /** Null until its first read. */
  readonly entries: ReadonlyArray<Entry> | null;
  /** Its entries are those of its range, and not what a page cut in two left it. */
  readonly isRead: boolean;
  readonly eventsKept?: number;
}

export const LATEST: ReadonlyArray<HistoryPage<never>> = [{ entries: null, isRead: false }];

const rangeOf = ({ before, until }: HistoryRange): HistoryRange => ({
  ...(before === undefined ? {} : { before }),
  ...(until === undefined ? {} : { until }),
});

/** `pages` once `range` was read: a page that no longer fits becomes two, and loses no line. */
export const withRead = <Entry extends HistoryEntry>(
  pages: ReadonlyArray<HistoryPage<Entry>>,
  range: HistoryRange,
  result: HistoryResult<Entry>,
): ReadonlyArray<HistoryPage<Entry>> =>
  pages.flatMap((page): ReadonlyArray<HistoryPage<Entry>> => {
    if (page.before !== range.before || page.until !== range.until) return [page];
    const { until } = range;
    const { entries } = result;
    // An older server does not know `until`, and reads on past it.
    const next =
      result.next === null || (until !== undefined && result.next <= until) ? null : result.next;
    const read = {
      ...rangeOf(range),
      ...(next === null ? {} : { until: next }),
      entries,
      isRead: true,
      ...(result.eventsKept === undefined ? {} : { eventsKept: result.eventsKept }),
    };
    if (next === null) return [read];
    const rest = page.entries?.filter((entry) => automationHistoryPlace(entry) < next) ?? null;
    if (until !== undefined) return [read, { before: next, until, entries: rest, isRead: false }];
    // It went to the end: its oldest lines stay on screen, on a page that goes there in its place.
    return rest === null || rest.length === 0
      ? [read]
      : [read, { before: next, entries: rest, isRead: false }];
  });

/** Whether older entries are left to ask for. */
export const hasOlder = (pages: ReadonlyArray<HistoryPage>) => pages.at(-1)?.until !== undefined;

export const withOlder = <Entry extends HistoryEntry>(
  pages: ReadonlyArray<HistoryPage<Entry>>,
): ReadonlyArray<HistoryPage<Entry>> => {
  const before = pages.at(-1)?.until;
  return before === undefined ? pages : [...pages, { before, entries: null, isRead: false }];
};

/** Nothing on this page changes any more, so it is not read again. New entries come above it. */
export const isSettled = (page: HistoryPage) =>
  page.before !== undefined &&
  page.isRead &&
  page.entries !== null &&
  page.entries.every((entry) => entry.kind === "event" || entry.endedAt !== null);

const keyOf = (entry: HistoryEntry) =>
  entry.kind === "run" ? `run:${entry.runId}` : `event:${entry.id}`;

/**
 * The entries of each page, each entry once: a start that did not happen again moves up to the
 * latest page, and may still be on the one it was on.
 */
export const linesOf = <Entry extends HistoryEntry>(
  pages: ReadonlyArray<HistoryPage<Entry>>,
): ReadonlyArray<ReadonlyArray<Entry>> => {
  const seen = new Set<string>();
  return pages.map(({ entries }) => {
    const all = entries ?? [];
    const once = all.filter((entry) => {
      const key = keyOf(entry);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    return once.length === all.length ? all : once;
  });
};
