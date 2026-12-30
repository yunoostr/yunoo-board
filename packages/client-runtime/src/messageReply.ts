import type {
  AssistantCitation,
  ComposerContextRecord,
  EnvironmentId,
  NodeId,
  OrchestrationMessageContext,
  OrchestrationV2ProjectedTurnItem,
  OrchestrationV2RemoteTaskChild,
  ResponseContextRecord,
  ScopedThreadRef,
  ThreadId,
  TurnItemId,
} from "@yunoo/contracts";
import {
  collectComposerContextReferences,
  formatComposerContextReference,
  sanitizeComposerContextLabel,
  toKindScopedComposerContextId,
} from "@yunoo/shared/composerContextReferences";

import type { ThreadStructure } from "./state/models.ts";

const RESPONSE_LABEL_MAX_CHARS = 64;

export function isResponseContextRecord(
  record: ComposerContextRecord,
): record is ResponseContextRecord {
  return record.kind === "response" && "citation" in record;
}

function responseContextLabel(text: string): string {
  const last = text.charCodeAt(RESPONSE_LABEL_MAX_CHARS - 1);
  const end =
    last >= 0xd800 && last <= 0xdbff ? RESPONSE_LABEL_MAX_CHARS - 1 : RESPONSE_LABEL_MAX_CHARS;
  return sanitizeComposerContextLabel(text.slice(0, end), "response");
}

/** One record per message, so replying to it again reuses the same reference. */
export function responseContextRecord(
  input: Pick<ResponseContextRecord, "citation" | "itemId" | "role"> & {
    readonly subagents: ReadonlyArray<ResponseSubagent>;
  },
): ResponseContextRecord {
  return {
    version: 1,
    kind: "response",
    contextId: toKindScopedComposerContextId("response", input.citation.messageId),
    label: responseContextLabel(input.citation.text),
    citation: input.citation,
    itemId: input.itemId,
    ...(input.role === undefined ? {} : { role: input.role }),
    ...(input.subagents.length > 0
      ? {
          subagents: input.subagents.slice(0, 20).map(({ title, ...subagent }) => ({
            ...subagent,
            title: sanitizeComposerContextLabel(title, "response"),
          })),
        }
      : {}),
  };
}

/**
 * The reply leads the message, so its quote sits above the text it is about. Text that already
 * points at that message, from a pasted quote, keeps its one reference.
 */
export function withReplyReference(
  prompt: string,
  replyTo: ResponseContextRecord | null | undefined,
): string {
  return replyTo &&
    !collectComposerContextReferences(prompt).some((ref) => ref.contextId === replyTo.contextId)
    ? `${formatComposerContextReference(replyTo)} ${prompt}`
    : prompt;
}

/** The message as it is sent: its text and context, with the reply it carries in both. */
export function messageWithReply(
  text: string,
  context: OrchestrationMessageContext | undefined,
  replyTo: ResponseContextRecord | undefined,
): { readonly text: string; readonly context: OrchestrationMessageContext | undefined } {
  if (replyTo === undefined) return { text, context };
  const others = (context?.records ?? []).filter(
    (record) => record.contextId !== replyTo.contextId,
  );
  return {
    text: withReplyReference(text, replyTo),
    context: { version: 1, records: [replyTo, ...others] },
  };
}

/** `messageWithReply` undone: a sent message as it was written, and the reply it carried. */
export function takeReply(
  text: string,
  context: OrchestrationMessageContext | undefined,
): ReturnType<typeof messageWithReply> & { readonly replyTo: ResponseContextRecord | undefined } {
  const [first, ...rest] = collectComposerContextReferences(text);
  const replyTo =
    first?.kind === "response" && text.slice(0, first.start).trim() === ""
      ? context?.records.find((record) => record.contextId === first.contextId)
      : undefined;
  if (first === undefined || replyTo === undefined || !isResponseContextRecord(replyTo)) {
    return { text, context, replyTo: undefined };
  }
  const records = (context?.records ?? []).filter(
    (record) => record !== replyTo || rest.some((ref) => ref.contextId === record.contextId),
  );
  return {
    text: text.slice(first.end).replace(/^ /, ""),
    context: records.length === 0 ? undefined : { version: 1, records },
    replyTo,
  };
}

/** A fork shows its parent's messages; the server holds what is said about them in the parent. */
export function isInheritedMessage(
  projectedItem: Pick<OrchestrationV2ProjectedTurnItem, "visibility" | "sourceThreadId">,
  threadId: ThreadId | undefined,
): boolean {
  return projectedItem.visibility !== "local" || projectedItem.sourceThreadId !== threadId;
}

/** Whether a quoted message was written in this very thread. */
export function isCitationOfThread(
  citation: Pick<AssistantCitation, "environmentId" | "threadId">,
  ref: ScopedThreadRef,
): boolean {
  return citation.environmentId === ref.environmentId && citation.threadId === ref.threadId;
}

interface SubagentChild {
  readonly threadId: ThreadId;
  /** Set when the task ran on a linked environment, which holds its thread. */
  readonly environmentId?: EnvironmentId;
  readonly title: string | null | undefined;
}

/** A subagent whose result a response reported on. */
export type ResponseSubagent = Omit<SubagentChild, "title"> & { readonly title: string };

/**
 * The subagents a response reported on. A result reaches the thread as a message from the
 * subagent's thread or as a completion notice, at the start of a run or steered into one, so the
 * inputs just before the response decide it. Turn items are read because older history loads
 * nothing else.
 */
export function responseSubagents(
  projection: Pick<ThreadStructure, "visibleTurnItems" | "subagents" | "messages">,
  itemId: TurnItemId,
  threadTitle: (child: Omit<SubagentChild, "title">) => string | undefined,
): ReadonlyArray<ResponseSubagent> {
  const items = projection.visibleTurnItems;
  const isInput = (index: number) => {
    const type = items[index]?.item.type;
    return type === "user_message" || type === "notification";
  };
  let index = items.findIndex((projected) => projected.sourceItemId === itemId) - 1;
  while (index >= 0 && !isInput(index)) index -= 1;

  const byTask = new Map<NodeId, SubagentChild>();
  const local = new Map<ThreadId, SubagentChild>();
  const remember = (
    taskId: NodeId,
    childThreadId: ThreadId | null,
    remote: OrchestrationV2RemoteTaskChild | undefined,
    title: string | null,
  ) => {
    if (childThreadId !== null) {
      const child = { threadId: childThreadId, title };
      byTask.set(taskId, child);
      local.set(childThreadId, child);
    } else if (remote) {
      // A task sent to a linked environment has no thread here; its thread lives there.
      const { threadId, environmentId } = remote;
      byTask.set(taskId, { threadId, environmentId, title: title ?? remote.title });
    }
  };
  for (const { item } of items) {
    if (item.type === "subagent") {
      remember(item.subagentId, item.childThreadId, item.remoteChild, null);
    }
  }
  for (const subagent of projection.subagents) {
    remember(subagent.id, subagent.childThreadId, subagent.remoteChild, subagent.title);
  }

  const found = new Map<string, SubagentChild>();
  const add = (child: SubagentChild | undefined) => {
    if (child) found.set(`${child.environmentId ?? ""}:${child.threadId}`, child);
  };
  for (; index >= 0 && isInput(index); index -= 1) {
    const item = items[index]!.item;
    if (item.type === "notification") {
      // A notice names its child itself, so it counts even when the task is no longer loaded.
      if ("childThreadId" in item.source && item.source.childThreadId !== undefined) {
        const threadId = item.source.childThreadId;
        add(local.get(threadId) ?? { threadId, title: null });
      }
      for (const taskId of "taskIds" in item.source ? item.source.taskIds : []) {
        add(byTask.get(taskId));
      }
    } else if (item.type === "user_message") {
      const message = projection.messages.find(({ id }) => id === item.messageId);
      for (const taskId of message?.delegatedCompletion?.taskIds ?? []) add(byTask.get(taskId));
      // A sender counts only as this thread's subagent: a child's first message comes from its parent.
      if (item.senderThreadId !== undefined) add(local.get(item.senderThreadId));
    }
  }
  return [...found.values()].map(({ title, ...child }) => ({
    ...child,
    title:
      title?.trim() ||
      threadTitle(child)?.trim() ||
      // oxlint-disable-next-line yunoo/no-untranslated-copy -- subagent title stored in the reply record sent to the agent
      "Agent",
  }));
}
