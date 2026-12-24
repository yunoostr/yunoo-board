import { Link } from "@tanstack/react-router";
import {
  type AutomationHistoryEntry,
  type AutomationHistoryResult,
  AutomationId,
  type EnvironmentId,
} from "@yunoo/contracts";
import { T, useGT } from "gt-react";
import {
  CheckIcon,
  HistoryIcon,
  LoaderCircleIcon,
  MinusIcon,
  UserCheckIcon,
  XIcon,
} from "lucide-react";
import { type ReactNode, useState } from "react";

import { cn } from "~/lib/utils";
import { automationEnvironment } from "~/state/automations";
import { useEnvironmentQuery } from "~/state/query";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import { type LineTone, PHRASE, useEventLine, useMoments, useRunLine } from "./automationRunText";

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

/**
 * One page of the history, then the next once asked for. `after` is the day the page before ended
 * on, whose title is already there.
 */
function HistoryPage(
  props: HistoryProps & { readonly before?: string; readonly after?: string },
): ReactNode {
  const gt = useGT();
  const eventLine = useEventLine();
  const { day, time } = useMoments();
  const { environmentId, automationId, before } = props;
  const runLine = useRunLine(environmentId);
  const query = useEnvironmentQuery(
    automationEnvironment.history({
      environmentId,
      input: { id: AutomationId.make(automationId), ...(before === undefined ? {} : { before }) },
    }),
  );
  /** What the page last was: a new run moves where each page starts, and none goes blank for it. */
  const [last, setLast] = useState<AutomationHistoryResult | null>(null);
  if (query.data !== null && query.data !== last) setLast(query.data);
  const [more, setMore] = useState(false);
  const data = query.data ?? last;
  if (data === null) {
    return query.error === null ? (
      <div className="flex justify-center py-6">
        <Spinner tone="muted" size="md" />
      </div>
    ) : (
      <div role="alert" className="flex items-center gap-3 px-2 py-4 text-sm">
        <span className="min-w-0 flex-1 text-muted-foreground">
          {gt`The history could not be read.`}
        </span>
        <Button size="xs" variant="outline" onClick={query.refresh}>
          <T>Try again</T>
        </Button>
      </div>
    );
  }
  const { entries, next, eventsKept } = data;
  if (entries.length === 0 && before === undefined && next === null) {
    return (
      <p className="px-2 py-4 text-sm text-muted-foreground">
        <T>It has not started yet. Each time it does, it shows here with what it did.</T>
      </p>
    );
  }
  const days: Array<{ readonly title: string; readonly entries: Array<AutomationHistoryEntry> }> =
    [];
  for (const entry of entries) {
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
                return (
                  <li key={`event:${entry.id}`} className={cn(LINE, "text-muted-foreground")}>
                    <Mark tone="nothing" />
                    <span className={cn("block min-w-0 flex-1 break-words", PHRASE)}>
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
                    <span className={cn("block min-w-0 flex-1 break-words", PHRASE)}>
                      {line.text}
                    </span>
                    {at}
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      {next === null ? (
        eventsKept === undefined ? null : (
          <p className="px-2 pt-5 text-xs text-muted-foreground">
            {gt`Of the starts that did not happen, only the latest ${{ count: eventsKept }} are kept.`}
          </p>
        )
      ) : more ? (
        <HistoryPage
          environmentId={environmentId}
          automationId={automationId}
          current={props.current}
          before={next}
          {...(days.at(-1) === undefined ? {} : { after: days.at(-1)?.title ?? "" })}
        />
      ) : (
        <Button
          variant="ghost-muted"
          size="sm"
          className="mt-2 self-start"
          onClick={() => setMore(true)}
        >
          <T>Show older ones</T>
        </Button>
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
        <HistoryPage
          environmentId={props.environmentId}
          automationId={props.automationId}
          current={props.current}
        />
      </div>
    </aside>
  );
}
