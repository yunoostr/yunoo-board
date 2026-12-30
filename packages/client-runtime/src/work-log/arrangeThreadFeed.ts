import type { ToolCallVisibility } from "@yunoo/contracts/settings";
import { RunId } from "@yunoo/contracts";
import { isLiveSubagentTurnItem } from "../state/subagentRuntime.ts";
import { pickLiveActivity, type LiveStatusActivity, type LiveStatusItem } from "./liveStatus.ts";
import type { WorkLogPresentationEntry } from "./presentation.ts";
import {
  continuedWorkLogRow,
  feedRowOutcome,
  isContextCompactionActivityGroup,
  isWorkLogFeedRow,
  startsResponse,
  terminalReplyIds,
  type ThreadFeedActivity,
  type ThreadFeedEntry,
  type ThreadFeedLatestRun,
} from "./threadFeed.ts";

/**
 * Marks the live turn's work as shown in `expandedRunIds`. One key for every turn, so a reader who
 * opened the work keeps seeing it on the next one.
 */
export const LIVE_WORK_KEY = RunId.make("live-work");

export const LIVE_STATUS_ROW_ID = "live-status-row";

export type ThreadWorkFold = Extract<ThreadFeedEntry, { readonly type: "run-fold" }>;
type ActivityGroupRow = Extract<ThreadFeedEntry, { readonly type: "activity-group" }>;

/** The conversation's last line: what happens now, or the bot's face between turns. */
export interface LiveStatusFeedRow {
  readonly type: "live-status";
  readonly id: typeof LIVE_STATUS_ROW_ID;
  readonly createdAt: string;
  /** Null between turns, when only the face stays. */
  readonly activity: LiveStatusActivity<WorkLogPresentationEntry> | null;
  readonly startedAt: string | null;
  /** The running compaction this line speaks for; its divider appears once it ends. */
  readonly compactionId: string | null;
  /** Whether the turn has work to show, and whether it is shown. */
  readonly workExpanded: boolean | null;
  readonly providerStartingLabel?: string;
  readonly providerStartingDriver?: string;
}

export type ArrangedFeedEntry =
  | (ThreadFeedEntry & {
      /** The work that led to this reply. */
      readonly workFold?: ThreadWorkFold;
      /** This error directly follows its message: no work stands above it. */
      readonly nothingAbove?: true;
    })
  | LiveStatusFeedRow;

export interface ArrangeThreadFeedInput {
  /** The feed the rows present, before tool visibility filters it. */
  readonly feed: ReadonlyArray<ThreadFeedEntry>;
  readonly latestRun: ThreadFeedLatestRun | null;
  readonly isWorking: boolean;
  readonly activeWorkStartedAt: string | null;
  readonly expandedRunIds: ReadonlySet<RunId>;
  readonly toolCallVisibility: ToolCallVisibility;
  /** A bot's face keeps the last line even while a compaction's own divider says what runs. */
  readonly hasBot: boolean;
}

export const RESTING_STATUS_ROW: LiveStatusFeedRow = {
  type: "live-status",
  id: LIVE_STATUS_ROW_ID,
  createdAt: "",
  activity: null,
  startedAt: null,
  compactionId: null,
  workExpanded: null,
};

/** An error, a notice or an answered question keeps a row of its own, so the line never repeats it. */
function keepsOwnRow(activity: ThreadFeedActivity): boolean {
  return (
    activity.prominent ||
    activity.workEntry.tone === "error" ||
    activity.projectedItem.item.type === "notification" ||
    activity.workEntry.questionAnswer !== undefined
  );
}

function liveStatusItem(
  activity: ThreadFeedActivity,
  showsSteps: boolean,
): LiveStatusItem<WorkLogPresentationEntry> {
  const { workEntry } = activity;
  if (workEntry.itemType === "reasoning") {
    return {
      kind: "thought",
      text: workEntry.detail ?? "",
      finished: activity.lifecycleStatus !== "inProgress",
    };
  }
  return showsSteps &&
    activity.toolLike &&
    workEntry.itemType !== "todo_list" &&
    !keepsOwnRow(activity)
    ? { kind: "step", step: workEntry }
    : { kind: "other" };
}

function* newestLiveItems(
  feed: ReadonlyArray<ThreadFeedEntry>,
  showsSteps: boolean,
): Generator<LiveStatusItem<WorkLogPresentationEntry>> {
  for (let index = feed.length - 1; index >= 0; index -= 1) {
    const entry = feed[index]!;
    if (startsResponse(entry) || entry.type === "sent-message") return;
    if (entry.type === "activity-group") {
      for (let item = entry.activities.length - 1; item >= 0; item -= 1) {
        yield liveStatusItem(entry.activities[item]!, showsSteps);
      }
    } else if (entry.type === "message" && entry.message.role === "assistant") {
      yield { kind: "reply", text: entry.message.text, streaming: entry.message.streaming };
    } else {
      yield { kind: "other" };
    }
  }
}

/** The latest run's subagents that outlive its turn. */
function runningSubagents({ feed, latestRun }: ArrangeThreadFeedInput): number {
  let running = 0;
  for (const entry of feed) {
    if (entry.type !== "activity-group") continue;
    for (const { projectedItem } of entry.activities) {
      if (
        projectedItem.item.runId === latestRun?.runId &&
        isLiveSubagentTurnItem(projectedItem.item)
      )
        running += 1;
    }
  }
  return running;
}

/** A row that only says how the work goes: commands, files read, thoughts. */
function isWorkRow(row: ArrangedFeedEntry): boolean {
  return (
    row.type === "work-toggle" ||
    row.type === "viewed-images" ||
    (row.type === "activity-group" &&
      row.activities.every(
        (activity) => activity.groupStandIn !== undefined || activity.groupedToolDetail === true,
      ))
  );
}

function isRunningCompaction(row: ArrangedFeedEntry, runId: RunId | undefined): boolean {
  return (
    row.type === "activity-group" &&
    row.runId === (runId ?? null) &&
    isContextCompactionActivityGroup(row) &&
    row.activities[0]?.projectedItem.item.status === "running"
  );
}

const mergedSubagentRows = new WeakMap<
  ActivityGroupRow,
  { readonly parts: ReadonlyArray<ActivityGroupRow>; readonly row: ActivityGroupRow }
>();

function subagentLaunch(row: ArrangedFeedEntry | undefined): string | null {
  const item = row?.type === "activity-group" ? row.activities[0]?.projectedItem.item : undefined;
  return item?.type === "subagent" ? `${item.runId}:${item.providerTurnId}` : null;
}

/** Subagents launched together read as one list once the steps between them are hidden. */
function mergeSubagents(rows: ReadonlyArray<ArrangedFeedEntry>): ArrangedFeedEntry[] {
  const merged: ArrangedFeedEntry[] = [];
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index]!;
    const launch = subagentLaunch(row);
    if (launch === null || row.type !== "activity-group") {
      merged.push(row);
      continue;
    }
    const parts = [row];
    while (subagentLaunch(rows[index + 1]) === launch) {
      index += 1;
      const next = rows[index]!;
      if (next.type === "activity-group") parts.push(next);
    }
    if (parts.length === 1) {
      merged.push(row);
      continue;
    }
    let cached = mergedSubagentRows.get(row);
    if (
      cached?.parts.length !== parts.length ||
      cached.parts.some((part, at) => part !== parts[at])
    ) {
      cached = { parts, row: { ...row, activities: parts.flatMap((part) => part.activities) } };
      mergedSubagentRows.set(row, cached);
    }
    merged.push(cached.row);
  }
  return merged;
}

let cachedLiveStatusRow: LiveStatusFeedRow | null = null;

function stableLiveStatusRow(row: LiveStatusFeedRow): LiveStatusFeedRow {
  const previous = cachedLiveStatusRow;
  if (
    previous !== null &&
    previous.createdAt === row.createdAt &&
    previous.startedAt === row.startedAt &&
    previous.compactionId === row.compactionId &&
    previous.workExpanded === row.workExpanded &&
    previous.providerStartingLabel === row.providerStartingLabel &&
    previous.providerStartingDriver === row.providerStartingDriver &&
    previous.activity?.thought === row.activity?.thought &&
    previous.activity?.step === row.activity?.step &&
    previous.activity?.label === row.activity?.label &&
    previous.activity?.replying === row.activity?.replying &&
    previous.activity?.ended === row.activity?.ended &&
    previous.activity?.waitingOn === row.activity?.waitingOn
  ) {
    return previous;
  }
  cachedLiveStatusRow = row;
  return row;
}

function arrangeLiveTurn(
  rows: ReadonlyArray<ArrangedFeedEntry>,
  input: ArrangeThreadFeedInput,
): ReadonlyArray<ArrangedFeedEntry> {
  const { latestRun, toolCallVisibility } = input;
  const start = rows.findIndex((row) => row.type === "run-fold" && row.workingSince !== undefined);
  const working = rows[start];
  const thinking = rows.find((row) => row.type === "thinking");
  const compaction = rows.find((row) => isRunningCompaction(row, latestRun?.runId));
  // Zen has no working fold to read the start from, and its timer stops with the answer.
  const zenStartedAt =
    toolCallVisibility === "zen" && compaction === undefined && latestRun?.turnEnded !== true
      ? input.activeWorkStartedAt
      : null;
  const startedAt = (working?.type === "run-fold" ? working.workingSince : null) ?? zenStartedAt;
  // A bare `/compact` turn is its own divider, which already says what runs.
  if (compaction !== undefined && working === undefined && !input.hasBot) return rows;
  const visible = (row: ArrangedFeedEntry) => row !== thinking && row !== compaction;
  const live = start < 0 ? [] : rows.slice(start + 1).filter(visible);
  const hasWork = live.some(isWorkRow);
  const expanded = input.expandedRunIds.has(LIVE_WORK_KEY);
  const label = thinking?.type === "thinking" ? thinking.label : undefined;
  const activity: LiveStatusActivity<WorkLogPresentationEntry> =
    label !== undefined
      ? toolCallVisibility === "zen"
        ? { thought: label }
        : { label }
      : latestRun?.turnEnded === true
        ? { ended: true, waitingOn: runningSubagents(input) }
        : pickLiveActivity(newestLiveItems(input.feed, toolCallVisibility !== "hideAll"));
  const before = start < 0 ? rows.filter(visible) : rows.slice(0, start);
  return [
    // A running subagent can come before the fold, which only starts at the first step.
    ...(expanded
      ? [...before, ...live]
      : mergeSubagents([...before, ...live.filter((row) => !isWorkRow(row))])),
    stableLiveStatusRow({
      type: "live-status",
      id: LIVE_STATUS_ROW_ID,
      createdAt: startedAt ?? thinking?.createdAt ?? "",
      activity,
      startedAt,
      compactionId: compaction?.id ?? null,
      workExpanded: hasWork ? expanded : null,
      ...(thinking?.type === "thinking" && thinking.providerStartingLabel !== undefined
        ? { providerStartingLabel: thinking.providerStartingLabel }
        : {}),
      ...(thinking?.type === "thinking" && thinking.providerStartingDriver !== undefined
        ? { providerStartingDriver: thinking.providerStartingDriver }
        : {}),
    }),
  ];
}

type MessageRow = Extract<ThreadFeedEntry, { readonly type: "message" }>;

const repliesWithWork = new WeakMap<
  MessageRow,
  MessageRow & { readonly workFold: ThreadWorkFold }
>();

function replyWithWork(reply: MessageRow, workFold: ThreadWorkFold) {
  const cached = repliesWithWork.get(reply);
  if (cached?.workFold === workFold) return cached;
  const row = { ...reply, workFold };
  repliesWithWork.set(reply, row);
  return row;
}

/** The run a fold belongs to; work after a steer folds under a key of its own. */
const foldRun = (fold: ThreadWorkFold) => String(fold.runId).split(":steer:")[0];

/**
 * Puts each settled turn's fold on the reply it led to, and an opened fold's rows right under that
 * reply. A turn without a reply keeps its fold where the work was.
 */
function attachFoldsToReplies(
  rows: ReadonlyArray<ThreadFeedEntry>,
  feed: ReadonlyArray<ThreadFeedEntry>,
): ArrangedFeedEntry[] {
  const replyIds = terminalReplyIds(feed);
  const result: ArrangedFeedEntry[] = [];
  let index = 0;
  while (index < rows.length) {
    const fold = rows[index]!;
    index += 1;
    if (fold.type !== "run-fold" || fold.workingSince !== undefined) {
      result.push(fold);
      continue;
    }
    let end = index;
    while (end < rows.length) {
      const row = rows[end]!;
      if (row.type === "run-fold" || (row.type === "message" && row.message.role === "user")) break;
      end += 1;
    }
    const run = foldRun(fold);
    const workIds = new Set(fold.workRowIds);
    // An imported turn has no run: its fold goes by its prompt, and its reply names none.
    const isReply = ({ message }: MessageRow) =>
      message.role === "assistant" &&
      !message.streaming &&
      (message.runId == null
        ? run?.startsWith("runless:") === true
        : message.runId === run && replyIds.has(message.id));
    const work: ThreadFeedEntry[] = [];
    const before: ThreadFeedEntry[] = [];
    let after: ThreadFeedEntry[] = [];
    let reply: MessageRow | undefined;
    for (const row of rows.slice(index, end)) {
      if (workIds.has(row.id)) {
        work.push(row);
      } else if (row.type === "message" && isReply(row)) {
        if (reply !== undefined) before.push(reply, ...after);
        reply = row;
        after = [];
      } else if (reply === undefined) {
        before.push(row);
      } else {
        after.push(row);
      }
    }
    if (reply === undefined) {
      result.push(fold);
      continue;
    }
    result.push(...before, replyWithWork(reply, fold), ...work, ...after);
    index = end;
  }
  return result;
}

const errorsWithNothingAbove = new WeakMap<ActivityGroupRow, ArrangedFeedEntry>();

/** Tells each error that directly follows its message, so its card does not speak of work above. */
function markErrorsWithNothingAbove(
  rows: ReadonlyArray<ArrangedFeedEntry>,
  feed: ReadonlyArray<ThreadFeedEntry>,
): ReadonlyArray<ArrangedFeedEntry> {
  return rows.map((row) => {
    if (row.type !== "activity-group") return row;
    const outcome = feedRowOutcome(row);
    if (outcome?.projectedItem.item.type !== "error" || outcome.runId === null) return row;
    const { runId } = outcome;
    const above = feed.slice(0, Math.max(0, feed.indexOf(row)));
    const last = above.at(-1);
    if (
      last?.type !== "message" ||
      last.message.role !== "user" ||
      // A message sent during the work has that work above it.
      above.some(
        (entry) =>
          !(entry.type === "message" && entry.message.role === "user") &&
          (entry.type === "message" ? entry.message.runId : entry.runId) === runId,
      )
    ) {
      return row;
    }
    let marked = errorsWithNothingAbove.get(row);
    if (marked === undefined) {
      marked = { ...row, nothingAbove: true };
      errorsWithNothingAbove.set(row, marked);
    }
    return marked;
  });
}

/** The work log draws its rows as one block; rows that became neighbors join it. */
function joinWorkLog(rows: ReadonlyArray<ArrangedFeedEntry>): ReadonlyArray<ArrangedFeedEntry> {
  return rows.map((row, index) => {
    const next = rows[index + 1];
    return row.type !== "live-status" &&
      !row.continuesWorkLog &&
      next !== undefined &&
      next.type !== "live-status" &&
      isWorkLogFeedRow(row) &&
      isWorkLogFeedRow(next)
      ? continuedWorkLogRow(row)
      : row;
  });
}

/**
 * Gives the conversation its reading order: replies, then one last line that says what happens now.
 * The work stays one tap away, behind that line while it runs and behind the reply afterwards.
 */
export function arrangeThreadFeed(
  rows: ReadonlyArray<ThreadFeedEntry>,
  input: ArrangeThreadFeedInput,
): ReadonlyArray<ArrangedFeedEntry> {
  const arranged = markErrorsWithNothingAbove(attachFoldsToReplies(rows, input.feed), input.feed);
  return joinWorkLog(input.isWorking ? arrangeLiveTurn(arranged, input) : arranged);
}
