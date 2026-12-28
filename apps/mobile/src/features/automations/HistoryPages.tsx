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
import type { AsyncResult, Atom } from "effect/reactivity";
import { T, useGT } from "gt-react-native";
import { Fragment, type ReactNode, useEffect, useEffectEvent, useState } from "react";
import { Pressable, View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { cn } from "../../lib/cn";
import { type EnvironmentQueryView, useEnvironmentQuery } from "../../state/query";
import { StepMark, type StepTone, usePalette } from "../workflows/WorkflowTimeline";
import { type LineTone, useMoments, useOpening } from "./automationRunText";

const MARK: Readonly<Record<Exclude<LineTone, "warning">, StepTone>> = {
  done: "done",
  failed: "failed",
  waiting: "input",
  running: "working",
  nothing: "ended",
};

function Mark(props: { readonly tone: LineTone }) {
  const palette = usePalette();
  return props.tone === "warning" ? (
    <StepMark tone="failed" palette={{ ...palette, failed: palette.input }} />
  ) : (
    <StepMark tone={MARK[props.tone]} palette={palette} />
  );
}

/** What a mark says, for who does not see it; nothing where its line says so already. */
function useMarkLabel() {
  const gt = useGT();
  return (tone: LineTone): string | null => {
    switch (tone) {
      case "done":
        return gt({ context: "how a run ended" })`Finished`;
      case "failed":
        return gt({ context: "how a run ended" })`Failed`;
      case "warning":
        return gt`Warning`;
      default:
        return null;
    }
  };
}

/** An entry in words. */
export interface HistoryLine {
  readonly tone: LineTone;
  readonly text: string;
  /** Null for a start that did not happen: it has no run to open. */
  readonly onOpen: (() => void) | null;
}

const startOf = (entry: HistoryEntry) =>
  entry.kind === "run" ? entry.startedAt : entry.event.lastAt;

interface HistorySource<Entry extends HistoryEntry, Data, Failure> {
  /** What reads a range of it. */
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
  const read = useEffectEvent((range: HistoryRange, result: Data) =>
    props.onRead(range, props.resultOf(result)),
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
    <View className="items-center py-6">
      <AppActivityIndicator />
    </View>
  ) : (
    <View className="gap-3 px-5 py-4">
      <Text accessibilityRole="alert" textRole="footnote" className="text-foreground-muted">
        {before === undefined
          ? gt`The history could not be read.`
          : entries === null
            ? gt`The older ones could not be read.`
            : gt`Some of what happened here could not be read.`}
      </Text>
      <Button size="compact" label={gt`Try again`} onPress={query.refresh} />
    </View>
  );
}

function Line(props: {
  readonly tone: LineTone;
  readonly text: string;
  readonly time: string;
  /** Null for a start that did not happen: it has no run to open. */
  readonly onOpen: (() => void) | null;
}) {
  const markLabel = useMarkLabel()(props.tone);
  return (
    <Pressable
      accessible
      accessibilityRole={props.onOpen === null ? "text" : "button"}
      accessibilityLabel={[markLabel, props.text, props.time]
        .filter((part) => part !== null)
        .join(", ")}
      disabled={props.onOpen === null}
      onPress={props.onOpen ?? undefined}
      className="min-h-11 flex-row items-center gap-3 border-b border-border-subtle px-5 py-2.5 active:bg-subtle"
    >
      <Mark tone={props.tone} />
      <Text
        textRole="footnote"
        className={cn(
          "min-w-0 flex-1",
          props.tone === "nothing" ? "text-foreground-muted" : "text-foreground",
        )}
      >
        {props.text}
      </Text>
      <Text textRole="caption" className="text-foreground-muted">
        {props.time}
      </Text>
      <View className="w-3.5 items-center">
        {props.onOpen === null ? null : (
          <SymbolView name="chevron.right" size={14} tintColorClassName="accent-chevron" />
        )}
      </View>
    </Pressable>
  );
}

/** The lines of a page. `after` is the day the page above ends on, whose title is already there. */
export function HistoryLines<Entry extends HistoryEntry>(props: {
  readonly entries: ReadonlyArray<Entry>;
  readonly after?: string | undefined;
  readonly lineOf: (entry: Entry) => HistoryLine;
}) {
  const opening = useOpening();
  const { day, time } = useMoments();
  const days: Array<{ readonly title: string; readonly entries: Array<Entry> }> = [];
  for (const entry of props.entries) {
    const title = day(startOf(entry));
    const known = days.at(-1);
    if (known?.title === title) known.entries.push(entry);
    else days.push({ title, entries: [entry] });
  }
  return days.map(({ title, entries: ofDay }) => (
    <View key={title}>
      {title === props.after ? null : (
        <Text
          accessibilityRole="header"
          textRole="caption"
          className="px-5 pb-1 pt-4 font-yunoo-medium text-foreground-muted"
        >
          {opening(title)}
        </Text>
      )}
      {ofDay.map((entry) => (
        <Line
          key={entry.kind === "event" ? `event:${entry.id}` : `run:${entry.runId}`}
          {...props.lineOf(entry)}
          time={time(startOf(entry))}
        />
      ))}
    </View>
  ));
}

/** What a history starts with, whichever way its lines are read. */
export function HistoryTitle() {
  return (
    <Text
      accessibilityRole="header"
      textRole="headline"
      className="px-5 font-yunoo-bold text-foreground"
    >
      <T>History</T>
    </Text>
  );
}

/** A history read a page at a time, the latest first. */
export function HistoryPages<Entry extends HistoryEntry, Data, Failure>(
  props: HistorySource<Entry, Data, Failure> & {
    readonly lineOf: (entry: Entry) => HistoryLine;
    /** Under its oldest entry, once there is no older one to show. */
    readonly endText?: (oldest: HistoryPage<Entry>) => string | null;
    /** Why there is nothing left to read, from how reading the latest failed. */
    readonly goneText?: (failure: EnvironmentQueryView<Data>["failure"]) => string | null;
    /** Over the entries, from what the latest read gave. */
    readonly top?: (latest: Data) => ReactNode;
  },
) {
  const gt = useGT();
  const { day } = useMoments();
  const [pages, setPages] = useState<ReadonlyArray<HistoryPage<Entry>>>(LATEST);
  const latest = useEnvironmentQuery(props.pageOf(pages[0] ?? {}));
  const gone = props.goneText?.(latest.failure) ?? null;
  if (gone !== null) {
    return (
      <Text textRole="footnote" className="px-5 py-4 text-foreground-muted">
        {gone}
      </Text>
    );
  }
  const lines = linesOf(pages);
  const isOlderLeft = hasOlder(pages);
  const last = pages.at(-1);
  const endText = last === undefined ? null : (props.endText?.(last) ?? null);
  const isEmpty = lines.every((page) => page.length === 0);
  return (
    <View>
      <HistoryTitle />
      {latest.data === null ? null : props.top?.(latest.data)}
      {pages.map((page, index) => {
        const above = lines
          .slice(0, index)
          .findLast((each) => each.length > 0)
          ?.at(-1);
        return (
          <Fragment key={page.before ?? ""}>
            {isSettled(page) ? null : (
              <PageRead
                pageOf={props.pageOf}
                resultOf={props.resultOf}
                page={page}
                onRead={(range, result) => setPages((now) => withRead(now, range, result))}
              />
            )}
            <HistoryLines
              entries={lines[index] ?? []}
              after={above === undefined ? undefined : day(startOf(above))}
              lineOf={props.lineOf}
            />
          </Fragment>
        );
      })}
      {last === undefined || last.entries === null ? null : !isOlderLeft && isEmpty ? (
        <Text textRole="footnote" className="px-5 py-4 text-foreground-muted">
          <T>It has not started yet. Each time it does, it shows here with what it did.</T>
        </Text>
      ) : isOlderLeft ? (
        <View className="items-center pt-3">
          <Button tone="text" label={gt`Show older ones`} onPress={() => setPages(withOlder)} />
        </View>
      ) : endText === null ? null : (
        <Text textRole="caption" className="px-5 pt-5 text-foreground-muted">
          {endText}
        </Text>
      )}
    </View>
  );
}
