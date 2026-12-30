/**
 * What a bot may change while it answers comments: the commented elements and what they hold. The
 * message that asked says which ones, so the limit lasts exactly as long as the work it started.
 */
import {
  type DesignOperation,
  isCompactionCommandMessage,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2Run,
  type RunId,
  type ThreadId,
} from "@yunoo/contracts";
import { runRanAfter } from "@yunoo/shared/orchestrationV2ThreadError";
import * as Effect from "effect/Effect";

import { neverStarted } from "../../orchestration-v2/RestartBackgroundNote.ts";
import type * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";
import { type DesignNode, keepsDesignRank } from "../designBatch.ts";

/** More would hide the rest of what a refused bot reads. */
const NAMED = 20;

/** Elements that have a comment in a message. */
const commentedIn = ({ context }: Pick<OrchestrationV2ConversationMessage, "context">) =>
  (context?.records ?? []).flatMap((record) =>
    record.kind === "design-element" && "commentId" in record && record.commentId !== undefined
      ? [record.elementId]
      : [],
  );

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
  if (run !== undefined && asked !== undefined && goesOn(run, asked)) {
    const all = (yield* threads.getThreadRecords(threadId, ["runs"])).runs;
    const seen = new Set<RunId>();
    while (run !== undefined && asked !== undefined && goesOn(run, asked) && !seen.has(run.id)) {
      seen.add(run.id);
      const named = namedSource(run, asked);
      run = named === undefined ? ranBefore(all, run)[0] : all.find((each) => each.id === named);
      asked = run && (yield* messageOf(run));
    }
  }
  if (run === undefined || asked === undefined) return null;
  const commented = commentedIn(asked);
  if (commented.length === 0) return null;
  // The user may have put more comments into the same work.
  const { messages } = yield* threads.getThreadRecords(threadId, ["messages"], {
    messageRunIds: [run.id],
  });
  return new Set<string>([...commented, ...messages.flatMap(commentedIn)]);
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
