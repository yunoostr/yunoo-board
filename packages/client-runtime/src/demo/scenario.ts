import {
  BotGroupId,
  BotId,
  MessageId,
  NodeId,
  ProjectId,
  ProviderInstanceId,
  ProviderSessionId,
  RunId,
  RuntimeRequestId,
  ThreadId,
  TurnItemId,
  InboxItemId,
  type Bot,
  type BotDetails,
  type BotLayout,
  type BotList,
  type InboxItem,
  type InboxList,
  type InboxOutcome,
  type ModelSelection,
  type OrchestrationProjectShell,
  type OrchestrationV2ArchivedShellSnapshot,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2ProjectedTurnItem,
  type OrchestrationV2Run,
  type OrchestrationV2RuntimeRequest,
  type OrchestrationV2ShellSnapshot,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2ThreadShell,
  type OrchestrationV2TurnItem,
  type ProviderApprovalDecision,
  inboxBadgeCount,
} from "@yunoo/contracts";
import * as DateTime from "effect/DateTime";

import { type DemoContent, type DemoLocale, type DemoStep, demoContent } from "./content.ts";

export const DEMO_PROVIDER_INSTANCE_ID = ProviderInstanceId.make("claudeAgent");
export const DEMO_MODEL = "claude-opus-5-6";
export const DEMO_WORKSPACE_ROOT = "/home/demo";
const DEMO_MODEL_SELECTION: ModelSelection = {
  instanceId: DEMO_PROVIDER_INSTANCE_ID,
  model: DEMO_MODEL,
};
const DEMO_NODE_ID = NodeId.make("demo-node");
const DEMO_SESSION_ID = ProviderSessionId.make("demo-session");
/** How long a bot "works" before its scripted answer lands. */
export const DEMO_REPLY_DELAY_MS = 2_500;
/** Where the demo's pull requests live: `.invalid` never resolves, so no link reaches a real site. */
export const DEMO_GIT_HOST = "git.yunoo.invalid";

type DemoItemBody =
  /** `messageId` is the client's own id for a message it sent, so its draft row resolves. */
  | { readonly type: "user"; readonly text: string; readonly messageId?: string }
  | { readonly type: "assistant"; readonly text: string }
  | {
      readonly type: "file";
      readonly path: string;
      readonly additions: number;
      readonly deletions: number;
    }
  | { readonly type: "command"; readonly command: string; readonly output: string }
  | {
      readonly type: "question";
      readonly requestId: string;
      readonly step: Extract<DemoStep, { kind: "question" }>;
      readonly answer: string | null;
    }
  | {
      readonly type: "approval";
      readonly requestId: string;
      readonly step: Extract<DemoStep, { kind: "approval" }>;
      readonly decision: "accept" | "decline" | null;
    };

interface DemoItem {
  readonly id: string;
  readonly at: number;
  readonly body: DemoItemBody;
}

interface DemoInboxState {
  readonly readAt: number | null;
  readonly doneAt: number | null;
  readonly outcome?: InboxOutcome;
}

export type DemoPullRequest = NonNullable<DemoContent["threads"][number]["pullRequest"]> & {
  readonly openedAt: number;
};

export interface DemoThread {
  readonly id: string;
  readonly botId: string;
  readonly projectId: string;
  readonly title: string;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly items: ReadonlyArray<DemoItem>;
  /** The bot is writing its scripted answer. */
  readonly working: boolean;
  readonly lastVisitedAt: number | null;
  readonly pullRequest?: DemoPullRequest;
}

export interface DemoState {
  readonly content: DemoContent;
  /** Grows with every change, so each snapshot is newer than the last. */
  readonly sequence: number;
  readonly startedAt: number;
  readonly threads: ReadonlyArray<DemoThread>;
  readonly inbox: Readonly<Record<string, DemoInboxState>>;
  /** The automations that are off, by id: every other one is on. */
  readonly pausedAutomations: Readonly<
    Record<string, { readonly at: number; readonly together: boolean } | undefined>
  >;
  /** When each automation was last turned on or off. */
  readonly switchedAutomations: Readonly<Record<string, number>>;
}

/** A change, and the scripted answer that follows it after `DEMO_REPLY_DELAY_MS`. */
export interface DemoTransition {
  readonly state: DemoState;
  readonly followUp?: (state: DemoState, now: number) => DemoState;
}

const MINUTE = 60_000;

const messageIdOf = (item: DemoItem) =>
  MessageId.make(
    item.body.type === "user" && item.body.messageId !== undefined
      ? item.body.messageId
      : `${item.id}:message`,
  );

function stepItems(threadId: string, steps: ReadonlyArray<DemoStep>, start: number) {
  const items: DemoItem[] = [];
  const at = () => start + items.length * 20_000;
  const push = (body: DemoItemBody) =>
    items.push({ id: `${threadId}:item:${items.length + 1}`, at: at(), body });
  for (const step of steps) {
    switch (step.kind) {
      case "user":
      case "assistant":
        push({ type: step.kind, text: step.text });
        break;
      case "files":
        for (const file of step.files) push({ type: "file", ...file });
        break;
      case "command":
        push({ type: "command", command: step.command, output: step.output });
        break;
      case "question":
        push({
          type: "question",
          requestId: `${threadId}:request`,
          step,
          answer: null,
        });
        break;
      case "approval":
        push({
          type: "approval",
          requestId: `${threadId}:request`,
          step,
          decision: null,
        });
        break;
    }
  }
  return items;
}

/** Each bot's main chat (`bot.mainThreadId`), there from the start: the server makes it on first open. */
export const demoMainThreadId = (botId: string) => `demo-main-${botId}`;

export function initialDemoState(locale: DemoLocale, now: number): DemoState {
  const content = demoContent(locale);
  return {
    content,
    sequence: 1,
    startedAt: now,
    threads: content.threads
      .map((thread): DemoThread => {
        const createdAt = now - thread.minutesAgo * MINUTE;
        const items = stepItems(thread.id, thread.steps, createdAt);
        const updatedAt = items.at(-1)?.at ?? createdAt;
        return {
          id: thread.id,
          botId: thread.botId,
          projectId: thread.projectId,
          title: thread.title,
          createdAt,
          updatedAt,
          items,
          working: false,
          lastVisitedAt: null,
          ...(thread.pullRequest === undefined
            ? {}
            : { pullRequest: { ...thread.pullRequest, openedAt: updatedAt } }),
        };
      })
      .concat(
        content.bots.map((bot): DemoThread => {
          const id = demoMainThreadId(bot.id);
          const createdAt = now - 14 * 24 * 60 * MINUTE;
          return {
            id,
            botId: bot.id,
            projectId: bot.projects[0]!,
            title: bot.name,
            createdAt,
            updatedAt: createdAt,
            items: [
              {
                id: `${id}:item:1`,
                at: createdAt,
                body: {
                  type: "assistant",
                  text: content.mainChatGreeting({ botName: bot.name, role: bot.role }),
                },
              },
            ],
            working: false,
            lastVisitedAt: createdAt,
          };
        }),
      ),
    inbox: {},
    pausedAutomations: {},
    switchedAutomations: {},
  };
}

export function bump(state: DemoState, patch: Partial<DemoState>): DemoState {
  return { ...state, ...patch, sequence: state.sequence + 1 };
}

function updateThread(
  state: DemoState,
  threadId: string,
  update: (thread: DemoThread) => DemoThread,
): DemoState {
  return bump(state, {
    threads: state.threads.map((thread) => (thread.id === threadId ? update(thread) : thread)),
  });
}

function appendItem(thread: DemoThread, body: DemoItemBody, now: number): DemoThread {
  return {
    ...thread,
    updatedAt: now,
    items: [...thread.items, { id: `${thread.id}:item:${thread.items.length + 1}`, at: now, body }],
  };
}

const reply =
  (threadId: string, text: string) =>
  (state: DemoState, now: number): DemoState =>
    updateThread(state, threadId, (thread) => ({
      ...appendItem(thread, { type: "assistant", text }, now),
      working: false,
    }));

export function sendDemoMessage(
  state: DemoState,
  input: { readonly threadId: string; readonly messageId: string; readonly text: string },
  now: number,
): DemoTransition {
  const thread = state.threads.find((candidate) => candidate.id === input.threadId);
  if (thread === undefined) return { state };
  return {
    state: updateThread(state, input.threadId, (current) => ({
      ...appendItem(current, { type: "user", text: input.text, messageId: input.messageId }, now),
      working: true,
    })),
    // A bot's main chat answers as to a new task: the user talks to the bot, not to a task.
    followUp: reply(
      input.threadId,
      thread.id === demoMainThreadId(thread.botId)
        ? state.content.taskReply({ botName: thread.title })
        : state.content.followUpReply,
    ),
  };
}

export function launchDemoTask(
  state: DemoState,
  input: {
    readonly threadId: string;
    readonly botId: string | undefined;
    readonly projectId: string;
    readonly title: string;
    readonly text: string;
    readonly messageId?: string;
  },
  now: number,
): DemoTransition {
  if (state.threads.some((thread) => thread.id === input.threadId)) {
    return sendDemoMessage(
      state,
      {
        threadId: input.threadId,
        messageId: input.messageId ?? `${input.threadId}:message`,
        text: input.text,
      },
      now,
    );
  }
  const botId = input.botId ?? state.content.bots[0]!.id;
  const thread: DemoThread = {
    id: input.threadId,
    botId,
    projectId: input.projectId,
    title: input.title,
    createdAt: now,
    updatedAt: now,
    items: [
      {
        id: `${input.threadId}:item:1`,
        at: now,
        body: {
          type: "user",
          text: input.text,
          ...(input.messageId === undefined ? {} : { messageId: input.messageId }),
        },
      },
    ],
    working: true,
    lastVisitedAt: now,
  };
  const botName = state.content.bots.find((bot) => bot.id === botId)?.name ?? botId;
  return {
    state: bump(state, { threads: [thread, ...state.threads] }),
    followUp: reply(input.threadId, state.content.taskReply({ botName })),
  };
}

const inboxId = (kind: "question" | "approval" | "pr-ready", threadId: string) =>
  `demo:${kind}:${threadId}`;

function closeInbox(
  state: DemoState,
  id: string,
  outcome: InboxOutcome,
  now: number,
): DemoState["inbox"] {
  return { ...state.inbox, [id]: { readAt: now, doneAt: now, outcome } };
}

export function respondToDemoRequest(
  state: DemoState,
  input: {
    readonly threadId: string;
    readonly requestId: string;
    readonly answer?: string;
    readonly decision?: ProviderApprovalDecision;
  },
  now: number,
): DemoTransition {
  const thread = state.threads.find((candidate) => candidate.id === input.threadId);
  const item = thread?.items.find(
    (candidate) =>
      (candidate.body.type === "question" || candidate.body.type === "approval") &&
      candidate.body.requestId === input.requestId,
  );
  if (thread === undefined || item === undefined) return { state };
  const body = item.body;
  if (body.type === "question" && body.answer === null) {
    const answer = input.answer ?? body.step.options[0]!.label;
    const option =
      body.step.options.find((candidate) => candidate.label === answer) ?? body.step.options[0]!;
    const answered = updateThread(state, thread.id, (current) => ({
      ...current,
      updatedAt: now,
      working: true,
      items: current.items.map((candidate) =>
        candidate.id === item.id ? { ...candidate, body: { ...body, answer } } : candidate,
      ),
    }));
    return {
      state: {
        ...answered,
        inbox: closeInbox(state, inboxId("question", thread.id), "answered", now),
      },
      followUp: reply(thread.id, option.reply),
    };
  }
  if (body.type === "approval" && body.decision === null) {
    const accepted =
      input.decision === "accept" ||
      input.decision === "acceptForSession" ||
      input.decision === "acceptAlways";
    const decided = updateThread(state, thread.id, (current) => ({
      ...current,
      updatedAt: now,
      working: true,
      items: current.items.map((candidate) =>
        candidate.id === item.id
          ? { ...candidate, body: { ...body, decision: accepted ? "accept" : "decline" } }
          : candidate,
      ),
    }));
    return {
      state: {
        ...decided,
        inbox: closeInbox(
          state,
          inboxId("approval", thread.id),
          accepted ? "approved" : "denied",
          now,
        ),
      },
      followUp: (next, later) =>
        accepted
          ? reply(thread.id, body.step.approvedReply)(
              updateThread(next, thread.id, (current) =>
                appendItem(
                  current,
                  { type: "command", command: body.step.command, output: body.step.output },
                  later,
                ),
              ),
              later,
            )
          : reply(thread.id, body.step.declinedReply)(next, later),
    };
  }
  return { state };
}

/** When the thread's pull request was merged, or null while it is open. */
export function demoPullRequestMergedAt(state: DemoState, threadId: string): number | null {
  const status = state.inbox[inboxId("pr-ready", threadId)];
  return status?.outcome === "merged" ? status.doneAt : null;
}

/** How many pull requests were merged so far. */
export const demoMergeCount = (state: DemoState) =>
  state.threads.filter((thread) => demoPullRequestMergedAt(state, thread.id) !== null).length;

/** Merges the pull request and has its bot say so in the thread. Merged once, it stays merged. */
export function mergeDemoPullRequest(
  state: DemoState,
  number: number,
  now: number,
): DemoTransition {
  const thread = demoThreadOfPullRequest(state, number);
  if (thread?.pullRequest === undefined || demoPullRequestMergedAt(state, thread.id) !== null) {
    return { state };
  }
  const working = updateThread(state, thread.id, (current) => ({
    ...current,
    updatedAt: now,
    working: true,
  }));
  return {
    state: { ...working, inbox: closeInbox(state, inboxId("pr-ready", thread.id), "merged", now) },
    followUp: reply(thread.id, thread.pullRequest.mergedReply),
  };
}

export function markDemoInbox(
  state: DemoState,
  input: { readonly ids: ReadonlyArray<string>; readonly read?: boolean; readonly done?: boolean },
  now: number,
): DemoState {
  const inbox = { ...state.inbox };
  for (const id of input.ids) {
    const current = inbox[id] ?? { readAt: null, doneAt: null };
    inbox[id] = {
      ...current,
      ...(input.read === undefined ? {} : { readAt: input.read ? now : null }),
      ...(input.done === undefined ? {} : { doneAt: input.done ? now : null }),
    };
  }
  return bump(state, { inbox });
}

export function visitDemoThread(state: DemoState, threadId: string, now: number): DemoState {
  return updateThread(state, threadId, (thread) => ({ ...thread, lastVisitedAt: now }));
}

// Projections: what a server holding this state would send.

const utc = (epochMillis: number) => DateTime.makeUnsafe(epochMillis);
export const iso = (epochMillis: number) => DateTime.formatIso(utc(epochMillis));

const pendingRequest = (thread: DemoThread) =>
  thread.items.find(
    (item) =>
      (item.body.type === "question" && item.body.answer === null) ||
      (item.body.type === "approval" && item.body.decision === null),
  );

function runsOf(thread: DemoThread): ReadonlyArray<OrchestrationV2Run> {
  const userItems = thread.items.filter((item) => item.body.type === "user");
  const waiting = pendingRequest(thread) !== undefined;
  return userItems.map((item, index) => {
    const last = index === userItems.length - 1;
    const status = !last
      ? "completed"
      : thread.working
        ? "running"
        : waiting
          ? "waiting"
          : "completed";
    const next = userItems[index + 1];
    const completedAt =
      status === "completed" ? utc(last ? thread.updatedAt : (next?.at ?? thread.updatedAt)) : null;
    return {
      id: RunId.make(`${thread.id}:run:${index + 1}`),
      threadId: ThreadId.make(thread.id),
      ordinal: index + 1,
      providerInstanceId: DEMO_PROVIDER_INSTANCE_ID,
      modelSelection: DEMO_MODEL_SELECTION,
      providerThreadId: null,
      userMessageId: messageIdOf(item),
      rootNodeId: null,
      activeAttemptId: null,
      status,
      requestedAt: utc(item.at),
      startedAt: utc(item.at),
      completedAt,
      checkpointId: null,
      contextHandoffId: null,
    };
  });
}

function threadStatus(thread: DemoThread): OrchestrationV2ThreadShell["status"] {
  if (thread.working) return "running";
  if (pendingRequest(thread) !== undefined) return "waiting";
  return "completed";
}

function runIdAt(thread: DemoThread, index: number) {
  const ordinal = thread.items
    .slice(0, index + 1)
    .filter((item) => item.body.type === "user").length;
  return ordinal === 0 ? null : RunId.make(`${thread.id}:run:${ordinal}`);
}

function turnItem(thread: DemoThread, item: DemoItem, index: number): OrchestrationV2TurnItem {
  const base = {
    id: TurnItemId.make(item.id),
    threadId: ThreadId.make(thread.id),
    runId: runIdAt(thread, index),
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: index + 1,
    status: "completed" as const,
    title: null,
    startedAt: utc(item.at),
    completedAt: utc(item.at),
    updatedAt: utc(item.at),
  };
  const body = item.body;
  switch (body.type) {
    case "user":
      return {
        ...base,
        type: "user_message",
        createdBy: "user",
        creationSource: "mobile",
        messageId: messageIdOf(item),
        inputIntent: "turn_start",
        text: body.text,
        attachments: [],
      };
    case "assistant":
      return {
        ...base,
        type: "assistant_message",
        messageId: messageIdOf(item),
        text: body.text,
        streaming: false,
      };
    case "file":
      return {
        ...base,
        type: "file_change",
        fileName: body.path,
        additions: body.additions,
        deletions: body.deletions,
      };
    case "command":
      return {
        ...base,
        type: "command_execution",
        input: body.command,
        output: body.output,
        exitCode: 0,
      };
    case "question":
      return {
        ...base,
        status: body.answer === null ? "waiting" : "completed",
        completedAt: body.answer === null ? null : base.completedAt,
        type: "user_input_request",
        requestId: RuntimeRequestId.make(body.requestId),
        questions: [
          {
            id: "choice",
            header: body.step.header,
            question: body.step.question,
            options: body.step.options.map(({ label, description }) => ({ label, description })),
          },
        ],
      };
    case "approval":
      return {
        ...base,
        status: body.decision === null ? "waiting" : "completed",
        completedAt: body.decision === null ? null : base.completedAt,
        type: "approval_request",
        requestId: RuntimeRequestId.make(body.requestId),
        requestKind: "command",
        prompt: body.step.command,
        reason: body.step.reason,
      };
  }
}

function runtimeRequests(thread: DemoThread): ReadonlyArray<OrchestrationV2RuntimeRequest> {
  return thread.items.flatMap((item): ReadonlyArray<OrchestrationV2RuntimeRequest> => {
    const body = item.body;
    if (body.type !== "question" && body.type !== "approval") return [];
    const resolved = body.type === "question" ? body.answer !== null : body.decision !== null;
    return [
      {
        id: RuntimeRequestId.make(body.requestId),
        nodeId: DEMO_NODE_ID,
        providerTurnId: null,
        nativeRequestRef: null,
        kind: body.type === "question" ? "user_input" : "command",
        status: resolved ? "resolved" : "pending",
        responseCapability: { type: "live", providerSessionId: DEMO_SESSION_ID },
        createdAt: utc(item.at),
        resolvedAt: resolved ? utc(thread.updatedAt) : null,
        ...(body.type === "question" && body.answer !== null
          ? { answers: { choice: body.answer } }
          : {}),
        ...(body.type === "approval" && body.decision !== null ? { decision: body.decision } : {}),
      },
    ];
  });
}

function messages(thread: DemoThread): ReadonlyArray<OrchestrationV2ConversationMessage> {
  return thread.items.flatMap((item, index): ReadonlyArray<OrchestrationV2ConversationMessage> =>
    item.body.type === "user" || item.body.type === "assistant"
      ? [
          {
            id: messageIdOf(item),
            threadId: ThreadId.make(thread.id),
            runId: runIdAt(thread, index),
            nodeId: null,
            role: item.body.type,
            text: item.body.text,
            attachments: [],
            streaming: false,
            createdAt: utc(item.at),
            updatedAt: utc(item.at),
            createdBy: item.body.type === "user" ? "user" : "agent",
            creationSource: "mobile",
          },
        ]
      : [],
  );
}

/** A thread row's preview: one line of plain text, as a server sends it. */
export function plainPreview(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/^\s*(?:#+|[-*>]|\d+\.)\s+/gm, "")
    .replace(/\*\*|`/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 140);
}

function latestVisibleMessage(
  thread: DemoThread,
): OrchestrationV2ThreadShell["latestVisibleMessage"] {
  const item = thread.items.findLast(
    (candidate) => candidate.body.type === "user" || candidate.body.type === "assistant",
  );
  if (item === undefined || (item.body.type !== "user" && item.body.type !== "assistant")) {
    return null;
  }
  return {
    id: messageIdOf(item),
    role: item.body.type,
    text: plainPreview(item.body.text),
    updatedAt: utc(item.at),
  };
}

function threadShell(thread: DemoThread): OrchestrationV2ThreadShell {
  const runs = runsOf(thread);
  const latestRun = runs.at(-1);
  const status = threadStatus(thread);
  const pending = pendingRequest(thread);
  const latestUser = thread.items.findLast((item) => item.body.type === "user");
  return {
    id: ThreadId.make(thread.id),
    projectId: ProjectId.make(thread.projectId),
    title: thread.title,
    providerInstanceId: DEMO_PROVIDER_INSTANCE_ID,
    modelSelection: DEMO_MODEL_SELECTION,
    runtimeMode: "approval-required",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    lineage: {
      rootThreadId: ThreadId.make(thread.id),
      parentThreadId: null,
      relationshipToParent: null,
    },
    forkedFrom: null,
    activeProviderThreadId: null,
    createdBy: "user",
    creationSource: "mobile",
    latestRunId: latestRun?.id ?? null,
    activeRunId: status === "running" || status === "waiting" ? (latestRun?.id ?? null) : null,
    status,
    pendingRuntimeRequest:
      pending === undefined
        ? null
        : {
            id: RuntimeRequestId.make(
              pending.body.type === "question" || pending.body.type === "approval"
                ? pending.body.requestId
                : pending.id,
            ),
            kind: pending.body.type === "question" ? "user_input" : "command",
            createdAt: utc(pending.at),
            blocking: true,
          },
    latestVisibleMessage: latestVisibleMessage(thread),
    latestUserMessageAt: latestUser === undefined ? null : utc(latestUser.at),
    hasActionableProposedPlan: false,
    itemCount: thread.items.length,
    visibleItemCount: thread.items.length,
    createdAt: utc(thread.createdAt),
    updatedAt: utc(thread.updatedAt),
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    lastVisitedAt: thread.lastVisitedAt === null ? null : utc(thread.lastVisitedAt),
    deletedAt: null,
    botId: BotId.make(thread.botId),
  };
}

const projectFolder = (projectId: string) => projectId.replace(/^demo-/, "");

export const demoRepository = (projectId: string) => `demo/${projectFolder(projectId)}`;

export const demoPullRequestUrl = (projectId: string, number: number) =>
  `https://${DEMO_GIT_HOST}/${demoRepository(projectId)}/pull/${number}`;

function demoProjects(state: DemoState): ReadonlyArray<OrchestrationProjectShell> {
  return state.content.projects.map((project) => ({
    id: ProjectId.make(project.id),
    title: project.title,
    workspaceRoot: `${DEMO_WORKSPACE_ROOT}/${projectFolder(project.id)}`,
    repositoryIdentity: null,
    defaultModelSelection: DEMO_MODEL_SELECTION,
    scripts: [],
    createdAt: iso(state.startedAt - 30 * 24 * 60 * MINUTE),
    updatedAt: iso(state.startedAt),
  }));
}

export function demoShellSnapshot(state: DemoState): OrchestrationV2ShellSnapshot {
  return {
    schemaVersion: 1,
    snapshotSequence: state.sequence,
    projects: demoProjects(state),
    threads: state.threads.map(threadShell),
    archivedThreads: [],
  };
}

export function demoArchivedSnapshot(state: DemoState): OrchestrationV2ArchivedShellSnapshot {
  return { schemaVersion: 1, snapshotSequence: state.sequence, projects: [], threads: [] };
}

export function demoThreadProjection(
  state: DemoState,
  threadId: string,
): OrchestrationV2ThreadProjection | undefined {
  const thread = state.threads.find((candidate) => candidate.id === threadId);
  if (thread === undefined) return undefined;
  const shell = threadShell(thread);
  const turnItems = thread.items.map((item, index) => turnItem(thread, item, index));
  const visibleTurnItems: ReadonlyArray<OrchestrationV2ProjectedTurnItem> = turnItems.map(
    (item, position) => ({
      position,
      visibility: "local",
      sourceThreadId: shell.id,
      sourceItemId: item.id,
      item,
    }),
  );
  return {
    thread: {
      id: shell.id,
      projectId: shell.projectId,
      title: shell.title,
      providerInstanceId: shell.providerInstanceId,
      modelSelection: shell.modelSelection,
      runtimeMode: shell.runtimeMode,
      interactionMode: shell.interactionMode,
      branch: shell.branch,
      worktreePath: shell.worktreePath,
      activeProviderThreadId: null,
      lineage: shell.lineage,
      forkedFrom: null,
      createdBy: shell.createdBy,
      creationSource: shell.creationSource,
      createdAt: shell.createdAt,
      updatedAt: shell.updatedAt,
      archivedAt: null,
      settledOverride: null,
      settledAt: null,
      lastVisitedAt: shell.lastVisitedAt ?? null,
      deletedAt: null,
      botId: BotId.make(thread.botId),
    },
    runs: runsOf(thread),
    attempts: [],
    nodes: [],
    subagents: [],
    providerSessions: [],
    providerThreads: [],
    providerTurns: [],
    runtimeRequests: runtimeRequests(thread),
    messages: messages(thread),
    plans: [],
    turnItems,
    checkpointScopes: [],
    checkpoints: [],
    contextHandoffs: [],
    contextTransfers: [],
    visibleTurnItems,
    updatedAt: shell.updatedAt,
  };
}

function demoBot(state: DemoState, bot: DemoContent["bots"][number]): Bot {
  return {
    id: BotId.make(bot.id),
    name: bot.name,
    role: bot.role,
    picture: {
      kind: "yunoo",
      color: bot.color,
      accessory: bot.accessory,
    },
    projects: bot.projects.map((id) => ProjectId.make(id)),
    model: DEMO_MODEL_SELECTION,
    effort: null,
    permissions: "approval-required",
    skills: [],
    mergesAlone: false,
    mainThreadId: ThreadId.make(demoMainThreadId(bot.id)),
    createdAt: iso(state.startedAt - 14 * 24 * 60 * MINUTE),
    updatedAt: iso(state.startedAt - 14 * 24 * 60 * MINUTE),
  };
}

export function demoBotList(state: DemoState): BotList {
  return { bots: state.content.bots.map((bot) => demoBot(state, bot)), broken: [] };
}

export function demoBotDetails(state: DemoState, botId: string): BotDetails | undefined {
  const bot = state.content.bots.find((candidate) => candidate.id === botId);
  return bot === undefined
    ? undefined
    : {
        ...demoBot(state, bot),
        instructions: bot.instructions,
        folder: `${DEMO_WORKSPACE_ROOT}/.yunoo/bots/${bot.id}`,
      };
}

export function demoBotLayout(state: DemoState): BotLayout {
  const grouped = new Set(state.content.groups.flatMap((group) => group.botIds));
  return {
    ungrouped: state.content.bots
      .filter((bot) => !grouped.has(bot.id))
      .map((bot) => BotId.make(bot.id)),
    groups: state.content.groups.map((group) => ({
      id: BotGroupId.make(group.id),
      name: group.name,
      botIds: group.botIds.map((id) => BotId.make(id)),
    })),
  };
}

function inboxItems(state: DemoState): ReadonlyArray<InboxItem> {
  return state.threads.flatMap((thread): ReadonlyArray<InboxItem> => {
    const base = (kind: "question" | "approval" | "pr-ready", at: number) => {
      const id = inboxId(kind, thread.id);
      const status = state.inbox[id];
      return {
        id: InboxItemId.make(id),
        threadId: ThreadId.make(thread.id),
        botId: BotId.make(thread.botId),
        projectId: ProjectId.make(thread.projectId),
        title: thread.title,
        createdAt: iso(at),
        readAt: status?.readAt == null ? null : iso(status.readAt),
        doneAt: status?.doneAt == null ? null : iso(status.doneAt),
        ...(status?.outcome === undefined ? {} : { outcome: status.outcome }),
      };
    };
    const items: InboxItem[] = [];
    for (const item of thread.items) {
      const body = item.body;
      if (body.type === "question") {
        items.push({
          ...base("question", item.at),
          kind: "question",
          summary: body.step.question,
          requestId: RuntimeRequestId.make(body.requestId),
          responseCapability: "live",
          questions: [
            {
              id: "choice",
              header: body.step.header,
              question: body.step.question,
              options: body.step.options.map(({ label, description }) => ({ label, description })),
            },
          ],
          ask: { type: "answer", recommended: { choice: [0] } },
        });
      }
      if (body.type === "approval") {
        items.push({
          ...base("approval", item.at),
          kind: "approval",
          summary: body.step.reason,
          requestId: RuntimeRequestId.make(body.requestId),
          requestKind: "command",
          command: body.step.command,
          reason: body.step.reason,
          worktreePath: null,
          runtimeMode: "approval-required",
          options: [],
          projectRules: null,
          ask: { type: "approve" },
        });
      }
    }
    if (thread.pullRequest !== undefined) {
      const pr = thread.pullRequest;
      const repository = demoRepository(thread.projectId);
      const url = demoPullRequestUrl(thread.projectId, pr.number);
      items.push({
        ...base("pr-ready", pr.openedAt),
        kind: "pr-ready",
        summary: thread.title,
        pullRequest: {
          url,
          host: DEMO_GIT_HOST,
          repository,
          number: pr.number,
          title: thread.title,
          headBranch: pr.branch,
          baseBranch: "main",
          reviewDecision: null,
          additions: pr.additions,
          deletions: pr.deletions,
          changedFiles: pr.changedFiles,
        },
        ticket: {
          source: "pull-request",
          key: `${DEMO_GIT_HOST}/${repository}#${pr.number}`,
          label: `#${pr.number}`,
          title: thread.title,
          url,
        },
        ask: { type: "merge", number: pr.number },
      });
    }
    return items;
  });
}

export function demoInboxList(state: DemoState): InboxList {
  const items = [...inboxItems(state)].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return { items, badgeCount: inboxBadgeCount(items), othersCount: 0, hidden: [] };
}

/** The demo thread whose pull request has this number. */
export function demoThreadOfPullRequest(state: DemoState, number: number) {
  return state.threads.find((thread) => thread.pullRequest?.number === number);
}
