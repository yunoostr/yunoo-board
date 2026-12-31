import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SchemaGetter from "effect/SchemaGetter";

import {
  ForwardCompatibleUnionArray,
  IsoDateTime,
  NonNegativeInt,
  PositiveInt,
  ProjectId,
  RuntimeRequestId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { AppCallApproval } from "./apps.ts";
import { BotId, BotMessage, BotMessageId, SpaceId } from "./bots.ts";
import { OrchestrationV2UserInputQuestion } from "./orchestrationV2.ts";
import {
  ProviderApprovalOption,
  ProviderApprovalProjectRules,
  ProviderRequestKind,
  ProviderUserInputAnswers,
  RuntimeMode,
} from "./providerPolicy.ts";
import { YunooIssueId } from "./issues.ts";
import { PullRequestReviewDecision } from "./pullRequest.ts";

/** Derived from what the item points at, so the same decision keeps its id across restarts. */
export const InboxItemId = TrimmedNonEmptyString.check(Schema.isMaxLength(1024)).pipe(
  Schema.brand("InboxItemId"),
);
export type InboxItemId = typeof InboxItemId.Type;

export const InboxOutcome = Schema.Literals([
  "merged",
  "answered",
  "approved",
  "denied",
  "continued",
  "stopped",
  "changes-requested",
]);
export type InboxOutcome = typeof InboxOutcome.Type;

/** The ticket an item belongs to: every request about the same ticket is one item. */
export const InboxTicket = Schema.Struct({
  source: Schema.Literals(["issue", "pull-request", "thread"]),
  /**
   * Stable grouping key: `threadIssueKeyOf` for an issue, `host/repository#number` in lower case
   * for a pull request, the thread id for a thread.
   */
  key: TrimmedNonEmptyString,
  /** As `YB-12` for an issue or `#362` for a pull request; null for a thread. */
  label: Schema.NullOr(TrimmedNonEmptyString),
  title: Schema.String,
  /** Null for a thread. */
  url: Schema.NullOr(TrimmedNonEmptyString),
});
export type InboxTicket = typeof InboxTicket.Type;

/**
 * What the item asks of the owner. Only a type and its parameters: the client words the question
 * in the owner's language. An agent's own question stays in `questions`.
 */
export const InboxAsk = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("answer"),
    /**
     * For each question id, the indexes of its recommended options in that question's `options`
     * (as listed, recommended first). One index for a single choice, several for a multiple
     * choice. A question without a recommendation is left out; absent means none.
     */
    recommended: Schema.optionalKey(
      Schema.Record(TrimmedNonEmptyString, Schema.Array(NonNegativeInt)),
    ),
  }),
  Schema.Struct({ type: Schema.Literal("approve") }),
  Schema.Struct({ type: Schema.Literal("approve-plan"), identifier: Schema.String }),
  /** The planning run failed. */
  Schema.Struct({ type: Schema.Literal("retry-plan"), identifier: Schema.String }),
  Schema.Struct({ type: Schema.Literal("merge"), number: PositiveInt }),
  /** A held message between bots: `fromBotId` wrote it, `toBotId` would receive it. */
  Schema.Struct({ type: Schema.Literal("let-continue"), fromBotId: BotId, toBotId: BotId }),
]);
export type InboxAsk = typeof InboxAsk.Type;

const InboxItemBase = {
  id: InboxItemId,
  threadId: ThreadId,
  /**
   * Null for a thread no bot runs: its questions and approvals are listed too. Only `pr-ready`
   * needs a bot thread. A delegated thread's questions are left out, since its parent agent gets
   * them first; its approvals stay, as nobody else can give them.
   */
  botId: Schema.NullOr(BotId),
  /** With no `botId`: the bot of this server the thread was opened from, as its `originBot`. */
  originBotId: Schema.optionalKey(BotId),
  /** With no `botId`: the space its thread is in. */
  spaceId: Schema.optionalKey(SpaceId),
  projectId: ProjectId,
  /** The thread's title: the task the decision belongs to. */
  title: Schema.String,
  /** One sentence taken from the item itself; empty when it has none. */
  summary: Schema.String,
  createdAt: IsoDateTime,
  readAt: Schema.NullOr(IsoDateTime),
  doneAt: Schema.NullOr(IsoDateTime),
  /** What was decided; set with `doneAt` once the decision is taken, in the inbox or in the thread. */
  outcome: Schema.optional(InboxOutcome),
  /** Optional: decisions stored before tickets existed still decode. */
  ticket: Schema.optionalKey(InboxTicket),
  /** Lenient: an ask type this client does not know drops the ask, not the item or the list. */
  ask: Schema.optionalKey(InboxAsk).pipe(Schema.catchDecoding(() => Effect.succeedNone)),
};

/** How much of each answer an inbox item keeps: the thread that asked has the whole text. */
export const INBOX_ANSWER_LIMIT = 2_000;

export const InboxQuestionItem = Schema.Struct({
  ...InboxItemBase,
  kind: Schema.Literal("question"),
  requestId: RuntimeRequestId,
  /** `not_resumable` when the provider can no longer take the answer, as in the thread. */
  responseCapability: Schema.Literals(["live", "not_resumable"]).pipe(
    Schema.withDecodingDefault(Effect.succeed("live" as const)),
  ),
  /** Each question's recommended options come first. */
  questions: Schema.Array(OrchestrationV2UserInputQuestion),
  /**
   * What was answered, by question id; set with `doneAt`. A text past `INBOX_ANSWER_LIMIT` is cut.
   * Absent from older servers.
   */
  answers: Schema.optionalKey(ProviderUserInputAnswers),
  /** Set when an agent answered, not a person. */
  answeredByAgent: Schema.optionalKey(Schema.Literal(true)),
  /** Set when the question was closed without an answer; its `outcome` is `answered` all the same. */
  dismissed: Schema.optionalKey(Schema.Literal(true)),
});
export type InboxQuestionItem = typeof InboxQuestionItem.Type;

export const InboxApprovalItem = Schema.Struct({
  ...InboxItemBase,
  kind: Schema.Literal("approval"),
  requestId: RuntimeRequestId,
  requestKind: ProviderRequestKind,
  /** The exact command or request text the agent asks to run. */
  command: Schema.NullOr(Schema.String),
  reason: Schema.NullOr(Schema.String),
  worktreePath: Schema.NullOr(Schema.String),
  runtimeMode: RuntimeMode,
  options: Schema.Array(ProviderApprovalOption),
  /**
   * Set until the request's text has reached the server, which an agent that says nothing never
   * sets: until then the request can be refused but not allowed.
   */
  detailPending: Schema.optionalKey(Schema.Literal(true)),
  /** Set when a bot asks to use an app; `command` is the same in one text. */
  appCall: Schema.optionalKey(AppCallApproval),
  /** Set when the thread can always allow this request in its project; see `ProviderApprovalProjectRules`. */
  projectRules: Schema.NullOr(ProviderApprovalProjectRules).pipe(
    Schema.withDecodingDefault(Effect.succeed(null)),
  ),
});
export type InboxApprovalItem = typeof InboxApprovalItem.Type;

export const InboxPullRequestReadyItem = Schema.Struct({
  ...InboxItemBase,
  kind: Schema.Literal("pr-ready"),
  pullRequest: Schema.Struct({
    url: TrimmedNonEmptyString,
    host: TrimmedNonEmptyString,
    repository: TrimmedNonEmptyString,
    number: PositiveInt,
    title: TrimmedNonEmptyString,
    headBranch: TrimmedNonEmptyString,
    baseBranch: TrimmedNonEmptyString,
    reviewDecision: Schema.NullOr(PullRequestReviewDecision),
    additions: Schema.NullOr(NonNegativeInt),
    deletions: Schema.NullOr(NonNegativeInt),
    changedFiles: Schema.NullOr(NonNegativeInt),
    /** The commit the ready rule was checked on; merging from the inbox sends it as `expectedHeadSha`. */
    headSha: Schema.optionalKey(TrimmedNonEmptyString),
    /** Why its bot could not merge it alone at `headSha`, in the host's words; it waits for the owner. */
    mergeFailure: Schema.optionalKey(TrimmedNonEmptyString),
  }),
});
export type InboxPullRequestReadyItem = typeof InboxPullRequestReadyItem.Type;

/**
 * Two bots reached the message limit of an older server: the thread is the one whose next message
 * waits. This server never lists one, except those already decided.
 */
export const InboxBetweenBotsItem = Schema.Struct({
  ...InboxItemBase,
  kind: Schema.Literal("between-bots"),
  exchangeId: BotMessageId,
  /** The whole exchange, oldest first, held messages last; long bodies are clipped. */
  messages: Schema.Array(BotMessage),
  /** Messages the chain of tasks opened by mail sent, when that chain is what holds this one. */
  chainMessageCount: Schema.optionalKey(NonNegativeInt),
});
export type InboxBetweenBotsItem = typeof InboxBetweenBotsItem.Type;

/** A bot assigned to an issue posted its plan there, and waits for the owner's go-ahead. */
export const InboxIssuePlanItem = Schema.Struct({
  ...InboxItemBase,
  kind: Schema.Literal("issue-plan"),
  issueId: YunooIssueId,
  /** As `YUN-12`. */
  identifier: Schema.String,
  /** The plan comment, clipped. */
  plan: Schema.String,
  /** The planning run ended without a plan: there is nothing to approve, only to ask again. */
  failed: Schema.optionalKey(Schema.Boolean),
});
export type InboxIssuePlanItem = typeof InboxIssuePlanItem.Type;

/** An update, not a decision: a bot finished its task. `summary` is its first line. */
export const InboxTaskDoneItem = Schema.Struct({
  ...InboxItemBase,
  kind: Schema.Literal("task-done"),
  /** The bot's last message of the run, clipped. */
  result: Schema.String,
});
export type InboxTaskDoneItem = typeof InboxTaskDoneItem.Type;

/** An update, not a decision: a page opened in the thread's preview finished loading. */
export const InboxPreviewReadyItem = Schema.Struct({
  ...InboxItemBase,
  kind: Schema.Literal("preview-ready"),
  url: TrimmedNonEmptyString,
});
export type InboxPreviewReadyItem = typeof InboxPreviewReadyItem.Type;

export const InboxItem = Schema.Union([
  InboxQuestionItem,
  InboxApprovalItem,
  InboxPullRequestReadyItem,
  InboxBetweenBotsItem,
  InboxIssuePlanItem,
  InboxTaskDoneItem,
  InboxPreviewReadyItem,
]);
export type InboxItem = typeof InboxItem.Type;

/** Updates tell the owner what happened; they never wait for a decision. */
export const isInboxUpdate = (item: Pick<InboxItem, "kind">) =>
  item.kind === "task-done" || item.kind === "preview-ready";

/** A kind this client does not know is left out, not the list. */
const InboxItems = ForwardCompatibleUnionArray(InboxItem.members, "kind");

export const InboxList = Schema.Struct({
  items: InboxItems,
  badgeCount: NonNegativeInt,
  /** Topics moving on without the owner: counted, never listed. */
  othersCount: NonNegativeInt.pipe(Schema.withDecodingDefault(Effect.succeed(0))),
  /**
   * Requests still waiting that their ticket does not show, a more urgent one standing for it:
   * never listed nor counted, but not decided either. Lenient: empty from a server that does not
   * send them, or when one does not decode, so the list itself still does.
   */
  hidden: InboxItems.pipe(
    Schema.catchDecoding(() => Effect.succeedSome([])),
    Schema.withDecodingDefault(Effect.succeed([])),
  ),
});
export type InboxList = typeof InboxList.Type;

/** Every decision not marked done, read or not. Updates never count. */
export const inboxBadgeCount = (items: ReadonlyArray<Pick<InboxItem, "doneAt" | "kind">>) =>
  items.filter((item) => item.doneAt === null && !isInboxUpdate(item)).length;

const InboxItemIds = Schema.Array(InboxItemId).check(
  Schema.isMinLength(1),
  Schema.isMaxLength(500),
);

export const InboxMarkReadInput = Schema.Struct({ ids: InboxItemIds, read: Schema.Boolean });
export type InboxMarkReadInput = typeof InboxMarkReadInput.Type;

export const InboxMarkDoneInput = Schema.Struct({ ids: InboxItemIds, done: Schema.Boolean });
export type InboxMarkDoneInput = typeof InboxMarkDoneInput.Type;

const InboxRemoved = Schema.Struct({ type: Schema.Literal("removed"), id: InboxItemId });
const knownKinds: ReadonlyArray<string> = InboxItem.members.map(
  (member) => member.fields.kind.literal,
);

/**
 * An item of a kind this client does not know: it was never shown here, so taking it away
 * keeps the list as it is. Never sent.
 */
const InboxUpsertedUnknown = Schema.Struct({
  type: Schema.Literal("upserted"),
  item: Schema.Struct({
    id: InboxItemId,
    kind: Schema.String.check(
      Schema.makeFilter((kind) => !knownKinds.includes(kind), { expected: "an unknown kind" }),
    ),
  }),
}).pipe(
  Schema.decodeTo(InboxRemoved, {
    decode: SchemaGetter.transform((event) => ({ type: "removed" as const, id: event.item.id })),
    encode: SchemaGetter.forbidden(() => "An item of an unknown kind is never sent."),
  }),
);

/** The first event is the whole list; later ones are single changes, or the whole list again. */
export const InboxEvent = Schema.Union([
  Schema.Struct({ type: Schema.Literal("snapshot"), list: InboxList }),
  Schema.Struct({ type: Schema.Literal("upserted"), item: InboxItem }),
  // Before the unknown item, so encoding a removal never reaches it.
  InboxRemoved,
  InboxUpsertedUnknown,
  /** The count of topics moving on without the owner changed; no item did. */
  Schema.Struct({ type: Schema.Literal("others"), othersCount: NonNegativeInt }),
]);
export type InboxEvent = typeof InboxEvent.Type;

export class InboxStorageError extends Schema.TaggedError<InboxStorageError>()(
  "InboxStorageError",
  { operation: Schema.Literals(["read", "write"]), cause: Schema.Defect() },
) {
  override get message(): string {
    return `Could not ${this.operation} the inbox state.`;
  }
}
