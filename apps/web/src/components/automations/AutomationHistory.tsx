import { Link } from "@tanstack/react-router";
import {
  type AutomationHistoryEntry,
  type AutomationHistoryResult,
  AutomationId,
  AutomationNotFoundError,
  type EnvironmentId,
} from "@yunoo/contracts";
import { T, useGT } from "gt-react";
import {
  CheckIcon,
  HistoryIcon,
  LoaderCircleIcon,
  MinusIcon,
  TriangleAlertIcon,
  UserCheckIcon,
  XIcon,
} from "lucide-react";
import * as Schema from "effect/Schema";
import { Fragment, useEffect, useEffectEvent, useState } from "react";

import { cn } from "~/lib/utils";
import { automationEnvironment } from "~/state/automations";
import { useEnvironmentQuery } from "~/state/query";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import {
  hasOlder,
  type HistoryPage,
  type HistoryRange,
  isSettled,
  LATEST,
  linesOf,
  withOlder,
  withRead,
} from "./automationHistory.logic";
import {
  eventTone,
  type LineTone,
  PHRASE,
  useEventLine,
  useMoments,
  useRunLine,
} from "./automationRunText";

/** The column beside a canvas; over it in a narrow window, where both do not fit. */
export const SIDE_PANEL =
  "flex w-[400px] shrink-0 flex-col border-l bg-background max-md:absolute max-md:inset-0 max-md:z-20 max-md:w-full max-md:border-l-0";

const LINE = "flex items-start gap-3 rounded-lg px-2 py-2 text-sm";

function Mark(props: { readonly tone: LineTone }) {
  const gt = useGT();
  const look = "mt-0.5 size-4 shrink-0";
  switch (props.tone) {
    case "done":
      return (
        <CheckIcon
          role="img"
          aria-label={gt({ context: "how a run ended" })`Finished`}
          className={cn(look, "text-success-foreground")}
        />
      );
    case "failed":
      return (
        <XIcon
          role="img"
          aria-label={gt({ context: "how a run ended" })`Failed`}
          className={cn(look, "text-destructive-foreground")}
        />
      );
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

const startOf = (entry: AutomationHistoryEntry) =>
  entry.kind === "run" ? entry.startedAt : entry.event.lastAt;

interface HistoryProps {
  readonly environmentId: EnvironmentId;
  readonly automationId: string;
  /** The run on screen, marked in the list. */
  readonly current?: string | undefined;
}

const isDeleted = Schema.is(AutomationNotFoundError);

const historyOf = (props: HistoryProps, { before, until }: HistoryRange) =>
  automationEnvironment.history({
    environmentId: props.environmentId,
    input: {
      id: AutomationId.make(props.automationId),
      ...(before === undefined ? {} : { before }),
      ...(until === undefined ? {} : { until }),
    },
  });

/**
 * Reads a page as long as it can change. Shows its first read, and when a page has lines to show
 * that a read never gave: some of its own may be missing above them.
 */
function PageRead(
  props: HistoryProps & {
    readonly page: HistoryPage;
    readonly onRead: (range: HistoryRange, result: AutomationHistoryResult) => void;
  },
) {
  const gt = useGT();
  const { before, until, entries, isRead } = props.page;
  const query = useEnvironmentQuery(historyOf(props, props.page));
  const { data } = query;
  const read = useEffectEvent(props.onRead);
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

/** The lines of a page. `after` is the day the page above ends on, whose title is already there. */
function Lines(
  props: HistoryProps & {
    readonly entries: ReadonlyArray<AutomationHistoryEntry>;
    readonly after: string | undefined;
  },
) {
  const eventLine = useEventLine();
  const { day, time } = useMoments();
  const { environmentId, automationId } = props;
  const runLine = useRunLine(environmentId);
  const days: Array<{ readonly title: string; readonly entries: Array<AutomationHistoryEntry> }> =
    [];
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
          {title === props.after ? null : (
            <h3 className={cn("px-2 pt-5 pb-1.5 text-sm text-muted-foreground", PHRASE)}>
              {title}
            </h3>
          )}
          <ul>
            {ofDay.map((entry) => {
              const at = (
                <span className="mt-px shrink-0 text-xs text-muted-foreground tabular-nums">
                  {time(startOf(entry))}
                </span>
              );
              if (entry.kind === "event") {
                const tone = eventTone(entry.event);
                return (
                  <li
                    key={`event:${entry.id}`}
                    className={cn(LINE, tone === "nothing" && "text-muted-foreground")}
                  >
                    <Mark tone={tone} />
                    <span className="block min-w-0 flex-1 break-words">
                      {eventLine(entry.event)}
                    </span>
                    {at}
                  </li>
                );
              }
              const line = runLine(entry);
              const open = entry.runId === props.current;
              return (
                <li key={`run:${entry.runId}`}>
                  <Link
                    to="/automations/$environmentId/$automationId/runs/$runId"
                    params={{ environmentId, automationId, runId: entry.runId }}
                    aria-current={open ? "true" : undefined}
                    className={cn(
                      LINE,
                      "hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                      open && "bg-accent",
                      line.tone === "nothing" && "text-muted-foreground",
                    )}
                  >
                    <Mark tone={line.tone} />
                    <span className="block min-w-0 flex-1 break-words">{line.text}</span>
                    {at}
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

function Pages(props: HistoryProps) {
  const gt = useGT();
  const { day } = useMoments();
  const { environmentId, automationId, current } = props;
  const [pages, setPages] = useState(LATEST);
  const latest = useEnvironmentQuery(historyOf(props, pages[0] ?? {}));
  if (isDeleted(latest.failure)) {
    return (
      <p role="status" className="px-2 py-4 text-sm text-muted-foreground">
        {gt`This automation was deleted.`}
      </p>
    );
  }
  const lines = linesOf(pages);
  const isOlderLeft = hasOlder(pages);
  const { entries: oldest = null, eventsKept } = pages.at(-1) ?? {};
  const isEmpty = lines.every((page) => page.length === 0);
  return (
    <>
      {pages.map((page, index) => {
        const above = lines
          .slice(0, index)
          .findLast((each) => each.length > 0)
          ?.at(-1);
        return (
          <Fragment key={page.before ?? ""}>
            {isSettled(page) ? null : (
              <PageRead
                environmentId={environmentId}
                automationId={automationId}
                page={page}
                onRead={(range, result) => setPages((now) => withRead(now, range, result))}
              />
            )}
            <Lines
              environmentId={environmentId}
              automationId={automationId}
              current={current}
              entries={lines[index] ?? []}
              after={above === undefined ? undefined : day(startOf(above))}
            />
          </Fragment>
        );
      })}
      {oldest === null ? null : !isOlderLeft && isEmpty ? (
        <p className="px-2 py-4 text-sm text-muted-foreground">
          <T>It has not started yet. Each time it does, it shows here with what it did.</T>
        </p>
      ) : isOlderLeft ? (
        <Button
          variant="ghost-muted"
          size="sm"
          className="mt-2 self-start"
          onClick={() => setPages(withOlder)}
        >
          <T>Show older ones</T>
        </Button>
      ) : eventsKept === undefined ? null : (
        <p className="px-2 pt-5 text-xs text-muted-foreground">
          {gt`Of the starts that did not happen, only the latest ${{ count: eventsKept }} are kept.`}
        </p>
      )}
    </>
  );
}

/** Each time an automation started, or did not and why, latest first. */
export function AutomationHistory(props: HistoryProps & { readonly onClose: () => void }) {
  const gt = useGT();
  return (
    <aside aria-label={gt`History`} className={SIDE_PANEL}>
      <header className="flex items-start gap-3 px-5 pt-4 pb-2">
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
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-3 pb-6 [&>section:first-child>h3]:pt-3">
        <Pages
          key={`${props.environmentId}:${props.automationId}`}
          environmentId={props.environmentId}
          automationId={props.automationId}
          current={props.current}
        />
      </div>
    </aside>
  );
}
