import { useNavigation } from "@react-navigation/native";
import {
  type AutomationHistoryEntry,
  type AutomationHistoryResult,
  AutomationId,
  AutomationNotFoundError,
  type EnvironmentId,
} from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { T, useGT } from "gt-react-native";
import { Fragment, useEffect, useEffectEvent, useState } from "react";
import { Pressable, View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { cn } from "../../lib/cn";
import { automationEnvironment } from "../../state/automations";
import { useEnvironmentQuery } from "../../state/query";
import { StepMark, type StepTone, usePalette } from "../workflows/WorkflowTimeline";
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
  useEventLine,
  useMoments,
  useOpening,
  useRunLine,
} from "./automationRunText";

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

const startOf = (entry: AutomationHistoryEntry) =>
  entry.kind === "run" ? entry.startedAt : entry.event.lastAt;

interface HistoryProps {
  readonly environmentId: EnvironmentId;
  readonly automationId: AutomationId;
}

const isDeleted = Schema.is(AutomationNotFoundError);

const historyOf = (props: HistoryProps, { before, until }: HistoryRange) =>
  automationEnvironment.history({
    environmentId: props.environmentId,
    input: {
      id: props.automationId,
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
function Lines(
  props: HistoryProps & {
    readonly entries: ReadonlyArray<AutomationHistoryEntry>;
    readonly after: string | undefined;
  },
) {
  const navigation = useNavigation();
  const eventLine = useEventLine();
  const opening = useOpening();
  const { day, time } = useMoments();
  const { environmentId } = props;
  const runLine = useRunLine(environmentId);
  const days: Array<{ readonly title: string; readonly entries: Array<AutomationHistoryEntry> }> =
    [];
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
      {ofDay.map((entry) => {
        const at = time(startOf(entry));
        if (entry.kind === "event") {
          return (
            <Line
              key={`event:${entry.id}`}
              tone={eventTone(entry.event)}
              text={eventLine(entry.event)}
              time={at}
              onOpen={null}
            />
          );
        }
        const line = runLine(entry);
        return (
          <Line
            key={`run:${entry.runId}`}
            tone={line.tone}
            text={line.text}
            time={at}
            onOpen={() =>
              navigation.navigate("AutomationRun", {
                environmentId,
                automationId: props.automationId,
                runId: entry.runId,
              })
            }
          />
        );
      })}
    </View>
  ));
}

/** Each time an automation started, or did not and why, latest first. */
export function AutomationHistory(props: HistoryProps) {
  const gt = useGT();
  const { day } = useMoments();
  const { environmentId, automationId } = props;
  const [pages, setPages] = useState(LATEST);
  const latest = useEnvironmentQuery(historyOf(props, pages[0] ?? {}));
  if (isDeleted(latest.failure)) {
    return (
      <Text textRole="footnote" className="px-5 py-4 text-foreground-muted">
        {gt`This automation was deleted.`}
      </Text>
    );
  }
  const lines = linesOf(pages);
  const isOlderLeft = hasOlder(pages);
  const { entries: oldest = null, eventsKept } = pages.at(-1) ?? {};
  const isEmpty = lines.every((page) => page.length === 0);
  return (
    <View>
      <Text
        accessibilityRole="header"
        textRole="headline"
        className="px-5 font-yunoo-bold text-foreground"
      >
        <T>History</T>
      </Text>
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
              entries={lines[index] ?? []}
              after={above === undefined ? undefined : day(startOf(above))}
            />
          </Fragment>
        );
      })}
      {oldest === null ? null : !isOlderLeft && isEmpty ? (
        <Text textRole="footnote" className="px-5 py-4 text-foreground-muted">
          <T>It has not started yet. Each time it does, it shows here with what it did.</T>
        </Text>
      ) : isOlderLeft ? (
        <View className="items-center pt-3">
          <Button tone="text" label={gt`Show older ones`} onPress={() => setPages(withOlder)} />
        </View>
      ) : eventsKept === undefined ? null : (
        <Text textRole="caption" className="px-5 pt-5 text-foreground-muted">
          {gt`Of the starts that did not happen, only the latest ${{ count: eventsKept }} are kept.`}
        </Text>
      )}
    </View>
  );
}
