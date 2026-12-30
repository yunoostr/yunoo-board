/**
 * What a bot may change while it answers comments: the commented elements and what they hold. The
 * message that asked says which ones, so the limit lasts exactly as long as the work it started.
 */
import type {
  DesignOperation,
  OrchestrationV2ConversationMessage,
  OrchestrationV2Run,
  RunId,
  ThreadId,
} from "@yunoo/contracts";
import * as Effect from "effect/Effect";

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

/** Yunoo woke the agent, or told it to go on: the work is still the one that was asked before. */
const isWake = (
  run: OrchestrationV2Run,
  { notification, delegatedCompletion }: OrchestrationV2ConversationMessage,
) =>
  notification !== undefined ||
  delegatedCompletion !== undefined ||
  run.restartContinuationOfRunId !== undefined ||
  run.usageLimitContinuationOfRunId !== undefined ||
  run.manualContinuationOfRunId !== undefined;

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
  if (run !== undefined && asked !== undefined && isWake(run, asked)) {
    const earlier = (yield* threads.getThreadRecords(threadId, ["runs"])).runs.toSorted(
      (one, other) => other.ordinal - one.ordinal,
    );
    while (run !== undefined && asked !== undefined && isWake(run, asked)) {
      const { ordinal }: OrchestrationV2Run = run;
      const source: RunId | undefined =
        run.restartContinuationOfRunId ??
        run.usageLimitContinuationOfRunId ??
        run.manualContinuationOfRunId;
      run = earlier.find(
        (each) => each.ordinal < ordinal && (source === undefined || each.id === source),
      );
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
