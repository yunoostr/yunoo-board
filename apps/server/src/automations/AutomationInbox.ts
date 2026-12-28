// @effect-diagnostics-next-line nodeBuiltinImport:off -- A cause needs a deterministic digest, not random bytes.
import * as NodeCrypto from "node:crypto";
import {
  AUTOMATION_TRIGGER_ID,
  AutomationId,
  type AutomationInboxItem,
  AutomationInboxAbout,
  AutomationInboxAhead,
  AutomationInboxBot,
  AutomationInboxIssue,
  AutomationPausedWorkflow,
  AutomationMayStillWork,
  AutomationMergePin,
  AutomationQuestionPart,
  type AutomationInboxList,
  AutomationStepValues,
  AutomationStorageError,
  AutomationTryItem,
  WorkflowStepFailure,
} from "@yunoo/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import type * as Statement from "effect/sql/Statement";
import * as Stream from "effect/Stream";

import * as KnownSecrets from "../secrets/KnownSecrets.ts";
import { deadlinePast, type Outage, stored } from "../workflows/storageWait.ts";
import { WorkflowCreations } from "../workflows/WorkflowForge.ts";
import { AUTOMATION_PREFIX, awaitedOf, triggerIn } from "./Automations.ts";
import { askedOf, maskedParts } from "./askedQuestion.ts";
import { awayMark, MAY_STILL_WORK } from "../workflows/WorkflowStore.ts";
import type { DoubtAnswer } from "../workflows/workflow.ts";
import type { Workflows } from "../workflows/Workflows.ts";

/** What a step writes in the owner's inbox; the item's id is its run and step. */
export type InboxEntry =
  | {
      readonly kind: "message";
      readonly text: string;
      readonly about?: AutomationInboxAbout;
      /** Set while the run waits for this machine, which is off. */
      readonly waitsFor?: { readonly machine: string };
    }
  | ({ readonly kind: "failure" } & FailureBody)
  | {
      readonly kind: "runFailed";
      readonly stepTitle: string;
      readonly tries: number;
      readonly failure: WorkflowStepFailure;
      readonly about?: AutomationTryItem;
      /** What the runs told in one item share, with their step. Absent for one told by itself. */
      readonly cause?: string;
      /** How many runs were told in it, once it is put away. Counted while it is open. */
      readonly passes?: number;
    }
  | {
      readonly kind: "approval";
      readonly question: string;
      /** `question` in the parts it is made of. */
      readonly parts?: ReadonlyArray<AutomationQuestionPart>;
      readonly approveLabel: string;
      readonly refuseLabel: string;
      readonly deadline: string | null;
      readonly onTimeout?: "approve" | "refuse";
      readonly merges?: ReadonlyArray<AutomationMergePin>;
      readonly about?: AutomationInboxAbout;
      readonly bot?: AutomationInboxBot;
      readonly issues?: ReadonlyArray<AutomationInboxIssue>;
      readonly mayChangeMore?: true;
      readonly botsAfter?: ReadonlyArray<AutomationInboxBot>;
      readonly workflowsAfter?: ReadonlyArray<string>;
      readonly ifApproved?: AutomationInboxAhead;
      readonly ifRefused?: AutomationInboxAhead;
    };

/** What an automation changes on an issue: a field and the value it sets. */
export type IssueField = "state" | "label" | "assignee";

export type ApprovalOutcome = "approved" | "refused" | "expired" | "cancelled";

/** Automations that cannot see what they watch, through one account. */
export interface FailureBody {
  readonly service: string;
  readonly trouble: string;
  readonly items: string;
  readonly projects: ReadonlyArray<string>;
  readonly automations: ReadonlyArray<string>;
  readonly gone?: string;
}

/** How far a source was read, in its service's time. */
export interface WatchMarker {
  /** The date of the last items read; empty while it had none. */
  readonly at: string;
  /** The addresses read at that date, so another of the same date still counts as new. */
  readonly ids: ReadonlyArray<string>;
}

/** Where an automation stands in one source of what it watches: a team, or a repository. */
export interface SourceMark {
  readonly marker: WatchMarker;
  /** Looked at past the marker, address and date, while its later pages could not be read. */
  readonly looked: ReadonlyArray<string>;
  /** False until it first answers: the marker is then a moment of this computer's clock. */
  readonly placed: boolean;
  /** For changed issues: whether all that already matched is known, and as of when. */
  readonly complete: boolean;
  readonly knownAt: string;
  /** When the owner was told it does not answer; null while it does. */
  readonly downSince: string | null;
  /** How many reads in a row found the project without it. */
  readonly absentReads: number;
}

/** What an automation watches, each source with its own mark. */
export interface Watch {
  /** When this computer began to watch; null for one from before each source had its mark. */
  readonly since: string | null;
  /**
   * False until its sources are known. Each then starts from `since`, or, for a watch from before,
   * from `start`, the one mark all of them shared.
   */
  readonly settled: boolean;
  readonly start: Pick<SourceMark, "marker" | "complete" | "knownAt">;
  readonly sources: ReadonlyMap<string, SourceMark>;
}

/** What a step is about to write, and the last item the tracker had before it. */
export interface Intent {
  readonly kind: "issueComment" | "pullRequestComment" | "issueCreate" | "change";
  /** The issue or pull request it comments on or changes, or the project it files the issue in. */
  readonly target: string;
  /** The comment, or the new issue's title; empty for a change, which reading again shows. */
  readonly body: string;
  readonly after: string | null;
  /** The tracker's date of `after`, to know what came after it once it is gone. */
  readonly afterAt: string | null;
}

/** What is known of the write a step sent. */
export interface Sending {
  /** When it last sent a write that nothing said was refused. */
  readonly at: string | null;
  /** The account that writes, as the service names it; null when it does not say. */
  readonly writer: string | null;
  /**
   * `asked` while the owner is to look whether it went through. Then their last answer: `allowed`
   * once they resumed the run, and the step may write again, or `done` once they said it is there.
   */
  readonly look: "asked" | DoubtAnswer["said"] | null;
}

/** Kept in a row of its own beside the intent's, under a name no step has. */
const sendingStep = (step: string) => `${step}/sending`;
const SENDING = "sending";
const SendingNote = Schema.fromJsonString(
  Schema.Struct({
    writer: Schema.NullOr(Schema.String),
    look: Schema.NullOr(Schema.Literals(["asked", "allowed", "done"])),
  }),
);
const encodeSending = Schema.encodeSync(SendingNote);

/** What a person corrected of a step in one run: all of it so far, and how many times. */
export interface StepFix {
  readonly count: number;
  readonly values: AutomationStepValues;
}

/** Beside the intent's too: what a failed step was to write, and what a person made of it. */
const valuesStep = (step: string) => `${step}/values`;
const fixStep = (step: string) => `${step}/fix`;
const VALUES = "values";
export const FIX = "fix";
const ValuesNote = Schema.fromJsonString(AutomationStepValues);
const encodeValues = Schema.encodeSync(ValuesNote);
const decodeValues = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ body: ValuesNote })));
export const FixNote = Schema.fromJsonString(
  Schema.Struct({ count: Schema.Number, values: AutomationStepValues }),
);
const encodeFix = Schema.encodeSync(FixNote);
const decodeFixes = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ step: Schema.String, body: FixNote })),
);
/** The step a fix is of, by the name its row has. */
export const fixedStepOf = (name: string) => name.slice(0, -fixStep("").length);

const Ids = Schema.fromJsonString(Schema.Array(Schema.String));
const encodeIds = Schema.encodeSync(Ids);
const decodeWatches = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      at: Schema.String,
      ids: Ids,
      since: Schema.NullOr(Schema.String),
      settled: Schema.Number,
      complete: Schema.NullOr(Schema.Number),
      knownAt: Schema.NullOr(Schema.String),
    }),
  ),
);
const decodeSources = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      source: Schema.String,
      at: Schema.String,
      ids: Ids,
      looked: Ids,
      placed: Schema.Number,
      complete: Schema.Number,
      knownAt: Schema.String,
      downSince: Schema.NullOr(Schema.String),
      absentReads: Schema.Number,
    }),
  ),
);
const decodeAttempts = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      kind: Schema.Literals(["issueComment", "pullRequestComment", "issueCreate", "change"]),
      target: Schema.String,
      body: Schema.String,
      after: Schema.NullOr(Schema.String),
      afterAt: Schema.NullOr(Schema.String),
      tries: Schema.Number,
      claimed: Schema.NullOr(Schema.String),
      sentAt: Schema.NullOr(Schema.String),
      sending: Schema.NullOr(SendingNote),
    }),
  ),
);

/** Messages put away that are kept. */
const MESSAGES_KEPT = 200;

/**
 * How far from a cut step's last try an issue of its title can be its own: the tracker's clock
 * and this one's may differ by minutes, not by an hour.
 */
const PENDING_HIDES_AT_MOST_MS = 60 * 60_000;

/** The newest items a list holds; older ones stay stored. */
const LISTED = 200;

/** A change an automation made, or tried to: with no answer, someone else may have made it. */
export interface ChangeTrace {
  readonly at: string;
  readonly isAnswered: boolean;
}

/**
 * What automation runs tell the owner or wait on them for. Apart from the threads' inbox, whose
 * items each belong to a thread and whose wire format apps already installed cannot extend.
 */
export class AutomationInbox extends Context.Service<
  AutomationInbox,
  {
    /** Once per run and step: a step tried again writes nothing more. */
    readonly put: (item: {
      readonly automationId: AutomationId;
      readonly runId: string;
      readonly step: string;
      readonly entry: InboxEntry;
    }) => Effect.Effect<void, AutomationStorageError>;
    /** Closes the approval of a step, unless it is closed already. */
    readonly close: (
      runId: string,
      step: string,
      outcome: ApprovalOutcome,
    ) => Effect.Effect<void, AutomationStorageError>;
    /**
     * Tells the owner of a run that stopped and waits for them, open again if it was put away. Runs
     * that stop at one step for one cause are one item, which counts them and stands for the latest,
     * but for those about an issue or a pull request and those a person must look into. Stored with
     * the pause, it gives what tells the readers once both are.
     */
    readonly runFailed: (failed: {
      readonly automationId: AutomationId;
      readonly runId: string;
      readonly step: string;
      readonly stepTitle: string;
      readonly tries: number;
      /** Why, in words: what tells apart two failures that no code does. */
      readonly reason: string;
      readonly failure: WorkflowStepFailure;
      readonly about?: AutomationTryItem;
    }) => Effect.Effect<Effect.Effect<void>, AutomationStorageError>;
    /**
     * Puts away what `runFailed` told of a run: it goes on, on what its owner answered, if asked.
     * Stored with the resume, it gives what tells the readers once both are.
     */
    readonly runGoesOn: (
      runId: string,
      options: { readonly answer: DoubtAnswer | null },
    ) => Effect.Effect<Effect.Effect<void>, AutomationStorageError>;
    /**
     * Closes what a run being stopped asked or told. A step may still be writing for it, so what it
     * noted stays until `closeRun`.
     */
    readonly closeRequests: (
      runId: string,
    ) => Effect.Effect<Effect.Effect<void>, AutomationStorageError>;
    /** Closes what a run that ended still had open, and forgets when it was to wake. */
    readonly closeRun: (
      runId: string,
    ) => Effect.Effect<Effect.Effect<void>, AutomationStorageError>;
    readonly item: (
      id: string,
    ) => Effect.Effect<AutomationInboxItem | undefined, AutomationStorageError>;
    /** The steps that the open messages among `ids` say a bot may still be at work on. */
    readonly inDoubt: (
      ids: ReadonlyArray<string>,
    ) => Effect.Effect<
      ReadonlyArray<{ readonly id: string; readonly runId: string; readonly step: string }>,
      AutomationStorageError
    >;
    /**
     * Closes messages, by hand or for having been read. An outage a person puts away is not told
     * again while it lasts. A bot that may still be at work takes a person: they say it stopped.
     */
    readonly done: (
      ids: ReadonlyArray<string>,
      by?: "person" | "reading",
    ) => Effect.Effect<void, AutomationStorageError>;
    /** Keeps when the wait of a run's step ends, once: a step tried again keeps the first time. */
    readonly wakeAt: (
      runId: string,
      step: string,
      at: string,
    ) => Effect.Effect<string, AutomationStorageError>;
    /** The waits whose time has come, and the approvals whose answer is overdue. */
    readonly due: (now: string) => Effect.Effect<
      {
        readonly wakes: ReadonlyArray<{ readonly runId: string; readonly step: string }>;
        readonly overdue: ReadonlyArray<{ readonly runId: string; readonly step: string }>;
      },
      AutomationStorageError
    >;
    /** Gives open approvals back the time of `outage`, in which no answer could be stored. */
    readonly deadlinesMoved: (outage: Outage) => Effect.Effect<void, AutomationStorageError>;
    readonly woke: (runId: string, step: string) => Effect.Effect<void, AutomationStorageError>;
    /**
     * Says, once per run and step, which runs have waited an hour for a machine that is off, and
     * puts that away once the machine is back or the run is over. Says too which bots of stopped
     * runs may still be at work on a machine that did not confirm their stop, until it does.
     */
    readonly waitingForMachines: (now: string) => Effect.Effect<void, AutomationStorageError>;
    /**
     * Says, once per pause, which runs wait for one of these workflows, paused until a person
     * resumes them. Puts that away once the workflow went on or ended.
     */
    readonly pausedWorkflows: (
      paused: Effect.Success<Workflows["Service"]["pausedForPerson"]>,
      now: string,
    ) => Effect.Effect<void, AutomationStorageError>;
    /** The issues that already match what the automation waits for. */
    readonly matching: (
      automationId: AutomationId,
    ) => Effect.Effect<ReadonlySet<string>, AutomationStorageError>;
    readonly matches: (
      automationId: AutomationId,
      version: number,
      source: string,
      url: string,
      now: boolean,
    ) => Effect.Effect<void, AutomationStorageError>;
    /** Notes, before it writes, a change an automation makes: it starts no automation. */
    readonly noteChange: (
      url: string,
      field: IssueField,
      value: string,
    ) => Effect.Effect<void, AutomationStorageError>;
    /** The write went through, and its trace holds; or it was refused, and the trace goes. */
    readonly settleChange: (
      url: string,
      field: IssueField,
      values: ReadonlyArray<string>,
      made: boolean,
    ) => Effect.Effect<void, AutomationStorageError>;
    /**
     * The values of a write whose answer was lost are there. Nothing says who put them there, so
     * the trace keeps the time of that write, for as long as a made one.
     */
    readonly foundChange: (
      url: string,
      field: IssueField,
      values: ReadonlyArray<string>,
    ) => Effect.Effect<void, AutomationStorageError>;
    /**
     * The changes an automation made to these issues, by `changeKey`. Kept a day, then until every
     * automation that watched by then has read its sources since, a month at most.
     */
    readonly changesAmong: (
      urls: ReadonlyArray<string>,
    ) => Effect.Effect<ReadonlyMap<string, ChangeTrace>, AutomationStorageError>;
    /** A read begun at `readAt` saw the issue without that value: the next change is a person's. */
    readonly dropChange: (
      url: string,
      field: IssueField,
      value: string,
      readAt: string,
    ) => Effect.Effect<void, AutomationStorageError>;
    /** Forgets what it saw: the next look starts again from what is there. */
    readonly forgetIssues: (
      automationId: AutomationId | null,
    ) => Effect.Effect<void, AutomationStorageError>;
    /** The list now, then again after every change. */
    readonly list: Stream.Stream<AutomationInboxList, AutomationStorageError>;
    /**
     * Where an automation stands in what it watches; none until it was first looked at, nor for a
     * `version` whose place it no longer is, as the published one waits for something else.
     */
    readonly watch: (
      automationId: AutomationId,
      version?: number,
    ) => Effect.Effect<Watch | undefined, AutomationStorageError>;
    /** Its project could not be read: once it can, it starts from `since`. Not twice. */
    readonly watchFrom: (
      automationId: AutomationId,
      version: number,
      since: string,
    ) => Effect.Effect<void, AutomationStorageError>;
    /**
     * Stores where sources start, with the issues that already match there. `read` is the watch the
     * read began with, none for a first one, which then begins at `at`. False, and nothing stored,
     * once a person paused it, it was turned on again, or it watches something else by now.
     */
    readonly placeSources: (
      automationId: AutomationId,
      version: number,
      read: Watch | undefined,
      at: string,
      sources: ReadonlyMap<string, SourceMark>,
      matching: ReadonlyArray<{ readonly source: string; readonly url: string }>,
    ) => Effect.Effect<boolean, AutomationStorageError>;
    /**
     * Moves a source's mark on from `read`, the one the read began with. Nothing once a person
     * paused it, another version is published, which looks again, or the mark is another by now.
     */
    readonly moveSource: (
      automationId: AutomationId,
      version: number,
      source: string,
      read: SourceMark,
      next: Pick<SourceMark, "marker" | "looked">,
    ) => Effect.Effect<void, AutomationStorageError>;
    /**
     * Every source was read up to `at`. The version before, opened again on this database, starts
     * all that came after the one mark it knows: this keeps it from starting older items.
     */
    readonly readUpTo: (
      automationId: AutomationId,
      version: number,
      at: string,
    ) => Effect.Effect<void, AutomationStorageError>;
    /** These sources were read to the end by a read begun at `at`. */
    readonly sourcesRead: (
      automationId: AutomationId,
      sources: ReadonlyArray<string>,
      at: string,
    ) => Effect.Effect<void, AutomationStorageError>;
    /** Notes since when a source does not answer, or how many reads found the project without it. */
    readonly noteSource: (
      automationId: AutomationId,
      source: string,
      note: { readonly downSince: string | null } | { readonly absentReads: number },
    ) => Effect.Effect<void, AutomationStorageError>;
    /** Forgets a source: if the project has it again, it is a new one. */
    readonly forgetSource: (
      automationId: AutomationId,
      source: string,
    ) => Effect.Effect<void, AutomationStorageError>;
    /** Notes what a step is about to write, once: a step tried again keeps the first. */
    readonly intend: (input: {
      readonly runId: string;
      readonly step: string;
      readonly automationId: AutomationId;
      readonly intent: Intent;
      /** The account it is about to write as; none when the service does not say. */
      readonly writer?: string | null;
    }) => Effect.Effect<void, AutomationStorageError>;
    /** Whether `intend` noted what the step is about to write. */
    readonly isIntended: (
      runId: string,
      step: string,
    ) => Effect.Effect<boolean, AutomationStorageError>;
    /** A try of the step: its intent, how many tries came before, what it claimed and sent. */
    readonly attempt: (
      runId: string,
      step: string,
    ) => Effect.Effect<
      {
        readonly intent: Intent;
        readonly tries: number;
        readonly claimed: string | null;
        readonly sending: Sending;
      },
      AutomationStorageError
    >;
    /** The step sends its write now, as `writer`. */
    readonly sent: (
      runId: string,
      step: string,
      writer?: string | null,
    ) => Effect.Effect<Sending, AutomationStorageError>;
    /** Puts back what was known of the write: this one was refused, or the owner is to look. */
    readonly setSending: (
      runId: string,
      step: string,
      sending: Sending,
    ) => Effect.Effect<void, AutomationStorageError>;
    /**
     * Takes `item` for the step, unless a step has it already: false then. `server` is whose
     * numbers `item` is one of; null when it is an address, the same everywhere.
     */
    readonly claim: (
      runId: string,
      step: string,
      item: string,
      server: string | null,
    ) => Effect.Effect<boolean, AutomationStorageError>;
    /** Keeps what a step that failed was to write, as it is, for a person to correct. */
    readonly noteValues: (
      automationId: AutomationId,
      runId: string,
      step: string,
      values: AutomationStepValues,
    ) => Effect.Effect<void, AutomationStorageError>;
    /** What `noteValues` kept; null for a step that failed on something else. */
    readonly notedValues: (
      runId: string,
      step: string,
    ) => Effect.Effect<AutomationStepValues | null, AutomationStorageError>;
    /** Corrects a step for this run, over what was corrected of it before. */
    readonly fix: (
      automationId: AutomationId,
      runId: string,
      step: string,
      values: AutomationStepValues,
    ) => Effect.Effect<void, AutomationStorageError>;
    readonly fixOf: (
      runId: string,
      step: string,
    ) => Effect.Effect<StepFix | null, AutomationStorageError>;
    /** Whether a person approved a question of this run. */
    readonly isApproved: (runId: string) => Effect.Effect<boolean, AutomationStorageError>;
    /** Which of these issues of `project`, newest first, a run created or is creating now. */
    readonly createdAmong: (
      project: string,
      issues: ReadonlyArray<{
        readonly url: string;
        readonly title: string;
        readonly createdAt: string;
      }>,
    ) => Effect.Effect<ReadonlySet<string>, AutomationStorageError>;
    /** Notes an issue or a pull request a workflow made: it starts no automation either. */
    readonly made: (url: string) => Effect.Effect<void, AutomationStorageError>;
    /**
     * Lets go of what was made before `before`: long past every read, it matters no more. Always
     * writes, so it also tells whether the database takes writes.
     */
    readonly forgetMade: (before: string) => Effect.Effect<void, AutomationStorageError>;
    /**
     * Notes that these automations cannot see what they watch through `account`: each is marked,
     * and one item in the inbox names every automation that waits on that account.
     */
    readonly watchFailed: (failure: {
      readonly account: string;
      readonly service: string;
      readonly trouble: string;
      readonly items: string;
      readonly project: string;
      /** The state or label the trigger names, with `missingState` or `missingLabel`. */
      readonly gone?: string;
      readonly automations: ReadonlyArray<{ readonly id: AutomationId; readonly name: string }>;
      readonly at: string;
      /**
       * Until when the project may have been read. Down for the same reason as an outage the owner
       * put away, and since before it was told, it is a part of that one, found late: it is not
       * told again.
       */
      readonly workedAt?: string;
    }) => Effect.Effect<void, AutomationStorageError>;
    /**
     * They see again: the mark goes, and the item once no automation waits on its account. The ones
     * that did not see until now.
     */
    readonly watchRecovered: (
      automationIds: ReadonlyArray<AutomationId>,
    ) => Effect.Effect<ReadonlyArray<AutomationId>, AutomationStorageError>;
    /** Puts away the items of accounts no automation waits on anymore, such as a deleted one's. */
    readonly settleAll: Effect.Effect<void, AutomationStorageError>;
    /** The state or label an automation waits for exists again. */
    readonly targetFound: (
      automationId: AutomationId,
    ) => Effect.Effect<void, AutomationStorageError>;
    /** Whether a service it reads does not let it for now. */
    readonly cannotRead: (
      automationId: AutomationId,
    ) => Effect.Effect<boolean, AutomationStorageError>;
    /** Forgets where an automation stands: it starts over from its next read. */
    readonly forgetPlace: (
      automationId: AutomationId,
    ) => Effect.Effect<void, AutomationStorageError>;
    /** Forgets since when one automation, or every one, looks: it starts over from then. */
    readonly forgetWatch: (
      automationId: AutomationId | null,
    ) => Effect.Effect<void, AutomationStorageError>;
  }
>()("yunoo/automations/AutomationInbox") {}

const itemId = (runId: string, step: string) => `${runId}:${step}`;
/** No step's id holds a colon, so none is taken for it. */
const failedId = (runId: string) => itemId(runId, ":failed");
/**
 * What two failures of a step share when they have one cause: all that is known of them but the text
 * the step was writing. Their words count too, so one message never hides another cause, but for a
 * service that does not answer, which may word it differently each time.
 */
const causeOf = ({ writes: _, ...failure }: WorkflowStepFailure, reason: string) =>
  NodeCrypto.createHash("sha256")
    .update(
      JSON.stringify([
        Object.entries(failure).toSorted(([one], [other]) => (one < other ? -1 : 1)),
        PASSING.has(failure.code) ? null : reason,
      ]),
    )
    .digest("hex");

const Down = Schema.Array(Schema.Struct({ watches: Schema.String, project: Schema.String }));
type Down = typeof Down.Type;
const encodeDown = Schema.encodeSync(Schema.fromJsonString(Down));

const Entry = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("message"),
    text: Schema.String,
    about: Schema.optionalKey(AutomationInboxAbout),
    waitsFor: Schema.optionalKey(Schema.Struct({ machine: Schema.String })),
    pausedWorkflow: Schema.optionalKey(AutomationPausedWorkflow),
    mayStillWork: Schema.optionalKey(AutomationMayStillWork),
  }),
  Schema.Struct({
    kind: Schema.Literal("failure"),
    service: Schema.String,
    trouble: Schema.String,
    items: Schema.String,
    projects: Schema.Array(Schema.String),
    automations: Schema.Array(Schema.String),
    gone: Schema.optionalKey(Schema.String),
    /** What cannot be read, under the name of its project; absent in an earlier version's. */
    down: Schema.optionalKey(Down),
    /** When `down` last grew; absent in an earlier version's. */
    spreadAt: Schema.optionalKey(Schema.String),
    /** What the owner put away: it is not told again before it can be read. */
    putAway: Schema.optionalKey(Schema.Array(Schema.String)),
  }),
  Schema.Struct({
    kind: Schema.Literal("runFailed"),
    stepTitle: Schema.String,
    tries: Schema.Number,
    failure: WorkflowStepFailure,
    about: Schema.optionalKey(AutomationTryItem),
    cause: Schema.optionalKey(Schema.String),
    passes: Schema.optionalKey(Schema.Number),
  }),
  Schema.Struct({
    kind: Schema.Literal("approval"),
    question: Schema.String,
    parts: Schema.optionalKey(Schema.Array(AutomationQuestionPart)),
    approveLabel: Schema.String,
    refuseLabel: Schema.String,
    deadline: Schema.NullOr(Schema.String),
    onTimeout: Schema.optionalKey(Schema.Literals(["approve", "refuse"])),
    merges: Schema.optionalKey(Schema.Array(AutomationMergePin)),
    about: Schema.optionalKey(AutomationInboxAbout),
    bot: Schema.optionalKey(AutomationInboxBot),
    issues: Schema.optionalKey(Schema.Array(AutomationInboxIssue)),
    mayChangeMore: Schema.optionalKey(Schema.Literal(true)),
    botsAfter: Schema.optionalKey(Schema.Array(AutomationInboxBot)),
    workflowsAfter: Schema.optionalKey(Schema.Array(Schema.String)),
    ifApproved: Schema.optionalKey(AutomationInboxAhead),
    ifRefused: Schema.optionalKey(AutomationInboxAhead),
  }),
]);
/** A run that waits for a machine that is off says so after this. */
const AWAY_SAID_AFTER_MS = 60 * 60_000;
/** A stop that a machine confirms sooner than this is not worth a message. */
const UNSTOPPED_SAID_AFTER_MS = 60_000;
/** A service down or asking to wait for less than this is not worth a message; a lost account is. */
const SHORT_OUTAGE_MS = 10 * 60_000;

/** Troubles that end by themselves; for any other, the owner has something to do. */
const PASSING: ReadonlySet<string> = new Set(["unavailable", "waiting"]);
/** A service that does not answer may ask to wait next: that is still the one outage. */
const isSameReason = (one: string, other: string) =>
  one === other || (PASSING.has(one) && PASSING.has(other));

interface Failing {
  readonly automationId: string;
  readonly name: string;
  readonly account: string;
  readonly since: string;
  readonly watches: string;
}

const TARGET_ACCOUNT = "target:";
/** Stands for an account when one automation waits for a state or a label that is gone. */
export const targetAccount = (automationId: AutomationId) => `${TARGET_ACCOUNT}${automationId}`;
/** Its items are the account's: `watch:linear.app`. */
const watchOf = (account: string) => `watch:${account}`;
const projectsOf = (down: Down) => [...new Set(down.map(({ project }) => project))];
/** The automations that wait on an account, for what is in `down` when it is given. */
const namesOf = (now: ReadonlyArray<Failing>, account: string, down?: Down) =>
  now
    .filter(
      (row) =>
        row.account === account &&
        (down === undefined || down.some(({ watches }) => watches === row.watches)),
    )
    .map((row) => row.name);

const EntryJson = Schema.fromJsonString(Entry);
const encodeEntry = Schema.encodeEffect(EntryJson);
const decodeEntry = Schema.decodeEffect(EntryJson);

const Row = Schema.Struct({
  id: Schema.String,
  automationId: AutomationId,
  automationName: Schema.String,
  runId: Schema.String,
  step: Schema.String,
  body: EntryJson,
  createdAt: Schema.String,
  doneAt: Schema.NullOr(Schema.String),
  outcome: Schema.NullOr(Schema.Literals(["approved", "refused", "expired", "cancelled"])),
  passes: Schema.NullOr(Schema.Number),
});
const decodeRows = Schema.decodeUnknownEffect(Schema.Array(Row));

/** The texts of an entry that a run's data goes into, masked. */
const maskedEntry = (mask: KnownSecrets.Mask, entry: typeof Entry.Type): typeof Entry.Type => {
  switch (entry.kind) {
    case "message":
    case "failure":
      return mask.json(entry);
    case "approval":
      return {
        ...mask.json(entry),
        ...(entry.parts === undefined ? {} : { parts: maskedParts(mask.text, entry.parts) }),
      };
    case "runFailed":
      return {
        ...entry,
        failure: KnownSecrets.maskedFailure(mask, entry.failure),
        ...(entry.about === undefined ? {} : { about: KnownSecrets.maskedItem(mask, entry.about) }),
      };
  }
};

const toItem = (row: typeof Row.Type): AutomationInboxItem => {
  const base = {
    id: row.id,
    automationId: row.automationId,
    automationName: row.automationName,
    runId: row.runId,
    step: row.step,
    createdAt: row.createdAt,
    doneAt: row.doneAt,
  };
  if (row.body.kind === "runFailed") {
    const { cause: _, passes = row.passes ?? 1, ...body } = row.body;
    return {
      ...base,
      ...(row.step === AUTOMATION_TRIGGER_ID
        ? { step: "trigger-body", onTrigger: true as const }
        : {}),
      ...body,
      tries: Math.max(1, body.tries),
      ...(passes > 1 ? { passes } : {}),
    };
  }
  return row.body.kind === "message"
    ? {
        ...base,
        kind: "message",
        text: row.body.text,
        ...(row.body.about === undefined ? {} : { about: row.body.about }),
        ...(row.body.waitsFor === undefined ? {} : { waitsFor: row.body.waitsFor }),
        ...(row.body.pausedWorkflow === undefined
          ? {}
          : { pausedWorkflow: row.body.pausedWorkflow }),
        ...(row.body.mayStillWork === undefined ? {} : { mayStillWork: row.body.mayStillWork }),
      }
    : row.body.kind === "failure"
      ? {
          ...base,
          kind: "failure",
          service: row.body.service,
          trouble: row.body.trouble,
          items: row.body.items,
          projects: row.body.projects,
          automations: row.body.automations,
          ...(row.body.gone === undefined ? {} : { gone: row.body.gone }),
        }
      : {
          ...base,
          kind: "approval",
          question: row.body.question,
          ...(row.body.parts === undefined
            ? {}
            : { asked: askedOf(row.body.parts, row.automationName) }),
          approveLabel: row.body.approveLabel,
          refuseLabel: row.body.refuseLabel,
          deadline: row.body.deadline,
          ...(row.body.onTimeout === undefined ? {} : { onTimeout: row.body.onTimeout }),
          outcome: row.outcome,
          ...(row.body.merges === undefined ? {} : { merges: row.body.merges }),
          ...(row.body.about === undefined ? {} : { about: row.body.about }),
          ...(row.body.bot === undefined ? {} : { bot: row.body.bot }),
          ...(row.body.issues === undefined ? {} : { issues: row.body.issues }),
          ...(row.body.mayChangeMore === undefined ? {} : { mayChangeMore: true }),
          ...(row.body.botsAfter === undefined ? {} : { botsAfter: row.body.botsAfter }),
          ...(row.body.workflowsAfter === undefined
            ? {}
            : { workflowsAfter: row.body.workflowsAfter }),
          ...(row.body.ifApproved === undefined ? {} : { ifApproved: row.body.ifApproved }),
          ...(row.body.ifRefused === undefined ? {} : { ifRefused: row.body.ifRefused }),
        };
};

/** One change an automation made, as a set holds it. */
export const changeKey = (url: string, field: string, value: string) =>
  `${url}\n${field}\n${value}`;

/**
 * The trackers that tell two labels apart by case alone: Azure DevOps says its tags are; GitLab and
 * Gitea, which Forgejo comes from, look labels up by their exact name. No tracker does for logins.
 */
const CASE_SENSITIVE_LABELS: ReadonlySet<string> = new Set([
  "jira",
  "azure-devops",
  "gitlab",
  "forgejo",
]);

/**
 * What a change is known by, as an automation writes it, as a read finds it, and as a trigger
 * waits for it: a state by its exact name where the tracker names them, by open or closed
 * elsewhere, so "Closed" and "closed" are one. A label or a login ignores case where the tracker
 * does, so "bug" and "Bug" are one on GitHub.
 */
export const changeValue = (
  field: IssueField,
  value: string | { readonly name: string; readonly category: string },
  names: boolean,
  tracker: string,
) =>
  typeof value !== "string"
    ? names
      ? value.name
      : value.category
    : field === "state"
      ? names
        ? value
        : value.toLowerCase()
      : field === "label" && CASE_SENSITIVE_LABELS.has(tracker)
        ? value
        : value.toLowerCase();

const CHANGE_HELD_MS = 24 * 60 * 60_000;
/** The longest an automation's change waits for a source that is down or a queue that is full. */
const CHANGE_HELD_AT_MOST_MS = 30 * CHANGE_HELD_MS;
const UNSETTLED_HELD_MS = 60 * 60_000;
/** What `confirmed` says of a change: only the first of them ends after an hour. */
const CHANGE = { sent: 0, made: 1, found: 2 } as const;
/** A write noted this long before a read, and still unsettled, is not under way. */
const WRITE_AT_MOST_MS = 2 * 60_000;

/** Whether a change noted at `madeAt` is of the time of a watch begun at `since`, null for long ago. */
export const isMadeSince = (madeAt: string, since: string | null) =>
  since === null || Date.parse(madeAt) >= Date.parse(since) - WRITE_AT_MOST_MS;

const failed = (operation: "read" | "write") => (cause: SqlError.SqlError | Schema.SchemaError) =>
  new AutomationStorageError({ operation, cause });

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const changed = yield* PubSub.sliding<void>(1);
  const nowIso = DateTime.now.pipe(Effect.map(DateTime.formatIso));
  const tell = PubSub.publish(changed, undefined);
  const secrets = yield* KnownSecrets.mask;

  /**
   * The open failures told together, one row for each item: `first` names it, as the next ones do
   * not change it, and `last` is the one it shows. An id comes after the 24 characters of a time.
   */
  const together = sql`
    SELECT substr(MIN(at), 26) AS first, substr(MAX(at), 26) AS last, COUNT(*) AS passes
    FROM (
      SELECT automation_id, step, json_extract(body_json, '$.cause') AS cause,
        created_at || ' ' || item_id AS at
      FROM automation_inbox WHERE kind = 'runFailed' AND done_at IS NULL
    ) WHERE cause IS NOT NULL GROUP BY automation_id, step, cause
  `;
  const select = (where: Statement.Fragment) =>
    sql`
      WITH together AS (${together})
      SELECT
        COALESCE(t.first, i.item_id) AS "id",
        i.automation_id AS "automationId",
        a.name AS "automationName",
        i.run_id AS "runId",
        i.step,
        i.body_json AS "body",
        i.created_at AS "createdAt",
        i.done_at AS "doneAt",
        i.outcome,
        t.passes
      FROM automation_inbox i
      JOIN automations a ON a.automation_id = i.automation_id
      LEFT JOIN together t ON t.last = i.item_id
      WHERE ${where} AND (
        t.last IS NOT NULL OR i.kind != 'runFailed' OR i.done_at IS NOT NULL
        OR json_extract(i.body_json, '$.cause') IS NULL
      )
      ORDER BY i.created_at DESC, i.item_id
      LIMIT ${LISTED}
    `.pipe(
      Effect.flatMap(decodeRows),
      Effect.flatMap((rows) =>
        Effect.map(secrets, (mask) =>
          rows.map((row) => ({ ...row, body: maskedEntry(mask, row.body) })),
        ),
      ),
      Effect.mapError(failed("read")),
    );

  const read = select(sql`1 = 1`).pipe(Effect.map((rows) => ({ items: rows.map(toItem) })));

  /** What cannot be read now, for whom and since when; `watches` names what an automation reads. */
  const failing = sql<Omit<Failing, "watches"> & { readonly graph: string | null }>`
    SELECT
      f.automation_id AS "automationId", a.name, f.account, f.failing_since AS "since",
      v.graph_json AS "graph"
    FROM automation_failures f
    JOIN automations a ON a.automation_id = f.automation_id
    LEFT JOIN automation_versions v
      ON v.automation_id = f.automation_id AND v.version = a.published_version
    ORDER BY f.failing_since, a.name
  `.pipe(
    Effect.map((rows) =>
      rows.map(({ graph, ...row }): Failing => {
        const trigger = Option.getOrNull(triggerIn(graph ?? ""));
        const project = trigger !== null && "project" in trigger ? trigger.project : undefined;
        const kind = trigger?.type === "pullRequestOpened" ? "pullRequests" : "issues";
        return { ...row, watches: `${kind}:${project ?? row.automationId}` };
      }),
    ),
  );

  const failureItems = Effect.fnUntraced(function* (account: string, which: Statement.Fragment) {
    const rows = yield* sql<{ readonly id: string; readonly body: string }>`
      SELECT item_id AS "id", body_json AS "body" FROM automation_inbox
      WHERE run_id = ${watchOf(account)} AND kind = 'failure' AND ${which}
    `;
    const items = yield* Effect.forEach(rows, ({ id, body }) =>
      Effect.map(decodeEntry(body), (entry) => ({ id, body, entry })),
    );
    return items.flatMap(({ entry, ...item }) =>
      entry.kind === "failure" ? [{ ...item, entry }] : [],
    );
  });
  const openOf = (account: string) =>
    Effect.map(failureItems(account, sql`done_at IS NULL`), (items) => items[0]);
  const putAwayOf = (account: string) =>
    failureItems(account, sql`json_extract(body_json, '$.putAway') IS NOT NULL`);

  /** Leaves in the item of an account, and in what was put away of it, only what is still down. */
  const settle = Effect.fnUntraced(function* (account: string, now: ReadonlyArray<Failing>) {
    // A read that fails for another reason, short of a state gone, has not worked since.
    const isDown = (watches: string) =>
      now.some(
        (row) =>
          row.watches === watches &&
          (row.account === account || !row.account.startsWith(TARGET_ACCOUNT)),
      );
    for (const { id, entry } of yield* putAwayOf(account)) {
      const { putAway = [], ...rest } = entry;
      const still = putAway.filter(isDown);
      if (still.length === putAway.length && still.length > 0) continue;
      const body = yield* encodeEntry(still.length === 0 ? rest : { ...rest, putAway: still });
      yield* sql`UPDATE automation_inbox SET body_json = ${body} WHERE item_id = ${id}`;
    }
    const open = yield* openOf(account);
    if (open === undefined) return;
    const down = open.entry.down?.filter(({ watches }) =>
      now.some((row) => row.account === account && row.watches === watches),
    );
    const automations = namesOf(now, account, down);
    if (automations.length === 0) {
      yield* sql`UPDATE automation_inbox SET done_at = ${yield* nowIso} WHERE item_id = ${open.id}`;
    } else {
      // One that sees again leaves the item; the others still wait.
      const body = yield* encodeEntry({
        ...open.entry,
        automations,
        ...(down === undefined ? {} : { down, projects: projectsOf(down) }),
      });
      if (body === open.body) return;
      yield* sql`UPDATE automation_inbox SET body_json = ${body} WHERE item_id = ${open.id}`;
    }
    yield* tell;
  });

  /** Clears these failures, and puts away the item of an account no automation waits on anymore. */
  const clearFailures = Effect.fn("AutomationInbox.clearFailures")(
    function* (where: Statement.Fragment) {
      const accounts = yield* sql<{ readonly account: string }>`
      SELECT DISTINCT account FROM automation_failures WHERE ${where}
    `;
      if (accounts.length === 0) return;
      yield* sql`DELETE FROM automation_failures WHERE ${where}`;
      const now = yield* failing;
      for (const { account } of accounts) yield* settle(account, now);
      yield* tell;
    },
    // What is put away meanwhile would be written over.
    (effect) => sql.withTransaction(effect),
    Effect.mapError(failed("write")),
  );

  /** Notes what is down in the items of an earlier version, which did not: it can be put away. */
  const nameDown = Effect.fnUntraced(function* (ids: ReadonlyArray<string>) {
    const older = yield* sql<{ readonly id: string; readonly runId: string }>`
      SELECT item_id AS "id", run_id AS "runId" FROM automation_inbox
      WHERE item_id IN ${sql.in(ids)} AND kind = 'failure' AND done_at IS NULL
        AND json_extract(body_json, '$.down') IS NULL
    `;
    if (older.length === 0) return;
    const now = yield* failing;
    for (const { id, runId } of older) {
      const down = now
        .filter(({ account }) => watchOf(account) === runId)
        .map(({ watches }) => ({ watches, project: "" }));
      yield* sql`
        UPDATE automation_inbox
        SET body_json = json_set(body_json, '$.down', json(${encodeDown(down)}))
        WHERE item_id = ${id}
      `;
    }
  });

  const forgetPlace = Effect.fn("AutomationInbox.forgetPlace")(
    function* (automationId: AutomationId | null) {
      for (const table of ["automation_watch_sources", "automation_watches"]) {
        yield* automationId === null
          ? sql`DELETE FROM ${sql(table)}`
          : sql`DELETE FROM ${sql(table)} WHERE automation_id = ${automationId}`;
      }
    },
    Effect.mapError(failed("write")),
  );

  /**
   * On, or paused by itself, and its published version waits for what `version` does. The graphs are
   * read here, and the condition holds only while that same version is the published one.
   */
  const stillWatches = Effect.fnUntraced(function* (automationId: AutomationId, version: number) {
    const [versions] = yield* sql<{
      readonly version: number;
      readonly now: string;
      readonly seen: string;
    }>`
      SELECT a.published_version AS "version", now.graph_json AS "now", seen.graph_json AS "seen"
      FROM automations a
      JOIN automation_versions now
        ON now.automation_id = a.automation_id AND now.version = a.published_version
      JOIN automation_versions seen
        ON seen.automation_id = a.automation_id AND seen.version = ${version}
      WHERE a.automation_id = ${automationId}
    `;
    if (versions === undefined) return sql`FALSE`;
    if (versions.version !== version) {
      const now = Option.map(triggerIn(versions.now), awaitedOf);
      const seen = Option.map(triggerIn(versions.seen), awaitedOf);
      if (Option.getOrNull(now) !== Option.getOrUndefined(seen)) return sql`FALSE`;
    }
    return sql`
      EXISTS (
        SELECT 1 FROM automations a
        WHERE a.automation_id = ${automationId} AND a.published_version = ${versions.version}
          AND (a.enabled = 1 OR a.paused_by = 'starts')
      )
    `;
  });

  /** Makes one row of the failures told together in each of these items, as it was told. */
  const joinFailed = Effect.fnUntraced(function* (ids: ReadonlyArray<string>) {
    const told = yield* sql<{
      readonly first: string;
      readonly last: string;
      readonly passes: number;
    }>`
      SELECT * FROM (${together}) WHERE passes > 1 AND first IN ${sql.in(ids)}
    `;
    for (const { first, last, passes } of told) {
      yield* sql`
        DELETE FROM automation_inbox
        WHERE kind = 'runFailed' AND done_at IS NULL AND item_id NOT IN ${sql.in([first, last])}
          AND (automation_id, step, json_extract(body_json, '$.cause')) = (
            SELECT automation_id, step, json_extract(body_json, '$.cause')
            FROM automation_inbox WHERE item_id = ${first}
          )
      `;
      yield* sql`
        UPDATE automation_inbox SET (run_id, body_json, created_at) = (
          SELECT run_id, json_set(body_json, '$.passes', ${passes}), created_at
          FROM automation_inbox WHERE item_id = ${last}
        ) WHERE item_id = ${first}
      `;
      yield* sql`DELETE FROM automation_inbox WHERE item_id = ${last}`;
    }
  });
  const putAwayFailed = Effect.fnUntraced(function* (runId: string) {
    yield* sql`
      UPDATE automation_inbox SET done_at = ${yield* nowIso}
      WHERE item_id = ${failedId(runId)} AND done_at IS NULL
    `;
  });
  const requestsClosed = Effect.fnUntraced(function* (runId: string) {
    yield* putAwayFailed(runId);
    yield* sql`
      UPDATE automation_inbox SET done_at = ${yield* nowIso}, outcome = 'cancelled'
      WHERE run_id = ${runId} AND kind = 'approval' AND outcome IS NULL
    `;
    // Stopped while it waited for a machine or a workflow: nothing is left to say about that.
    yield* sql`
      UPDATE automation_inbox SET done_at = ${yield* nowIso}
      WHERE run_id = ${runId} AND done_at IS NULL AND COALESCE(
        json_extract(body_json, '$.waitsFor'), json_extract(body_json, '$.pausedWorkflow')
      ) IS NOT NULL
    `;
  });

  const setSending: AutomationInbox["Service"]["setSending"] = Effect.fn(
    "AutomationInbox.setSending",
  )(
    function* (runId, step, { at, writer, look }) {
      yield* sql`
        UPDATE automation_intents SET attempted_at = ${at}
        WHERE run_id = ${runId} AND step = ${step}
      `;
      yield* sql`
        INSERT INTO automation_intents (run_id, step, automation_id, kind, target, body, created_at)
        SELECT run_id, ${sendingStep(step)}, automation_id, ${SENDING}, '',
          ${encodeSending({ writer, look })}, ${yield* nowIso}
        FROM automation_intents WHERE run_id = ${runId} AND step = ${step}
        ON CONFLICT (run_id, step) DO UPDATE SET body = excluded.body
      `;
    },
    (effect) => stored(sql.withTransaction(effect)),
    Effect.mapError(failed("write")),
  );

  const fixesOf = (runId: string) =>
    Effect.flatMap(
      sql`SELECT step, body FROM automation_intents WHERE run_id = ${runId} AND kind = ${FIX}`,
      decodeFixes,
    );

  const fixOf: AutomationInbox["Service"]["fixOf"] = Effect.fn("AutomationInbox.fixOf")(
    function* (runId, step) {
      const row = (yield* fixesOf(runId)).find((each) => each.step === fixStep(step));
      return row === undefined ? null : row.body;
    },
    Effect.mapError(failed("read")),
  );

  /** A note of a step in a row of its own, in place of the one it had. */
  const setNote = Effect.fnUntraced(
    function* (note: {
      readonly automationId: AutomationId;
      readonly runId: string;
      readonly step: string;
      readonly kind: string;
      readonly body: string;
    }) {
      yield* sql`
        INSERT INTO automation_intents (run_id, step, automation_id, kind, target, body, created_at)
        VALUES (
          ${note.runId}, ${note.step}, ${note.automationId}, ${note.kind}, '', ${note.body},
          ${yield* nowIso}
        )
        ON CONFLICT (run_id, step) DO UPDATE SET body = excluded.body
      `;
    },
    stored,
    Effect.mapError(failed("write")),
  );

  return AutomationInbox.of({
    put: Effect.fn("AutomationInbox.put")(function* (item) {
      const body = yield* encodeEntry(maskedEntry(yield* secrets, item.entry)).pipe(
        Effect.mapError(failed("write")),
      );
      // A message is done once read; an approval only once it is answered.
      yield* sql`
        INSERT INTO automation_inbox (
          item_id, automation_id, run_id, step, kind, body_json, created_at
        ) VALUES (
          ${itemId(item.runId, item.step)}, ${item.automationId}, ${item.runId}, ${item.step},
          ${item.entry.kind}, ${body}, ${yield* nowIso}
        )
        ON CONFLICT (item_id) DO NOTHING
      `.pipe(stored, Effect.mapError(failed("write")));
      yield* tell;
    }),
    close: Effect.fn("AutomationInbox.close")(function* (runId, step, outcome) {
      yield* sql`
        UPDATE automation_inbox SET done_at = ${yield* nowIso}, outcome = ${outcome}
        WHERE item_id = ${itemId(runId, step)} AND outcome IS NULL
      `.pipe(stored, Effect.mapError(failed("write")));
      yield* tell;
    }),
    runFailed: Effect.fn("AutomationInbox.runFailed")(
      function* ({ automationId, runId, step, reason, ...rest }) {
        const mask = yield* secrets;
        const isInDoubt =
          rest.failure.code === "agentMachineOff" ||
          (rest.failure.unsure === true && rest.failure.checkable !== true);
        const cause = causeOf(KnownSecrets.maskedFailure(mask, rest.failure), mask.text(reason));
        const body = yield* encodeEntry(
          maskedEntry(mask, {
            kind: "runFailed",
            ...rest,
            // An issue or a pull request is told by itself: each waits for its own answer. So is
            // what may have gone through, as a person looks there for each run.
            ...(rest.about === undefined && !isInDoubt ? { cause } : {}),
          }),
        );
        const now = yield* nowIso;
        yield* sql`
          INSERT INTO automation_inbox (
            item_id, automation_id, run_id, step, kind, body_json, created_at
          ) VALUES (
            ${failedId(runId)}, ${automationId}, ${runId}, ${step}, 'runFailed', ${body}, ${now}
          )
          ON CONFLICT (item_id) DO UPDATE SET
            run_id = excluded.run_id, step = excluded.step, body_json = excluded.body_json,
            created_at = excluded.created_at, done_at = NULL
        `;
        // It stopped: it no longer goes on by itself once the machine it waited for is back.
        yield* sql`
          UPDATE automation_inbox SET done_at = ${now}
          WHERE run_id = ${runId} AND done_at IS NULL
            AND json_extract(body_json, '$.waitsFor') IS NOT NULL
        `;
        return Effect.asVoid(tell);
      },
      Effect.mapError(failed("write")),
    ),
    runGoesOn: Effect.fn("AutomationInbox.runGoesOn")(
      function* (runId, { answer }) {
        yield* putAwayFailed(runId);
        if (answer !== null) {
          // The last answer counts: a server that stopped at the one before may not have used it.
          const own = `${answer.step}/`;
          yield* sql`
          UPDATE automation_intents SET body = json_set(body, '$.look', ${answer.said})
          WHERE run_id = ${runId} AND kind = ${SENDING}
            AND substr(step, 1, length(${own})) = ${own}
            AND json_extract(body, '$.look') IS NOT NULL
        `;
        }
        return Effect.asVoid(tell);
      },
      Effect.mapError(failed("write")),
    ),
    closeRequests: Effect.fn("AutomationInbox.closeRequests")(
      function* (runId) {
        yield* requestsClosed(runId);
        return Effect.asVoid(tell);
      },
      Effect.mapError(failed("write")),
    ),
    closeRun: Effect.fn("AutomationInbox.closeRun")(
      function* (runId) {
        yield* requestsClosed(runId);
        yield* sql`DELETE FROM automation_wakes WHERE run_id = ${runId}`;
        // What it was about to write hides nothing more; what it created is kept for good, and what
        // a person corrected as long as the run is, to be read and no longer written.
        yield* sql`
        DELETE FROM automation_intents
        WHERE run_id = ${runId} AND kind != ${FIX}
          AND NOT (kind = 'issueCreate' AND claimed IS NOT NULL)
      `;
        const mask = yield* secrets;
        for (const { step, body } of yield* fixesOf(runId)) {
          const values = KnownSecrets.maskedValues(mask, body.values);
          yield* sql`
          UPDATE automation_intents SET body = ${encodeFix({ ...body, values })}
          WHERE run_id = ${runId} AND step = ${step}
        `;
        }
        return Effect.asVoid(tell);
      },
      (effect) => stored(sql.withTransaction(effect)),
      Effect.mapError(failed("write")),
    ),
    wakeAt: Effect.fn("AutomationInbox.wakeAt")(function* (runId, step, at) {
      const rows = yield* sql<{ readonly wakeAt: string }>`
        INSERT INTO automation_wakes (run_id, step, wake_at) VALUES (${runId}, ${step}, ${at})
        ON CONFLICT (run_id, step) DO UPDATE SET wake_at = automation_wakes.wake_at
        RETURNING wake_at AS "wakeAt"
      `.pipe(stored, Effect.mapError(failed("write")));
      return rows[0]?.wakeAt ?? at;
    }),
    due: Effect.fn("AutomationInbox.due")(
      function* (now) {
        const wakes = yield* sql<{ readonly runId: string; readonly step: string }>`
        SELECT run_id AS "runId", step FROM automation_wakes WHERE wake_at <= ${now}
      `;
        const overdue = yield* sql<{ readonly runId: string; readonly step: string }>`
        SELECT run_id AS "runId", step FROM automation_inbox
        WHERE kind = 'approval' AND outcome IS NULL
          AND json_extract(body_json, '$.deadline') IS NOT NULL
          AND json_extract(body_json, '$.deadline') <= ${now}
      `;
        return { wakes, overdue };
      },
      Effect.mapError(failed("read")),
    ),
    deadlinesMoved: Effect.fn("AutomationInbox.deadlinesMoved")(
      function* (outage) {
        const open = yield* sql<{
          readonly id: string;
          readonly deadline: string;
          readonly createdAt: string;
        }>`
          SELECT item_id AS "id", json_extract(body_json, '$.deadline') AS "deadline",
            created_at AS "createdAt"
          FROM automation_inbox
          WHERE kind = 'approval' AND outcome IS NULL
            AND json_extract(body_json, '$.deadline') IS NOT NULL
        `;
        for (const { id, deadline, createdAt } of open) {
          const moved = deadlinePast(outage, deadline, createdAt);
          if (moved === deadline) continue;
          yield* sql`
            UPDATE automation_inbox SET body_json = json_set(body_json, '$.deadline', ${moved})
            WHERE item_id = ${id}
          `;
        }
        yield* tell;
      },
      (effect) => sql.withTransaction(effect),
      Effect.mapError(failed("write")),
    ),
    woke: Effect.fn("AutomationInbox.woke")(function* (runId, step) {
      yield* sql`DELETE FROM automation_wakes WHERE run_id = ${runId} AND step = ${step}`.pipe(
        Effect.mapError(failed("write")),
      );
    }),
    waitingForMachines: Effect.fn("AutomationInbox.waitingForMachines")(
      function* (now) {
        const away = yield* sql<{
          readonly runId: string;
          readonly automationId: string;
          readonly automationName: string;
          readonly detail: string;
          readonly since: number;
        }>`
          SELECT r.run_id AS "runId", a.automation_id AS "automationId",
                 a.name AS "automationName", r.detail, m.count AS "since"
          FROM workflow_runs r
          JOIN automations a ON r.workflow = ${AUTOMATION_PREFIX} || a.automation_id
          JOIN workflow_marks m ON m.run_id = r.run_id
          WHERE r.ended_at IS NULL AND r.status = 'waiting' AND r.detail LIKE 'away %'
            AND m.count > 0
            AND m.name = ${awayMark("")} || substr(r.detail, 6, instr(r.detail, char(10)) - 6)
        `;
        const open = yield* sql<{ readonly id: string }>`
          SELECT item_id AS "id" FROM automation_inbox
          WHERE done_at IS NULL AND kind = 'message'
            AND COALESCE(
              json_extract(body_json, '$.waitsFor'), json_extract(body_json, '$.mayStillWork')
            ) IS NOT NULL
        `;
        const mask = yield* secrets;
        // A workflow's run is told by the automation nearest above it that started it.
        const unstopped = yield* sql<{
          readonly runId: string;
          readonly automationId: string;
          readonly automationName: string;
          readonly step: string;
          readonly stepTitle: string | null;
          readonly machine: string;
          readonly notAsked: number | null;
          readonly since: string;
          readonly workflow: string;
          readonly above: string;
          readonly below: string | null;
        }>`
          WITH RECURSIVE up(run_id, above, below, depth) AS (
            SELECT DISTINCT r.run_id, r.run_id, NULL, 0
            FROM workflow_steps s JOIN workflow_runs r ON r.run_id = s.run_id
            WHERE r.status = 'cancelled'
              AND json_extract(s.failure_json, '$.code') = ${MAY_STILL_WORK}
            UNION ALL
            SELECT up.run_id, p.parent_run_id, p.parent_wait, up.depth + 1
            FROM up JOIN workflow_runs p ON p.run_id = up.above
            WHERE p.parent_run_id IS NOT NULL
          )
          SELECT s.run_id AS "runId", a.automation_id AS "automationId",
                 a.name AS "automationName", s.name AS "step",
                 json_extract(s.failure_json, '$.name') AS "machine",
                 MAX(s.ended_at, COALESCE(r.ended_at, s.ended_at)) AS "since",
                 json_extract(s.failure_json, '$.notAsked') AS "notAsked",
                 r.workflow, up.above, up.below,
                 (
                   SELECT json_extract(value, '$.title') FROM json_each(v.graph_json, '$.steps')
                   WHERE json_extract(value, '$.id') = s.name
                 ) AS "stepTitle"
          FROM up
          JOIN workflow_runs r ON r.run_id = up.run_id
          JOIN workflow_steps s ON s.run_id = up.run_id
            AND json_extract(s.failure_json, '$.code') = ${MAY_STILL_WORK}
          JOIN workflow_runs top ON top.run_id = up.above
          JOIN automations a ON top.workflow = ${AUTOMATION_PREFIX} || a.automation_id
          LEFT JOIN automation_versions v ON up.depth = 0
            AND v.automation_id = a.automation_id AND v.version = r.version
          ORDER BY up.depth
        `;
        const at = DateTime.toEpochMillis(DateTime.makeUnsafe(now));
        let told = false;
        const waiting = new Set<string>();
        for (const run of away) {
          const [step = "", machine = ""] = run.detail.slice("away ".length).split("\n");
          const id = itemId(run.runId, step);
          waiting.add(id);
          if (at - Number(run.since) < AWAY_SAID_AFTER_MS) continue;
          const body = yield* encodeEntry({
            kind: "message",
            text: `${run.automationName} waits for ${machine}, which is off. It goes on by itself once ${machine} is back.`,
            waitsFor: { machine },
          });
          const said = yield* sql`
            INSERT INTO automation_inbox (
              item_id, automation_id, run_id, step, kind, body_json, created_at
            ) VALUES (${id}, ${run.automationId}, ${run.runId}, ${step}, 'message', ${body}, ${now})
            ON CONFLICT (item_id) DO NOTHING RETURNING item_id
          `;
          told ||= said.length > 0;
        }
        for (const { runId, automationId, automationName, step, ...left } of unstopped) {
          const id = itemId(runId, `${step}:stop`);
          if (waiting.has(id)) continue;
          waiting.add(id);
          const since = DateTime.toEpochMillis(DateTime.makeUnsafe(left.since));
          if (at - since < UNSTOPPED_SAID_AFTER_MS) continue;
          const { above, below, machine } = left;
          const workflow = mask.text(left.workflow);
          const notAsked = left.notAsked === 1;
          const stopped =
            below === null
              ? `A run of ${automationName}`
              : `The workflow “${workflow}”, started by ${automationName},`;
          const body = yield* encodeEntry({
            kind: "message",
            text: notAsked
              ? `${stopped} was stopped, and a bot may still be at work on ${machine}. Look at its thread there: Yunoo does not stop it, since the turn at work may be someone else's.`
              : `${stopped} was stopped, and a bot may still be at work on ${machine}, which did not confirm that it stopped.`,
            mayStillWork: {
              machine,
              stepTitle: below === null ? (left.stepTitle ?? "") : step,
              ...(notAsked ? { notAsked } : {}),
              ...(below === null ? {} : { workflow: { name: workflow, runId } }),
            },
          });
          // An answer that came late changes what is said, but not of a message put away.
          const said = yield* sql`
            INSERT INTO automation_inbox (
              item_id, automation_id, run_id, step, kind, body_json, created_at
            ) VALUES (
              ${id}, ${automationId}, ${above}, ${below ?? step}, 'message', ${body}, ${now}
            )
            ON CONFLICT (item_id) DO UPDATE SET body_json = excluded.body_json
              WHERE done_at IS NULL AND body_json != excluded.body_json
            RETURNING item_id
          `;
          told ||= said.length > 0;
        }
        for (const item of open) {
          if (waiting.has(item.id)) continue;
          yield* sql`UPDATE automation_inbox SET done_at = ${now} WHERE item_id = ${item.id}`;
          told = true;
        }
        if (told) yield* tell;
      },
      Effect.mapError(failed("write")),
    ),
    pausedWorkflows: Effect.fn("AutomationInbox.pausedWorkflows")(
      function* (paused, now) {
        const open = yield* sql<{ readonly id: string }>`
          SELECT item_id AS "id" FROM automation_inbox
          WHERE done_at IS NULL AND kind = 'message'
            AND json_extract(body_json, '$.pausedWorkflow') IS NOT NULL
        `;
        let told = false;
        const waiting = new Set<string>();
        for (const { above, step, workflow, runId, pausedAt } of paused) {
          const [on] = yield* sql<{ readonly automationId: string; readonly stepTitle: string }>`
            SELECT a.automation_id AS "automationId", COALESCE((
              SELECT json_extract(value, '$.title') FROM json_each(v.graph_json, '$.steps')
              WHERE json_extract(value, '$.id') = ${step}
            ), '') AS "stepTitle"
            FROM workflow_runs r
            JOIN automations a ON r.workflow = ${AUTOMATION_PREFIX} || a.automation_id
            LEFT JOIN automation_versions v
              ON v.automation_id = a.automation_id AND v.version = r.version
            WHERE r.run_id = ${above} AND r.ended_at IS NULL
          `;
          if (on === undefined) continue;
          const id = itemId(above, `${step}:${runId}:${pausedAt}`);
          waiting.add(id);
          const body = yield* encodeEntry({
            kind: "message",
            text: `The workflow “${workflow}” is paused. The automation goes on once it is resumed.`,
            pausedWorkflow: { workflow, runId, stepTitle: on.stepTitle },
          });
          const said = yield* sql`
            INSERT INTO automation_inbox (
              item_id, automation_id, run_id, step, kind, body_json, created_at
            ) VALUES (${id}, ${on.automationId}, ${above}, ${step}, 'message', ${body}, ${now})
            ON CONFLICT (item_id) DO NOTHING RETURNING item_id
          `;
          told ||= said.length > 0;
        }
        for (const item of open) {
          if (waiting.has(item.id)) continue;
          yield* sql`UPDATE automation_inbox SET done_at = ${now} WHERE item_id = ${item.id}`;
          told = true;
        }
        if (told) yield* tell;
      },
      Effect.mapError(failed("write")),
    ),
    matching: Effect.fn("AutomationInbox.matching")(
      function* (automationId) {
        const rows = yield* sql<{ readonly url: string }>`
          SELECT url FROM automation_matching WHERE automation_id = ${automationId}
        `;
        return new Set(rows.map((row) => row.url));
      },
      Effect.mapError(failed("read")),
    ),
    matches: Effect.fn("AutomationInbox.matches")(
      function* (automationId, version, source, url, now) {
        const watches = yield* stillWatches(automationId, version);
        yield* now
          ? sql`
            INSERT INTO automation_matching (automation_id, source, url)
            SELECT ${automationId}, ${source}, ${url} WHERE ${watches}
            ON CONFLICT DO NOTHING
          `
          : sql`
            DELETE FROM automation_matching
            WHERE automation_id = ${automationId} AND url = ${url} AND ${watches}
          `;
      },
      Effect.mapError(failed("write")),
    ),
    noteChange: Effect.fn("AutomationInbox.noteChange")(
      function* (url, field, value) {
        yield* sql`
        INSERT INTO automation_changes (url, field, value, noted_at)
        VALUES (${url}, ${field}, ${value}, ${yield* nowIso})
        ON CONFLICT DO UPDATE SET noted_at = excluded.noted_at
      `;
      },
      stored,
      Effect.mapError(failed("write")),
    ),
    settleChange: Effect.fn("AutomationInbox.settleChange")(
      function* (url, field, values, made) {
        if (values.length === 0) return;
        const these = sql`url = ${url} AND field = ${field} AND value IN ${sql.in(values)}`;
        yield* made
          ? sql`UPDATE automation_changes SET confirmed = ${CHANGE.made}, noted_at = ${yield* nowIso} WHERE ${these}`
          : sql`DELETE FROM automation_changes WHERE ${these} AND confirmed = ${CHANGE.sent}`;
      },
      stored,
      Effect.mapError(failed("write")),
    ),
    foundChange: Effect.fn("AutomationInbox.foundChange")(
      function* (url, field, values) {
        const at = yield* nowIso;
        for (const value of values) {
          yield* sql`
          INSERT INTO automation_changes (url, field, value, noted_at, confirmed)
          VALUES (${url}, ${field}, ${value}, ${at}, ${CHANGE.found})
          ON CONFLICT DO UPDATE SET confirmed = excluded.confirmed WHERE confirmed = ${CHANGE.sent}
        `;
        }
      },
      (effect) => stored(sql.withTransaction(effect)),
      Effect.mapError(failed("write")),
    ),
    changesAmong: Effect.fn("AutomationInbox.changesAmong")(
      function* (urls) {
        // A write still unsettled after an hour was stopped and never resumed.
        const now = DateTime.toEpochMillis(yield* DateTime.now);
        const ago = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(now - ms));
        yield* sql`
          DELETE FROM automation_changes
          WHERE noted_at < ${ago(CHANGE_HELD_AT_MOST_MS)}
            OR (confirmed = ${CHANGE.sent} AND noted_at < ${ago(UNSETTLED_HELD_MS)})
            OR (
              noted_at < ${ago(CHANGE_HELD_MS)} AND NOT EXISTS (
                SELECT 1 FROM automation_watches w
                LEFT JOIN automation_watch_sources s ON s.automation_id = w.automation_id
                WHERE (w.since IS NULL OR w.since <= automation_changes.noted_at)
                  AND (s.read_at IS NULL OR s.read_at < automation_changes.noted_at)
                  AND (w.settled = 0 OR s.source IS NOT NULL)
              )
            )
        `;
        if (urls.length === 0) return new Map<string, ChangeTrace>();
        const rows = yield* sql<{
          readonly url: string;
          readonly field: string;
          readonly value: string;
          readonly at: string;
          readonly confirmed: number;
        }>`
          SELECT url, field, value, noted_at AS "at", confirmed
          FROM automation_changes WHERE url IN ${sql.in(urls)}
        `;
        return new Map(
          rows.map((row) => [
            changeKey(row.url, row.field, row.value),
            { at: row.at, isAnswered: Number(row.confirmed) === CHANGE.made },
          ]),
        );
      },
      Effect.mapError(failed("read")),
    ),
    dropChange: Effect.fn("AutomationInbox.dropChange")(
      function* (url, field, value, readAt) {
        const settledBefore = DateTime.formatIso(
          DateTime.makeUnsafe(Date.parse(readAt) - WRITE_AT_MOST_MS),
        );
        // One the read may have come before is still to be seen.
        yield* sql`
          DELETE FROM automation_changes
          WHERE url = ${url} AND field = ${field} AND value = ${value}
            AND ((confirmed = 1 AND noted_at < ${readAt}) OR noted_at < ${settledBefore})
        `;
      },
      Effect.mapError(failed("write")),
    ),
    forgetIssues: Effect.fn("AutomationInbox.forgetIssues")(
      function* (automationId) {
        yield* automationId === null
          ? sql`DELETE FROM automation_matching`
          : sql`DELETE FROM automation_matching WHERE automation_id = ${automationId}`;
        yield* automationId === null
          ? sql`DELETE FROM automation_baselines`
          : sql`DELETE FROM automation_baselines WHERE automation_id = ${automationId}`;
      },
      Effect.mapError(failed("write")),
    ),
    item: Effect.fn("AutomationInbox.item")(function* (id) {
      const rows = yield* select(sql`COALESCE(t.first, i.item_id) = ${id}`);
      return rows[0] === undefined ? undefined : toItem(rows[0]);
    }),
    inDoubt: Effect.fn("AutomationInbox.inDoubt")(
      function* (ids) {
        if (ids.length === 0) return [];
        return yield* sql<{ readonly id: string; readonly runId: string; readonly step: string }>`
          SELECT item_id AS id,
            COALESCE(json_extract(body_json, '$.mayStillWork.workflow.runId'), run_id) AS "runId",
            CASE WHEN json_extract(body_json, '$.mayStillWork.workflow') IS NULL THEN step
              ELSE json_extract(body_json, '$.mayStillWork.stepTitle') END AS "step"
          FROM automation_inbox
          WHERE item_id IN ${sql.in(ids)} AND done_at IS NULL
            AND json_extract(body_json, '$.mayStillWork') IS NOT NULL
        `;
      },
      Effect.mapError(failed("read")),
    ),
    done: Effect.fn("AutomationInbox.done")(
      function* (ids, by = "person") {
        if (ids.length === 0) return;
        if (by === "person") yield* nameDown(ids);
        yield* joinFailed(ids);
        // An approval leaves the list by its answer, never by being put away.
        yield* sql`
          UPDATE automation_inbox SET done_at = ${yield* nowIso},
            body_json = CASE WHEN kind = 'failure' AND ${by} = 'person'
              THEN json_set(body_json, '$.putAway', json((
                SELECT json_group_array(json_extract(value, '$.watches'))
                FROM json_each(body_json, '$.down')
              ))) ELSE body_json END
          WHERE item_id IN ${sql.in(ids)} AND kind != 'approval' AND done_at IS NULL
            AND (${by} = 'person' OR json_extract(body_json, '$.mayStillWork') IS NULL)
        `;
        // The messages put away are kept a while, the newest first, and then go.
        yield* sql`
          DELETE FROM automation_inbox WHERE kind != 'approval' AND done_at IS NOT NULL
            AND json_extract(body_json, '$.putAway') IS NULL
            AND item_id NOT IN (
              SELECT item_id FROM automation_inbox
              WHERE kind != 'approval' AND done_at IS NOT NULL
              ORDER BY done_at DESC LIMIT ${MESSAGES_KEPT}
            )
        `;
        yield* tell;
      },
      (effect) => sql.withTransaction(effect),
      Effect.mapError(failed("write")),
    ),
    watch: Effect.fn("AutomationInbox.watch")(
      function* (automationId, version) {
        const watches =
          version === undefined ? sql`TRUE` : yield* stillWatches(automationId, version);
        const [row] = yield* sql`
          SELECT w.marker_at AS "at", w.marker_ids_json AS "ids", w.since, w.settled,
                 b.complete, b.at AS "knownAt"
          FROM automation_watches w
          LEFT JOIN automation_baselines b ON b.automation_id = w.automation_id
          WHERE w.automation_id = ${automationId} AND ${watches}
        `.pipe(Effect.flatMap(decodeWatches));
        if (row === undefined) return undefined;
        // Marks beside a row not settled are from before a pause made on the version before.
        const sources = yield* sql`
          SELECT source, marker_at AS "at", marker_ids_json AS "ids", looked_json AS "looked",
                 placed, complete, known_at AS "knownAt", down_since AS "downSince",
                 absent_reads AS "absentReads"
          FROM automation_watch_sources
          WHERE automation_id = ${automationId} AND ${row.settled} = 1
        `.pipe(Effect.flatMap(decodeSources));
        return {
          since: row.since,
          settled: row.settled === 1,
          start: {
            marker: { at: row.at, ids: row.ids },
            complete: row.complete === 1,
            knownAt: row.knownAt ?? row.at,
          },
          sources: new Map(
            sources.map(({ source, at, ids, placed, complete, ...mark }) => [
              source,
              { ...mark, marker: { at, ids }, placed: placed === 1, complete: complete === 1 },
            ]),
          ),
        };
      },
      Effect.mapError(failed("read")),
    ),
    watchFrom: Effect.fn("AutomationInbox.watchFrom")(
      function* (automationId, version, since) {
        const watches = yield* stillWatches(automationId, version);
        yield* sql`
          INSERT INTO automation_watches (automation_id, marker_at, marker_ids_json, since, settled)
          SELECT ${automationId}, ${since}, '[]', ${since}, 0 WHERE ${watches}
          ON CONFLICT (automation_id) DO NOTHING
        `;
      },
      Effect.mapError(failed("write")),
    ),
    placeSources: Effect.fn("AutomationInbox.placeSources")(
      function* (automationId, version, read, at, sources, matching) {
        const watches = yield* stillWatches(automationId, version);
        const taken = yield* read === undefined
          ? sql`
            INSERT INTO automation_watches (
              automation_id, marker_at, marker_ids_json, since, settled
            )
            SELECT ${automationId}, ${at}, '[]', ${at}, 1
            WHERE ${watches}
            ON CONFLICT (automation_id) DO NOTHING RETURNING 1
          `
          : sql`
            UPDATE automation_watches SET settled = 1
            WHERE automation_id = ${automationId} AND since IS ${read.since}
              AND settled = ${read.settled ? 1 : 0} AND ${watches}
            RETURNING 1
          `;
        if (taken.length === 0) return false;
        if (read === undefined) {
          yield* sql`DELETE FROM automation_matching WHERE automation_id = ${automationId}`;
        }
        if (read?.settled !== true) {
          yield* sql`DELETE FROM automation_watch_sources WHERE automation_id = ${automationId}`;
        }
        for (const [source, mark] of sources) {
          yield* sql`
            INSERT INTO automation_watch_sources (
              automation_id, source, marker_at, marker_ids_json, looked_json, placed, complete,
              known_at, read_at
            ) VALUES (
              ${automationId}, ${source}, ${mark.marker.at}, ${encodeIds(mark.marker.ids)}, '[]',
              ${mark.placed ? 1 : 0}, ${mark.complete ? 1 : 0}, ${mark.knownAt}, NULL
            )
            ON CONFLICT (automation_id, source) DO UPDATE SET
              marker_at = excluded.marker_at, marker_ids_json = excluded.marker_ids_json,
              placed = excluded.placed, complete = excluded.complete, known_at = excluded.known_at
            WHERE automation_watch_sources.placed = 0
          `;
        }
        // What the version before goes by, for changed issues.
        yield* sql`
          INSERT INTO automation_baselines (automation_id, complete, at)
          SELECT automation_id, MIN(complete), MAX(known_at) FROM automation_watch_sources
          WHERE automation_id = ${automationId} GROUP BY automation_id
          ON CONFLICT (automation_id) DO UPDATE SET complete = excluded.complete, at = excluded.at
        `;
        for (const { source, url } of matching) {
          yield* sql`
            INSERT INTO automation_matching (automation_id, source, url)
            VALUES (${automationId}, ${source}, ${url})
            ON CONFLICT DO NOTHING
          `;
        }
        return true;
      },
      (effect) => sql.withTransaction(effect),
      Effect.mapError(failed("write")),
    ),
    moveSource: Effect.fn("AutomationInbox.moveSource")(
      function* (automationId, version, source, read, next) {
        yield* sql`
          UPDATE automation_watch_sources
          SET marker_at = ${next.marker.at}, marker_ids_json = ${encodeIds(next.marker.ids)},
            looked_json = ${encodeIds(next.looked)}
          WHERE automation_id = ${automationId} AND source = ${source}
            AND marker_at = ${read.marker.at} AND marker_ids_json = ${encodeIds(read.marker.ids)}
            AND EXISTS (
              SELECT 1 FROM automations
              WHERE automation_id = ${automationId} AND published_version = ${version}
                AND (enabled = 1 OR paused_by = 'starts')
            )
        `;
      },
      Effect.mapError(failed("write")),
    ),
    readUpTo: Effect.fn("AutomationInbox.readUpTo")(
      function* (automationId, version, at) {
        const watches = yield* stillWatches(automationId, version);
        // Only past something: every read would write otherwise.
        yield* sql`
          UPDATE automation_watches SET marker_at = ${at}, marker_ids_json = '[]'
          WHERE automation_id = ${automationId} AND settled = 1 AND marker_at < ${at}
            AND EXISTS (
              SELECT 1 FROM automation_watch_sources s
              WHERE s.automation_id = ${automationId} AND s.marker_at > automation_watches.marker_at
            )
            AND ${watches}
        `;
      },
      Effect.mapError(failed("write")),
    ),
    sourcesRead: Effect.fn("AutomationInbox.sourcesRead")(
      function* (automationId, sources, at) {
        if (sources.length === 0) return;
        // Only when a change is there to be read: every read would write otherwise.
        yield* sql`
          UPDATE automation_watch_sources SET read_at = ${at}
          WHERE automation_id = ${automationId} AND source IN ${sql.in(sources)}
            AND EXISTS (
              SELECT 1 FROM automation_changes c
              WHERE c.noted_at >= COALESCE(automation_watch_sources.read_at, '')
            )
        `;
      },
      Effect.mapError(failed("write")),
    ),
    noteSource: Effect.fn("AutomationInbox.noteSource")(
      function* (automationId, source, note) {
        yield* sql`
          UPDATE automation_watch_sources
          SET ${"absentReads" in note ? sql`absent_reads = ${note.absentReads}` : sql`down_since = ${note.downSince}`}
          WHERE automation_id = ${automationId} AND source = ${source}
        `;
      },
      Effect.mapError(failed("write")),
    ),
    forgetSource: Effect.fn("AutomationInbox.forgetSource")(
      function* (automationId, source) {
        for (const table of ["automation_watch_sources", "automation_matching"]) {
          yield* sql`
            DELETE FROM ${sql(table)} WHERE automation_id = ${automationId} AND source = ${source}
          `;
        }
      },
      (effect) => sql.withTransaction(effect),
      Effect.mapError(failed("write")),
    ),
    intend: Effect.fn("AutomationInbox.intend")(function* (input) {
      yield* sql`
        INSERT INTO automation_intents (
          run_id, step, automation_id, kind, target, body, after, after_at, created_at
        ) VALUES (
          ${input.runId}, ${input.step}, ${input.automationId}, ${input.intent.kind},
          ${input.intent.target}, ${input.intent.body}, ${input.intent.after},
          ${input.intent.afterAt}, ${yield* nowIso}
        )
        ON CONFLICT (run_id, step) DO NOTHING
      `.pipe(stored, Effect.mapError(failed("write")));
      yield* sql`
        INSERT INTO automation_intents (run_id, step, automation_id, kind, target, body, created_at)
        VALUES (
          ${input.runId}, ${sendingStep(input.step)}, ${input.automationId}, ${SENDING}, '',
          ${encodeSending({ writer: input.writer ?? null, look: null })}, ${yield* nowIso}
        )
        ON CONFLICT (run_id, step) DO NOTHING
      `.pipe(stored, Effect.mapError(failed("write")));
    }),
    isIntended: Effect.fn("AutomationInbox.isIntended")(function* (runId, step) {
      const rows = yield* sql`
        SELECT 1 FROM automation_intents WHERE run_id = ${runId} AND step = ${step}
      `.pipe(Effect.mapError(failed("read")));
      return rows.length > 0;
    }),
    attempt: Effect.fn("AutomationInbox.attempt")(function* (runId, step) {
      const rows = yield* sql`
        UPDATE automation_intents SET tries = tries + 1
        WHERE run_id = ${runId} AND step = ${step}
        RETURNING kind, target, body, after, after_at AS "afterAt", tries - 1 AS "tries", claimed,
          attempted_at AS "sentAt",
          (
            SELECT note.body FROM automation_intents note
            WHERE note.run_id = ${runId} AND note.step = ${sendingStep(step)}
          ) AS "sending"
      `.pipe(stored, Effect.flatMap(decodeAttempts), Effect.mapError(failed("write")));
      const row = rows[0];
      if (row === undefined) {
        return yield* new AutomationStorageError({ operation: "read", cause: "no intent" });
      }
      const { tries, claimed, sentAt, sending, ...intent } = row;
      return {
        intent,
        tries,
        claimed,
        sending: { at: sentAt, writer: sending?.writer ?? null, look: sending?.look ?? null },
      };
    }),
    sent: Effect.fn("AutomationInbox.sent")(function* (runId, step, writer) {
      const sending: Sending = { at: yield* nowIso, writer: writer ?? null, look: null };
      yield* setSending(runId, step, sending);
      return sending;
    }),
    setSending,
    noteValues: Effect.fn("AutomationInbox.noteValues")(
      function* (automationId, runId, step, values) {
        const body = encodeValues(values);
        yield* setNote({ automationId, runId, step: valuesStep(step), kind: VALUES, body });
      },
    ),
    notedValues: Effect.fn("AutomationInbox.notedValues")(
      function* (runId, step) {
        const rows = yield* decodeValues(
          yield* sql`
          SELECT body FROM automation_intents
          WHERE run_id = ${runId} AND step = ${valuesStep(step)}
        `,
        );
        return rows[0]?.body ?? null;
      },
      Effect.mapError(failed("read")),
    ),
    fix: Effect.fn("AutomationInbox.fix")(function* (automationId, runId, step, values) {
      const before = yield* fixOf(runId, step);
      const body = encodeFix({
        count: (before?.count ?? 0) + 1,
        values: { ...before?.values, ...values },
      });
      yield* setNote({ automationId, runId, step: fixStep(step), kind: FIX, body });
    }),
    fixOf,
    isApproved: Effect.fn("AutomationInbox.isApproved")(function* (runId) {
      const rows = yield* sql`
        SELECT 1 FROM automation_inbox
        WHERE run_id = ${runId} AND kind = 'approval' AND outcome = 'approved' LIMIT 1
      `.pipe(Effect.mapError(failed("read")));
      return rows.length > 0;
    }),
    claim: Effect.fn("AutomationInbox.claim")(function* (runId, step, item, server) {
      const claimed = server === null ? item : `${server} ${item}`;
      // An earlier version noted the number alone.
      const rows = yield* sql`
        UPDATE automation_intents SET claimed = ${claimed}
        WHERE run_id = ${runId} AND step = ${step} AND claimed IS NULL
          AND NOT EXISTS (
            SELECT 1 FROM automation_intents WHERE claimed IN ${sql.in([claimed, item])}
          )
        RETURNING 1
      `.pipe(stored, Effect.mapError(failed("write")));
      return rows.length > 0;
    }),
    createdAmong: Effect.fn("AutomationInbox.createdAmong")(
      function* (project, issues) {
        if (issues.length === 0) return new Set<string>();
        const urls = issues.map((issue) => issue.url);
        const made = yield* sql<{ readonly url: string }>`
        SELECT url FROM automation_made WHERE url IN ${sql.in(urls)}
      `;
        // Pending: a step tried to create it and has not claimed it, in a run still open or one
        // stopped meanwhile, whose notes go once that step is over.
        const rows = yield* sql<{
          readonly claimed: string | null;
          readonly body: string;
          readonly after: string | null;
          readonly attemptedAt: string | null;
        }>`
        SELECT i.claimed, i.body, i.after, i.attempted_at AS "attemptedAt"
        FROM automation_intents i
        WHERE i.kind = 'issueCreate' AND (
          i.claimed IN ${sql.in(issues.map((issue) => issue.url))}
          OR (
            i.claimed IS NULL AND i.target = ${project} AND i.tries > 0
            AND EXISTS (
              SELECT 1 FROM workflow_runs r
              WHERE r.run_id = i.run_id AND (r.ended_at IS NULL OR r.status = 'cancelled')
            )
          )
        )
      `;
        const created = new Set([
          ...made.map((row) => row.url),
          ...rows.flatMap((row) => (row.claimed === null ? [] : [row.claimed])),
        ]);
        for (const row of rows) {
          if (row.claimed !== null || row.attemptedAt === null) continue;
          // What it made is the first issue of its title after the one it noted: one, not every
          // later issue of that title, and made about when it last tried, not long after.
          const tried = Date.parse(row.attemptedAt);
          const noted = issues.findIndex((issue) => issue.url === row.after);
          const newer = issues.slice(0, noted < 0 ? issues.length : noted);
          const madeHere = newer
            .filter(
              (issue) =>
                issue.title === row.body &&
                Math.abs(Date.parse(issue.createdAt) - tried) <= PENDING_HIDES_AT_MOST_MS,
            )
            .at(-1);
          if (madeHere !== undefined) created.add(madeHere.url);
        }
        return created;
      },
      Effect.mapError(failed("read")),
    ),
    made: Effect.fn("AutomationInbox.made")(function* (url) {
      yield* sql`
        INSERT INTO automation_made (url, made_at) VALUES (${url}, ${yield* nowIso})
        ON CONFLICT (url) DO NOTHING
      `.pipe(stored, Effect.mapError(failed("write")));
    }),
    forgetMade: Effect.fn("AutomationInbox.forgetMade")(
      function* (before) {
        // Written to be deleted: a full disk takes a statement that changes nothing.
        yield* sql`
          INSERT INTO automation_made (url, made_at) VALUES ('', '') ON CONFLICT (url) DO NOTHING
        `;
        yield* sql`DELETE FROM automation_made WHERE made_at < ${before}`;
        yield* sql`
        DELETE FROM automation_intents
        WHERE kind = 'issueCreate' AND claimed IS NOT NULL AND created_at < ${before}
      `;
        yield* sql`
          DELETE FROM automation_intents
          WHERE kind = ${FIX} AND created_at < ${before}
            AND NOT EXISTS (
              SELECT 1 FROM workflow_runs WHERE workflow_runs.run_id = automation_intents.run_id
            )
        `;
      },
      (effect) => sql.withTransaction(effect),
      Effect.mapError(failed("write")),
    ),
    watchFailed: Effect.fn("AutomationInbox.watchFailed")(
      function* (failure) {
        if (failure.automations.length === 0) return;
        const theirs = new Set<string>(failure.automations.map(({ id }) => id));
        const before = yield* failing;
        // What was put away and is over since goes before this failure is counted.
        yield* settle(failure.account, before);
        for (const { id } of failure.automations) {
          // Not one paused or deleted while it was read: nothing would clear its failure.
          yield* sql`
          INSERT INTO automation_failures (automation_id, failure, account, failing_since)
          SELECT automation_id, ${failure.trouble}, ${failure.account}, ${failure.at}
          FROM automations
          WHERE automation_id = ${id} AND (enabled = 1 OR paused_by = 'starts')
          ON CONFLICT (automation_id) DO UPDATE SET
            failure = excluded.failure, account = excluded.account
        `;
        }
        const now = yield* failing;
        const left = before.filter(
          (row) => theirs.has(row.automationId) && row.account !== failure.account,
        );
        for (const account of new Set(left.map((row) => row.account))) yield* settle(account, now);

        const runId = watchOf(failure.account);
        const open = yield* openOf(failure.account);
        const isNamed = (entry: { readonly down?: Down }, watches: string) =>
          entry.down?.some((each) => each.watches === watches) === true;
        const waiting = now.filter((row) => theirs.has(row.automationId));
        const silent = new Set<string>();
        const putAway = [];
        for (const { id, entry } of yield* putAwayOf(failure.account)) {
          // One that joined late is named nowhere: down for another reason, it is told of that.
          const leaves = waiting.filter(
            ({ watches }) =>
              entry.putAway?.includes(watches) === true &&
              !isNamed(entry, watches) &&
              !isSameReason(entry.trouble, failure.trouble),
          );
          const still = (entry.putAway ?? []).filter(
            (watches) => !leaves.some((row) => row.watches === watches),
          );
          if (leaves.length > 0) {
            const body = yield* encodeEntry({ ...entry, putAway: still });
            yield* sql`UPDATE automation_inbox SET body_json = ${body} WHERE item_id = ${id}`;
          }
          putAway.push({ id, entry: { ...entry, putAway: still } });
          if (PASSING.has(entry.trouble) && !PASSING.has(failure.trouble)) continue;
          for (const watches of still) silent.add(watches);
        }
        const { workedAt } = failure;
        const same =
          workedAt === undefined
            ? undefined
            : putAway.find(
                ({ entry }) =>
                  isSameReason(entry.trouble, failure.trouble) &&
                  entry.spreadAt !== undefined &&
                  workedAt <= entry.spreadAt,
              );
        const isTold = (watches: string) => open !== undefined && isNamed(open.entry, watches);
        const down = waiting.filter((row) => !silent.has(row.watches));
        const joins = same === undefined ? [] : down.filter((row) => !isTold(row.watches));
        if (same !== undefined && joins.length > 0) {
          const body = yield* encodeEntry({
            ...same.entry,
            putAway: [...same.entry.putAway, ...new Set(joins.map(({ watches }) => watches))],
          });
          yield* sql`UPDATE automation_inbox SET body_json = ${body} WHERE item_id = ${same.id}`;
        }
        const told = down.filter((row) => !joins.includes(row));
        const [first] = told;
        if (first === undefined) return;
        if (open === undefined && PASSING.has(failure.trouble)) {
          const since = Math.min(...told.map((row) => Date.parse(row.since)));
          if (Date.parse(failure.at) - since < SHORT_OUTAGE_MS) return;
        }
        const known = open?.entry;
        const adds = [...new Set(told.map((row) => row.watches))]
          .filter((watches) => !isTold(watches))
          .map((watches) => ({ watches, project: failure.project }));
        // An earlier version did not note which project each name stands for.
        const isOlder = known !== undefined && known.down === undefined;
        const allDown = [...(known?.down ?? []), ...adds];
        const body = yield* encodeEntry({
          kind: "failure",
          service: failure.service,
          trouble: failure.trouble,
          items: failure.items,
          ...(isOlder
            ? {
                projects: [...new Set([...known.projects, failure.project])],
                automations: namesOf(now, failure.account),
              }
            : {
                projects: projectsOf(allDown),
                automations: namesOf(now, failure.account, allDown),
                down: allDown,
                spreadAt: adds.length > 0 ? failure.at : (known?.spreadAt ?? failure.at),
              }),
          ...(failure.gone === undefined ? {} : { gone: failure.gone }),
        });
        if (open === undefined) {
          yield* sql`
          INSERT INTO automation_inbox (
            item_id, automation_id, run_id, step, kind, body_json, created_at
          ) VALUES (
            ${itemId(runId, failure.at)}, ${first.automationId}, ${runId}, 'watch',
            'failure', ${body}, ${failure.at}
          )
          ON CONFLICT (item_id) DO NOTHING
        `;
        } else {
          yield* sql`UPDATE automation_inbox SET body_json = ${body} WHERE item_id = ${open.id}`;
        }
        yield* tell;
      },
      // What is put away meanwhile would be written over, and told again.
      (effect) => sql.withTransaction(effect),
      Effect.mapError(failed("write")),
    ),
    settleAll: Effect.gen(function* () {
      const accounts = yield* sql<{ readonly account: string }>`
        SELECT DISTINCT substr(run_id, ${watchOf("").length + 1}) AS "account"
        FROM automation_inbox
        WHERE kind = 'failure'
          AND (done_at IS NULL OR json_extract(body_json, '$.putAway') IS NOT NULL)
      `;
      if (accounts.length === 0) return;
      const now = yield* failing;
      for (const { account } of accounts) yield* settle(account, now);
    }).pipe(
      (effect) => sql.withTransaction(effect),
      Effect.mapError(failed("write")),
      Effect.withSpan("AutomationInbox.settleAll"),
    ),
    watchRecovered: Effect.fn("AutomationInbox.watchRecovered")(function* (automationIds) {
      if (automationIds.length === 0) return [];
      // A state gone stays gone however well the service answers.
      const these = sql`automation_id IN ${sql.in(automationIds)} AND account NOT LIKE ${`${TARGET_ACCOUNT}%`}`;
      const cleared = yield* sql<{ readonly id: AutomationId }>`
        SELECT automation_id AS "id" FROM automation_failures WHERE ${these}
      `.pipe(Effect.mapError(failed("read")));
      yield* clearFailures(these);
      return cleared.map((row) => row.id);
    }),
    targetFound: Effect.fn("AutomationInbox.targetFound")(function* (automationId) {
      yield* clearFailures(sql`account = ${targetAccount(automationId)}`);
    }),
    cannotRead: Effect.fn("AutomationInbox.cannotRead")(
      function* (automationId) {
        const failures = yield* sql`
          SELECT 1 FROM automation_failures
          WHERE automation_id = ${automationId} AND account != ${targetAccount(automationId)}
        `;
        return failures.length > 0;
      },
      Effect.mapError(failed("read")),
    ),
    forgetPlace,
    forgetWatch: Effect.fn("AutomationInbox.forgetWatch")(function* (automationId) {
      yield* forgetPlace(automationId);
      // Nor does a start it was trying again: on again, it starts from then.
      yield* (
        automationId === null
          ? sql`DELETE FROM automation_retries`
          : sql`DELETE FROM automation_retries WHERE automation_id = ${automationId}`
      ).pipe(Effect.mapError(failed("write")));
      // Off, it reads nothing: a failure it had no longer stands.
      yield* clearFailures(
        automationId === null ? sql`1 = 1` : sql`automation_id = ${automationId}`,
      );
    }),
    // Subscribed before the first read, so a change in between is not missed.
    list: Stream.unwrap(
      Effect.map(PubSub.subscribe(changed), (subscription) =>
        Stream.concat(Stream.make(undefined), Stream.fromSubscription(subscription)).pipe(
          Stream.mapEffect(() => read),
        ),
      ),
    ),
  });
});

export const layer = Layer.effect(AutomationInbox, make);

/** What a workflow makes, kept so it starts no automation. */
export const layerWorkflowCreations = Layer.effect(
  WorkflowCreations,
  Effect.map(AutomationInbox, (inbox) =>
    WorkflowCreations.of({
      made: Effect.fn("WorkflowCreations.made")(function* (url) {
        yield* inbox.made(url).pipe(Effect.ignore);
      }),
    }),
  ),
).pipe(Layer.provide(layer));
