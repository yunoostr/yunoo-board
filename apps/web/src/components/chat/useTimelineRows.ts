import { useLocale, useMessages } from "gt-react";
import { useState } from "react";
import type { BotId } from "@yunoo/contracts";
import type { ThreadBotMail } from "@yunoo/client-runtime/state/botRequests";
import type { MessageResolver } from "../../i18n/messages";
import {
  computeStableMessagesTimelineRows,
  timelineRunFailure,
  timelineRunsSignature,
  type TimelineRun,
  type TimelineRunAttemptSource,
  type TimelineRunSource,
  type MessagesTimelineRowsInput,
  sameRowsInput,
  deriveMessagesTimelineRowsWithState,
  type StableMessagesTimelineRowsState,
  type MessagesTimelineRow,
} from "./MessagesTimeline.logic";
import { arrangeTimelineRows } from "./arrangeTimelineRows";

const EMPTY_TIMELINE_RUNS: ReadonlyArray<TimelineRun> = [];

function createHandoffRunsProjector() {
  let source: ReadonlyArray<TimelineRunSource> | null = null;
  let sourceAttempts: ReadonlyArray<TimelineRunAttemptSource> | undefined;
  let signature = "";
  let value: ReadonlyArray<TimelineRun> = EMPTY_TIMELINE_RUNS;
  return (
    runs: ReadonlyArray<TimelineRunSource>,
    attempts: ReadonlyArray<TimelineRunAttemptSource> | undefined,
  ): ReadonlyArray<TimelineRun> => {
    if (source === runs && sourceAttempts === attempts) return value;
    const nextSignature = timelineRunsSignature(runs, attempts);
    if (nextSignature !== signature) {
      signature = nextSignature;
      value = runs.map((run) => ({
        id: run.id,
        ordinal: run.ordinal,
        providerInstanceId: run.providerInstanceId,
        modelSelection: run.modelSelection,
        failure: timelineRunFailure(run, runs, attempts),
      }));
    }
    source = runs;
    sourceAttempts = attempts;
    return value;
  };
}

export function useStableHandoffRuns(
  runs: ReadonlyArray<TimelineRunSource>,
  attempts: ReadonlyArray<TimelineRunAttemptSource> | undefined,
): ReadonlyArray<TimelineRun> {
  const [project] = useState(createHandoffRunsProjector);
  return project(runs, attempts);
}

type TimelineRowsInput = MessagesTimelineRowsInput & {
  readonly botId: BotId | null;
  readonly botMail: ThreadBotMail | null;
  readonly foundMessageId: string | null;
  readonly findActive: boolean;
};

interface TimelineRowsEntry {
  readonly identity: string;
  readonly locale: string;
  readonly projection: ReturnType<typeof deriveMessagesTimelineRowsWithState>;
  readonly botId: BotId | null;
  readonly botMail: ThreadBotMail | null;
  readonly foundMessageId: string | null;
  readonly findActive: boolean;
  readonly arranged: MessagesTimelineRow[];
}

function createRowsProjector() {
  let current: TimelineRowsEntry | undefined;
  // Retain derived rows only while their exact timelineEntries array stays alive.
  const cachedByEntries = new WeakMap<
    MessagesTimelineRowsInput["timelineEntries"],
    TimelineRowsEntry
  >();
  return (
    identity: string,
    locale: string,
    { botId, botMail, foundMessageId, findActive, ...input }: TimelineRowsInput,
    resolve: MessageResolver,
  ) => {
    if (current?.identity !== identity) {
      if (current && current.projection.input.timelineEntries.length > 0) {
        cachedByEntries.set(current.projection.input.timelineEntries, current);
      }
      current = cachedByEntries.get(input.timelineEntries);
    }
    const previous =
      current?.identity === identity && current.locale === locale ? current.projection : null;
    const unchanged = previous !== null && sameRowsInput(previous.input, input);
    if (
      unchanged &&
      current?.botId === botId &&
      current.botMail === botMail &&
      current.foundMessageId === foundMessageId &&
      current.findActive === findActive
    ) {
      return current.arranged;
    }
    const projection = unchanged
      ? previous
      : deriveMessagesTimelineRowsWithState(input, previous, resolve);
    const arranged = arrangeTimelineRows(projection.rows, {
      ...input,
      botId,
      botMail,
      foundMessageId,
      findActive,
    });
    current = {
      identity,
      locale,
      projection,
      botId,
      botMail,
      foundMessageId,
      findActive,
      arranged,
    };
    return arranged;
  };
}

/**
 * Rows derived from the previous projection of the same list, so a streamed
 * text update patches its message rows instead of deriving every row again.
 */
export function useIncrementalTimelineRows(
  identity: string,
  input: TimelineRowsInput,
): MessagesTimelineRow[] {
  // Keyed on the locale: without a GTProvider, useMessages() returns a new function every render.
  const locale = useLocale();
  const resolve = useMessages();
  const [project] = useState(createRowsProjector);
  return project(identity, locale, input, resolve);
}

function createStableRowsProjector() {
  let currentIdentity = "";
  let currentSource: MessagesTimelineRow[] | null = null;
  let currentStable: StableMessagesTimelineRowsState = { byId: new Map(), result: [] };
  const cachedBySource = new WeakMap<
    MessagesTimelineRow[],
    { readonly identity: string; readonly stable: StableMessagesTimelineRowsState }
  >();
  return (rows: MessagesTimelineRow[], identity: string): MessagesTimelineRow[] => {
    if (currentIdentity === identity && currentSource === rows) {
      return currentStable.result;
    }
    if (currentIdentity !== identity) {
      if (currentSource && currentSource.length > 0) {
        cachedBySource.set(currentSource, { identity: currentIdentity, stable: currentStable });
      }
      const restored = cachedBySource.get(rows);
      if (restored && restored.identity === identity) {
        currentIdentity = identity;
        currentSource = rows;
        currentStable = restored.stable;
        return currentStable.result;
      }
    }
    const stable = computeStableMessagesTimelineRows(
      rows,
      currentIdentity === identity ? currentStable : { byId: new Map(), result: [] },
    );
    currentIdentity = identity;
    currentSource = rows;
    currentStable = stable;
    return stable.result;
  };
}

export function useStableRows(
  rows: MessagesTimelineRow[],
  identity: string,
): MessagesTimelineRow[] {
  const [project] = useState(createStableRowsProjector);
  return project(rows, identity);
}
