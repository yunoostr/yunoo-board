/**
 * What a bot may change while it answers comments: the commented elements and what they hold. The
 * message that asked says which ones, so the limit lasts exactly as long as the work it started.
 */
import {
  type DesignOperation,
  isCompactionCommandMessage,
  type MessageId,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2Run,
  type RunId,
  type ThreadId,
} from "@yunoo/contracts";
import { formatComposerContextHref } from "@yunoo/shared/composerContextReferences";
import { runRanAfter } from "@yunoo/shared/orchestrationV2ThreadError";
import * as Effect from "effect/Effect";

import { neverStarted } from "../../orchestration-v2/RestartBackgroundNote.ts";
import type * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";
import { type DesignNode, keepsDesignRank } from "../designBatch.ts";

/** More would hide the rest of what a refused bot reads. */
const NAMED = 20;

export interface CommentedMessage {
  readonly messageId: MessageId;
  /** The words about each commented element, in the order of the comments. */
  readonly comments: ReadonlyMap<string, ReadonlyArray<string>>;
}

export interface CommentedWork {
  /** Oldest first. */
  readonly messages: ReadonlyArray<CommentedMessage>;
  readonly elements: ReadonlySet<string>;
}

/**
 * The comments of a message, which is a numbered list: the marker of an element, then the words
 * about it. Markers are found by their address, as a comment may hold any other text.
 */
const commentsIn = ({
  id,
  text,
  context,
}: Pick<OrchestrationV2ConversationMessage, "id" | "text" | "context">): CommentedMessage => {
  const found = (context?.records ?? []).flatMap((record) => {
    if (record.kind !== "design-element" || !("commentId" in record)) return [];
    if (record.commentId === undefined) return [];
    const address = `](${formatComposerContextHref(record.kind, record.contextId)})`;
    const at = text.indexOf(address);
    return [{ elementId: record.elementId, at, from: at + address.length }];
  });
  const comments = new Map<string, Array<string>>();
  for (const [index, { elementId, at, from }] of found.entries()) {
    const words = comments.get(elementId) ?? [];
    comments.set(elementId, words);
    if (at === -1) continue;
    const next = found.slice(index + 1).find((each) => each.at > at);
    // The next marker is on a line of its own, after its number.
    const said = text.slice(from, next === undefined ? undefined : text.lastIndexOf("\n", next.at));
    const margin = " ".repeat(`${index + 1}. `.length);
    words.push(said.replaceAll(`\n${margin}`, "\n").trim());
  }
  return { messageId: id, comments };
};

/** The turn that this one says it goes on with. A restart says it on the turn itself. */
const namedSource = (
  run: OrchestrationV2Run,
  { delegatedCompletion, notification }: OrchestrationV2ConversationMessage,
) =>
  run.restartContinuationOfRunId ??
  run.usageLimitContinuationOfRunId ??
  run.manualContinuationOfRunId ??
  delegatedCompletion?.parentRunId ??
  notification?.sourceRunId;

/**
 * Yunoo woke the agent, or told it to go on: the work is still the one that was asked before. A
 * compaction asks for no work either, and background work goes on under it.
 */
const goesOn = (run: OrchestrationV2Run, message: OrchestrationV2ConversationMessage) =>
  message.notification !== undefined ||
  isCompactionCommandMessage(message) ||
  namedSource(run, message) !== undefined;

/** The turns that ran before `run`, the last one first. Held turns can run out of order. */
const ranBefore = (runs: ReadonlyArray<OrchestrationV2Run>, run: OrchestrationV2Run) =>
  runs
    .filter(
      (each) =>
        each.id !== run.id &&
        each.status !== "queued" &&
        each.status !== "rolled_back" &&
        !neverStarted(each) &&
        runRanAfter(run, each),
    )
    .toSorted((one, other) => (runRanAfter(one, other) ? -1 : 1));

/** Null when the work of `runId` was not asked with comments: nothing more limits it. */
export const readCommentedElements = Effect.fn("commentedElements.read")(function* (
  threads: Pick<ThreadManagementService.ThreadManagementService["Service"], "getThreadRecords">,
  threadId: ThreadId,
  runId: RunId,
) {
  const messageOf = Effect.fnUntraced(function* (run: OrchestrationV2Run) {
    const { messages } = yield* threads.getThreadRecords(threadId, ["messages"], {
      messageIds: [run.userMessageId],
    });
    return messages.find(({ id }) => id === run.userMessageId);
  });
  const { runs } = yield* threads.getThreadRecords(threadId, ["runs"], { runIds: [runId] });
  let run = runs.find(({ id }) => id === runId);
  let asked = run && (yield* messageOf(run));
  const seen = new Set<RunId>();
  if (run !== undefined && asked !== undefined && goesOn(run, asked)) {
    const all = (yield* threads.getThreadRecords(threadId, ["runs"])).runs;
    while (run !== undefined && asked !== undefined && goesOn(run, asked) && !seen.has(run.id)) {
      seen.add(run.id);
      const named = namedSource(run, asked);
      run = named === undefined ? ranBefore(all, run)[0] : all.find((each) => each.id === named);
      asked = run && (yield* messageOf(run));
    }
  }
  if (run === undefined || asked === undefined) return null;
  const first = commentsIn(asked);
  if (first.comments.size === 0) return null;
  // The user may have put more comments into the same work, or into a turn that went on with it.
  const { messages } = yield* threads.getThreadRecords(threadId, ["messages"], {
    messageRunIds: [run.id, ...seen],
  });
  const more = messages.flatMap((message) => {
    const each = commentsIn(message);
    return message.id === first.messageId || each.comments.size === 0 ? [] : [each];
  });
  const all = [first, ...more];
  return {
    messages: all,
    elements: new Set(all.flatMap(({ comments }) => [...comments.keys()])),
  } satisfies CommentedWork;
});

/**
 * The first element that `operations` change outside `commented`. The commented element itself may go
 * elsewhere; what it holds stays in it, and nothing else comes in.
 */
export const outsideComments = (input: {
  readonly nodes: ReadonlyMap<string, DesignNode>;
  readonly operations: ReadonlyArray<DesignOperation>;
  /** What the batch touches, as it becomes. Absent when it is refused for another reason. */
  readonly after: ReadonlyMap<string, DesignNode> | undefined;
  readonly commented: ReadonlySet<string>;
}): string | undefined => {
  const { nodes, operations, after, commented } = input;
  const created = new Map<string, string | null>();
  const isInside = (id: string | null) => {
    for (let at = id; at !== null;) {
      if (commented.has(at)) return true;
      at = created.get(at) ?? nodes.get(at)?.parentId ?? null;
    }
    return false;
  };
  for (const operation of operations) {
    const { id } = operation;
    if (operation.type === "create") {
      created.set(id, operation.parentId);
      if (!isInside(operation.parentId)) return operation.parentId ?? id;
      continue;
    }
    if (operation.type !== "move" || commented.has(id)) {
      if (!isInside(id)) return id;
      continue;
    }
    const isSamePlace =
      nodes.get(id)?.parentId === operation.parentId &&
      (after === undefined || keepsDesignRank(id, nodes, after, (each) => !isInside(each)));
    if (isSamePlace) continue;
    if (!isInside(id)) return id;
    if (!isInside(operation.parentId)) return operation.parentId ?? id;
  }
  return undefined;
};

/** What a bot is told: which elements are open to it, so it does not try again elsewhere. */
export const outsideCommentsForBots = (id: string, commented: ReadonlySet<string>) => {
  const open = [...commented].slice(0, NAMED).map((each) => `"${each}"`);
  const rest = commented.size - open.length;
  return `Nothing was changed: this work answers the user's comments, so you can change only the commented elements and what they hold: ${open.join(", ")}${rest > 0 ? ` and ${rest} more, named in the user's message` : ""}. "${id}" is not one of them, and trying again will be refused too. If it has to change, say so in your answer.`;
};
