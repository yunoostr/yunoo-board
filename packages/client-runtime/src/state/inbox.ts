import {
  type BotId,
  type EnvironmentId,
  type InboxEvent,
  type InboxItem,
  type InboxOutcome,
  type InboxQuestionItem,
  type ThreadId,
  inboxBadgeCount,
  isInboxUpdate,
  WS_METHODS,
} from "@yunoo/contracts";
import * as Stream from "effect/Stream";
import { AsyncResult, Atom } from "effect/reactivity";
import { mFallback, msg } from "gt-i18n";
import type { M } from "gt-i18n";

import type { EnvironmentConnectionPhase } from "../connection/presentation.ts";
import type { EnvironmentRegistry } from "../connection/registry.ts";
import type { PendingUserInputDraftAnswer } from "./pendingUserInput.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

const newestFirst = (left: InboxItem, right: InboxItem) =>
  right.createdAt.localeCompare(left.createdAt) || left.id.localeCompare(right.id);

export interface InboxState {
  readonly items: ReadonlyArray<InboxItem>;
  /** Topics moving on without the owner: counted, never listed. */
  readonly othersCount: number;
  /** Requests still waiting that their ticket does not show: never listed nor counted. */
  readonly hidden: ReadonlyArray<InboxItem>;
}

/** Items stay newest first, whichever event arrives. */
export function applyInboxEvent(state: InboxState, event: InboxEvent): InboxState {
  switch (event.type) {
    case "snapshot":
      return {
        items: [...event.list.items].sort(newestFirst),
        othersCount: event.list.othersCount,
        hidden: event.list.hidden,
      };
    case "removed":
      return { ...state, items: state.items.filter((item) => item.id !== event.id) };
    case "upserted":
      return {
        ...state,
        items: [...state.items.filter((item) => item.id !== event.item.id), event.item].sort(
          newestFirst,
        ),
      };
    case "others":
      return { ...state, othersCount: event.othersCount };
  }
}

/** The decisions still waiting: what the page lists, and what `inboxBadgeCount` counts. */
export const pendingInboxItems = (items: ReadonlyArray<InboxItem>) =>
  items.filter((item) => item.doneAt === null && !isInboxUpdate(item));

/** What happened without waiting for a decision, newest first. */
export const inboxUpdates = (items: ReadonlyArray<InboxItem>) => items.filter(isInboxUpdate);

/** The decisions already taken, the latest first. */
export const doneInboxItems = (items: ReadonlyArray<InboxItem>) =>
  items
    .filter((item) => item.doneAt !== null && !isInboxUpdate(item))
    .sort((left, right) => (right.doneAt ?? "").localeCompare(left.doneAt ?? ""));

/** An item with the environment it lives on: item ids are only unique within one environment. */
export interface EnvironmentInboxItem {
  readonly environmentId: EnvironmentId;
  readonly item: InboxItem;
}

const newestEntryFirst = (left: EnvironmentInboxItem, right: EnvironmentInboxItem) =>
  right.item.createdAt.localeCompare(left.item.createdAt);
const latestDoneEntryFirst = (left: EnvironmentInboxItem, right: EnvironmentInboxItem) =>
  (right.item.doneAt ?? "").localeCompare(left.item.doneAt ?? "");

/**
 * The lists of every environment as one page: decisions waiting and updates newest first, decisions
 * taken the latest first, as inside one environment. Items that tie keep the order of the
 * environments, then their own.
 */
export function mergeEnvironmentInbox(
  lists: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly items: ReadonlyArray<InboxItem>;
  }>,
) {
  const tag = (pick: (items: ReadonlyArray<InboxItem>) => ReadonlyArray<InboxItem>) =>
    lists.flatMap(({ environmentId, items }) =>
      pick(items).map((item): EnvironmentInboxItem => ({ environmentId, item })),
    );
  return {
    /** Decisions waiting. */
    items: tag(pendingInboxItems).sort(newestEntryFirst),
    updates: tag(inboxUpdates).sort(newestEntryFirst),
    done: tag(doneInboxItems).sort(latestDoneEntryFirst),
    /** True when the items of the three lists come from more than one environment. */
    multipleEnvironments: lists.filter(({ items }) => items.length > 0).length > 1,
  };
}

/** The pair that tells an item from every other, across environments. */
export interface InboxItemRef {
  readonly environmentId: EnvironmentId;
  readonly id: InboxItem["id"];
}

export const inboxItemRef = (entry: EnvironmentInboxItem): InboxItemRef => ({
  environmentId: entry.environmentId,
  id: entry.item.id,
});

export const isInboxItemRef = (entry: EnvironmentInboxItem, ref: InboxItemRef | null) =>
  ref !== null && entry.environmentId === ref.environmentId && entry.item.id === ref.id;

const RECOMMENDED_MARK = /\s*\(recommended\)/i;

export const isRecommendedOption = (label: string) => RECOMMENDED_MARK.test(label);

/** The label without the "(Recommended)" mark the agent appends. */
export const optionTitle = (label: string) => label.replace(RECOMMENDED_MARK, "").trim();

/** The bot's name, or null when it is unknown. */
export type InboxBotName = (botId: BotId | null) => string | null;

/** The question an item asks and the label of its recommended answer, null when it has none. */
export function inboxAskText(item: InboxItem, botName: InboxBotName, resolve: M = mFallback) {
  const bot = (id: BotId | null) => botName(id) ?? resolve(msg`a bot`);
  const ask = item.ask;
  if (ask === undefined) return { question: item.summary || item.title, primaryLabel: null };
  switch (ask.type) {
    case "answer": {
      const questions = item.kind === "question" ? item.questions : [];
      const recommended = ask.recommended;
      const first = questions[0];
      const option =
        first !== undefined &&
        recommended !== undefined &&
        questions.every((q) => q.id in recommended)
          ? first.options[recommended[first.id]?.[0] ?? -1]
          : undefined;
      return {
        question: first?.question ?? (item.summary || item.title),
        primaryLabel: option === undefined ? null : optionTitle(option.label),
      };
    }
    case "approve":
      return {
        question: resolve(msg`Let ${{ bot: bot(item.botId) }} run this command?`),
        primaryLabel: resolve(msg`Allow`),
      };
    case "approve-plan":
      return {
        question: resolve(msg`Approve the plan for ${{ identifier: ask.identifier }}?`),
        primaryLabel: resolve(msg`Approve plan`),
      };
    case "retry-plan":
      return {
        question: resolve(msg`Plan ${{ identifier: ask.identifier }} again?`),
        primaryLabel: resolve(msg`Plan again`),
      };
    case "merge":
      return {
        question: resolve(msg`Merge PR #${{ number: ask.number }}?`),
        primaryLabel: resolve(msg`Merge`),
      };
    case "let-continue":
      return {
        question: resolve(
          msg`Can ${{ to: bot(ask.toBotId) }} read the message sent by ${{ from: bot(ask.fromBotId) }}?`,
        ),
        primaryLabel: resolve(msg`Yes, let it continue`),
      };
  }
}

/** The label of a decision's outcome. */
function inboxOutcomeLabel(outcome: InboxOutcome, resolve: M = mFallback) {
  switch (outcome) {
    case "merged":
      return resolve(msg`Merged`);
    case "answered":
      return resolve(msg`Answered`);
    case "approved":
      return resolve(msg`Approved`);
    case "denied":
      return resolve(msg`Denied`);
    case "continued":
      return resolve(msg`Continued`);
    case "stopped":
      return resolve(msg`Stopped`);
    case "changes-requested":
      return resolve(msg`Changes requested`);
  }
}

/** The sentence of a decision already taken, or null for an open item. */
export function inboxDecisionText(
  item: InboxItem,
  botName: InboxBotName,
  resolve: M = mFallback,
): string | null {
  const outcome = item.outcome;
  if (outcome === undefined) return null;
  const ask = item.ask;
  if (ask === undefined) return inboxOutcomeLabel(outcome, resolve);
  const bot = (id: BotId | null) => botName(id) ?? resolve(msg`a bot`);
  const pair =
    ask.type === "let-continue" ? { from: bot(ask.fromBotId), to: bot(ask.toBotId) } : null;
  const label = () => inboxOutcomeLabel(outcome, resolve);
  switch (outcome) {
    case "merged": {
      const number =
        ask.type === "merge"
          ? ask.number
          : item.kind === "pr-ready"
            ? item.pullRequest.number
            : null;
      return number === null ? label() : resolve(msg`You merged PR #${{ number }}`);
    }
    case "answered":
      return pair === null
        ? resolve(msg`You answered ${{ bot: bot(item.botId) }}`)
        : resolve(msg`You answered ${{ from: pair.from }} and ${{ to: pair.to }}`);
    case "approved":
      return ask.type === "approve-plan"
        ? resolve(msg`You approved the plan for ${{ identifier: ask.identifier }}`)
        : resolve(msg`You let ${{ bot: bot(item.botId) }} run the command`);
    case "denied":
      return resolve(msg`You refused the command`);
    case "continued":
      return pair === null
        ? label()
        : resolve(msg`You let ${{ to: pair.to }} read the message sent by ${{ from: pair.from }}`);
    case "stopped":
      return pair === null
        ? label()
        : resolve(msg`You stopped ${{ from: pair.from }} and ${{ to: pair.to }}`);
    case "changes-requested":
      return ask.type === "approve-plan" || ask.type === "retry-plan"
        ? resolve(msg`You asked for changes to the plan for ${{ identifier: ask.identifier }}`)
        : label();
  }
}

/** The hint of the Reply field: who the owner answers. */
export function inboxReplyPlaceholder(
  item: InboxItem,
  botName: InboxBotName,
  resolve: M = mFallback,
) {
  const bot = (id: BotId | null) => botName(id) ?? resolve(msg`a bot`);
  return item.ask?.type === "let-continue"
    ? resolve(
        msg`Your reply to ${{ from: bot(item.ask.fromBotId) }} and ${{ to: bot(item.ask.toBotId) }}`,
      )
    : resolve(msg`Your reply to ${{ bot: bot(item.botId) }}`);
}

/** The context sentence of a ready pull request: why the owner is asked, or why its bot could not merge alone. */
export function inboxReadyContext(
  number: number,
  mergeFailure: string | undefined,
  resolve: M = mFallback,
) {
  return mergeFailure === undefined
    ? resolve(msg`Review is approved on the last commit of PR #${{ number }} and checks pass.`)
    : resolve(msg`The bot could not merge PR #${{ number }} alone: ${{ reason: mergeFailure }}`);
}

/** The option each question recommends, as picks; a question without a recommendation is left out. */
export function recommendedUserInputDrafts(
  questions: InboxQuestionItem["questions"],
  recommended: Readonly<Record<string, ReadonlyArray<number>>> | undefined,
): Record<string, PendingUserInputDraftAnswer> {
  const drafts: Record<string, PendingUserInputDraftAnswer> = {};
  for (const question of questions) {
    const picked = (recommended?.[question.id] ?? []).flatMap((index) => {
      const option = question.options[index];
      return option === undefined ? [] : [option.value ?? option.label];
    });
    if (picked.length > 0) drafts[question.id] = { selectedOptionValues: picked };
  }
  return drafts;
}

/** What the owner typed for an item: kept while the send is in flight, restored if it fails. */
export interface InboxDraft {
  /** Answers to a bot's questions, by question id. */
  readonly edits?: Record<string, PendingUserInputDraftAnswer>;
  /** A free answer or a note. */
  readonly text?: string;
}

/** A decision sent and not yet published by the server: the item reads as done meanwhile. */
export interface SentInboxDecision extends InboxItemRef {
  readonly draft?: InboxDraft | undefined;
  readonly outcome: NonNullable<InboxItem["outcome"]>;
  readonly doneAt: string;
}

/** Items just answered, as done; the server's own decision (same id, already done) wins. */
export const withSentDecisions = (
  environmentId: EnvironmentId,
  items: ReadonlyArray<InboxItem>,
  sent: ReadonlyArray<SentInboxDecision>,
): ReadonlyArray<InboxItem> =>
  sent.length === 0
    ? items
    : items.map((item) => {
        const decision = sent.find((d) => d.environmentId === environmentId && d.id === item.id);
        return decision === undefined || item.doneAt !== null
          ? item
          : { ...item, doneAt: decision.doneAt, outcome: decision.outcome };
      });

/**
 * The sent decisions the server has not published yet: the others are dropped, because their
 * item is done in the server's list or gone from it. An environment with no list stays.
 */
export const unpublishedDecisions = (
  lists: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly items: ReadonlyArray<InboxItem>;
  }>,
  sent: ReadonlyArray<SentInboxDecision>,
): ReadonlyArray<SentInboxDecision> =>
  sent.filter((decision) => {
    const list = lists.find((entry) => entry.environmentId === decision.environmentId);
    return (
      list === undefined ||
      list.items.some((item) => item.id === decision.id && item.doneAt === null)
    );
  });

/**
 * Whether a machine is away. `connecting` and `available` are a machine still being reached;
 * `reconnecting` follows a first failure, so a machine that never answered since the app opened
 * is away too.
 */
const isInboxEnvironmentAway = (phase: EnvironmentConnectionPhase) =>
  phase === "offline" || phase === "error" || phase === "unsupported" || phase === "reconnecting";

export interface MergedInbox extends ReturnType<typeof mergeEnvironmentInbox> {
  /** Topics moving on without the owner, summed over the environments. */
  readonly othersCount: number;
  /** The decisions waiting, as the badge counts them: summed over the environments. */
  readonly badgeCount: number;
  /**
   * Environments whose subscription failed or whose machine is not connected: their items are the
   * last list they sent, possibly stale. They still count in the badge, since those decisions
   * still wait on the owner.
   */
  readonly offlineEnvironmentIds: ReadonlyArray<EnvironmentId>;
  /** The offline environments that sent no list since the app opened: there is nothing of theirs to show. */
  readonly unansweredEnvironmentIds: ReadonlyArray<EnvironmentId>;
  /**
   * False while an environment has neither sent its list nor been found away, so the page waits
   * instead of reading as empty.
   */
  readonly loaded: boolean;
}

/**
 * The inbox of every environment as one page. An environment that dropped keeps the last list it
 * sent; one that never answered has none.
 */
export function createMergedInboxAtom<E>(input: {
  readonly environmentIdsAtom: Atom.Atom<ReadonlyArray<EnvironmentId>>;
  readonly listAtom: (
    environmentId: EnvironmentId,
  ) => Atom.Atom<AsyncResult.AsyncResult<InboxState, E>>;
  /**
   * Where the connection to the machine stands. A dropped subscription keeps its last list
   * instead of failing, so the connection tells what the list's result cannot.
   */
  readonly connectionPhaseAtom?: (
    environmentId: EnvironmentId,
  ) => Atom.Atom<EnvironmentConnectionPhase | null>;
}): Atom.Atom<MergedInbox> {
  return Atom.make((get): MergedInbox => {
    const lists: Array<{ readonly environmentId: EnvironmentId; readonly state: InboxState }> = [];
    const offlineEnvironmentIds: Array<EnvironmentId> = [];
    const unansweredEnvironmentIds: Array<EnvironmentId> = [];
    let loaded = true;
    for (const environmentId of get(input.environmentIdsAtom)) {
      const result = get(input.listAtom(environmentId));
      const state = AsyncResult.getOrElse(result, () => null);
      const phase = input.connectionPhaseAtom && get(input.connectionPhaseAtom(environmentId));
      const failed = AsyncResult.isFailure(result);
      const away = phase != null && isInboxEnvironmentAway(phase);
      if (failed || away) offlineEnvironmentIds.push(environmentId);
      if (state === null && (failed || away)) unansweredEnvironmentIds.push(environmentId);
      if (state === null && !failed && !away) loaded = false;
      if (state !== null) lists.push({ environmentId, state });
    }
    return {
      ...mergeEnvironmentInbox(
        lists.map(({ environmentId, state }) => ({ environmentId, items: state.items })),
      ),
      othersCount: lists.reduce((sum, { state }) => sum + state.othersCount, 0),
      badgeCount: lists.reduce((sum, { state }) => sum + inboxBadgeCount(state.items), 0),
      offlineEnvironmentIds,
      unansweredEnvironmentIds,
      loaded,
    };
  }).pipe(Atom.withLabel("merged-inbox"));
}

/** An item of any list, by its environment and id. */
export const findInboxItem = (
  inbox: Pick<MergedInbox, "items" | "updates" | "done">,
  environmentId: EnvironmentId,
  itemId: InboxItem["id"],
): EnvironmentInboxItem | null =>
  [...inbox.items, ...inbox.updates, ...inbox.done].find((entry) =>
    isInboxItemRef(entry, { environmentId, id: itemId }),
  ) ?? null;

/** The decision of a thread still waiting on the owner. */
export const findInboxItemForThread = (
  inbox: Pick<MergedInbox, "items">,
  environmentId: EnvironmentId,
  threadId: ThreadId,
): EnvironmentInboxItem | null =>
  inbox.items.find(
    (entry) => entry.environmentId === environmentId && entry.item.threadId === threadId,
  ) ?? null;

export function createInboxEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  return {
    /** Every item of the environment and the others count, kept current by `inbox.subscribe`. */
    list: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:inbox:list",
      tag: WS_METHODS.inboxSubscribe,
      transform: (events) =>
        events.pipe(
          Stream.scan(
            (): InboxState => ({ items: [], othersCount: 0, hidden: [] }),
            applyInboxEvent,
          ),
          // The server sends the whole list first; the empty seed is not a state of its own.
          Stream.drop(1),
        ),
    }),
    markRead: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:inbox:mark-read",
      tag: WS_METHODS.inboxMarkRead,
    }),
    markDone: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:inbox:mark-done",
      tag: WS_METHODS.inboxMarkDone,
    }),
    /** Continue, stop, or answer an exchange two bots paused at their message limit. */
    decideBetweenBots: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:inbox:decide-between-bots",
      tag: WS_METHODS.botsDecideExchange,
    }),
    /** Approve the plan a bot posted on its issue, or ask for changes. */
    decideIssuePlan: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:inbox:decide-issue-plan",
      tag: WS_METHODS.yunooIssuesDecidePlan,
    }),
  };
}
