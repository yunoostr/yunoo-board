import type { BotId, RuntimeRequestId } from "@yunoo/contracts";
import { BOT_ANSWERED_IN_PLACE_PREFIX, botMailIdFromThreadMessage, RunId } from "@yunoo/contracts";
import { type ReceivedBotMail, receivedBotMail } from "@yunoo/client-runtime/state/botMailLine";
import type { KnownBotMail } from "@yunoo/client-runtime/state/botRequests";
import { isLiveSubagentTurnItem } from "@yunoo/client-runtime/state/subagentRuntime";
import { pickLiveActivity, type LiveStatusItem } from "@yunoo/client-runtime/work-log/live-status";
import type { ChatMessage } from "../../types";
import { workLogEntryIsToolLike, type TimelineEntry, type WorkLogEntry } from "../../session-logic";
import {
  lastResponseBoundaryIndex,
  liveAnswerPreview,
  timelineEntryRunId,
  timelineRowIsWorkLog,
  workEntryKeepsOwnRow,
  type LiveStatusActivity,
  type MessagesTimelineRow,
  type MessagesTimelineRowsInput,
  type TimelineWorkFold,
} from "./MessagesTimeline.logic";
import { outcomeItemId } from "./TimelineOutcome.logic";

/**
 * Marks the live turn's work as shown in `expandedRunIds`. One key for every turn, so a reader who
 * opened the work keeps seeing it on the next one.
 */
export const LIVE_WORK_KEY = RunId.make("live-work");

export const LIVE_STATUS_ROW_ID = "live-status-row";

export type ArrangeTimelineRowsInput = Pick<
  MessagesTimelineRowsInput,
  | "expandedRunIds"
  | "expandedWorkGroupIds"
  | "isWorking"
  | "latestRun"
  | "pendingApprovalRequestIds"
  | "timelineEntries"
  | "toolCallVisibility"
> & {
  /** The thread's bot, whose face stays on the last line between turns. */
  readonly botId: BotId | null;
  /** What the thread asked other bots; null where their mail can't be read. */
  readonly botMail: KnownBotMail | null;
  /** The message find has reached: it shows, even a reply its request's line stands for. */
  readonly foundMessageId: string | null;
  /** Find reads every message, so none is behind a group. */
  readonly findActive: boolean;
};

type MessageRow = Extract<MessagesTimelineRow, { kind: "message" }>;
type ReplyRow = MessageRow | Extract<MessagesTimelineRow, { kind: "assistant-meta" }>;

const isUserMessage = (row: MessagesTimelineRow) =>
  row.kind === "message" && row.message.role === "user";

const isReplyFooter = (row: MessagesTimelineRow | undefined): row is ReplyRow =>
  row !== undefined &&
  (row.kind === "assistant-meta" ||
    (row.kind === "message" && row.message.role === "assistant" && row.showAssistantMeta));

const isShownCard = (row: MessagesTimelineRow) =>
  row.kind === "event" && row.projectedItem.item.type === "shown";

/** How many pages of the browser a turn leads to by itself. */
const PAGES_IN_SIGHT = 4;

/** The cards of the pages a long search went through first: they stay with its work. */
function pagesBehind(rows: ReadonlyArray<MessagesTimelineRow>): ReadonlySet<MessagesTimelineRow> {
  const pages = rows.filter(
    (row) =>
      row.kind === "event" &&
      row.projectedItem.item.type === "shown" &&
      row.projectedItem.item.target?.tool === "browser",
  );
  return new Set(pages.slice(0, -PAGES_IN_SIGHT));
}

/** The run a fold belongs to; work after a steer folds under a key of its own. */
const foldRun = (fold: TimelineWorkFold) => String(fold.runId).split(":steer:")[0];

export { shortThought } from "@yunoo/client-runtime/work-log/live-status";

function liveStatusItem(entry: TimelineEntry, showsSteps: boolean): LiveStatusItem<WorkLogEntry> {
  if (entry.kind === "message" && entry.message.role === "assistant") {
    return { kind: "reply", text: entry.message.text, streaming: entry.message.streaming };
  }
  if (entry.kind !== "work") return { kind: "other" };
  const work = entry.entry;
  if (work.itemType === "reasoning") {
    return {
      kind: "thought",
      text: work.detail ?? "",
      finished: work.toolLifecycleStatus !== "inProgress",
    };
  }
  return showsSteps &&
    work.itemType !== "todo_list" &&
    !workEntryKeepsOwnRow(work) &&
    workLogEntryIsToolLike(work)
    ? { kind: "step", step: work }
    : { kind: "other" };
}

function* newestLiveItems(entries: ReadonlyArray<TimelineEntry>, showsSteps: boolean) {
  const boundary = lastResponseBoundaryIndex(entries);
  for (let index = entries.length - 1; index > boundary; index -= 1) {
    const entry = entries[index]!;
    if (entry.kind === "sent-message") return;
    yield liveStatusItem(entry, showsSteps);
  }
}

/** What the agent is doing now, unless the reader hides tool calls; then only its thoughts. */
export function liveActivity(
  entries: ReadonlyArray<TimelineEntry>,
  showsSteps = true,
): LiveStatusActivity {
  return pickLiveActivity(newestLiveItems(entries, showsSteps));
}

/** A row that only says how the work goes: commands, files read, thoughts. */
function isWorkRow(
  row: MessagesTimelineRow,
  pendingApprovals: ReadonlySet<RuntimeRequestId> | undefined,
): boolean {
  switch (row.kind) {
    case "work-live": {
      const item = row.entry.projectedItem?.item;
      return !(item?.type === "approval_request" && pendingApprovals?.has(item.requestId));
    }
    case "work-toggle":
    case "viewed-images":
      return true;
    case "thinking":
      return row.groupId !== undefined;
    case "work":
      return !row.groupedEntries.some((entry) => {
        const item = entry.projectedItem?.item;
        return (
          workEntryKeepsOwnRow(entry) ||
          (item?.type === "approval_request" && pendingApprovals?.has(item.requestId) === true)
        );
      });
    default:
      return false;
  }
}

/** Subagents launched together read as one list once the steps between them are hidden. */
function mergeSubagents(rows: ReadonlyArray<MessagesTimelineRow>): MessagesTimelineRow[] {
  const merged: MessagesTimelineRow[] = [];
  for (const row of rows) {
    const previous = merged.at(-1);
    const item = row.kind === "event" ? row.projectedItem.item : null;
    const before = previous?.kind === "event" ? previous.projectedItem.item : null;
    if (
      row.kind === "event" &&
      previous?.kind === "event" &&
      item?.type === "subagent" &&
      before?.type === "subagent" &&
      item.runId === before.runId &&
      item.providerTurnId === before.providerTurnId
    ) {
      merged[merged.length - 1] = {
        ...previous,
        subagents: [
          ...(previous.subagents ?? [previous.projectedItem]),
          ...(row.subagents ?? [row.projectedItem]),
        ],
      };
    } else {
      merged.push(row);
    }
  }
  return merged;
}

/** The latest run's subagents that outlive its turn. */
function runningSubagents({ latestRun, timelineEntries }: ArrangeTimelineRowsInput): number {
  return timelineEntries.filter(
    (entry) =>
      entry.kind === "event" &&
      entry.projectedItem.item.runId === latestRun?.runId &&
      isLiveSubagentTurnItem(entry.projectedItem.item),
  ).length;
}

function arrangeLiveTurn(
  rows: ReadonlyArray<MessagesTimelineRow>,
  input: ArrangeTimelineRowsInput,
): MessagesTimelineRow[] {
  const start = rows.findIndex((row) => row.kind === "working");
  const working = rows[start];
  const thinking = rows.find((row) => row.kind === "thinking");
  // A compaction with its own divider already says what runs.
  if (working === undefined && thinking === undefined && input.botId === null) return [...rows];
  const live = start < 0 ? [] : rows.slice(start + 1);
  const isWork = (row: MessagesTimelineRow) => isWorkRow(row, input.pendingApprovalRequestIds);
  const expanded = input.expandedRunIds?.has(LIVE_WORK_KEY) ?? false;
  const hasWork = live.some(isWork);
  const behind = pagesBehind(live);
  const shown = live.filter((row) =>
    row.kind === "thinking"
      ? expanded && row.groupId !== undefined
      : expanded || !(isWork(row) || behind.has(row)),
  );
  const label = thinking?.kind === "thinking" ? thinking.label : undefined;
  const preview =
    input.toolCallVisibility === "zen" ? liveAnswerPreview(input.timelineEntries) : null;
  return [
    ...(start < 0 ? rows.filter((row) => row !== thinking) : rows.slice(0, start)),
    ...(expanded ? shown : mergeSubagents(shown)),
    {
      kind: "live-status",
      id: LIVE_STATUS_ROW_ID,
      createdAt: working?.kind === "working" ? working.createdAt : null,
      compacting: working?.kind === "working" && working.compacting === true,
      activity:
        label !== undefined
          ? { label }
          : preview !== null
            ? { thought: preview }
            : input.latestRun?.turnEnded === true
              ? { ended: true, waitingOn: runningSubagents(input) }
              : liveActivity(input.timelineEntries, input.toolCallVisibility !== "hideAll"),
      workExpanded: hasWork ? expanded : null,
    },
  ];
}

/**
 * Leaves out what told the bot that the owner answered a question in its place: the question's own
 * line says it, unless that line is not here or its mail is gone.
 */
function withoutInPlaceNotices(
  rows: ReadonlyArray<MessagesTimelineRow>,
  { botMail: mail, foundMessageId }: ArrangeTimelineRowsInput,
): MessagesTimelineRow[] {
  const received = new Set<string>();
  return rows.flatMap((row): MessagesTimelineRow[] => {
    if (!isUserMessage(row) || row.kind !== "message") return [row];
    const mailId = botMailIdFromThreadMessage(row.id);
    if (mailId !== null) received.add(mailId);
    if (!row.id.startsWith(BOT_ANSWERED_IN_PLACE_PREFIX) || row.id === foundMessageId) return [row];
    // Until the mail is known, the notice is not drawn: it would leave a moment later.
    const answers = mail?.answersInPlace;
    if (answers) {
      const questionId = answers.get(row.id.slice(BOT_ANSWERED_IN_PLACE_PREFIX.length));
      if (questionId === undefined || !received.has(questionId)) return [row];
    }
    const item = row.projectedItem?.item;
    return item?.type === "user_message" && (item.freshContext || item.modelSwitch)
      ? [{ ...row, shownWithRequest: true }]
      : [];
  });
}

type BotRequestsRow = Extract<MessagesTimelineRow, { kind: "bot-requests" }>;

/**
 * Bots asked in a row share one line, where the first request left, and the reply to each request
 * is read from that line instead of a message of its own. A reply whose line is not here (an older
 * conversation, a part not loaded yet) stays a message.
 */
function arrangeBotRequests(
  rows: ReadonlyArray<MessagesTimelineRow>,
  { botMail: mail, foundMessageId }: ArrangeTimelineRowsInput,
): MessagesTimelineRow[] {
  const result: MessagesTimelineRow[] = [];
  const asked = new Set<string>();
  let line: { readonly index: number; readonly row: BotRequestsRow } | null = null;
  for (const row of rows) {
    if (row.kind === "bot-requests") {
      const requests = row.requests.filter(
        ({ messageId, type }) => type !== null || mail?.requestIds.has(messageId) === true,
      );
      if (requests.length === 0) continue;
      for (const { messageId } of requests) asked.add(messageId);
      if (line !== null && line.row.runId === row.runId) {
        const joined: BotRequestsRow = {
          ...line.row,
          requests: [...line.row.requests, ...requests],
        };
        result[line.index] = joined;
        line = { index: line.index, row: joined };
      } else {
        line = { index: result.length, row };
        result.push(row);
      }
      continue;
    }
    if (!timelineRowIsWorkLog(row) && row.kind !== "viewed-images") line = null;
    const replyId =
      isUserMessage(row) && row.id !== foundMessageId ? botMailIdFromThreadMessage(row.id) : null;
    const requestId = replyId === null ? undefined : mail?.requestByReply.get(replyId);
    if (row.kind !== "message" || requestId === undefined || !asked.has(requestId)) {
      result.push(row);
      continue;
    }
    const item = row.projectedItem?.item;
    if (item?.type === "user_message" && (item.freshContext || item.modelSwitch)) {
      result.push({ ...row, shownWithRequest: true });
    }
  }
  return result;
}

const receivedMail = new WeakMap<ChatMessage, { readonly mail: ReceivedBotMail | null }>();

/** The bot mail a message of the thread carries, as its own text has it; read once per message. */
export function receivedMailOf(message: ChatMessage): ReceivedBotMail | null {
  const known = receivedMail.get(message);
  if (known !== undefined) return known.mail;
  const mail = receivedBotMail(message);
  receivedMail.set(message, { mail });
  return mail;
}

/** From this many messages in a row, bot mail reads as one line. */
const MAILS_IN_GROUP = 4;

/**
 * Marks, among the expanded groups, a message the reader opened on its own: no group closes over it,
 * even once more mail comes.
 */
export const botMailApartKey = (messageId: string) => `bot-mail-apart:${messageId}`;

/**
 * Marks, the same way, a question the reader saw wait: its answer leaves it as it is, since a
 * smaller one would move what they read and bring them back to the end.
 */
export const botQuestionSeenKey = (messageId: string) => `bot-question-seen:${messageId}`;

const isMailLine = (row: MessagesTimelineRow | undefined) =>
  row?.kind === "bot-requests" ||
  row?.kind === "bot-mail-group" ||
  (row?.kind === "message" && row.botMail === "calm");

/** Whether a message is mail, and whether a bot waits for its answer. */
function markBotMail(
  row: MessagesTimelineRow,
  { botMail: mail, expandedWorkGroupIds }: ArrangeTimelineRowsInput,
): MessagesTimelineRow {
  if (row.kind !== "message" || row.message.role !== "user" || row.shownWithRequest) return row;
  const id = botMailIdFromThreadMessage(row.message.id);
  if (id === null) return row;
  const type = receivedMailOf(row.message)?.type;
  const openQuestions = mail?.openQuestions ?? null;
  if (openQuestions?.has(id)) return { ...row, botMail: "waiting" };
  if (expandedWorkGroupIds?.has(botQuestionSeenKey(row.message.id))) {
    return { ...row, botMail: "answered" };
  }
  if (openQuestions === null && type === "question") return { ...row, botMail: "unsure" };
  return type === undefined ? row : { ...row, botMail: "calm" };
}

/** Puts mail that came in a row behind one line. A question without an answer stays in sight. */
function arrangeReceivedMail(
  rows: ReadonlyArray<MessagesTimelineRow>,
  input: ArrangeTimelineRowsInput,
): MessagesTimelineRow[] {
  const { expandedWorkGroupIds, findActive } = input;
  const result: MessagesTimelineRow[] = [];
  let series: MessageRow[] = [];
  const endSeries = () => {
    const first = series[0];
    if (first === undefined || series.length < MAILS_IN_GROUP) result.push(...series);
    else {
      result.push({
        kind: "bot-mail-group",
        id: `bot-mail-group:${first.id}`,
        createdAt: first.createdAt,
        historyEndOrdinal: series.at(-1)?.projectedItem?.item.ordinal,
        messages: series.map(({ message }) => message),
      });
    }
    series = [];
  };
  for (const unmarked of rows) {
    const row = markBotMail(unmarked, input);
    const item = row.kind === "message" ? row.projectedItem?.item : undefined;
    if (
      row.kind === "message" &&
      row.botMail === "calm" &&
      !findActive &&
      row.foldRunId === undefined &&
      !expandedWorkGroupIds?.has(botMailApartKey(row.message.id)) &&
      // These draw a line of their own above the message.
      !(item?.type === "user_message" && (item.freshContext || item.modelSwitch))
    ) {
      series.push(row);
      continue;
    }
    endSeries();
    result.push(row);
  }
  endSeries();
  return result.map((row, index) =>
    isMailLine(row) && isMailLine(result[index + 1]) ? { ...row, mailFollows: true } : row,
  );
}

/** Tells each error that directly follows its message, so its card does not speak of work above. */
function markErrorsWithNothingAbove(
  rows: ReadonlyArray<MessagesTimelineRow>,
  entries: ReadonlyArray<TimelineEntry>,
): MessagesTimelineRow[] {
  return rows.map((row) => {
    const [error] = row.kind === "work" && outcomeItemId(row) !== null ? row.groupedEntries : [];
    if (row.kind !== "work" || error?.runId == null) return row;
    const at = entries.findIndex((entry) => entry.kind === "work" && entry.entry.id === error.id);
    const above = entries.slice(0, Math.max(0, at));
    const last = above.at(-1);
    return last?.kind === "message" &&
      last.message.role === "user" &&
      // A message sent during the work has that work above it.
      !above.some(
        (entry) =>
          (entry.kind === "event" ? entry.projectedItem.item.runId : timelineEntryRunId(entry)) ===
          error.runId,
      )
      ? { ...row, groupedEntries: [{ ...error, nothingAbove: true }] }
      : row;
  });
}

/** A reply's actions sit on a row of their own only while work follows it. */
function mergeReplyFooters(rows: ReadonlyArray<MessagesTimelineRow>): MessagesTimelineRow[] {
  const merged: MessagesTimelineRow[] = [];
  for (const row of liftReplyFooters(rows)) {
    const previous = merged.at(-1);
    if (
      row.kind === "assistant-meta" &&
      previous?.kind === "message" &&
      previous.message.id === row.message.id
    ) {
      merged[merged.length - 1] = {
        ...previous,
        showAssistantMeta: true,
        showAssistantCopyButton: row.showAssistantCopyButton,
        assistantCopyStreaming: row.assistantCopyStreaming,
        ...(row.workFold ? { workFold: row.workFold } : {}),
      };
    } else {
      merged.push(row);
    }
  }
  return merged;
}

/** Puts a reply's actions right under it, above the error or the stop that ended its turn. */
function liftReplyFooters(rows: ReadonlyArray<MessagesTimelineRow>): MessagesTimelineRow[] {
  const lifted: MessagesTimelineRow[] = [];
  for (const row of rows) {
    const above = lifted.findLastIndex((candidate) => outcomeItemId(candidate) === null);
    const reply = lifted[above];
    if (
      row.kind === "assistant-meta" &&
      reply?.kind === "message" &&
      reply.message.id === row.message.id
    ) {
      lifted.splice(above + 1, 0, row);
    } else {
      lifted.push(row);
    }
  }
  return lifted;
}

/**
 * Puts each settled turn's fold on the reply it led to, and an opened fold's rows right under that
 * reply. A turn without a reply keeps its fold where the work was.
 */
function attachFoldsToReplies(rows: ReadonlyArray<MessagesTimelineRow>): MessagesTimelineRow[] {
  const result: MessagesTimelineRow[] = [];
  let index = 0;
  while (index < rows.length) {
    const fold = rows[index]!;
    index += 1;
    if (fold.kind !== "turn-fold") {
      result.push(fold);
      continue;
    }
    let end = index;
    while (
      end < rows.length &&
      rows[end]!.kind !== "turn-fold" &&
      rows[end]!.kind !== "working" &&
      !isUserMessage(rows[end]!)
    ) {
      end += 1;
    }
    const run = foldRun(fold);
    const isReply = (row: MessagesTimelineRow) =>
      isReplyFooter(row) &&
      (row.message.runId == null
        ? run?.startsWith("runless:") === true
        : String(row.message.runId) === run);
    const segment = rows.slice(index, end);
    const behind = pagesBehind(segment);
    const isBehind = (row: MessagesTimelineRow) => row.foldRunId === fold.runId || behind.has(row);
    const work = segment.filter(
      (row) => isBehind(row) && (fold.expanded || row.foldRunId === fold.runId),
    );
    const kept = liftReplyFooters(segment.filter((row) => !isBehind(row)));
    const replyIndex = kept.findLastIndex(isReply);
    const reply = kept[replyIndex];
    if (!isReplyFooter(reply)) {
      result.push(fold);
      continue;
    }
    const above = kept.slice(0, replyIndex);
    result.push(
      ...above.filter((row) => !isShownCard(row)),
      // The reply speaks of the work they lead to.
      ...above.filter(isShownCard),
      { ...reply, workFold: fold },
      ...work,
      ...kept.slice(replyIndex + 1),
    );
    index = end;
  }
  return mergeReplyFooters(result);
}

function markLatestReply(rows: MessagesTimelineRow[]) {
  const index = rows.findLastIndex((row) => isUserMessage(row) || isReplyFooter(row));
  const row = rows[index];
  if (row?.kind === "message" && row.message.role === "assistant") {
    rows[index] = { ...row, latestReply: true };
  }
}

/** The work log draws its rows as one block, whose joints moved with the rows. */
function joinWorkLog(rows: MessagesTimelineRow[]) {
  for (const [index, row] of rows.entries()) {
    const continues = timelineRowIsWorkLog(row) && timelineRowIsWorkLog(rows[index + 1]);
    if ((row.continuesWorkLog ?? false) === continues) continue;
    const { continuesWorkLog: _, ...rest } = row;
    rows[index] = continues ? { ...rest, continuesWorkLog: true } : rest;
  }
}

/**
 * Gives the conversation its reading order: replies, then one last line that says what happens now.
 * The work stays one click away, behind that line while it runs and behind the reply afterwards.
 */
export function arrangeTimelineRows(
  rows: MessagesTimelineRow[],
  input: ArrangeTimelineRowsInput,
): MessagesTimelineRow[] {
  if (rows.length === 0) return rows;
  const arranged = markErrorsWithNothingAbove(
    arrangeReceivedMail(
      arrangeBotRequests(withoutInPlaceNotices(attachFoldsToReplies(rows), input), input),
      input,
    ),
    input.timelineEntries,
  );
  if (input.isWorking) {
    const live = arrangeLiveTurn(arranged, input);
    joinWorkLog(live);
    return live;
  }
  markLatestReply(arranged);
  joinWorkLog(arranged);
  // An error or a stop on the last line carries the bot's face itself.
  if (input.botId !== null && outcomeItemId(arranged.at(-1)) === null) {
    arranged.push({
      kind: "live-status",
      id: LIVE_STATUS_ROW_ID,
      activity: null,
      createdAt: null,
      compacting: false,
      workExpanded: null,
    });
  }
  return arranged;
}
