import {
  BotId,
  CommandId,
  type Automation,
  type AutomationChanged,
  type AutomationAnswerInput,
  AutomationCall,
  AutomationAnswerClosedError,
  AutomationConflictError,
  type AutomationDeleteInput,
  type AutomationDeleteResult,
  AutomationEventAbout,
  type AutomationEventsInput,
  type AutomationEventsResult,
  AutomationGraphError,
  EMPTY_AUTOMATION_GRAPH,
  automationGraphText,
  type AutomationGraph,
  AutomationTrigger,
  AutomationId,
  type AutomationListResult,
  type AutomationInboxDoneInput,
  type AutomationInboxList,
  type AutomationProblem,
  AutomationPausedError,
  AutomationLossError,
  type AutomationPublishInput,
  type AutomationPublishLoss,
  AutomationRunError,
  AutomationRunInput,
  type AutomationRunNowInput,
  type AutomationRunNowResult,
  type AutomationExamples,
  type AutomationExamplesInput,
  AutomationTryItem,
  type AutomationTryInput,
  type AutomationTryResult,
  type AutomationTryStep,
  type AutomationSetEnabledInput,
  type AutomationsPaused,
  type AutomationsResumed,
  type AutomationSummary,
  AutomationsDisabledError,
  AutomationNotFoundError,
  AutomationStorageError,
  takesTaskCalls,
  managedPolicyDeniedMessage,
  TRIGGER_BODY,
  usesTriggerBody,
  whileRunningOf,
  ThreadId,
  type ScheduledTaskId,
  WorkflowStepStartingError,
} from "@yunoo/contracts";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Hex from "effect/encoding/Hex";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import type * as Statement from "effect/sql/Statement";
import * as Stream from "effect/Stream";

import { nextScheduledRunAt } from "../scheduledTasks/Schedule.ts";
import * as ScheduledTaskService from "../scheduledTasks/ScheduledTaskService.ts";
import {
  type ForgeSource,
  Issue,
  type PullRequest,
  readingOnly,
  readingOwn,
  WorkflowForge,
  WorkflowForgeError,
} from "../workflows/WorkflowForge.ts";
import * as ServerSettings from "../serverSettings.ts";
import { ServerStop } from "../serverStop.ts";
import { isOutageCause, makeTimeBack, StorageHealth, UNSAVED } from "../workflows/storageWait.ts";
import { END_STEP, engineTag } from "../workflows/workflow.ts";
import { WorkflowDefinitions, type WorkflowHealth } from "../workflows/WorkflowRuntime.ts";
import * as Workflows from "../workflows/Workflows.ts";
import * as AutomationInbox from "./AutomationInbox.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as Automations from "./Automations.ts";
import { droppedByPublishing, pausedByBot, waitingCalls } from "./taskStore.ts";
import { exampleOf, withoutKey } from "./exampleCall.ts";
import {
  itemAt,
  kindOf,
  readOf,
  suits,
  thingOf,
  startUse,
  tryGraph,
  tryItems,
  writesOutside,
} from "./automationTry.ts";
import { filterMismatch, itemOf, type Mismatch } from "./automationValues.ts";
import { failingStarts, type Pass, type Span } from "./failingStarts.ts";
import { CAME_PER_HOUR, lastStartAt, nextBatch, STARTS_PER_HOUR } from "./heldPace.ts";
import { causeOf } from "./stepFailures.ts";
import * as KnownSecrets from "../secrets/KnownSecrets.ts";
import * as Bots from "../bots/Bots.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import { isProjectPath } from "../workflows/WorkflowAgents.ts";

type RunError = Automations.AutomationError | AutomationPausedError | AutomationRunError;
/** A run for real with all it needs: the try it does, and the version that try's person saw. */
type TriedRun = Required<AutomationRunNowInput>;
/** What a try was on, for the run for real it allows. */
interface Try {
  readonly automation: AutomationId;
  /** The address of its issue or pull request, or the digest of its call; null for neither. */
  on: string | null;
  /** What tells that thing from another, whatever its address became. */
  thing: string | null;
  /** The digest of what the automation read of its item. */
  readonly read: string | null;
  /** The digest of the graph it walked. */
  readonly graph: string;
  /** A step could not be tried: what comes after it was not shown. */
  readonly stopped: boolean;
  /** The last run there was, whose call it may be on. */
  readonly lastRun: string | null;
  /** Another try of the same thing was run for real since, or may have been. */
  used: boolean;
}
type CallError = AutomationRunError | AutomationStorageError | Workflows.WorkflowError;

/**
 * What a call did. `held`: it waits, behind the starts kept since the automation paused by itself;
 * `heldFull`: too many wait. `skipped`: a run was going on, and a start then is skipped.
 * `unsigned`: the version published meanwhile refuses it. `paused` and `gone`: off or deleted.
 * `stopping`: the server stops before its turn came, so nothing of it is stored.
 */
export type CallOutcome =
  | "started"
  | "held"
  | "heldFull"
  | "unsigned"
  | "skipped"
  | "queueFull"
  | "duplicate"
  | "paused"
  | "gone"
  | "stopping";

/** A call as one version of the automation reads it. */
interface ReadCall {
  readonly call: AutomationCall;
  /** Null for one that is always new. */
  readonly callKey: string | null;
  readonly sameFor: Duration.Duration;
}

/** The version a call reaches: a paused one still takes calls when it paused by itself. */
export const takesCalls = (version: Automations.NewestVersion | undefined) =>
  version?.graph.trigger?.type === "webhook" && (version.enabled || version.pausedByStarts);

/** Why a run that still waited its turn was stopped, as the engine keeps it. */
export const PAUSED_BEFORE_START = "The automation was paused before this run started.";

/** Why a call started nothing. */
export type CallCode =
  | "tooManyCalls"
  | "badSignature"
  | "off"
  | "couldNotStart"
  | "duplicate"
  /** As many starts as can be are kept already while it is paused: `count` of them, when known. */
  | "heldFull";

/** Why a start did not happen; a service's own trouble also stands as one. */
type EventCode =
  | CallCode
  /** A run was going on, and the automation skips a start then. */
  | "running"
  /** `count` runs already waited. */
  | "queueFull"
  /** `count` starts kept while it was paused were dropped. */
  | "dropped"
  /** `item` no longer is what starts it: its `field` had to be `name`. */
  | "noLongerMatches"
  | "pausedBeforeStart"
  /** The bot `name` paused it. */
  | "pausedByBot"
  /** Paused, but a run that waited could not be stopped: it may still run. */
  | "notStopped"
  /** Paused after `count` starts in an hour, its own or those of every automation here. */
  | "tooManyStarts"
  | "tooManyStartsHere"
  /** Published, it no longer checks signatures, or no longer starts on a call. */
  | "closedUnsigned"
  | "closedNoCall"
  /** It was open in a copy or an older backup of the database, where its owner did not open it. */
  | "closedCopied"
  /** The same as `tooManyStarts`, for one with no bot that writes in an app. */
  | "tooManyWrites"
  /** Paused as `count` starts came while it made those it had kept: it may start itself. */
  | "tooManyMeanwhile"
  /** The server was off at that time. */
  | "skippedWhileOff"
  | "offTooLong"
  /** Its version could not run at that time. */
  | "couldNotRun"
  /** Only the latest `count` items of `project` were read. */
  | "readIncomplete"
  /** It could not start on `item` for an hour, and never will. */
  | "gaveUp"
  /** The same, but it starts on it once it can. */
  | "stillFailing"
  /** `count` starts that waited were deleted by a version they no longer match, `item` if one. */
  | "droppedByPublishing"
  | "notReadMeanwhile"
  /** What it had not read yet, for want of room or of an answer, when it was published. */
  | "notReadBefore"
  /** `project` has too many labels to know whether `name` still exists. */
  | "uncheckedLabel"
  /** An automation made `item`, or the change to it. */
  | "ownItem"
  | "ownChange"
  /** The issues of `project` that already match could not all be listed. */
  | "olderIssuesUnknown"
  /** `project` could not be read yet. */
  | "notWatchedYet"
  | "unavailable"
  /** `name` answers again, or `project` as a whole can be read again. */
  | "answersAgain"
  /** `scope` of `name` has not been in `project` for an hour: what comes there starts nothing. */
  | "sourceGone"
  /** Turned on, `sources` of `project` had no account or tool, or were not found; `others` do. */
  | "partlyConnected"
  | "partlyFound"
  /** The same of all there is in `project`: nothing can start it. */
  | "nothingRead"
  | "disconnected"
  | "missingTool"
  | "waiting"
  | "notConnected"
  | "missingProject";

type EventAbout = AutomationEventAbout & { readonly code: EventCode };

/**
 * What makes an automation's runs happen and what they wait on: its times and intervals, a start
 * by hand, the owner's answers, and stopping its runs before it goes.
 */
export class AutomationRuns extends Context.Service<
  AutomationRuns,
  {
    /**
     * Every automation, what cannot run now though it is published, and how those turned on again
     * make the starts they kept.
     */
    readonly list: Effect.Effect<AutomationListResult, Automations.AutomationError>;
    /** A run of the published version now, noted as started by `by`. */
    readonly runNow: (
      input: AutomationRunNowInput,
      by: string,
    ) => Effect.Effect<AutomationRunNowResult, RunError>;
    /** Walks `graph` once on what last started the automation, writing nothing. */
    readonly tryIt: (input: AutomationTryInput) => Effect.Effect<AutomationTryResult, RunError>;
    /**
     * The same for a bot: it says nothing of the last run nor of a call received, and allows no run
     * for real.
     */
    readonly tryForBot: (
      input: Omit<AutomationTryInput, "id">,
    ) => Effect.Effect<AutomationTryResult, RunError>;
    /** What each step gave the last run. Private data: returned, never logged. */
    readonly examples: (
      input: AutomationExamplesInput,
    ) => Effect.Effect<AutomationExamples, RunError>;
    /**
     * Publishes the draft once what only this server knows also holds: its time zone, the
     * workflows it starts, and, for those, that `mayRunCode` the caller can run code here.
     * What a bot `proposed` is checked in place of the draft, which `first` then makes of it, in
     * the transaction that publishes.
     */
    readonly publish: (
      input: AutomationPublishInput,
      mayRunCode: boolean,
      proposed?: {
        readonly graph: AutomationGraph;
        /** There is no such automation until `first` makes it. */
        readonly isNew: boolean;
        readonly first: Effect.Effect<void, Automations.AutomationError>;
      },
    ) => Effect.Effect<Automation, Automations.AutomationError>;
    /**
     * What publishing the draft would give up of what waits, or what a bot `proposed`. It writes
     * nothing.
     */
    readonly publishLoss: (
      id: AutomationId,
      proposed?: { readonly graph: AutomationGraph; readonly baseVersion: number | null },
    ) => Effect.Effect<AutomationPublishLoss, Automations.AutomationError>;
    /**
     * What `publish` would refuse `graph` for, beyond what the graph itself says. A service that
     * is slow to answer is passed over: publishing asks it again.
     */
    readonly publishProblems: (
      id: AutomationId,
      graph: AutomationGraph,
      mayRunCode: boolean,
    ) => Effect.Effect<ReadonlyArray<AutomationProblem>, AutomationStorageError>;
    /** Paused, it starts nothing more, and the runs still waiting their turn are stopped. */
    readonly setEnabled: (
      input: AutomationSetEnabledInput,
    ) => Effect.Effect<AutomationChanged, Automations.AutomationError>;
    /**
     * Pauses it as its owner would, and notes that the bot did. False when it was paused
     * already: that pause stays as it was made.
     */
    readonly pauseForBot: (
      id: AutomationId,
      bot: { readonly botId: BotId; readonly name: string },
    ) => Effect.Effect<boolean, Automations.AutomationError>;
    /**
     * Pauses every automation that is on, scheduled tasks included: nothing more starts, the runs
     * still waiting their turn are stopped, and those under way go to their end.
     */
    readonly pauseAll: Effect.Effect<AutomationsPaused, Automations.AutomationError>;
    /**
     * Turns those `pauseAll` paused on again, and none that was paused otherwise. One that cannot
     * be on any more stays paused, and is said.
     */
    readonly resumeAll: Effect.Effect<AutomationsResumed, Automations.AutomationError>;
    /** Stops the runs that are not over, then deletes the automation. */
    readonly delete: (
      input: AutomationDeleteInput,
    ) => Effect.Effect<AutomationDeleteResult, RunError>;
    /**
     * Starts the automation on a call, or keeps the call while it is paused for starting too often.
     * `read` checks the call against the version about to run: null when that one refuses it. The
     * same `callKey` within `sameFor` never makes two runs, nor does a start tried again.
     */
    readonly startOnCall: (input: {
      readonly id: AutomationId;
      readonly read: (
        version: Automations.RunnableVersion,
      ) => Effect.Effect<ReadCall | null, AutomationStorageError>;
    }) => Effect.Effect<CallOutcome, CallError>;
    /** Notes a call that started nothing, one row an hour for as many as come. */
    readonly noteCall: (
      id: AutomationId,
      kind: "refused" | "duplicate",
      reason: string,
      code: CallCode,
    ) => Effect.Effect<void, AutomationStorageError>;
    /** Closes addresses open to the Internet that their owner did not open on this server. */
    readonly closeCopied: (
      ids: ReadonlyArray<AutomationId>,
    ) => Effect.Effect<void, AutomationStorageError>;
    /** Withholds a key no longer in use from the example; the tries made on it stay good. */
    readonly forgetKey: (
      id: AutomationId,
      key: string,
    ) => Effect.Effect<void, AutomationStorageError>;
    /** The starts that did not happen and why, latest first. */
    readonly events: (
      input: AutomationEventsInput,
    ) => Effect.Effect<AutomationEventsResult, Automations.AutomationError>;
    readonly answer: (
      input: AutomationAnswerInput,
      by: { readonly label: string; readonly sessionId: string },
    ) => Effect.Effect<void, RunError | AutomationAnswerClosedError>;
    readonly inbox: Stream.Stream<
      AutomationInboxList,
      AutomationsDisabledError | AutomationStorageError
    >;
    readonly inboxDone: (
      input: AutomationInboxDoneInput,
    ) => Effect.Effect<
      void,
      AutomationsDisabledError | AutomationStorageError | AutomationRunError
    >;
    /** Starts what is due now. Runs by itself every half minute while automations are on. */
    readonly sweep: Effect.Effect<void>;
    /** A bot gone: the runs one of its threads works for stop, and say why. */
    readonly stopForBot: (botId: string, name: string) => Effect.Effect<void>;
  }
>()("yunoo/automations/AutomationRuns") {}

const SWEEP_EVERY = Duration.seconds(30);
/** A time started this late after it was due ran late, and says so. */
const LATE = Duration.minutes(10);
/** A time missed longer ago than this is not run on waking. */
const MISSED_AT_MOST = Duration.hours(12);
/** Runs that may wait behind the one going on before a new start is turned down. */
export const QUEUED_AT_MOST = 20;
/** Rows of starts that did not happen kept per automation. */
export const EVENTS_KEPT = 50;
/**
 * What anyone who holds the address can add rows of. They are kept apart from the others and
 * gathered by the hour, so a burst of them neither fills the history nor pushes a pause out of it.
 */
export const CALL_EVENTS = ["refused", "duplicate"] as const;
/** How often a project is read for new issues or pull requests. */
const LOOK_EVERY = Duration.minutes(1);
/** A write sent without an answer is made and listed by its tracker within this time, or never. */
const LOST_WRITE_SHOWS_WITHIN = Duration.toMillis(Duration.minutes(2));
/**
 * Projects read in one sweep at most, those read longest ago first, so a restart spreads its reads.
 * Two sweeps a minute make 720 reads an hour at most, under a third of the 2,500 requests an hour
 * Linear allows an API key: five or ten projects are read every minute, twenty every 100 seconds.
 */
const READS_PER_SWEEP = 6;
/** Items one page of a read holds. */
const PAGE_SIZE = 100;
/** Pages one read goes through at most; past them, what is older is said to be missed. */
const PAGES_AT_MOST = 10;
/** The same as `STARTS_PER_HOUR`, for every automation with a bot step on this machine together. */
const BOT_STARTS_PER_HOUR_HERE = 60;
/**
 * How many have to have come within that hour too: those that waited for room go together once it
 * frees, and that is no loop. A loop comes for all the room but the share of those that catch up,
 * and what a backlog took, which is taken off this.
 */
const BOTS_CAME_PER_HOUR_HERE = 50;
/**
 * Those that waited longer are a backlog. A click alone makes none: what it starts at once leaves
 * the hour together, and the others have room again.
 */
const BACKLOG_AFTER = Duration.hours(2);
/** Never fewer: with a backlog taking the whole hour, the next one to come would be a loop. */
const BOTS_CAME_AT_LEAST = 10;
/** Past this many of those, kept starts leave the others room for their own. */
const HELD_BOT_STARTS_PER_HOUR_HERE = BOT_STARTS_PER_HOUR_HERE - STARTS_PER_HOUR;
/** Past it, one kept start still goes each time this has gone by, so all of them end up going. */
const HELD_SHARE_EVERY = Duration.minutes(12);
/** Kept starts all gone within this are gone soon: no time is said. */
const SOON = Duration.minutes(2);
/** How many of the most active ones the note of that pause names. */
const BUSIEST_NAMED = 3;
/** Tries kept for a run for real; past them, the oldest is to be made again. */
const TRIES_KEPT = 500;

/** How long a call waits for its start to go through: services give up after ten seconds. */
const CALL_RETRIED_FOR = Duration.seconds(8);
/** How long a start that fails is tried again before it is given up: a short outage loses none. */
const RETRIES_FOR_MS = 60 * 60_000;
/** The starts one automation kept that may fail in one sweep: each try writes, then undoes it. */
const FAILED_TRIES_PER_SWEEP = 5;
/** How long a start is kept, at least, before it is given up on what the others' starts say. */
const KEPT_AT_LEAST = Duration.hours(24);
/**
 * How long a project's states and labels are kept between reads. One renamed meanwhile is caught
 * all the same: an issue about to leave what matches has them read again first.
 */
const NAMES_KEPT_MS = 5 * 60_000;
/**
 * How long what runs and workflows made is kept, so it starts nothing: long past every read that
 * could take it for new. ponytail: a change months later to an issue a run made can start an
 * automation that watches changes; keep these longer if that matters.
 */
const MADE_KEPT = Duration.days(30);
/** A project that fails is tried again later each time, up to this long after. */
const RETRY_AT_MOST = Duration.minutes(30);
/** The owner connects the account again at any time, and is told it is lost until a read works. */
const LOST_ACCOUNT_RETRY_AT_MOST = Duration.minutes(5);
/** How late the clock of a service that does not give its time is taken to be, at most. */
const CLOCK_LATE_AT_MOST_MS = 60_000;
/**
 * The same, for where the new issues of a source that answers begin: an issue moved in with an
 * older date starts nothing. Wider, as only one that recent could start by mistake. Known limit:
 * with this computer's clock further ahead than this, those created within the gap start nothing.
 */
const MOVED_IN_CLOCK_LATE_AT_MOST_MS = 5 * 60_000;
/**
 * A source is forgotten once this many reads in a row found the project without it: about an hour
 * of reads. Reads and not time, so an hour asleep or without an answer never forgets one.
 */
const ABSENT_READS_KEPT = 60;

/**
 * Where a source that has not answered yet starts: at `since`, told in its service's time.
 * Known limit: a service whose answers give a wrong time, while its items have the right one, starts
 * too early or too late by as much. Nothing tells it from this computer's clock being wrong, which
 * is more common and which this makes up for.
 */
const startingAt = (
  since: string,
  clockAhead: number | undefined,
): AutomationInbox.WatchMarker => ({
  at: DateTime.formatIso(
    DateTime.makeUnsafe(Date.parse(since) + (clockAhead ?? -CLOCK_LATE_AT_MOST_MS)),
  ),
  ids: [],
});

/**
 * Where a source starts, in its service's time; undefined for one never seen, which starts after
 * all it has.
 */
const startOf = (
  watch: AutomationInbox.Watch | undefined,
  source: Pick<SourceRead, "key" | "clockAhead">,
): AutomationInbox.WatchMarker | undefined => {
  const mark = watch?.sources.get(source.key);
  if (mark !== undefined) {
    return mark.placed ? mark.marker : startingAt(mark.marker.at, source.clockAhead);
  }
  if (watch === undefined || watch.settled) return undefined;
  return watch.since === null ? watch.start.marker : startingAt(watch.since, source.clockAhead);
};

const isValidTimeZone = (zone: string) => Option.isSome(DateTime.zoneMakeNamed(zone));

/** What this server knows and a graph needs, beyond what the graph itself says. */
const serverProblems = (
  graph: AutomationGraph,
  workflows: ReadonlySet<string>,
  mayRunCode: boolean,
): ReadonlyArray<AutomationProblem> => {
  const problems: Array<AutomationProblem> = [];
  const trigger = graph.trigger;
  if (trigger?.type === "time" && trigger.timeZone !== undefined) {
    if (!isValidTimeZone(trigger.timeZone)) {
      problems.push({
        code: "unknownTimeZone",
        step: "trigger",
        detail: "timeZone",
        message: `"${trigger.timeZone}" is not a time zone this server knows.`,
      });
    }
  }
  for (const step of graph.steps) {
    if (step.type !== "workflow" || step.workflow === undefined) continue;
    if (!workflows.has(step.workflow)) {
      problems.push({
        code: "unknownWorkflow",
        step: step.id,
        detail: "workflow",
        message: `No workflow "${step.workflow}" runs on this server.`,
      });
    }
    if (!mayRunCode) {
      problems.push({
        code: "needsTerminalAccess",
        step: step.id,
        message: "Starting a TypeScript workflow needs terminal access to this server.",
      });
    }
  }
  return problems;
};

type TimeTrigger = Extract<NonNullable<AutomationGraph["trigger"]>, { readonly type: "time" }>;

const zoned = (at: DateTime.Utc, zone: string | undefined) =>
  Option.match(zone === undefined ? Option.none() : DateTime.zoneMakeNamed(zone), {
    onNone: () => DateTime.makeZonedUnsafe(at, { timeZone: DateTime.zoneMakeLocal() }),
    onSome: (timeZone) => DateTime.makeZonedUnsafe(at, { timeZone }),
  });

const slotAfter = (trigger: TimeTrigger, at: DateTime.Utc) => {
  if (trigger.time === undefined) return null;
  const next = nextScheduledRunAt(
    {
      type: "fixed_time",
      timeOfDay: trigger.time,
      ...(trigger.weekdays === undefined ? {} : { weekdays: trigger.weekdays }),
    },
    zoned(at, trigger.timeZone),
  );
  return next === null ? null : DateTime.toUtc(next);
};

/** The last time due at or before `now`, within a week. */
const lastSlot = (trigger: TimeTrigger, now: DateTime.Utc) => {
  let last: DateTime.Utc | null = null;
  let at = slotAfter(trigger, DateTime.subtract(now, { days: 8 }));
  while (at !== null && !DateTime.isGreaterThan(at, now)) {
    last = at;
    at = slotAfter(trigger, at);
  }
  return last;
};

const ScheduledTrigger = Schema.fromJsonString(AutomationTrigger);
const encodeTrigger = Schema.encodeEffect(ScheduledTrigger);
const decodeTrigger = Schema.decodeOption(ScheduledTrigger);
const readBotId = Schema.decodeOption(BotId);
/** What the engine calls one version of an automation. */
const tagOf = (id: AutomationId, version: number) =>
  engineTag({ name: Automations.workflowName(id), version });
const ScheduleRow = Schema.Struct({ trigger: Schema.String, nextAt: Schema.String });
const decodeScheduleRows = Schema.decodeUnknownEffect(Schema.Array(ScheduleRow));
const RunRow = Schema.Struct({ runId: Schema.String });
const decodeWorkingRows = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ runId: Schema.String, threadId: Schema.String })),
);
const decodeRunRows = Schema.decodeUnknownEffect(Schema.Array(RunRow));

const jsonObjectOf = Schema.decodeUnknownOption(Schema.Record(Schema.String, Schema.Json));
/** What a start that failed was given, kept as text to be tried again. */
const TriggerJson = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json));
const triggerOf = Schema.decodeUnknownOption(TriggerJson);
const encodeFired = Schema.encodeEffect(TriggerJson);
const issueOf = Schema.decodeUnknownOption(Issue);

interface Watched {
  /** New issues or pull requests read by creation; changed issues read by their last change. */
  readonly kind: "issues" | "pullRequests" | "changes";
  readonly project: string;
  /** The tracker or host, once a read said which. */
  readonly service?: string;
  readonly versions: Array<Automations.RunnableVersion>;
  /** Those with no room for a start: they start nothing, and only see what stops matching. */
  readonly full: Array<Automations.RunnableVersion>;
}

type Item = Issue | PullRequest;

const inUtc = (date: string) =>
  Option.match(DateTime.make(date), { onNone: () => date, onSome: DateTime.formatIso });
/**
 * An item with its dates in UTC, written one way: marks compare them as text, and a GitLab, for one,
 * gives them in its own time zone. Every item a source gives goes through here.
 */
const datedInUtc = <A extends Item>(item: A): A => ({
  ...item,
  createdAt: inUtc(item.createdAt),
  updatedAt: inUtc(item.updatedAt),
});

/** What one read has of a source. */
interface SourceRead extends Pick<ForgeSource<Item>, "key" | "name" | "clockAhead" | "isMissing"> {
  /** "half": its first pages came, and not the ones after. */
  state: ForgeSource<Item>["state"] | "half";
  readonly items: Array<Item>;
  /** False when some older ones that count were not read, and never will be. */
  complete: boolean;
}
/** The team, Jira project or repository a source is: only the first two hold no slash. */
const scopeOf = (key: string) => {
  const scope = key.slice(key.indexOf(" ") + 1);
  return scope.includes("/") ? scope : scope.toUpperCase();
};
/** The name of a source no read gives anymore, as `ForgeSource` has it. */
const nameOfGone = (key: string) =>
  key.includes("/") ? scopeOf(key) : key.startsWith("linear.app ") ? "linear" : "jira";
/** One source in a sentence of the history. */
const placeOf = (name: string, scope: string) =>
  scope.includes("/")
    ? `The repository ${scope}`
    : name === "jira"
      ? `The Jira project ${scope}`
      : `The team ${scope}`;
type EventSource = NonNullable<AutomationEventAbout["sources"]>[number];
/** `these` as the history names them: by their service alone when it has none left out. */
const sourcesIn = (
  these: ReadonlyArray<SourceRead>,
  all: ReadonlyArray<SourceRead>,
): ReadonlyArray<EventSource> => {
  const isSplit = (name: string) => all.some((read) => read.name === name && !these.includes(read));
  return these
    .filter(({ name }, index) => isSplit(name) || these.findIndex((s) => s.name === name) === index)
    .map(({ key, name }) => (isSplit(name) ? { name, scope: scopeOf(key) } : { name }));
};
const sourceList = (sources: ReadonlyArray<EventSource>) =>
  sources
    .map(({ name, scope }) => (scope === undefined ? name : `${name} (${scope})`))
    .join(" and ");
const isAnswered = (read: SourceRead) => read.state === "read" || read.state === "half";

const storageFailed = (cause: SqlError.SqlError | Schema.SchemaError) =>
  new AutomationStorageError({ operation: "write", cause });
const readFailed = (cause: SqlError.SqlError | Schema.SchemaError) =>
  new AutomationStorageError({ operation: "read", cause });

const AboutJson = Schema.fromJsonString(AutomationEventAbout);
const encodeAbout = Schema.encodeEffect(AboutJson);
const sameItem = Schema.toEquivalence(Schema.UndefinedOr(AutomationTryItem));
const decodeKnown = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      id: Schema.Number,
      kind: Schema.String,
      reason: Schema.String,
      about: Schema.NullOr(AboutJson),
      lastAt: Schema.String,
    }),
  ),
);
/** What says that something watched does not answer, or does again. */
const OUTAGE_CODES: ReadonlySet<string> = new Set<EventCode>([
  "unavailable",
  "disconnected",
  "missingTool",
  "waiting",
  "answersAgain",
  "nothingRead",
]);
const isOutage = (about: AutomationEventAbout | null) =>
  about !== null && OUTAGE_CODES.has(about.code);
const EventRow = Schema.Struct({
  kind: Schema.String,
  reason: Schema.String,
  about: Schema.NullOr(AboutJson),
  firstAt: Schema.String,
  lastAt: Schema.String,
  count: Schema.Number,
});
const decodeEvents = Schema.decodeUnknownEffect(Schema.Array(EventRow));

/** The issue or pull request `fired` is, as an event keeps it. */
const itemIn = (fired: Readonly<Record<string, Schema.Json>>) => {
  const item = itemOf(fired);
  return item === null ? {} : { item };
};

const LastRunRow = Schema.Struct({
  runId: Schema.String,
  input: Schema.NullOr(Schema.fromJsonString(Schema.Json)),
});
const decodeLastRun = Schema.decodeUnknownEffect(Schema.Array(LastRunRow));
const StepResultRow = Schema.Struct({
  name: Schema.String,
  result: Schema.fromJsonString(Schema.Json),
});
const decodeStepResults = Schema.decodeUnknownEffect(Schema.Array(StepResultRow));
const Fired = Schema.Record(Schema.String, Schema.Json);
const isFired = Schema.is(Fired);
const isRunInputValue = Schema.is(AutomationRunInput);

const isCall = Schema.is(AutomationCall);
const decodeCall = Schema.decodeEffect(Schema.fromJsonString(AutomationCall));
const encodeCall = Schema.encodeEffect(Schema.fromJsonString(AutomationCall));

const isNotRegisteredError = Schema.is(Workflows.WorkflowNotRegisteredError);
/** Whether a start failed because no engine has its version now. */
const isNotRegistered = (cause: Cause.Cause<unknown> | undefined) =>
  isNotRegisteredError(cause && Option.getOrUndefined(Cause.findErrorOption(cause)));
const isInputError = Schema.is(Workflows.WorkflowInputError);
/** Whether a start was turned down for what it is, and not by an engine that could not take it. */
const isRefused = (cause: Cause.Cause<unknown> | undefined) => {
  const error = cause && Option.getOrUndefined(Cause.findErrorOption(cause));
  return isInputError(error) && error.final === true;
};

export const maskedTry = (
  mask: KnownSecrets.Mask,
  tried: AutomationTryResult,
): AutomationTryResult => {
  const { steps, refusals, ...rest } = tried;
  const maskedSteps = (all: ReadonlyArray<AutomationTryStep>) =>
    all.map(({ failure, ...step }) => ({
      ...mask.json(step),
      ...(failure === undefined ? {} : { failure: KnownSecrets.maskedFailure(mask, failure) }),
    }));
  return {
    ...mask.json(rest),
    steps: maskedSteps(steps),
    ...(refusals === undefined
      ? {}
      : { refusals: refusals.map((each) => ({ ...each, steps: maskedSteps(each.steps) })) }),
  };
};

const make = Effect.fn("AutomationRuns.make")(function* (sweeping: boolean) {
  const sql = yield* SqlClient.SqlClient;
  const random = yield* SecureRandom.SecureRandom;
  const digest = yield* Digest.Digest;
  const automations = yield* Automations.Automations;
  const inbox = yield* AutomationInbox.AutomationInbox;
  const workflows = yield* Workflows.Workflows;
  const stop = yield* ServerStop;
  const definitions = yield* WorkflowDefinitions;
  const forge = yield* WorkflowForge;
  const threads = yield* Effect.serviceOption(ThreadManagementService.ThreadManagementService);
  const bots = yield* Effect.serviceOption(Bots.Bots);
  const scheduledTasks = yield* Effect.serviceOption(ScheduledTaskService.ScheduledTaskService);
  const managedPolicy = yield* ManagedPolicy.ManagedPolicy;

  /** A call's trigger needs a policy that allows it, and a key when it checks signatures. */
  const callProblems = Effect.fn("AutomationRuns.callProblems")(function* (
    id: AutomationId,
    graph: AutomationGraph,
  ) {
    const trigger = graph.trigger;
    if (trigger?.type !== "webhook") return [];
    const problems: Array<AutomationProblem> = [];
    const organization = ManagedPolicy.deniedBy(managedPolicy, "webhookTasks");
    if (organization !== undefined) {
      problems.push({
        code: "blockedByPolicy",
        step: "trigger",
        message: managedPolicyDeniedMessage(organization, "webhooks"),
      });
    }
    if (trigger.verifySignature === true) {
      const keyed = yield* sql`
        SELECT 1 FROM automation_hooks WHERE automation_id = ${id} AND signing_key IS NOT NULL
      `.pipe(Effect.mapError(readFailed));
      if (keyed.length === 0) {
        problems.push({
          code: "missingKey",
          step: "trigger",
          detail: "key",
          message: "Checking the signature of calls needs a secret key.",
        });
      }
    }
    return problems;
  });

  /** The scheduled task `id` holds. What plans the tasks is not there in some tests. */
  const taskIn = Effect.fnUntraced(function* (id: AutomationId, graph: AutomationGraph) {
    if (graph.trigger?.type !== "scheduledTask" || Option.isNone(scheduledTasks)) return null;
    const [task] = yield* sql<{ readonly id: ScheduledTaskId }>`
      SELECT task_id AS "id" FROM automation_tasks WHERE automation_id = ${id}
    `.pipe(Effect.mapError(readFailed));
    return task === undefined ? null : { id: task.id, service: scheduledTasks.value };
  });
  const refused = (
    { message, why }: ScheduledTaskService.TurnOnRefusal,
    step: string,
  ): AutomationProblem =>
    why === "policy"
      ? { code: "blockedByPolicy", step: "trigger", message }
      : { code: "taskRefused", step, detail: why, message };
  /** A task is turned on here under the same conditions as anywhere else. */
  const turnOnProblems = Effect.fnUntraced(function* (id: AutomationId, graph: AutomationGraph) {
    const task = yield* taskIn(id, graph);
    if (task === null) return [];
    return yield* task.service.turnOnRefusal(task.id).pipe(
      Effect.map((refusal) => (refusal === null ? [] : [refused(refusal, "trigger")])),
      Effect.catch(({ message }) =>
        Effect.succeed([{ code: "taskRefused", step: "trigger", message }]),
      ),
    );
  });

  /** Only the automation the server made of a scheduled task starts and sends as one. */
  const taskProblems = Effect.fn("AutomationRuns.taskProblems")(function* (
    id: AutomationId,
    graph: AutomationGraph,
  ) {
    const parts = [
      ...(graph.trigger?.type === "scheduledTask" ? ["trigger"] : []),
      ...graph.steps.flatMap((each) => (each.type === "prompt" ? [each.id] : [])),
    ];
    if (parts.length === 0) return [];
    const made = yield* sql`SELECT 1 FROM automation_tasks WHERE automation_id = ${id}`.pipe(
      Effect.mapError(readFailed),
    );
    if (made.length === 0) {
      return parts.map((step): AutomationProblem => ({
        code: "notATask",
        step,
        message: "Only an automation made of a scheduled task can have this.",
      }));
    }
    const task = yield* taskIn(id, graph);
    if (task === null) return [];
    const prompt = graph.steps.find((each) => each.type === "prompt");
    return yield* task.service.publishRefusal(task.id, graph).pipe(
      Effect.map((refusal) =>
        refusal === null
          ? []
          : [refused(refusal, refusal.why === "access" ? (prompt?.id ?? "trigger") : "trigger")],
      ),
      Effect.catch(({ message }) =>
        Effect.succeed([{ code: "taskRefused", step: "trigger", message }]),
      ),
    );
  });

  /**
   * A bot step names a bot of this server, and a project the bot works in. One of a linked
   * machine is checked there, when the step runs.
   */
  const botProblems = Effect.fn("AutomationRuns.botProblems")(function* (graph: AutomationGraph) {
    const problems: Array<AutomationProblem> = [];
    if (Option.isNone(bots)) return problems;
    for (const each of graph.steps) {
      if (each.type !== "bot" || each.bot === undefined || each.environment !== undefined) continue;
      // Still to choose: `automationProblems` says so.
      const id = readBotId(each.bot);
      if (Option.isNone(id)) continue;
      const bot = yield* bots.value.get(id.value).pipe(Effect.option);
      if (Option.isNone(bot)) {
        problems.push({
          code: "unknownBot",
          step: each.id,
          detail: "bot",
          message: "This bot no longer exists here.",
        });
        continue;
      }
      // A folder is checked when the step runs; an id is checked now.
      const project = each.project;
      if (project !== undefined && !isProjectPath(project) && !Bots.worksIn(bot.value, project)) {
        problems.push({
          code: "notBotProject",
          step: each.id,
          detail: "project",
          message: `${bot.value.name} does not work in this project.`,
        });
      }
    }
    return problems;
  });
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const nowIso = DateTime.now.pipe(Effect.map(DateTime.formatIso));
  // An automation's starts and its deletion take turns: a run cannot start between a deletion's
  // stops and its end. One lock each, so a slow start holds up no other automation.
  // ponytail: a lock per automation ever seen this process, never dropped; a few bytes each.
  const locks = new Map<AutomationId, Semaphore.Semaphore>();
  const lockOf = (id: AutomationId) => {
    const known = locks.get(id);
    if (known !== undefined) return known;
    const made = Semaphore.makeUnsafe(1);
    locks.set(id, made);
    return made;
  };
  const isOn = serverSettings.getSettings.pipe(
    Effect.map((settings) => settings.automationsEnabled),
    Effect.orElseSucceed(() => false),
  );
  const requireOn = Effect.flatMap(isOn, (on) =>
    on ? Effect.void : Effect.fail(new AutomationsDisabledError()),
  );

  /** The last run that went past its trigger, and what started it. */
  const startedOn = (input: (typeof LastRunRow.Type)["input"]) =>
    isRunInputValue(input) ? input.trigger : isFired(input) ? input : null;

  const lastRun = Effect.fn("AutomationRuns.lastRun")(function* (id: AutomationId) {
    const [row] = yield* sql`
      SELECT run_id AS "runId", input_json AS "input" FROM workflow_runs
      WHERE workflow = ${Automations.workflowName(id)} AND status NOT IN ('skipped', 'cancelled')
      ORDER BY started_at DESC LIMIT 1
    `.pipe(Effect.flatMap(decodeLastRun), Effect.mapError(readFailed));
    return row === undefined ? null : { runId: row.runId, fired: startedOn(row.input) };
  });

  /** What each step gave a run, by step id. */
  const resultsOf = Effect.fn("AutomationRuns.resultsOf")(function* (runId: string) {
    const rows = yield* sql`
      SELECT name, result_json AS "result" FROM workflow_steps
      WHERE run_id = ${runId} AND result_json IS NOT NULL
    `.pipe(Effect.flatMap(decodeStepResults), Effect.mapError(readFailed));
    const mask = yield* secrets;
    const results = Object.fromEntries(rows.map((row) => [row.name, mask.json(row.result)]));
    // What the steps after a bot read is noted apart from its raw reply.
    for (const { name } of rows) {
      if (name.endsWith("/uses")) results[name.slice(0, -"/uses".length)] = results[name] ?? null;
    }
    return results;
  });

  /** Whether a start queued now would wait: a run paused on a failure lets the others go on. */
  const isGoing = (id: AutomationId) =>
    sql`
      SELECT 1 FROM workflow_runs
      WHERE workflow = ${Automations.workflowName(id)} AND ended_at IS NULL AND status != 'paused'
      LIMIT 1
    `.pipe(
      Effect.map((rows) => rows.length > 0),
      Effect.mapError(storageFailed),
    );

  const unfinished = (id: AutomationId) =>
    sql`
      SELECT run_id AS "runId" FROM workflow_runs
      WHERE workflow = ${Automations.workflowName(id)} AND ended_at IS NULL
    `.pipe(
      Effect.flatMap(decodeRunRows),
      Effect.map((rows) => rows.map((row) => row.runId)),
      Effect.mapError(storageFailed),
    );

  const secrets = yield* KnownSecrets.mask;

  /**
   * Whether `reason`, that nothing can be read, was said last of the time the automation is on now,
   * and holds since. A pause ends an outage without a word, so a line from before it says nothing.
   */
  const isStillSaid = Effect.fnUntraced(function* (
    id: AutomationId,
    reason: string,
    latest: Effect.Success<ReturnType<typeof decodeKnown>>,
  ) {
    const said = latest
      .filter(({ kind, about }) => about?.code === "nothingRead" || kind === "recovered")
      .toSorted((left, right) => right.lastAt.localeCompare(left.lastAt))[0];
    if (said?.reason !== reason) return false;
    const [watch] = yield* sql<{ readonly since: string | null }>`
      SELECT since FROM automation_watches WHERE automation_id = ${id}
    `;
    return watch !== undefined && (watch.since === null || said.lastAt >= watch.since);
  });

  /** One row for a streak of the same start not happening, and only the latest rows kept. */
  const noted = Effect.fn("AutomationRuns.noted")(function* (
    id: AutomationId,
    kind: "skipped" | "missed" | "queueFull" | "cancelled" | "failed" | "recovered",
    said: string,
    why: EventAbout,
  ) {
    const now = yield* nowIso;
    const mask = yield* secrets;
    const reason = mask.text(said);
    const about = KnownSecrets.maskedAbout(mask, why);
    const encoded = yield* encodeAbout(about);
    yield* sql.withTransaction(
      Effect.gen(function* () {
        const latest = yield* sql`
          SELECT event_id AS "id", kind, reason, about_json AS "about", last_at AS "lastAt"
          FROM automation_events
          WHERE automation_id = ${id} AND kind NOT IN ${sql.in(CALL_EVENTS)}
          ORDER BY event_id DESC LIMIT ${isOutage(about) ? EVENTS_KEPT : 1}
        `.pipe(Effect.flatMap(decodeKnown));
        // A service that comes and goes counts up its two lines, and pushes no other out.
        const other = latest.findIndex((event) => !isOutage(event.about));
        const last = latest
          .slice(0, isOutage(about) && other !== -1 ? other : latest.length)
          .find((event) => event.kind === kind && event.reason === reason);
        if (about.code === "nothingRead" && (yield* isStillSaid(id, reason, latest))) return;
        if (last !== undefined) {
          // A streak of several items is about none of them.
          const { item: _one, ...several } = about;
          const kept = sameItem(last.about?.item, about.item)
            ? encoded
            : yield* encodeAbout(several);
          yield* sql`
            UPDATE automation_events
            SET last_at = ${now}, count = count + 1, about_json = ${kept}
            WHERE event_id = ${last.id}
          `;
          return;
        }
        yield* sql`
          INSERT INTO automation_events (
            automation_id, kind, reason, about_json, first_at, last_at, count
          ) VALUES (${id}, ${kind}, ${reason}, ${encoded}, ${now}, ${now}, 1)
        `;
        yield* sql`
          DELETE FROM automation_events
          WHERE automation_id = ${id} AND kind NOT IN ${sql.in(CALL_EVENTS)} AND event_id NOT IN (
            SELECT event_id FROM automation_events
            WHERE automation_id = ${id} AND kind NOT IN ${sql.in(CALL_EVENTS)}
            ORDER BY event_id DESC LIMIT ${EVENTS_KEPT}
          )
        `;
      }),
    );
  });

  /**
   * An address open to the Internet closes when the version being published takes calls nobody
   * signs, which its owner has not agreed to, or none. A version that checks them ends an agreement.
   */
  const checkInternet = Effect.fn("AutomationRuns.checkInternet")(function* (
    id: AutomationId,
    trigger: AutomationGraph["trigger"],
  ) {
    const [open] = yield* sql<{ readonly allowsUnsigned: number }>`
        SELECT allows_unsigned AS "allowsUnsigned" FROM automation_hooks
        WHERE automation_id = ${id} AND is_public = 1
      `;
    if (open === undefined) return;
    const isSigned = trigger?.type === "webhook" && trigger.verifySignature === true;
    const staysOpen = isSigned || (trigger?.type === "webhook" && open.allowsUnsigned === 1);
    if (isSigned || !staysOpen) {
      yield* sql`
          UPDATE automation_hooks SET is_public = ${staysOpen ? 1 : 0}, allows_unsigned = 0
          WHERE automation_id = ${id}
        `;
    }
    if (staysOpen) return;
    yield* trigger?.type === "webhook"
      ? noted(
          id,
          "cancelled",
          "Its address was closed to the Internet: it no longer checks the signature of calls.",
          { code: "closedUnsigned" },
        )
      : noted(
          id,
          "cancelled",
          "Its address was closed to the Internet: it no longer starts on a call.",
          { code: "closedNoCall" },
        );
  }, Effect.mapError(storageFailed));

  const closeCopied = Effect.fn("AutomationRuns.closeCopied")(function* (
    ids: ReadonlyArray<AutomationId>,
  ) {
    yield* sql.withTransaction(
      Effect.forEach(
        ids,
        Effect.fnUntraced(function* (id) {
          yield* sql`
            UPDATE automation_hooks SET is_public = 0, allows_unsigned = 0
            WHERE automation_id = ${id}
          `;
          yield* noted(
            id,
            "cancelled",
            "Its address was closed to the Internet: Yunoo could not tell that you opened it here, for example because its data was copied or restored. Open it again if you need it.",
            { code: "closedCopied" },
          );
        }),
        { discard: true },
      ),
    );
    yield* automations.touched;
  }, Effect.mapError(storageFailed));

  const noteCall: AutomationRuns["Service"]["noteCall"] = Effect.fn("AutomationRuns.noteCall")(
    function* (id, kind, reason, code) {
      const now = yield* DateTime.now;
      const at = DateTime.formatIso(now);
      const hourAgo = DateTime.formatIso(DateTime.subtract(now, { hours: 1 }));
      yield* sql
        .withTransaction(
          Effect.gen(function* () {
            const updated = yield* sql`
              UPDATE automation_events SET last_at = ${at}, count = count + 1
              WHERE automation_id = ${id} AND kind = ${kind} AND reason = ${reason}
                AND first_at > ${hourAgo}
              RETURNING event_id
            `;
            if (updated.length > 0) return;
            // Nothing for an automation deleted meanwhile.
            yield* sql`
              INSERT INTO automation_events (
                automation_id, kind, reason, about_json, first_at, last_at, count
              )
              SELECT ${id}, ${kind}, ${reason}, ${yield* encodeAbout({ code })}, ${at}, ${at}, 1
              WHERE EXISTS (SELECT 1 FROM automations WHERE automation_id = ${id})
            `;
            yield* sql`
              DELETE FROM automation_events
              WHERE automation_id = ${id} AND kind IN ${sql.in(CALL_EVENTS)} AND event_id NOT IN (
                SELECT event_id FROM automation_events
                WHERE automation_id = ${id} AND kind IN ${sql.in(CALL_EVENTS)}
                ORDER BY event_id DESC LIMIT ${EVENTS_KEPT}
              )
            `;
          }),
        )
        .pipe(Effect.mapError(storageFailed));
    },
  );

  /** Why what goes on now turns a new start down, or null when it may start. */
  const turnedDown = Effect.fn("AutomationRuns.turnedDown")(function* (
    id: AutomationId,
    graph: AutomationGraph,
  ) {
    const running = yield* unfinished(id);
    const whileRunning = whileRunningOf(graph);
    if (whileRunning === "skip" && running.length > 0) {
      return {
        kind: "skipped",
        reason: "A run was still going on.",
        about: { code: "running" },
      } as const;
    }
    if (whileRunning === "queue" && running.length > QUEUED_AT_MOST) {
      return {
        kind: "queueFull",
        reason: `${QUEUED_AT_MOST} runs were already waiting.`,
        about: { code: "queueFull", count: QUEUED_AT_MOST },
      } as const;
    }
    return null;
  });

  /** The kept starts that fail, and those of a read that are tried again. */
  const heldFailing = failingStarts();
  const retryFailing = failingStarts();

  /** Lets go of the starts kept while it was paused, and says so. */
  const dropHeld = Effect.fn("AutomationRuns.dropHeld")(function* (id: AutomationId) {
    yield* sql.withTransaction(
      Effect.gen(function* () {
        const dropped = yield* sql`
          DELETE FROM automation_held_starts WHERE automation_id = ${id} RETURNING start_key
        `;
        if (dropped.length === 0) return;
        yield* noted(
          id,
          "skipped",
          `${dropped.length} starts that came while it was paused were dropped.`,
          { code: "dropped", count: dropped.length },
        );
      }),
    );
    heldFailing.forgetAll(id);
  }, Effect.mapError(storageFailed));

  /**
   * Whether its starts count as a bot's. A scheduled task's never do, whatever steps the owner
   * adds: one may run every minute, and would leave the other automations no room.
   */
  const hasBot = ({ steps, trigger }: AutomationGraph) =>
    trigger?.type !== "scheduledTask" &&
    steps.some((each) => each.type === "bot" || each.type === "prompt");
  /** Whether an automation's starts are counted: it may start itself, by its bot or what it writes. */
  const isCounted = (graph: AutomationGraph) =>
    hasBot(graph) || (graph.trigger?.type !== "scheduledTask" && graph.steps.some(writesOutside));

  /** Those with a bot step. One that cannot be read may have had a bot. */
  const withBots = <Row extends { readonly id: AutomationId; readonly version: number }>(
    rows: ReadonlyArray<Row>,
  ) =>
    Effect.filter(rows, (row) =>
      Effect.map(
        automations.version(row.id, row.version),
        Option.match({ onNone: () => true, onSome: hasBot }),
      ),
    );
  /**
   * Whether a run `r` was cancelled before its first step: it did nothing, so it takes no room from
   * the others and makes no loop. The cleanup the engine then writes as a step is none of its own.
   */
  const neverBegan = sql`(
    r.status = 'cancelled' AND NOT EXISTS (
      SELECT 1 FROM workflow_steps s
      WHERE s.run_id = r.run_id AND s.kind != 'queue' AND s.name != ${END_STEP}
    )
  )`;
  /**
   * The runs with a bot step of every automation here, since `since`, by version. `catchingUp`
   * false leaves out what those turned back on had kept: a person asked for them, so they are no
   * sign of a loop. Those that went on their share count, or the room they take from a loop would
   * keep it from being stopped.
   */
  const botRunsSince = Effect.fnUntraced(function* (since: Statement.Fragment, catchingUp = true) {
    const started = yield* sql<{
      readonly id: AutomationId;
      readonly name: string;
      readonly version: number;
      readonly count: number;
    }>`
      SELECT a.automation_id AS "id", a.name, r.version, COUNT(*) AS "count"
      FROM workflow_runs r
      JOIN automations a ON r.workflow = ${Automations.AUTOMATION_PREFIX} || a.automation_id
      WHERE r.started_at >= ${since} AND NOT ${neverBegan}
        AND (${catchingUp ? 1 : 0} OR NOT EXISTS (
          SELECT 1 FROM automation_released_starts k
          WHERE k.automation_id = a.automation_id AND k.start_key = r.idempotency_key
            AND k.catching_up = 1 AND k.shared = 0
        ))
      GROUP BY a.automation_id, r.version
    `.pipe(Effect.mapError(storageFailed));
    return yield* withBots(started);
  });
  const total = (rows: ReadonlyArray<{ readonly count: number }>) =>
    rows.reduce((sum, { count }) => sum + count, 0);
  /**
   * Whether the starts with a bot step that came here since `since`, made or waiting for room, are
   * as many as a loop would make in the room a backlog leaves.
   */
  const isLoopLikely = Effect.fnUntraced(function* (since: Statement.Fragment) {
    const before = DateTime.formatIso(
      DateTime.subtractDuration(yield* DateTime.now, BACKLOG_AFTER),
    );
    const starts = yield* sql<{
      readonly id: AutomationId;
      readonly version: number;
      readonly came: number;
      readonly backlog: number;
    }>`
      SELECT id, version,
        COUNT(*) FILTER (WHERE came_at >= ${since}) AS came,
        COUNT(*) FILTER (WHERE came_at < ${before}) AS backlog
      FROM (
        SELECT a.automation_id AS id, r.version, COALESCE(k.held_at, r.started_at) AS came_at
        FROM workflow_runs r
        JOIN automations a ON r.workflow = ${Automations.AUTOMATION_PREFIX} || a.automation_id
        LEFT JOIN automation_released_starts k
          ON k.automation_id = a.automation_id AND k.start_key = r.idempotency_key
        WHERE r.started_at >= ${since} AND COALESCE(k.catching_up, 0) = 0 AND NOT ${neverBegan}
        UNION ALL
        SELECT a.automation_id, a.published_version, h.held_at
        FROM automation_held_starts h JOIN automations a ON a.automation_id = h.automation_id
        WHERE h.held_at >= ${since} AND a.enabled = 1 AND a.held_batch_size IS NULL
      )
      GROUP BY id, version
    `.pipe(Effect.mapError(storageFailed));
    const byBots = yield* withBots(starts);
    const came = byBots.reduce((sum, each) => sum + each.came, 0);
    const backlog = byBots.reduce((sum, each) => sum + each.backlog, 0);
    return came >= Math.max(BOTS_CAME_AT_LEAST, BOTS_CAME_PER_HOUR_HERE - backlog);
  });
  /** An hour ago, or since when its starts can pause it if that is later. */
  const countedSince = (id: AutomationId, hourAgo: string) => sql`
    MAX(${hourAgo}, COALESCE(
      (SELECT starts_counted_from FROM automations WHERE automation_id = ${id}), ''
    ))
  `;
  const hourAgo = DateTime.now.pipe(
    Effect.map((now) => DateTime.formatIso(DateTime.subtract(now, { hours: 1 }))),
  );
  /** When an automation started in the last hour, since it was turned on. */
  const lastStarts = Effect.fnUntraced(function* (id: AutomationId) {
    const rows = yield* sql<{ readonly at: string }>`
      SELECT started_at AS "at" FROM workflow_runs
      WHERE workflow = ${Automations.workflowName(id)}
        AND started_at >= MAX(${yield* hourAgo}, COALESCE(
          (SELECT turned_on_at FROM automations WHERE automation_id = ${id}), ''
        ))
    `;
    return rows.map((row) => DateTime.toEpochMillis(DateTime.makeUnsafe(row.at)));
  });

  /** The starts with a bot step being made now: two at once must not both take the last place. */
  let botsStarting = 0;
  const countingBots = <A, E, R>(graph: AutomationGraph, start: Effect.Effect<A, E, R>) =>
    hasBot(graph)
      ? Effect.acquireUseRelease(
          Effect.sync(() => void (botsStarting += 1)),
          () => start,
          () => Effect.sync(() => void (botsStarting -= 1)),
        )
      : start;
  /** How many starts with a bot step this machine made in the last hour, or is making. */
  const botsHere = Effect.gen(function* () {
    // Read first: a start that ends meanwhile counts twice at worst, and never not at all.
    const starting = botsStarting;
    return starting + total(yield* botRunsSince(sql`${yield* hourAgo}`));
  });
  /** When a start nobody turned back on last waited for room on this machine. */
  let roomWantedAt = (yield* sql<{ readonly at: string | null }>`
    SELECT MAX(made_at) AS "at" FROM automation_released_starts WHERE catching_up = 0
  `.pipe(Effect.orElseSucceed(() => [])))[0]?.at;
  const wantsRoom = Effect.map(nowIso, (at) => void (roomWantedAt = at));
  /**
   * For an hour then, those that catch up keep to their share. They would take the room again each
   * time theirs frees, and a loop that waits for it would never make enough starts to be stopped.
   */
  const isRoomWanted = Effect.map(hourAgo, (since) => (roomWantedAt ?? "") > since);
  /** The automations whose kept starts wait for something else than their pace. */
  const heldBack = new Set<AutomationId>();
  /**
   * Whether a start that waits may go now: null when not. Those there were when it was turned on
   * catch up: they go in batches, then what came behind them while it lessens, or it pauses, as it
   * may be starting itself. They leave the others room, but for a small share of the hour. One
   * that came since only waits for room.
   */
  const mayGo = Effect.fnUntraced(function* (version: Automations.NewestVersion, heldAt: string) {
    const { id } = version;
    const [batch] = yield* sql<{
      readonly size: number | null;
      readonly until: string | null;
      readonly few: number | null;
      readonly behind: number;
      readonly last: string;
    }>`
      SELECT a.held_batch_size AS size, a.held_batch_until AS until, a.held_batch_few AS few,
        COUNT(h.held_at) AS behind, MAX(h.held_at) AS last
      FROM automations a LEFT JOIN automation_held_starts h ON h.automation_id = a.automation_id
        AND h.held_at > COALESCE(a.held_batch_until, '')
      WHERE a.automation_id = ${id}
      GROUP BY a.automation_id
    `;
    const catchingUp = batch !== undefined && batch.size !== null;
    if (!isCounted(version.graph)) return { catchingUp, shared: false };
    if (catchingUp && (batch.until === null || heldAt > batch.until)) {
      const next =
        batch.size === 0
          ? { size: batch.behind, few: 0 }
          : nextBatch({ size: batch.size, few: batch.few ?? 0 }, batch.behind);
      if (next === null) {
        yield* automations.setEnabled({ id, enabled: false }, "starts").pipe(Effect.ignore);
        if ((yield* automations.newest(id))?.pausedByStarts === true) {
          yield* noted(
            id,
            "cancelled",
            `Paused: ${batch.behind} starts came while it made those it had kept, so it may be starting itself. They wait: turned back on, it makes them, unless you drop them.`,
            { code: "tooManyMeanwhile", count: batch.behind },
          );
        }
        return null;
      }
      yield* sql`
        UPDATE automations SET
          held_batch_size = ${next.size}, held_batch_until = ${batch.last},
          held_batch_few = ${next.few}
        WHERE automation_id = ${id}
      `;
    }
    if ((yield* lastStarts(id)).length >= STARTS_PER_HOUR) {
      heldBack.delete(id);
      return null;
    }
    if (!hasBot(version.graph)) return { catchingUp, shared: false };
    // This one is counted already.
    const here = (yield* botsHere) - 1;
    if (here < BOT_STARTS_PER_HOUR_HERE) {
      const shared = catchingUp && (here >= HELD_BOT_STARTS_PER_HOUR_HERE || (yield* isRoomWanted));
      return { catchingUp, shared };
    }
    if (!catchingUp) yield* wantsRoom;
    heldBack.add(id);
    return null;
  });

  /**
   * Notes that a start that waited goes, before it does: what one that catches up starts pauses
   * no other. False when it goes on the share, and another took it.
   */
  const noteReleased = Effect.fnUntraced(function* (
    id: AutomationId,
    start: HeldStart,
    { catchingUp, shared }: { readonly catchingUp: boolean; readonly shared: boolean },
  ) {
    const now = yield* DateTime.now;
    const at = DateTime.formatIso(now);
    const since = DateTime.formatIso(DateTime.subtractDuration(now, HELD_SHARE_EVERY));
    const taken = yield* sql`
      INSERT INTO automation_released_starts (
        automation_id, start_key, held_at, made_at, catching_up, shared
      )
      SELECT ${id}, ${start.key}, ${start.heldAt}, ${at}, ${catchingUp ? 1 : 0}, ${shared ? 1 : 0}
      WHERE ${shared ? 0 : 1} OR NOT EXISTS (
        SELECT 1 FROM automation_released_starts WHERE shared = 1 AND made_at > ${since}
      )
      ON CONFLICT (automation_id, start_key) DO UPDATE SET
        made_at = excluded.made_at, catching_up = excluded.catching_up, shared = excluded.shared
      RETURNING 1
    `;
    return taken.length > 0;
  });

  interface HeldStart {
    readonly key: string;
    readonly trigger: string;
    readonly watched: string;
    readonly heldAt: string;
  }
  /** `said`: what the history says of one that never starts, or it would be lost without a word. */
  const forgetHeld = (
    id: AutomationId,
    start: HeldStart,
    said: ReturnType<typeof noted> = Effect.void,
  ) =>
    sql
      .withTransaction(
        Effect.andThen(
          sql`
            DELETE FROM automation_held_starts
            WHERE automation_id = ${id} AND start_key = ${start.key}
          `,
          said,
        ),
      )
      .pipe(Effect.tap(() => Effect.sync(() => heldFailing.forget(id, start.key))));
  /** Gives up a kept start that failed for an hour, and says so. */
  const giveUpHeld = (id: AutomationId, start: HeldStart) =>
    forgetHeld(
      id,
      start,
      noted(id, "missed", "A start it had kept failed for an hour, so it gave up on it.", {
        code: "gaveUp",
        ...itemIn(Option.getOrElse(triggerOf(start.trigger), () => ({}))),
      }),
    );

  /**
   * Whether the engine took one of `runs` then: it has a step. Its row alone says nothing, as it is
   * stored before the engine has the run.
   */
  const wasTaken = (runs: Statement.Fragment, { from, to }: Span) =>
    sql`
      SELECT 1 FROM workflow_runs r
      WHERE ${runs} AND r.started_at >= ${DateTime.formatIso(DateTime.makeUnsafe(from))}
        AND r.started_at < ${DateTime.formatIso(DateTime.makeUnsafe(to))}
        AND EXISTS (SELECT 1 FROM workflow_steps s WHERE s.run_id = r.run_id)
      LIMIT 1
    `.pipe(Effect.map((rows) => rows.length > 0));
  const runsOf = (id: AutomationId) => sql`r.workflow = ${Automations.workflowName(id)}`;
  const runsOfOthers = (id: AutomationId) => sql`
    r.workflow LIKE ${`${Automations.AUTOMATION_PREFIX}%`}
      AND r.workflow != ${Automations.workflowName(id)}
  `;
  /**
   * Whether it is this automation that fails, and has for long: it started nothing for a day, on
   * all along with this start kept, and since then the start failed twice around the start of
   * another automation, the last time within the hour. When none starts, nothing works for now,
   * and the start is kept. What was seen before its last run says nothing of an outage since.
   */
  const failsAlone = Effect.fnUntraced(function* (
    id: AutomationId,
    start: HeldStart,
    others: ReadonlyArray<number>,
  ) {
    const [first, last] = others;
    const now = DateTime.toEpochMillis(yield* DateTime.now);
    if (first === undefined || last === undefined || now - last > RETRIES_FOR_MS) return false;
    const [idle] = yield* sql<{ readonly since: string }>`
      SELECT MAX(
        ${start.heldAt},
        COALESCE((SELECT turned_on_at FROM automations WHERE automation_id = ${id}), ''),
        COALESCE((
          SELECT MAX(started_at) FROM workflow_runs WHERE workflow = ${Automations.workflowName(id)}
        ), '')
      ) AS since
    `;
    if (idle === undefined) return false;
    const since = DateTime.toEpochMillis(DateTime.makeUnsafe(idle.since));
    return now - since >= Duration.toMillis(KEPT_AT_LEAST) && first > since;
  });

  /**
   * Makes one kept start. `waits`: those after it wait too, as they do for one that `failed`.
   * `refused` or `stuck`, it fails for what it is or has for an hour: they go before it. `inTurn`:
   * it is its turn among the automations, so it may go on the share of the hour.
   */
  const releaseOne = Effect.fnUntraced(function* (
    id: AutomationId,
    start: HeldStart,
    inTurn: boolean,
    pass: Pass,
  ) {
    // Read under the lock: another release, a pause or a new version may have come meanwhile.
    const version = yield* automations.newest(id);
    if (version === undefined || !version.enabled) return "waits" as const;
    const kept = yield* sql`
      SELECT 1 FROM automation_held_starts
      WHERE automation_id = ${id} AND start_key = ${start.key}
    `;
    if (kept.length === 0) return "gone" as const;
    const trigger = Option.getOrElse(triggerOf(start.trigger), () => ({}));
    // One a version published since no longer starts on, or that watches something else, is
    // dropped and said. One that cannot be checked now matched when it came.
    const mismatch =
      start.watched === Automations.watchedOf(version.graph.trigger)
        ? yield* noLongerStarts(version, trigger).pipe(Effect.orElseSucceed(() => null))
        : {};
    if (mismatch !== null) {
      yield* forgetHeld(
        id,
        start,
        noted(id, "skipped", "A start that waited no longer matches it.", {
          code: "noLongerMatches",
          ...itemIn(trigger),
          ...mismatch,
        }),
      );
      return "gone" as const;
    }
    // It waits here for the run going on, not in the queue: a pause then leaves it kept.
    // ponytail: the sweep looks again, so one start each half minute at most.
    const stored = yield* isStored(id, start.key);
    if (
      !stored &&
      ((yield* turnedDown(id, version.graph)) !== null ||
        (whileRunningOf(version.graph) === "queue" && (yield* isGoing(id))))
    ) {
      heldBack.add(id);
      heldFailing.waits(id);
      return "waits" as const;
    }
    const outcome = yield* countingBots(
      version.graph,
      Effect.gen(function* () {
        if (!stored) {
          const going = yield* mayGo(version, start.heldAt);
          if (going === null) return "notYet" as const;
          if ((going.shared && !inTurn) || !(yield* noteReleased(id, start, going))) {
            heldBack.add(id);
            return "notYet" as const;
          }
        }
        return yield* fireNow(version, trigger, start.key, true).pipe(
          Effect.catchCause((cause) =>
            isNotRegistered(cause)
              ? Effect.succeed("notRegistered" as const)
              : Effect.as(
                  Effect.logWarning("A kept start did not start", cause),
                  isRefused(cause) ? ("refused" as const) : ("failed" as const),
                ),
          ),
        );
      }),
    );
    if (outcome === "notYet") {
      heldFailing.waits(id);
      return "waits" as const;
    }
    // It did not go, so it leaves its share to the next.
    if (outcome !== "started" && outcome !== "already") {
      yield* sql`
        DELETE FROM automation_released_starts
        WHERE automation_id = ${id} AND start_key = ${start.key}
      `;
    }
    if (outcome === "refused" || outcome === "failed" || outcome === "notRegistered") {
      heldBack.add(id);
      const now = DateTime.toEpochMillis(yield* DateTime.now);
      const failing = heldFailing.failed(id, start.key, outcome, now, pass);
      const { failedFor, since, between } = failing;
      const forLong = failedFor >= RETRIES_FOR_MS;
      // They all wait for an engine with their version.
      if (outcome === "notRegistered") return "waits" as const;
      // Turned down for what it is, it holds up nothing, and never starts.
      if (outcome === "refused") {
        if (forLong) yield* giveUpHeld(id, start);
        return "refused" as const;
      }
      // Another went since it first failed: this one may be what fails, and not the engine.
      const otherWent = yield* wasTaken(runsOf(id), { from: since, to: now + 1 });
      // Letting the others go first loses nothing, giving it up does: that takes being sure, and
      // the engine may have worked since only to fail again now.
      const { own, others } =
        between === undefined
          ? failing
          : heldFailing.proved(id, start.key, between, {
              own: yield* wasTaken(runsOf(id), between),
              others: yield* wasTaken(runsOfOthers(id), between),
            });
      const isSure = own !== undefined && own.last > own.first;
      // One that waits its turn between its tries hardly adds up an hour of them.
      const isGivenUp = isSure
        ? forLong || own.last - own.first >= RETRIES_FOR_MS
        : forLong && (yield* failsAlone(id, start, others));
      if (isGivenUp) yield* giveUpHeld(id, start);
      // Else those after it wait for it, as an engine starting again fails any: not for good,
      // though.
      return forLong || otherWent ? ("stuck" as const) : ("failed" as const);
    }
    heldFailing.forget(id, start.key);
    // Paused again, by itself or by a person, or turned down: it waits with its first time.
    if (outcome !== "started" && outcome !== "already" && outcome !== "gone") {
      heldBack.add(id);
      return "waits" as const;
    }
    heldBack.delete(id);
    if (outcome === "started") heldFailing.told.delete(id);
    // Each row goes once its start is made: a release cut short leaves the rest, and its start
    // key keeps the next one from starting any twice.
    yield* forgetHeld(id, start);
    return outcome === "started" ? ("started" as const) : ("gone" as const);
  });

  interface SweptStarts {
    readonly pass: Pass;
    readonly failed: Set<string>;
    stuck: boolean;
    started: boolean;
  }
  const newSweep = (pass: Pass): SweptStarts => ({
    pass,
    failed: new Set(),
    stuck: false,
    started: false,
  });
  /** Goes through kept starts, and notes when it is over. */
  const inPass = <A, E, R>(release: (pass: Pass) => Effect.Effect<A, E, R>) =>
    Effect.suspend(() => {
      const pass: Pass = {};
      return release(pass).pipe(
        Effect.ensuring(
          Effect.map(DateTime.now, (now) => void (pass.endedAt = DateTime.toEpochMillis(now))),
        ),
      );
    });
  /**
   * Starts what was kept while it was paused, oldest first. The next sweep takes what is left.
   * `inTurn`: one start at most, then the others have theirs. True when one more may go.
   * `sweep`: what it did in this sweep already. One that failed is not tried again in it, and once
   * one is stuck, those that begin to fail hold up none either.
   */
  const releaseHeld = Effect.fn("AutomationRuns.releaseHeld")(function* (
    id: AutomationId,
    inTurn: boolean,
    sweep: SweptStarts,
  ): Effect.fn.Return<boolean, AutomationStorageError> {
    const [first, ...others] = yield* sql<HeldStart>`
      SELECT start_key AS "key", trigger_json AS "trigger", watched, held_at AS "heldAt"
      FROM automation_held_starts WHERE automation_id = ${id} ORDER BY held_at, start_key
    `.pipe(Effect.mapError(storageFailed));
    if (first === undefined) return false;
    // Those that failed longest ago come last, after all that never did: however many fail, one
    // that can start is found.
    const triedAt = ({ key }: HeldStart) => heldFailing.get(id, key)?.triedAt ?? 0;
    const inOrder = [first, ...others.toSorted((left, right) => triedAt(left) - triedAt(right))];
    for (const start of inOrder) {
      if (sweep.failed.size >= FAILED_TRIES_PER_SWEEP) break;
      if (sweep.failed.has(start.key)) continue;
      const outcome = yield* releaseOne(id, start, inTurn, sweep.pass).pipe(
        Effect.mapError((error) =>
          error._tag === "AutomationStorageError" ? error : storageFailed(error),
        ),
        lockOf(id).withPermits(1),
      );
      if (outcome === "waits") break;
      if (outcome === "stuck") sweep.stuck = true;
      if (outcome === "refused" || outcome === "stuck" || outcome === "failed") {
        sweep.failed.add(start.key);
      }
      if (outcome === "failed" && !sweep.stuck) break;
      if (outcome === "started") {
        sweep.started = true;
        if (inTurn) return true;
      }
    }
    // One started: what failed for an hour is tried once more before anything is said of it.
    if (sweep.started || heldFailing.told.has(id)) return false;
    // Said once until one starts, however many fail.
    const stuck = inOrder.find(({ key }) => {
      const failing = heldFailing.get(id, key);
      return failing !== undefined && !failing.waited && failing.failedFor >= RETRIES_FOR_MS;
    });
    if (stuck !== undefined) {
      heldFailing.told.add(id);
      yield* noted(
        id,
        "missed",
        "A start it had kept could not be made for an hour. It is made once it can.",
        {
          code: "stillFailing",
          ...itemIn(Option.getOrElse(triggerOf(stuck.trigger), () => ({}))),
        },
      ).pipe(
        Effect.onError(() => Effect.sync(() => heldFailing.told.delete(id))),
        Effect.mapError(storageFailed),
      );
    }
    return false;
  });

  /**
   * The runs that did nothing yet, but for those of starts that waited here: no run was going on.
   * One of them can begin any time: only `stopRuns` ends it safely.
   */
  const runsNotBegun = (id: AutomationId) =>
    sql`
      SELECT r.run_id AS "runId" FROM workflow_runs r
      WHERE r.workflow = ${Automations.workflowName(id)} AND r.ended_at IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM workflow_steps s WHERE s.run_id = r.run_id AND s.kind != 'queue'
        )
        AND NOT EXISTS (
          SELECT 1 FROM automation_released_starts k
          WHERE k.automation_id = ${id} AND k.start_key = r.idempotency_key
        )
    `.pipe(Effect.flatMap(decodeRunRows), Effect.mapError(storageFailed));

  /**
   * Paused by a person, it starts nothing more: those of these runs still queued are stopped, and
   * say so. One that paused by itself accepted them, and lets them run.
   */
  const stopRuns = Effect.fn("AutomationRuns.stopRuns")(function* (
    id: AutomationId,
    waiting: ReadonlyArray<typeof RunRow.Type>,
  ) {
    // Turned on again, it reads its project anew: what came in while paused starts nothing.
    yield* inbox.forgetWatch(id);
    yield* inbox.forgetIssues(id);
    yield* Effect.forEach(
      waiting,
      ({ runId }) =>
        workflows.cancelQueued(runId, PAUSED_BEFORE_START).pipe(
          // Publishing stops the engine, which can cut a cancel short: the next one takes it.
          Effect.sandbox,
          Effect.retry({ times: 32, schedule: Schedule.spaced("250 millis") }),
          Effect.matchCauseEffect({
            // One that began since it was listed goes to its end, as any other.
            onSuccess: (stopped) =>
              stopped
                ? noted(id, "cancelled", "Paused before it started.", { code: "pausedBeforeStart" })
                : Effect.void,
            onFailure: (cause) =>
              Effect.andThen(
                Effect.logWarning("A waiting run of a paused automation was not stopped", cause),
                noted(
                  id,
                  "failed",
                  "A run that was waiting could not be stopped, so it may still run.",
                  { code: "notStopped" },
                ),
              ),
          }),
          Effect.catchCause((cause) =>
            Effect.logWarning("What a pause did to a waiting run was not noted", cause),
          ),
        ),
      // Together, so none takes the place of the one before it.
      { concurrency: 32, discard: true },
    );
  });

  /** Once the start under way is made, no other is. The run going on goes to its end. */
  const stopWaiting = Effect.fnUntraced(function* (id: AutomationId) {
    const waiting = yield* runsNotBegun(id).pipe(
      automations.tasks.starting(id),
      lockOf(id).withPermits(1),
    );
    yield* stopRuns(id, waiting);
  });

  const pauseForBot = Effect.fn("AutomationRuns.pauseForBot")(function* (
    id: AutomationId,
    { botId, name }: { readonly botId: BotId; readonly name: string },
  ) {
    if (!(yield* automations.findPublished({ id })).enabled) return false;
    yield* automations.setEnabled({ id, enabled: false }, pausedByBot(botId));
    yield* noted(id, "cancelled", `Paused by ${name}.`, { code: "pausedByBot", name }).pipe(
      Effect.mapError(storageFailed),
    );
    yield* stopWaiting(id);
    return true;
  });

  /** Why it cannot be turned on; none when it can. */
  const refusedOn = Effect.fnUntraced(function* (id: AutomationId) {
    const { published } = yield* automations.findPublished({ id });
    if (published === null) return [];
    return [...(yield* callProblems(id, published)), ...(yield* turnOnProblems(id, published))];
  });

  /** Just turned on: `wasReading` when it read its project while it was paused too. */
  const goOn = Effect.fnUntraced(function* (id: AutomationId, wasReading: boolean) {
    // Read at once, so what comes in from now on starts it. One that read on while it was paused
    // starts what it kept first, which came before.
    const read = startWatching(id).pipe(Effect.ignore);
    if (!wasReading) yield* read;
    // It is on by now, whatever comes of them: the next sweep takes those that did not go.
    yield* inPass((pass) => releaseHeld(id, false, newSweep(pass))).pipe(
      Effect.catch((cause) => Effect.logWarning("Kept starts did not start", { id, cause })),
    );
    if (wasReading) yield* read;
  });

  const setEnabled: AutomationRuns["Service"]["setEnabled"] = Effect.fn(
    "AutomationRuns.setEnabled",
  )(function* (input: AutomationSetEnabledInput) {
    if (!input.enabled) {
      const paused = yield* automations.setEnabled(input);
      yield* stopWaiting(input.id);
      return paused;
    }
    const problems = yield* refusedOn(input.id);
    if (problems.length > 0) return yield* new AutomationGraphError({ problems });
    // Before it is on: a sweep would start them. What it had no room to read is dropped too, all
    // under the lock, so a read under way keeps no more in between.
    if (input.held === "drop") {
      yield* dropHeld(input.id).pipe(
        Effect.andThen(inbox.forgetWatch(input.id)),
        Effect.andThen(inbox.forgetIssues(input.id)),
        lockOf(input.id).withPermits(1),
      );
    }
    const reading = (yield* inbox.watch(input.id)) !== undefined;
    const automation = yield* automations.setEnabled(input);
    yield* goOn(input.id, reading);
    return automation;
  });

  // One at a time, so a pause that comes while they are turned on again has the last word.
  const allAtOnce = yield* Semaphore.make(1);
  const pauseAll: AutomationRuns["Service"]["pauseAll"] = Effect.gen(function* () {
    const paused = yield* allAtOnce.withPermits(1)(automations.pauseAll);
    // Those of an earlier pause too: a server that stopped halfway left runs that wait.
    const together = yield* automations.pausedTogether;
    yield* Effect.forEach(together, ({ id }) => stopWaiting(id), {
      concurrency: 8,
      discard: true,
    });
    return { paused: paused.length };
    // Whoever asked may be gone by now, and what waits is stopped all the same.
  }).pipe(Effect.uninterruptible, Effect.withSpan("AutomationRuns.pauseAll"));

  /** Turns on those that can be, and nothing slow: a pause of all waits for it. */
  const turnOnTogether = Effect.gen(function* () {
    yield* requireOn;
    const resumed: Array<{ readonly id: AutomationId; readonly wasReading: boolean }> = [];
    const refused: Array<AutomationsResumed["refused"][number]> = [];
    for (const each of yield* automations.pausedTogether) {
      if ((yield* refusedOn(each.id)).length > 0) refused.push(each);
      else {
        const wasReading = (yield* inbox.watch(each.id)) !== undefined;
        resumed.push({ id: each.id, wasReading });
      }
    }
    yield* automations.resumeTogether(
      resumed.map(({ id }) => id),
      refused.map(({ id }) => id),
    );
    return { refused, resumed };
  });
  const resumeAll: AutomationRuns["Service"]["resumeAll"] = Effect.gen(function* () {
    const { refused, resumed } = yield* allAtOnce.withPermits(1)(turnOnTogether);
    yield* Effect.forEach(resumed, ({ id, wasReading }) => goOn(id, wasReading), {
      concurrency: 8,
      discard: true,
    });
    return { resumed: resumed.length, refused };
  }).pipe(Effect.withSpan("AutomationRuns.resumeAll"));

  /** How many starts are kept for it, and whether that is all it can keep. */
  const keptFor = (id: AutomationId) =>
    sql<{ readonly count: number; readonly bytes: number; readonly last: string | null }>`
      SELECT COUNT(*) AS count, COALESCE(SUM(octet_length(trigger_json)), 0) AS bytes,
        MAX(held_at) AS last
      FROM automation_held_starts WHERE automation_id = ${id}
    `.pipe(
      Effect.map(([kept]) => ({
        count: kept?.count ?? 0,
        last: kept?.last ?? null,
        full:
          kept !== undefined &&
          (kept.count >= Automations.HELD_AT_MOST || kept.bytes > Automations.HELD_BYTES_AT_MOST),
      })),
    );

  /** Keeps a start for when the automation is on again, or those kept before it are made. */
  const hold = Effect.fn("AutomationRuns.hold")(function* (
    version: Automations.RunnableVersion,
    trigger: AutomationRunInput["trigger"],
    key: string,
  ) {
    const fired = yield* encodeFired(trigger);
    const known = yield* sql`
      SELECT 1 FROM automation_held_starts
      WHERE automation_id = ${version.id} AND start_key = ${key}
    `;
    // One kept already keeps its time: it starts in the order it first came.
    if (known.length > 0) return "held" as const;
    const kept = yield* keptFor(version.id);
    if (kept.full) {
      // The sender of a call is told, and can call again; an item is read again once there is room.
      if (version.graph.trigger?.type !== "webhook" && kindOf(version.graph.trigger) === null) {
        yield* noted(
          version.id,
          "missed",
          `More than ${Automations.HELD_AT_MOST} starts were waiting: the ones after are not kept.`,
          { code: "heldFull", count: kept.count },
        );
      }
      return "heldFull" as const;
    }
    // Always after the one before, so those kept in the same moment start in the order they came.
    const now = yield* nowIso;
    const heldAt =
      kept.last !== null && kept.last >= now
        ? DateTime.formatIso(DateTime.add(DateTime.makeUnsafe(kept.last), { milliseconds: 1 }))
        : now;
    yield* sql`
      INSERT INTO automation_held_starts (
        automation_id, start_key, trigger_json, watched, held_at
      ) VALUES (
        ${version.id}, ${key}, ${fired}, ${Automations.watchedOf(version.graph.trigger)}, ${heldAt}
      )
    `;
    return "held" as const;
  }, Effect.mapError(storageFailed));

  /** Whether a start under `key` made its run. One cleaned up since left its key in the receipts. */
  const isStored = (id: AutomationId, key: string) =>
    sql`
      SELECT 1 FROM workflow_runs
      WHERE workflow = ${Automations.workflowName(id)} AND idempotency_key = ${key}
      UNION ALL
      SELECT 1 FROM workflow_opened_run_receipts
      WHERE workflow = ${Automations.workflowName(id)} AND idempotency_key = ${key}
    `.pipe(
      Effect.map((rows) => rows.length > 0),
      Effect.mapError(storageFailed),
    );

  /**
   * A start by a trigger, unless what goes on already says otherwise. `kept` for one that waited:
   * it does not wait behind the others.
   */
  const fireNow = Effect.fn("AutomationRuns.fire")(function* (
    version: Automations.RunnableVersion,
    trigger: AutomationRunInput["trigger"],
    key: string,
    kept = false,
  ) {
    // Deleted since its version was read, it starts nothing; paused since by a person, neither.
    const [now] = yield* sql<{ readonly enabled: number; readonly pausedBy: string | null }>`
      SELECT enabled, paused_by AS "pausedBy" FROM automations WHERE automation_id = ${version.id}
    `.pipe(Effect.mapError(storageFailed));
    if (now === undefined) return "gone" as const;
    if (now.enabled === 0 && now.pausedBy !== "starts") return "paused" as const;
    // Started already, by a sweep the server stopped before it noted the next time.
    if (yield* isStored(version.id, key)) return "already" as const;
    // Paused by itself, it keeps the start whatever its steps are now.
    if (now.enabled === 0) return yield* hold(version, trigger, key);
    const isItem = kindOf(version.graph.trigger) !== null;
    /** Turns it down, and says so, when what goes on now asks to. */
    const refusedNow = Effect.gen(function* () {
      const refused = yield* turnedDown(version.id, version.graph);
      if (refused === null) return null;
      // An item is read again once there is room: it is not lost, so nothing is said.
      if (isItem && refused.kind === "queueFull") return refused.kind;
      yield* noted(version.id, refused.kind, refused.reason, {
        ...refused.about,
        ...itemIn(trigger),
      });
      return refused.kind;
    });
    const waiting = kept
      ? 0
      : (yield* keptFor(version.id).pipe(Effect.mapError(storageFailed))).count;
    // One that skips while it runs keeps none of what comes then: they would pile up.
    if (waiting > 0 && whileRunningOf(version.graph) === "skip") {
      const refused = yield* refusedNow;
      if (refused !== null) return refused;
    }
    const catchingUp =
      !kept &&
      (yield* sql`
        SELECT 1 FROM automations
        WHERE automation_id = ${version.id} AND held_batch_size IS NOT NULL
      `.pipe(Effect.mapError(storageFailed))).length > 0;
    // On again, what comes waits behind those kept before it.
    if (catchingUp && waiting > 0) return yield* hold(version, trigger, key);
    // All it kept went: it counts afresh, or the last ones would pause it at once.
    if (catchingUp) {
      yield* sql`
        UPDATE automations SET
          held_batch_size = NULL, held_batch_until = NULL, held_batch_few = NULL,
          starts_counted_from = ${yield* nowIso}
        WHERE automation_id = ${version.id}
      `.pipe(Effect.mapError(storageFailed));
    }
    // A bot can make what starts its own automation again, by tools Yunoo does not see, and what
    // an automation writes can come back through another service: past this many starts in an
    // hour, the automation pauses and says so, whatever made them.
    // One it kept goes at its own pace instead.
    const withBot = hasBot(version.graph);
    if (!kept && isCounted(version.graph)) {
      // Turned back on, it counts afresh: what started before it was checked does not pause it.
      const since = countedSince(version.id, yield* hourAgo);
      // Delayed for want of room, starts can go together though few came: those are no loop.
      const [counted] = yield* sql<{ readonly starts: number; readonly came: number }>`
        SELECT
          COUNT(*) FILTER (WHERE started_at >= ${since}) AS starts,
          COUNT(*) FILTER (WHERE came_at >= ${since}) AS came
        FROM (
          SELECT r.started_at, COALESCE(k.held_at, r.started_at) AS came_at
          FROM workflow_runs r LEFT JOIN automation_released_starts k
            ON k.automation_id = ${version.id} AND k.start_key = r.idempotency_key
          WHERE r.workflow = ${Automations.workflowName(version.id)}
            AND r.started_at >= ${since}
          UNION ALL
          SELECT NULL, held_at FROM automation_held_starts WHERE automation_id = ${version.id}
        )
      `.pipe(Effect.mapError(storageFailed));
      const tooMany =
        (counted?.starts ?? 0) >= STARTS_PER_HOUR && (counted?.came ?? 0) >= CAME_PER_HOUR;
      // Every automation's: two that start each other stop too.
      const byBots = withBot ? yield* botRunsSince(since, false) : [];
      const tooManyHere = total(byBots) >= BOT_STARTS_PER_HOUR_HERE && (yield* isLoopLikely(since));
      if (tooMany || tooManyHere) {
        const busiest = [...Map.groupBy(byBots, ({ id }) => id).values()]
          .map((rows) => ({ name: rows[0]!.name, count: total(rows) }))
          .toSorted((a, b) => b.count - a.count || (a.name < b.name ? -1 : 1))
          .slice(0, BUSIEST_NAMED);
        // Kept, never lost: turned back on, it starts what came meanwhile, or the person drops it.
        const outcome = yield* hold(version, trigger, key);
        yield* automations
          .setEnabled({ id: version.id, enabled: false }, "starts")
          .pipe(Effect.ignore);
        // A person paused it meanwhile: it is theirs, and says nothing of this one.
        if ((yield* automations.newest(version.id))?.pausedByStarts !== true) return outcome;
        const timed =
          version.graph.trigger?.type === "time" || version.graph.trigger?.type === "interval";
        const meanwhile = timed
          ? "This start waits: turned back on, it is made, unless you drop it. The times that pass meanwhile are skipped."
          : "What comes meanwhile waits: turned back on, it starts on it, unless you drop it.";
        yield* noted(
          version.id,
          "cancelled",
          tooMany
            ? `Paused: it started ${STARTS_PER_HOUR} times in an hour, and ${withBot ? "one of its steps is a bot that may be starting it again" : "it writes in an app"}. ${meanwhile}`
            : `Paused: bots on this machine started ${BOT_STARTS_PER_HOUR_HERE} times in an hour across automations, which may be starting each other. ${meanwhile}`,
          tooMany
            ? { code: withBot ? "tooManyStarts" : "tooManyWrites", count: STARTS_PER_HOUR }
            : { code: "tooManyStartsHere", count: BOT_STARTS_PER_HOUR_HERE, busiest },
        );
        return outcome;
      }
    }
    if (waiting > 0) return yield* hold(version, trigger, key);
    const refused = yield* refusedNow;
    if (refused !== null) return refused;
    const start = workflows
      .start(
        Automations.workflowName(version.id),
        { trigger },
        { idempotencyKey: key, version: version.version, from: "own" },
      )
      .pipe(
        // Publishing can stop the engine once it stored the run, before it says so: the engine
        // takes that run up again by itself, so the start did happen.
        Effect.catchCause((cause) =>
          Effect.flatMap(isStored(version.id, key), (stored) =>
            stored
              ? Effect.logWarning("A run was stored, and its start then failed", cause)
              : Effect.failCause(cause),
          ),
        ),
      );
    // What the pause above leaves out still counts here: neither the automation nor the machine
    // goes past its limit. It waits for room instead.
    const inRoom = Effect.gen(function* () {
      if (!kept && isCounted(version.graph)) {
        const isMachineFull = withBot && (yield* botsHere) > BOT_STARTS_PER_HOUR_HERE;
        if (isMachineFull) yield* wantsRoom;
        if (isMachineFull || (yield* lastStarts(version.id)).length >= STARTS_PER_HOUR) {
          return yield* hold(version, trigger, key);
        }
      }
      yield* start;
      return "started" as const;
    });
    return yield* kept ? inRoom : countingBots(version.graph, inRoom);
  });

  const fire = (
    version: Automations.RunnableVersion,
    trigger: AutomationRunInput["trigger"],
    key: string,
  ) => lockOf(version.id).withPermits(1)(fireNow(version, trigger, key));

  const startOnCallLocked = Effect.fnUntraced(function* (
    { id, read }: Parameters<AutomationRuns["Service"]["startOnCall"]>[0],
    freshKey: string,
  ) {
    const version = yield* automations.newest(id);
    if (version === undefined) return "gone" as const;
    if (!takesCalls(version)) return "paused" as const;
    const checked = yield* read(version);
    if (checked === null) return "unsigned" as const;
    const { call, callKey, sameFor } = checked;
    const now = DateTime.toEpochMillis(yield* DateTime.now);
    let startKey = freshKey;
    if (callKey !== null) {
      yield* sql`DELETE FROM automation_hook_calls WHERE expires_at <= ${now}`;
      // Written before the start, so one cut short is made again under the same key.
      yield* sql`
        INSERT INTO automation_hook_calls (automation_id, call_key, start_key, expires_at)
        VALUES (${id}, ${callKey}, ${startKey}, ${now + Duration.toMillis(sameFor)})
        ON CONFLICT DO NOTHING
      `;
      const [known] = yield* sql<{ readonly startKey: string; readonly started: number }>`
        SELECT start_key AS "startKey", started FROM automation_hook_calls
        WHERE automation_id = ${id} AND call_key = ${callKey}
      `;
      if (known?.started === 1) return "duplicate" as const;
      startKey = known?.startKey ?? startKey;
    }
    const outcome = yield* fireNow(version, call, startKey);
    if (
      callKey !== null &&
      outcome !== "queueFull" &&
      outcome !== "heldFull" &&
      outcome !== "paused" &&
      outcome !== "gone"
    ) {
      const note = sql`
        UPDATE automation_hook_calls SET started = 1
        WHERE automation_id = ${id} AND call_key = ${callKey}
      `;
      // Not noted, a start stored or kept stands all the same: sent again, its key finds it.
      yield* outcome === "skipped" ? note : Effect.ignore(note);
    }
    // Under this call's own key, the run found is the one a try before this one made.
    if (outcome === "already") return startKey === freshKey ? "started" : "duplicate";
    return outcome;
  });
  const startOnCall: AutomationRuns["Service"]["startOnCall"] = Effect.fn(
    "AutomationRuns.startOnCall",
  )(function* (input) {
    const freshKey = `call:${input.id}:${yield* random.uuidV4()}`;
    // Counted from when the call came, so calls that wait for each other are all answered in time.
    const giveUpAt = DateTime.toEpochMillis(
      DateTime.addDuration(yield* DateTime.now, CALL_RETRIED_FOR),
    );
    // Looked at once its turn came: past that, a call goes to its end, and its sender hears so.
    return yield* Effect.flatMap(stop.isShut, (shut) =>
      shut ? Effect.succeed("stopping" as const) : startOnCallLocked(input, freshKey),
    ).pipe(
      // Published or restarted a moment ago, the engine may be stopping, or taking in a version
      // that is no longer the one read. Under the same key, trying again never makes two runs.
      Effect.sandbox,
      Effect.retry({
        schedule: Schedule.spaced("250 millis"),
        while: (cause) =>
          Option.getOrUndefined(Cause.findErrorOption(cause))?._tag === "WorkflowInputError"
            ? Effect.succeed(false)
            : Effect.map(DateTime.now, (at) => DateTime.toEpochMillis(at) < giveUpAt),
      }),
      Effect.catch(Effect.failCause),
      lockOf(input.id).withPermits(1),
      Effect.catchTags({
        SqlError: (cause) => Effect.fail(storageFailed(cause)),
        SchemaError: (cause) => Effect.fail(storageFailed(cause)),
      }),
    );
  });

  /** The call the owner kept as an example. */
  const keptCall = Effect.fn("AutomationRuns.keptCall")(function* (id: AutomationId) {
    const [row] = yield* sql<{ readonly example: string | null }>`
      SELECT example_json AS "example" FROM automation_hooks WHERE automation_id = ${id}
    `;
    const example = row?.example ?? null;
    return example === null ? null : yield* decodeCall(example);
  }, Effect.mapError(readFailed));

  /** The call kept as an example, else the one that last started the automation. */
  const exampleCall = Effect.fn("AutomationRuns.exampleCall")(function* (
    id: AutomationId,
    last: AutomationRunInput["trigger"] | null,
  ) {
    return (yield* keptCall(id)) ?? (isCall(last) ? last : null);
  });

  const textDigest = (text: string) =>
    digest
      .digest(Digest.sha256, new TextEncoder().encode(text))
      .pipe(Effect.map(Hex.encode), Effect.orDie);

  /** What tells a call from another, without keeping it: one can be a megabyte. */
  const callDigest = (call: AutomationCall) =>
    encodeCall(call).pipe(Effect.orDie, Effect.flatMap(textDigest));

  /** The call a try was on, from where it was read; null once it is replaced or cleaned up. */
  const triedCall = Effect.fn("AutomationRuns.triedCall")(function* (
    id: AutomationId,
    tried: Try,
    trigger: AutomationGraph["trigger"],
  ) {
    const kept = yield* keptCall(id);
    if (kept !== null && (yield* callDigest(kept)) === tried.on) return exampleOf(kept, trigger);
    const [row] = yield* sql`
      SELECT run_id AS "runId", input_json AS "input" FROM workflow_runs
      WHERE workflow = ${Automations.workflowName(id)} AND run_id = ${tried.lastRun}
    `.pipe(Effect.flatMap(decodeLastRun), Effect.mapError(readFailed));
    const call = row === undefined ? null : startedOn(row.input);
    return isCall(call) && (yield* callDigest(call)) === tried.on ? exampleOf(call, trigger) : null;
  });

  const setNext = (id: AutomationId, trigger: string, next: DateTime.Utc) =>
    sql`
      INSERT INTO automation_schedules (automation_id, trigger_json, next_at)
      VALUES (${id}, ${trigger}, ${DateTime.formatIso(next)})
      ON CONFLICT (automation_id) DO UPDATE SET
        trigger_json = excluded.trigger_json, next_at = excluded.next_at
    `;

  /** When a trigger is next due after `from`; null when it is no time, or is not all set. */
  const nextOf = (trigger: AutomationGraph["trigger"], from: DateTime.Utc) =>
    trigger?.type === "interval"
      ? trigger.everyMinutes === undefined
        ? null
        : DateTime.add(from, { minutes: trigger.everyMinutes })
      : trigger?.type === "time"
        ? slotAfter(trigger, from)
        : null;

  /**
   * Leaves behind a time that came while its version could not run: once mended, it starts at the
   * next one. After a server that was off, `sweepOne` makes up for the last one instead.
   */
  const passOver = Effect.fn("AutomationRuns.passOver")(function* (
    id: AutomationId,
    now: DateTime.Utc,
  ) {
    const [due] = yield* sql<{ readonly trigger: string }>`
      SELECT trigger_json AS "trigger" FROM automation_schedules
      WHERE automation_id = ${id} AND next_at <= ${DateTime.formatIso(now)}
    `;
    if (due === undefined) return;
    // Read from the schedule: the version it was made of may be one nobody can read.
    const next = nextOf(
      Option.getOrElse(decodeTrigger(due.trigger), () => null),
      now,
    );
    yield* sql.withTransaction(
      Effect.gen(function* () {
        yield* next === null
          ? sql`DELETE FROM automation_schedules WHERE automation_id = ${id}`
          : setNext(id, due.trigger, next);
        yield* noted(id, "missed", "It could not run at that time: it waits for the next one.", {
          code: "couldNotRun",
        });
      }),
    );
  });
  /** Whether a version cannot run now. */
  const isStopped = Effect.fnUntraced(function* (id: AutomationId, version: number) {
    const { aside } = yield* definitions.health;
    return aside.has(tagOf(id, version)) || Option.isNone(yield* automations.version(id, version));
  });
  /** Those that are on, whose time came and whose version cannot run now. */
  const dueButStopped = Effect.fnUntraced(function* (now: DateTime.Utc) {
    const { aside } = yield* definitions.health;
    if (aside.size === 0) return [];
    const due = yield* sql<{ readonly id: AutomationId; readonly version: number }>`
      SELECT a.automation_id AS "id", a.published_version AS "version"
      FROM automation_schedules s JOIN automations a ON a.automation_id = s.automation_id
      WHERE a.enabled = 1 AND a.published_version IS NOT NULL
        AND s.next_at <= ${DateTime.formatIso(now)}
    `;
    return due.filter(({ id, version }) => aside.has(tagOf(id, version)));
  });

  const sweepOne = Effect.fn("AutomationRuns.sweepOne")(function* (
    version: Automations.RunnableVersion,
    now: DateTime.Utc,
  ) {
    const trigger = version.graph.trigger;
    if (trigger === null || (trigger.type !== "time" && trigger.type !== "interval")) return;
    const triggerKey = yield* encodeTrigger(trigger);
    const rows = yield* sql`
      SELECT trigger_json AS "trigger", next_at AS "nextAt"
      FROM automation_schedules WHERE automation_id = ${version.id}
    `.pipe(Effect.flatMap(decodeScheduleRows));
    const row = rows[0];
    const due = row === undefined ? undefined : DateTime.make(row.nextAt);
    // New, changed, or turned on again: it counts from now, and nothing before is run late.
    if (
      row === undefined ||
      row.trigger !== triggerKey ||
      due === undefined ||
      Option.isNone(due)
    ) {
      const next = nextOf(trigger, now);
      if (next !== null) yield* setNext(version.id, triggerKey, next);
      return;
    }
    const dueAt = DateTime.toUtc(due.value);
    const since = (at: DateTime.Utc) => DateTime.toEpochMillis(now) - DateTime.toEpochMillis(at);
    if (DateTime.isLessThan(now, dueAt)) return;
    const start = (scheduledAt: DateTime.Utc, late: boolean) =>
      fire(
        version,
        { scheduledAt: DateTime.formatIso(scheduledAt), ...(late ? { late: true } : {}) },
        `schedule:${version.id}:${DateTime.formatIso(scheduledAt)}`,
      );
    if (trigger.type === "interval") {
      yield* start(dueAt, false);
    } else if (since(dueAt) <= Duration.toMillis(LATE)) {
      yield* start(dueAt, false);
    } else {
      const missed = lastSlot(trigger, now) ?? dueAt;
      const recent = since(missed) <= Duration.toMillis(MISSED_AT_MOST);
      if (trigger.ifMissed !== "skip" && recent) {
        yield* start(missed, true);
      } else {
        yield* noted(
          version.id,
          "missed",
          trigger.ifMissed === "skip"
            ? "The server was asleep or off at that time, and missed times are skipped."
            : "The server was asleep or off for more than twelve hours.",
          { code: trigger.ifMissed === "skip" ? "skippedWhileOff" : "offTooLong" },
        );
      }
    }
    const next = nextOf(trigger, now);
    if (next !== null) yield* setNext(version.id, triggerKey, next);
  });

  /**
   * What each source of a project has from `oldestIn` on, newest first, page after page; one page
   * when nothing says where to stop, and almost always one page anyway. Each is read until it
   * reaches its own start. Past the last page read, what is older is not looked at, and `complete`
   * says so.
   */
  const readSince = Effect.fn("AutomationRuns.readSince")(function* (
    watched: Watched,
    oldestIn: (source: ForgeSource<Item>) => string | undefined,
  ) {
    const reads = new Map<string, SourceRead>();
    const dated = datedOf(watched.kind);
    let cursors: Readonly<Record<string, string>> | undefined;
    for (let page = 1; page <= PAGES_AT_MOST; page++) {
      const query = { project: watched.project, state: "all", limit: PAGE_SIZE } as const;
      const sources: ReadonlyArray<ForgeSource<Item>> =
        watched.kind === "pullRequests"
          ? yield* forge.pullRequests.sourcePage({ ...query, sort: "created" })
          : yield* forge.issues.sourcePage({
              ...query,
              sort: watched.kind === "changes" ? "updated" : "created",
              ...(cursors === undefined ? {} : { cursors }),
            });
      const next: Record<string, string> = {};
      for (const source of sources) {
        const read: SourceRead = reads.get(source.key) ?? {
          key: source.key,
          name: source.name,
          state: source.state,
          items: [],
          complete: true,
          ...(source.clockAhead === undefined ? {} : { clockAhead: source.clockAhead }),
          ...(source.isMissing === undefined ? {} : { isMissing: source.isMissing }),
        };
        if (reads.has(source.key) && source.state !== "read") read.state = "half";
        reads.set(source.key, read);
        if (source.state !== "read") continue;
        const entries = source.entries.map(datedInUtc);
        read.items.push(...entries);
        const oldest = oldestIn(source);
        if (oldest === undefined || entries.some((item) => dated(item) < oldest)) continue;
        const further = Object.entries(source.cursors ?? {});
        if (further.length === 0) {
          // By creation a repository gives one page: full of new pull requests, it may hide more.
          if (watched.kind === "pullRequests" && source.entries.length >= PAGE_SIZE) {
            read.complete = false;
          }
        } else if (
          page === PAGES_AT_MOST ||
          further.some(([key, cursor]) => cursors?.[key] === cursor)
        ) {
          read.complete = false;
        } else {
          Object.assign(next, Object.fromEntries(further));
        }
      }
      if (Object.keys(next).length === 0) break;
      cursors = next;
    }
    return [...reads.values()];
  });

  /** The failure of a trigger whose state or label is gone: its own, not its account's. */

  type ChangeTrigger = Extract<AutomationGraph["trigger"], { readonly type: "issueChanged" }>;

  /** The field a change trigger waits on, as the trace of a change names it. */
  const fieldOf = (trigger: ChangeTrigger): AutomationInbox.IssueField | null =>
    trigger.change === "state" || trigger.change === "label" || trigger.change === "assignee"
      ? trigger.change
      : null;

  /** Whether an issue has the state, label or assignee the trigger names. */
  const carriesTarget = (trigger: ChangeTrigger, issue: Issue, names: boolean) => {
    const to = trigger.to ?? "";
    switch (trigger.change) {
      case "state":
        return (
          AutomationInbox.changeValue("state", issue.state, names, issue.tracker) ===
          AutomationInbox.changeValue("state", to, names, issue.tracker)
        );
      case "label":
      case "assignee": {
        const field = trigger.change;
        const key = (value: string) =>
          AutomationInbox.changeValue(field, value, names, issue.tracker);
        const carried =
          field === "label"
            ? issue.labels.map((label) => label.name)
            : issue.assignees.map((assignee) => assignee.login);
        return carried.some((value) => key(value) === key(to));
      }
      default:
        return false;
    }
  };

  /** Whether an issue already is what the trigger waits for; checked here, whatever was asked. */
  const matchesTarget = (trigger: ChangeTrigger, issue: Issue, names: boolean) =>
    (trigger.team === undefined || trigger.team === issue.scope) &&
    carriesTarget(trigger, issue, names);

  /** The tracker's date an item counts from: its creation, or its last change. */
  type Dated = (item: Item) => string;
  const createdAt: Dated = (item) => item.createdAt;
  const updatedAt: Dated = (item) => item.updatedAt;
  const datedOf = (kind: Watched["kind"]) => (kind === "changes" ? updatedAt : createdAt);

  /** Where a first read leaves an automation: after everything there. */
  const markerOf = (items: ReadonlyArray<Item>, dated: Dated): AutomationInbox.WatchMarker => {
    const at = items.map(dated).toSorted().at(-1) ?? "";
    return { at, ids: items.filter((item) => dated(item) === at).map((item) => item.url) };
  };

  /**
   * Where a source read for the first time starts: after all it has, and not before now where it
   * says its time, so an old item moved in later starts nothing. Where it does not, new issues
   * start from a little before now; a pull request keeps its repository, and a change is dated by
   * when it is made.
   */
  const firstMarker = (read: SourceRead, kind: Watched["kind"], readAt: string) => {
    const last = markerOf(read.items, datedOf(kind));
    if (read.clockAhead === undefined && kind !== "issues") return last;
    const now = startingAt(readAt, read.clockAhead ?? -MOVED_IN_CLOCK_LATE_AT_MOST_MS);
    return last.at >= now.at ? last : now;
  };

  const isSameMarker = (left: AutomationInbox.WatchMarker, right: AutomationInbox.WatchMarker) =>
    left.at === right.at &&
    left.ids.length === right.ids.length &&
    left.ids.every((id, index) => id === right.ids[index]);

  /** An item as it was looked at while its later pages did not come: changed since, it is another. */
  const lookedAt = (item: Item, dated: Dated) => `${item.url}@${dated(item)}`;
  const isLookedAt = (mark: AutomationInbox.SourceMark, item: Item, dated: Dated) =>
    // A mark from before each source had its own holds both kinds together.
    mark.looked.includes(lookedAt(item, dated)) || mark.marker.ids.includes(lookedAt(item, dated));

  /** An item read, with its source and the mark the read began from there. */
  interface Came {
    readonly item: Item;
    readonly source: string;
    readonly mark: AutomationInbox.SourceMark;
  }

  /** What came after the marks, from every source, oldest first. */
  const cameAfter = (
    marks: AutomationInbox.Watch["sources"],
    reads: ReadonlyArray<SourceRead>,
    dated: Dated,
  ): ReadonlyArray<Came> =>
    reads
      .flatMap((read) => {
        const mark = marks.get(read.key);
        if (mark === undefined || !mark.placed || !isAnswered(read)) return [];
        const { at, ids } = mark.marker;
        return read.items
          .filter((item) => dated(item) > at || (dated(item) === at && !ids.includes(item.url)))
          .map((item) => ({ item, source: read.key, mark }));
      })
      .toSorted((left, right) => dated(left.item).localeCompare(dated(right.item)));

  /**
   * Moves each source's mark past what of it was looked at. One read in part stays where it is, so
   * what its other pages hold still comes after it, and keeps what was looked at, so none is twice.
   * `stopped`: the read ended before all that came was looked at.
   */
  const moveMarks = Effect.fn("AutomationRuns.moveMarks")(function* (
    { id, version }: Automations.RunnableVersion,
    marks: AutomationInbox.Watch["sources"],
    reads: ReadonlyArray<SourceRead>,
    seen: ReadonlyArray<Came>,
    dated: Dated,
    readAt: string,
    stopped: boolean,
  ) {
    for (const read of reads) {
      const mark = marks.get(read.key);
      if (mark === undefined || !mark.placed || !isAnswered(read)) continue;
      const { marker } = mark;
      const items = seen.flatMap((each) => (each.source === read.key ? [each.item] : []));
      const last = markerOf(items, dated);
      const oldestRead = read.items.map(dated).toSorted()[0] ?? "";
      const next =
        read.state === "half"
          ? {
              marker,
              // Those this read did not reach again, and those it had.
              looked: [
                ...new Set([
                  ...mark.looked.filter(
                    (known) => stopped || known.slice(known.lastIndexOf("@") + 1) < oldestRead,
                  ),
                  ...items.map((item) => lookedAt(item, dated)),
                ]),
              ],
            }
          : {
              marker:
                last.at > marker.at
                  ? last
                  : { at: marker.at, ids: [...new Set([...marker.ids, ...last.ids])] },
              looked: stopped ? mark.looked : [],
            };
      if (
        !isSameMarker(next.marker, marker) ||
        next.looked.length !== mark.looked.length ||
        next.looked.some((known, index) => known !== mark.looked[index])
      ) {
        yield* inbox.moveSource(id, version, read.key, mark, next);
      }
    }
    if (stopped) return;
    yield* inbox.sourcesRead(
      id,
      reads.flatMap((read) => (read.state === "read" && marks.has(read.key) ? [read.key] : [])),
      readAt,
    );
    const isRead = (source: string) =>
      reads.some((read) => read.key === source && read.state === "read");
    if ([...marks.keys()].every(isRead)) {
      yield* inbox.readUpTo(id, version, startingAt(readAt, undefined).at);
    }
  });

  /** Those that could not be read when turned on, and have been now for the first time. */
  const readAtLast = new Set<AutomationId>();

  /**
   * Stores where the sources that have no start yet begin: after all a new one has, when it was
   * turned on for one silent then, at the shared mark for an older watch. Says those it cannot
   * read. Gives the marks to go by, null when it no longer watches this. `matchingIn` says, for
   * changed issues, which already match in the sources that start now.
   */
  const placed = Effect.fn("AutomationRuns.placed")(function* <E = never>(
    { id, version }: Automations.RunnableVersion,
    watch: AutomationInbox.Watch | undefined,
    reads: ReadonlyArray<SourceRead>,
    { kind, project }: Pick<Watched, "kind" | "project">,
    readAt: string,
    matchingIn?: (
      starts: ReadonlyMap<string, AutomationInbox.WatchMarker>,
    ) => Effect.Effect<
      ReadonlyMap<string, { readonly urls: ReadonlyArray<string>; readonly complete: boolean }>,
      E
    >,
  ) {
    const shared = watch !== undefined && !watch.settled && watch.since === null;
    // Its project names no source for now: the mark they shared waits for them.
    if (shared && reads.length === 0) return watch.sources;
    const starts = new Map<string, AutomationInbox.SourceMark>();
    const beginning = new Map<string, AutomationInbox.WatchMarker>();
    const known = { downSince: null, absentReads: 0, looked: [] } as const;
    for (const read of reads) {
      const mark = watch?.sources.get(read.key);
      if (mark?.placed === true || read.state === "unconnected") continue;
      if (shared) {
        starts.set(read.key, { ...known, ...watch.start, placed: true });
      } else if (isAnswered(read)) {
        const marker = startOf(watch, read) ?? firstMarker(read, kind, readAt);
        beginning.set(read.key, marker);
        starts.set(read.key, {
          ...known,
          downSince: mark?.downSince ?? null,
          marker,
          placed: true,
          complete: true,
          knownAt: marker.at,
        });
      } else if (mark === undefined) {
        const since = watch === undefined || watch.settled ? readAt : (watch.since ?? readAt);
        starts.set(read.key, {
          ...known,
          marker: { at: since, ids: [] },
          placed: false,
          complete: false,
          knownAt: since,
        });
      }
    }
    if (watch?.settled === true && starts.size === 0) return watch.sources;
    const matching: Array<{ readonly source: string; readonly url: string }> = [];
    if (matchingIn !== undefined && beginning.size > 0) {
      const found = yield* matchingIn(beginning);
      for (const source of beginning.keys()) {
        const start = starts.get(source);
        const there = found.get(source);
        if (start === undefined) continue;
        starts.set(source, { ...start, complete: there?.complete ?? false });
        for (const url of there?.urls ?? []) matching.push({ source, url });
      }
    }
    const unread = reads.filter(
      ({ key, state }) => state === "unconnected" && watch?.sources.has(key) !== true,
    );
    const isPlaced = yield* sql.withTransaction(
      Effect.gen(function* () {
        if (!(yield* inbox.placeSources(id, version, watch, readAt, starts, matching)))
          return false;
        if (watch?.settled === true || unread.length === 0) return true;
        const items = kind === "pullRequests" ? "pull requests" : "issues";
        const others = sourcesIn(
          reads.filter((read) => read.state !== "unconnected"),
          reads,
        );
        for (const code of ["partlyConnected", "partlyFound"] as const) {
          const isFound = code === "partlyConnected";
          const these = unread.filter(({ isMissing }) => (isMissing !== true) === isFound);
          if (these.length === 0) continue;
          const sources = sourcesIn(these, reads);
          yield* noted(
            id,
            "missed",
            `${sourceList(sources)} ${isFound ? "not connected" : "not found"} for ${project}: only ${items} from ${sourceList(others)} start this automation.`,
            {
              code,
              project,
              field: kind === "pullRequests" ? "pullRequests" : "issues",
              sources,
              others,
            },
          );
        }
        return true;
      }),
    );
    if (!isPlaced) return null;
    if (watch?.settled === false && watch.since !== null) readAtLast.add(id);
    return new Map([...(watch?.sources ?? []), ...starts]);
  });

  /**
   * Says once in its history that a source no longer answers, then once that it does again, and
   * says the ones the project has not had for an hour. Sources of one name, such as the teams of one
   * tracker, are told together when all of them go or come back at once, else each by its own.
   */
  const notedSources = Effect.fn("AutomationRuns.notedSources")(function* (
    { id }: Automations.RunnableVersion,
    project: string,
    marks: AutomationInbox.Watch["sources"],
    reads: ReadonlyArray<SourceRead>,
    at: string,
  ) {
    for (const [source, { absentReads }] of marks) {
      if (reads.some((read) => read.key === source)) {
        if (absentReads > 0) yield* inbox.noteSource(id, source, { absentReads: 0 });
      } else if (absentReads < ABSENT_READS_KEPT) {
        yield* inbox.noteSource(id, source, { absentReads: absentReads + 1 });
      } else {
        const name = nameOfGone(source);
        const scope = scopeOf(source);
        yield* noted(
          id,
          "missed",
          `${placeOf(name, scope)} has not been found in ${project} for about an hour. What comes there starts nothing. If it is back, the automation starts again from then.`,
          { code: "sourceGone", project, name, scope },
        );
        yield* inbox.forgetSource(id, source);
      }
    }
    const watchedOnes = reads.flatMap(({ key, name, state }) => {
      const mark = marks.get(key);
      return mark === undefined
        ? []
        : [{ key, name, isDown: state !== "read", isTold: mark.downSince !== null }];
    });
    for (const name of new Set(watchedOnes.map((each) => each.name))) {
      const these = watchedOnes.filter((each) => each.name === name);
      const lost = these.filter((each) => each.isDown && !each.isTold);
      const back = these.filter((each) => !each.isDown && each.isTold);
      /** What to name in the line: the service, or each of them. */
      const told = (some: typeof these): ReadonlyArray<string | undefined> =>
        some.length === these.length
          ? some.slice(0, 1).map(() => undefined)
          : some.map(({ key }) => scopeOf(key));
      for (const scope of told(lost)) {
        yield* noted(
          id,
          "missed",
          `${scope === undefined ? name : placeOf(name, scope)} does not answer for ${project}: what it holds starts once it is back.`,
          { code: "unavailable", project, name, ...(scope === undefined ? {} : { scope }) },
        );
      }
      for (const scope of told(back)) {
        yield* noted(
          id,
          "recovered",
          `${scope === undefined ? name : placeOf(name, scope)} answers again for ${project}: what it held starts now.`,
          { code: "answersAgain", project, name, ...(scope === undefined ? {} : { scope }) },
        );
      }
      for (const { key } of lost) yield* inbox.noteSource(id, key, { downSince: at });
      for (const { key } of back) yield* inbox.noteSource(id, key, { downSince: null });
    }
    // With their marks, so a server stopped in between tells none twice.
  }, sql.withTransaction);

  /** Says that nothing `project` has can be read before its owner acts. */
  const notedUnread = (id: AutomationId, project: string, unread: ReadonlyArray<string>) => {
    const sources = unread.map((name) => ({ name }));
    return noted(
      id,
      "failed",
      `Nothing can start this automation: ${sourceList(sources)} cannot be read for ${project}.`,
      { code: "nothingRead", project, sources },
    );
  };

  /**
   * Whether a read holds all that came after an automation's own mark: one that went on for
   * another, further behind, can stop short of that one's alone.
   */
  const isReadThrough = (
    marks: AutomationInbox.Watch["sources"],
    read: SourceRead,
    dated: Dated,
  ) => {
    const mark = marks.get(read.key)?.marker.at;
    return read.complete || (mark !== undefined && read.items.some((item) => dated(item) < mark));
  };

  /** How many items the sources that could not be read far enough gave. */
  const countRead = (
    marks: AutomationInbox.Watch["sources"],
    reads: ReadonlyArray<SourceRead>,
    dated: Dated,
  ) =>
    reads
      .filter((read) => marks.has(read.key) && !isReadThrough(marks, read, dated))
      .reduce((count, read) => count + read.items.length, 0);

  /** Says in its history that a read did not cover everything. */
  const notedIncomplete = (id: AutomationId, watched: Watched, count: number) =>
    noted(
      id,
      "missed",
      watched.kind === "changes"
        ? `Only the ${count} issues of ${watched.project} that changed last were read: more changed between two reads, and what changed on the others starts nothing.`
        : `Only the newest ${count} ${watched.kind === "pullRequests" ? "pull requests" : "issues"} of ${watched.project} were read: more came in between two reads, and the older ones start nothing.`,
      { code: "readIncomplete", count, project: watched.project },
    );

  /** The automations whose last read stopped at an item their queue had no room for. */
  const waitsForRoom = new Set<AutomationId>();

  /**
   * Starts a run on an item of a read: "failed" when it could not, so it is tried again,
   * and "stop" when it has no room to start or keep it, so it is read again later. Nor does it
   * start once its source's mark is another, or another version's: turned on again or published
   * to wait for something else meanwhile, it starts from that one.
   */
  const startOn = Effect.fn("AutomationRuns.startOn")(
    function* (version: Automations.RunnableVersion, { item, source, mark }: Came, key: string) {
      const now = (yield* inbox.watch(version.id, version.version))?.sources.get(source);
      if (now === undefined || !isSameMarker(now.marker, mark.marker)) return "stop";
      const trigger = Option.getOrElse(jsonObjectOf(item), () => ({ url: item.url }));
      const outcome = yield* fireNow(version, trigger, key);
      if (outcome === "queueFull") waitsForRoom.add(version.id);
      return outcome === "started" ||
        outcome === "already" ||
        outcome === "held" ||
        outcome === "skipped"
        ? "done"
        : "stop";
    },
    Effect.catchCause((cause) =>
      Effect.as(
        Effect.logWarning("An item did not start its automation", cause),
        "failed" as const,
      ),
    ),
  );

  /**
   * Starts a run on an item. One that fails is kept to be tried again at each read, and the items
   * after it start meanwhile. False when the read stops there, for it and the items after it.
   * All under its lock: nothing is left to try again once a person dropped what waits.
   */
  const tryStart = Effect.fn("AutomationRuns.tryStart")(
    function* (version: Automations.RunnableVersion, came: Came, key: string) {
      const { item } = came;
      const outcome = yield* startOn(version, came, key);
      if (outcome !== "failed") return outcome === "done";
      const trigger = yield* encodeFired(
        Option.getOrElse(jsonObjectOf(item), () => ({ url: item.url })),
      ).pipe(Effect.mapError(storageFailed));
      yield* sql`
      INSERT INTO automation_retries (
        automation_id, start_key, url, trigger_json, failed_since, watched
      ) VALUES (
        ${version.id}, ${key}, ${item.url}, ${trigger}, ${yield* nowIso},
        ${Automations.watchedOf(version.graph.trigger)}
      )
      ON CONFLICT DO NOTHING
    `.pipe(Effect.mapError(storageFailed));
      return true;
    },
    (effect, version) => lockOf(version.id).withPermits(1)(effect),
  );

  /**
   * Tries again the starts that failed. One turned down for an hour for what it is is given up, and
   * said. Any other failure is the engine's or the database's, and loses none: it is said once, and
   * they start when they can.
   */
  const retryStarts = Effect.fn("AutomationRuns.retryStarts")(function* ({
    id,
  }: Automations.RunnableVersion) {
    const kept = yield* sql<{
      readonly key: string;
      readonly url: string;
      readonly trigger: string;
      readonly watched: string | null;
    }>`
      SELECT start_key AS "key", url, trigger_json AS "trigger", watched
      FROM automation_retries WHERE automation_id = ${id} ORDER BY failed_since, start_key
    `.pipe(Effect.mapError(storageFailed));
    const now = DateTime.toEpochMillis(yield* DateTime.now);
    const forget = (key: string, said: ReturnType<typeof noted> = Effect.void) =>
      sql
        .withTransaction(
          Effect.andThen(
            sql`DELETE FROM automation_retries WHERE automation_id = ${id} AND start_key = ${key}`,
            said,
          ),
        )
        .pipe(
          Effect.tap(() => Effect.sync(() => retryFailing.forget(id, key))),
          Effect.mapError(storageFailed),
        );
    // One line for a read, however many starts fail again: a long outage writes no more.
    let failedAgain = 0;
    let lastCause: Cause.Cause<unknown> | undefined;
    for (const retry of kept) {
      const trigger = Option.getOrElse(triggerOf(retry.trigger), () => ({ url: retry.url }));
      const outcome = yield* Effect.gen(function* () {
        // Dropped by whoever turned it on again since it was listed.
        const [still] = yield* sql`
          SELECT 1 FROM automation_retries WHERE automation_id = ${id} AND start_key = ${retry.key}
        `.pipe(Effect.mapError(storageFailed));
        // Read under the lock: a new version may have been published since the read began.
        const version = yield* automations.newest(id);
        if (still === undefined || version === undefined) return "gone" as const;
        // That version may no longer start on it, or watch something else.
        const watches =
          retry.watched === null || retry.watched === Automations.watchedOf(version.graph.trigger);
        const mismatch = watches ? yield* noLongerStarts(version, trigger) : {};
        if (mismatch !== null) {
          yield* forget(
            retry.key,
            noted(
              id,
              "skipped",
              `${retry.url} no longer matches the automation since it changed: it starts none.`,
              { code: "noLongerMatches", ...itemIn(trigger), ...mismatch },
            ),
          );
          return "dropped" as const;
        }
        return yield* fireNow(version, trigger, retry.key).pipe(
          Effect.catchCause((cause) =>
            Effect.sync(() => {
              failedAgain++;
              lastCause = cause;
              return isRefused(cause) ? ("refused" as const) : ("failed" as const);
            }),
          ),
        );
      }).pipe(lockOf(id).withPermits(1));
      if (outcome === "dropped") continue;
      // No room left for it: it waits here, and does not fail meanwhile.
      if (outcome === "heldFull" || outcome === "queueFull") {
        retryFailing.waits(id);
        break;
      }
      if (outcome !== "refused" && outcome !== "failed") {
        retryFailing.told.delete(id);
        yield* forget(retry.key);
        continue;
      }
      const { failedFor } = retryFailing.failed(id, retry.key, outcome, now);
      if (failedFor < RETRIES_FOR_MS) continue;
      if (outcome === "refused") {
        yield* forget(
          retry.key,
          noted(
            id,
            "missed",
            `It could not start on ${retry.url} for an hour, so it gave up on it.`,
            { code: "gaveUp", ...itemIn(trigger) },
          ),
        );
      } else if (!retryFailing.told.has(id)) {
        retryFailing.told.add(id);
        yield* noted(
          id,
          "missed",
          `It could not start on ${retry.url} for an hour: the automation cannot run for now. It starts once it can.`,
          { code: "stillFailing", ...itemIn(trigger) },
        ).pipe(Effect.onError(() => Effect.sync(() => retryFailing.told.delete(id))));
      }
    }
    if (failedAgain > 0) {
      yield* Effect.logWarning(`${failedAgain} starts failed again`, lastCause);
    }
  });

  /**
   * Why `trigger` does not start on what an older read gave it, null when it does. Empty when it is
   * not for one field. `names`: whether its tracker names its states.
   */
  const mismatchOf = (
    trigger: AutomationGraph["trigger"],
    fired: Readonly<Record<string, Schema.Json>>,
    names: boolean,
  ): Partial<Pick<Mismatch, "field" | "name">> | null => {
    if (trigger === null) return {};
    if (trigger.type !== "issueChanged") {
      const mismatch = filterMismatch(trigger, fired);
      return mismatch === null ? null : { field: mismatch.field, name: mismatch.name };
    }
    const issue = issueOf(fired);
    if (Option.isNone(issue)) return {};
    if (matchesTarget(trigger, issue.value, names)) return null;
    if (trigger.team !== undefined && trigger.team !== issue.value.scope) {
      return { field: "team", name: trigger.team };
    }
    const field = fieldOf(trigger);
    return field === null ? {} : { field, name: trigger.to ?? "" };
  };
  /** Whether the tracker names the states `trigger` waits for. False when it waits for none. */
  const hasNames = (trigger: AutomationGraph["trigger"]) =>
    trigger?.type === "issueChanged" && trigger.change === "state"
      ? Effect.map(namesOf("states", trigger.project ?? "", false), (names) => names !== null)
      : Effect.succeed(false);
  /** The same as last read, for what is asked again and again; null when it never was. */
  const hadNames = (trigger: AutomationGraph["trigger"]) => {
    if (trigger?.type !== "issueChanged" || trigger.change !== "state") return false;
    const kept = namesKept.get(`states:${trigger.project ?? ""}`);
    return kept === undefined ? null : kept.names !== null;
  };
  /** Why the version that runs now does not start on it. */
  const noLongerStarts = (
    { graph }: Automations.RunnableVersion,
    fired: Readonly<Record<string, Schema.Json>>,
  ) => Effect.map(hasNames(graph.trigger), (names) => mismatchOf(graph.trigger, fired, names));

  /** A project's states or labels, kept a few minutes: two more reads a minute otherwise. */
  const namesKept = new Map<
    string,
    { readonly at: number; readonly names: ReadonlyArray<string> | null }
  >();
  const namesOf = Effect.fn("AutomationRuns.namesOf")(function* (
    kind: "states" | "labels",
    project: string,
    fresh: boolean,
  ) {
    const now = DateTime.toEpochMillis(yield* DateTime.now);
    const kept = namesKept.get(`${kind}:${project}`);
    if (!fresh && kept !== undefined && now - kept.at < NAMES_KEPT_MS) return kept.names;
    const names = yield* kind === "states"
      ? forge.issues.stateNames(project)
      : forge.issues.labelNames(project);
    namesKept.set(`${kind}:${project}`, { at: now, names });
    return names;
  });

  /** The automations already told that their label cannot be checked. */
  const toldUnchecked = new Set<AutomationId>();

  /** For new issues or pull requests: what was created after each automation's marks. */
  const lookAtNew = Effect.fn("AutomationRuns.lookAtNew")(function* (watched: Watched) {
    const readAt = yield* nowIso;
    const watches = new Map<AutomationId, AutomationInbox.Watch | undefined>();
    for (const { id } of watched.versions) watches.set(id, yield* inbox.watch(id));
    const reads = yield* readSince(
      watched,
      (source) =>
        [...watches.values()].flatMap((watch) => startOf(watch, source)?.at ?? []).toSorted()[0],
    );
    const items = reads
      .flatMap((read) => read.items)
      .toSorted((left, right) => right.createdAt.localeCompare(left.createdAt));
    // What a run created, or is creating and has not claimed yet, starts nothing.
    const created =
      watched.kind === "issues"
        ? yield* inbox.createdAmong(
            watched.project,
            items.map((item) => ({ url: item.url, title: item.title, createdAt: item.createdAt })),
          )
        : new Set<string>();
    for (const version of watched.versions) {
      const trigger = version.graph.trigger;
      const marks = yield* placed(version, watches.get(version.id), reads, watched, readAt);
      if (marks === null) continue;
      yield* notedSources(version, watched.project, marks, reads, readAt);
      const missed = countRead(marks, reads, createdAt);
      if (missed > 0) yield* notedIncomplete(version.id, watched, missed);
      const came = cameAfter(marks, reads, createdAt);
      let seen = came;
      for (const [index, each] of came.entries()) {
        const { item, mark } = each;
        if (isLookedAt(mark, item, createdAt)) continue;
        const fired = Option.getOrElse(jsonObjectOf(item), () => ({ url: item.url }));
        if (trigger !== null && filterMismatch(trigger, fired) === null) {
          if (created.has(item.url)) {
            yield* noted(
              version.id,
              "skipped",
              `An automation created ${item.url}: it starts none.`,
              { code: "ownItem", ...itemIn(fired) },
            );
          } else if (!(yield* tryStart(version, each, `opened:${version.id}:${item.url}`))) {
            seen = came.slice(0, index);
            break;
          }
        }
      }
      yield* moveMarks(version, marks, reads, seen, createdAt, readAt, seen.length < came.length);
    }
  });

  /**
   * The issues that already are what a change trigger waits for, source by source, as the tracker
   * narrows them and checked here one by one. Whole unless more than ten pages came, the source
   * did not answer, or the tracker cannot narrow to that state.
   */
  const startingSet = Effect.fn("AutomationRuns.startingSet")(function* (
    project: string,
    trigger: ChangeTrigger,
    names: boolean,
  ) {
    const to = trigger.to ?? "";
    const narrowed =
      trigger.change === "label"
        ? { labels: [to] }
        : trigger.change === "assignee"
          ? { assignee: to }
          : names
            ? { stateName: to }
            : to.toLowerCase() === "open" || to.toLowerCase() === "closed"
              ? { state: to.toLowerCase() === "open" ? ("open" as const) : ("closed" as const) }
              : null;
    const found = new Map<string, { readonly issues: Array<Issue>; complete: boolean }>();
    if (narrowed === null) return found;
    let cursors: Readonly<Record<string, string>> | undefined;
    for (let page = 1; page <= PAGES_AT_MOST; page++) {
      const sources = yield* forge.issues.sourcePage({
        project,
        state: "all",
        limit: PAGE_SIZE,
        sort: "updated",
        ...narrowed,
        ...(cursors === undefined ? {} : { cursors }),
      });
      const next: Record<string, string> = {};
      for (const source of sources) {
        const there = found.get(source.key) ?? { issues: [], complete: true };
        found.set(source.key, there);
        // A tracker that ignored the filter must not have every issue taken as matching.
        there.issues.push(
          ...source.entries.filter((issue) => matchesTarget(trigger, issue, names)).map(datedInUtc),
        );
        if (source.state !== "read" || (source.cursors !== undefined && page === PAGES_AT_MOST)) {
          there.complete = false;
        } else {
          Object.assign(next, source.cursors);
        }
      }
      if (Object.keys(next).length === 0) break;
      cursors = next;
    }
    return found;
  });

  /** When each automation last saw every changed issue: none since this server started. */
  const sawAll = new Map<AutomationId, { readonly version: number; readonly at: string }>();
  /** When what a full automation watches was last read for what stopped matching. */
  const fullSeen = new Map<AutomationId, string>();

  /**
   * For changed issues: the automation knows which issues already match what it waits for. One
   * that comes to match and was not among them is a change, unless an automation made it.
   */
  const lookAtChanges = Effect.fn("AutomationRuns.lookAtChanges")(function* (watched: Watched) {
    const readAt = yield* nowIso;
    const watches = new Map<AutomationId, AutomationInbox.Watch | undefined>();
    for (const { id } of [...watched.versions, ...watched.full]) {
      watches.set(id, yield* inbox.watch(id));
    }
    const reads = yield* readSince(watched, (source) => {
      const starts = watched.versions.flatMap(
        ({ id }) => startOf(watches.get(id), source)?.at ?? [],
      );
      // A full one already saw what came before its last read, however far back its mark waits.
      const seen = watched.full.flatMap(({ id }) => {
        const mark = startOf(watches.get(id), source)?.at;
        const since = fullSeen.get(id);
        if (mark === undefined || since === undefined) return mark ?? [];
        const last = startingAt(since, source.clockAhead).at;
        return last > mark ? last : mark;
      });
      return [...starts, ...seen].toSorted()[0];
    });
    const issues = reads
      .flatMap((read) => read.items)
      .flatMap((item) => ("key" in item ? [item] : []))
      .toSorted((left, right) => right.updatedAt.localeCompare(left.updatedAt));
    const created = yield* inbox.createdAmong(
      watched.project,
      issues.map((item) => ({ url: item.url, title: item.title, createdAt: item.createdAt })),
    );
    const traces = yield* inbox.changesAmong(issues.map((item) => item.url));
    const triggers = [...watched.versions, ...watched.full].flatMap(({ graph }) =>
      graph.trigger?.type === "issueChanged" ? [graph.trigger.change] : [],
    );
    const stateTriggers = triggers.includes("state");
    const labelTriggers = triggers.includes("label");
    let states = stateTriggers ? yield* namesOf("states", watched.project, false) : null;
    let labels = labelTriggers ? yield* namesOf("labels", watched.project, false) : null;
    let freshNames = false;
    // Known before any issue is read, so a label's case is compared as its tracker does.
    const tracker =
      issues[0]?.tracker ??
      (labelTriggers
        ? ((yield* forge.issues.servicesOf(watched.project).pipe(
            Effect.map((services) => services.issues),
            Effect.orElseSucceed(() => null),
          )) ?? "")
        : "");
    for (const version of [...watched.versions, ...watched.full]) {
      const isFull = watched.full.includes(version);
      const trigger = version.graph.trigger;
      if (trigger?.type !== "issueChanged") continue;
      const field = fieldOf(trigger);
      const to = trigger.to ?? "";
      if (field === null) continue;
      const names = states !== null;
      const watch = watches.get(version.id);
      const marked = watch?.sources ?? new Map<string, AutomationInbox.SourceMark>();
      const before = yield* inbox.matching(version.id);
      // An issue about to leave what matches may be one whose state or label was just renamed:
      // the names kept a few minutes are read again first.
      const leaving = cameAfter(marked, reads, updatedAt).some(
        ({ item, mark }) =>
          "key" in item &&
          before.has(item.url) &&
          !isLookedAt(mark, item, updatedAt) &&
          !matchesTarget(trigger, item, names),
      );
      if (leaving && !freshNames && field !== "assignee") {
        freshNames = true;
        if (stateTriggers) states = yield* namesOf("states", watched.project, true);
        if (labelTriggers) labels = yield* namesOf("labels", watched.project, true);
      }
      const key = (value: string) => AutomationInbox.changeValue(field, value, names, tracker);
      // A state or label gone from the tracker would match nothing, silently: it is said instead.
      // Nothing is looked at meanwhile, so its return starts none of the issues that carry it.
      const gone =
        field === "state"
          ? states !== null && !states.includes(to)
          : field === "label" && labels !== null && !labels.some((label) => key(label) === key(to));
      if (isFull && gone) continue;
      if (field === "label" && labels === null && !toldUnchecked.has(version.id)) {
        toldUnchecked.add(version.id);
        yield* noted(
          version.id,
          "missed",
          `Yunoo cannot check that the label "${to}" still exists: ${watched.project} has more labels than it can read.`,
          { code: "uncheckedLabel", project: watched.project, name: to },
        );
      }
      if (field === "label" && labels !== null) toldUnchecked.delete(version.id);
      if (gone) {
        // It reads on from here once the label or state is back, so the others' reads do not
        // reach further and further back for it.
        const seen = cameAfter(marked, reads, updatedAt);
        yield* moveMarks(version, marked, reads, seen, updatedAt, readAt, false);
        yield* inbox.watchFailed({
          account: AutomationInbox.targetAccount(version.id),
          service: watched.service ?? "",
          trouble: field === "state" ? "missingState" : "missingLabel",
          items: "issues",
          project: watched.project,
          gone: to,
          automations: [{ id: version.id, name: version.name }],
          at: DateTime.formatIso(yield* DateTime.now),
        });
        continue;
      }
      yield* inbox.targetFound(version.id);
      const marks = isFull
        ? marked
        : yield* placed(version, watch, reads, watched, readAt, (starts) =>
            Effect.gen(function* () {
              const found = yield* startingSet(watched.project, trigger, names);
              let unsure = false;
              const matching = new Map(
                [...starts].map(([source, marker]) => {
                  const there = found.get(source);
                  // One created past the start is new, not there already.
                  const issues = (there?.issues ?? []).filter(
                    (issue) => issue.createdAt <= marker.at,
                  );
                  // Changed since the start, it may have matched before or not: nothing says.
                  unsure ||=
                    there?.complete !== true || issues.some((issue) => issue.updatedAt > marker.at);
                  return [
                    source,
                    {
                      urls: issues.map((issue) => issue.url),
                      complete: there?.complete ?? false,
                    },
                  ] as const;
                }),
              );
              if (unsure) {
                yield* noted(
                  version.id,
                  "missed",
                  `It could not tell which older issues of ${watched.project} already matched: those start nothing until they come to match again.`,
                  { code: "olderIssuesUnknown", project: watched.project },
                );
              }
              return matching;
            }),
          );
      if (marks === null) continue;
      if (!isFull) {
        yield* notedSources(version, watched.project, marks, reads, readAt);
        const missed = countRead(marks, reads, updatedAt);
        if (missed > 0) yield* notedIncomplete(version.id, watched, missed);
      }
      const set = new Set(yield* inbox.matching(version.id));
      const came = cameAfter(marks, reads, updatedAt);
      let seen = came;
      for (const [index, each] of came.entries()) {
        const { item, source, mark } = each;
        if (!("key" in item) || (!isFull && isLookedAt(mark, item, updatedAt))) continue;
        const value = AutomationInbox.changeValue(field, to, names, item.tracker);
        const trace = traces.get(AutomationInbox.changeKey(item.url, field, value));
        if (!matchesTarget(trigger, item, names)) {
          if (set.delete(item.url)) {
            yield* inbox.matches(version.id, version.version, source, item.url, false);
          }
          // Seen without it: putting it back is someone's own change.
          if (trace !== undefined && !carriesTarget(trigger, item, names)) {
            yield* inbox.dropChange(item.url, field, value, readAt);
          }
        } else if (!isFull && !set.has(item.url)) {
          // Its starting point is known when the first list was whole, or it is newer than it.
          const startKnown = mark.complete || item.createdAt > mark.knownAt;
          const last = sawAll.get(version.id);
          // A write whose answer was lost would have shown in the look before this one.
          const isOthers =
            trace?.isAnswered === false &&
            last?.version === version.version &&
            Date.parse(last.at) > Date.parse(trace.at) + LOST_WRITE_SHOWS_WITHIN;
          if (
            trace !== undefined &&
            !isOthers &&
            AutomationInbox.isMadeSince(trace.at, watch?.since ?? null)
          ) {
            yield* noted(
              version.id,
              "skipped",
              `An automation made the change on ${item.url}: it starts none.`,
              { code: "ownChange", ...itemIn(Option.getOrElse(jsonObjectOf(item), () => ({}))) },
            );
          } else if (created.has(item.url)) {
            yield* noted(
              version.id,
              "skipped",
              `An automation created ${item.url}: it starts none.`,
              { code: "ownItem", ...itemIn(Option.getOrElse(jsonObjectOf(item), () => ({}))) },
            );
          } else if (startKnown) {
            // A start that fails is tried again from its own list: it matches all the same.
            const key = `changed:${version.id}:${item.url}:${item.updatedAt}`;
            if (!(yield* tryStart(version, each, key))) {
              seen = came.slice(0, index);
              break;
            }
          }
          set.add(item.url);
          yield* inbox.matches(version.id, version.version, source, item.url, true);
        }
      }
      if (isFull) {
        if (reads.every((read) => read.state === "read")) fullSeen.set(version.id, readAt);
        continue;
      }
      fullSeen.delete(version.id);
      yield* moveMarks(version, marks, reads, seen, updatedAt, readAt, seen.length < came.length);
      if (
        seen.length === came.length &&
        reads.every((read) => read.state === "read" && read.complete)
      ) {
        sawAll.set(version.id, { version: version.version, at: readAt });
      } else sawAll.delete(version.id);
    }
  });

  const lookAt = (watched: Watched) =>
    Effect.forEach(watched.versions, retryStarts, { discard: true }).pipe(
      Effect.andThen(watched.kind === "changes" ? lookAtChanges(watched) : lookAtNew(watched)),
    );

  /** What an automation that starts on new or changed items watches: the same keeps its mark. */
  const watchedBy = (trigger: AutomationGraph["trigger"] | undefined) =>
    trigger?.type === "issueOpened" ||
    trigger?.type === "issueChanged" ||
    trigger?.type === "pullRequestOpened"
      ? `${trigger.type}:${trigger.project ?? ""}`
      : null;

  const watchedGroups = Effect.fn("AutomationRuns.watchedGroups")(function* () {
    const watched = new Map<string, Watched>();
    for (const version of yield* automations.watching([
      "issueOpened",
      "issueChanged",
      "pullRequestOpened",
    ])) {
      const trigger = version.graph.trigger;
      if (
        trigger?.type !== "issueOpened" &&
        trigger?.type !== "issueChanged" &&
        trigger?.type !== "pullRequestOpened"
      ) {
        continue;
      }
      if (trigger.project === undefined) continue;
      // With no room left, it leaves its place where it is, and reads on from there later. One
      // that has no place yet still learns where it starts from.
      const isFull =
        ((yield* keptFor(version.id).pipe(Effect.mapError(storageFailed))).full ||
          (waitsForRoom.has(version.id) &&
            (yield* turnedDown(version.id, version.graph))?.kind === "queueFull")) &&
        (yield* inbox.watch(version.id)) !== undefined;
      if (isFull) retryFailing.waits(version.id);
      // It still has to see an issue that stops matching: its return is then a new change.
      if (isFull && trigger.type !== "issueChanged") continue;
      if (!isFull) waitsForRoom.delete(version.id);
      const kind =
        trigger.type === "pullRequestOpened"
          ? "pullRequests"
          : trigger.type === "issueChanged"
            ? "changes"
            : "issues";
      const key = `${kind}:${trigger.project}`;
      const group = watched.get(key) ?? { kind, project: trigger.project, versions: [], full: [] };
      (isFull ? group.full : group.versions).push(version);
      watched.set(key, group);
    }
    return watched;
  });

  /**
   * Reads now what one automation turned on watches, so that read is where it starts from. A read
   * that fails says so in its history; the first that succeeds then starts from this moment.
   */
  const startWatching = Effect.fn("AutomationRuns.startWatching")(function* (id: AutomationId) {
    for (const group of (yield* watchedGroups()).values()) {
      const [version] = group.versions.filter((each) => each.id === id);
      if (version === undefined) continue;
      const since = yield* nowIso;
      const isKnown = (yield* inbox.watch(id)) !== undefined;
      yield* lookAt({ ...group, versions: [version], full: [] }).pipe(
        Effect.catchCause((cause) =>
          Effect.gen(function* () {
            yield* Effect.logWarning("An automation could not read its project", cause);
            if (isKnown) return;
            yield* inbox.watchFrom(id, version.version, since);
            const error = Option.getOrUndefined(Cause.findErrorOption(cause));
            if (error?._tag === "WorkflowForgeError" && error.unread !== undefined) {
              return yield* notedUnread(id, group.project, error.unread);
            }
            yield* noted(
              id,
              "missed",
              `It could not read ${group.project} yet. It tries again every minute, and starts on what is created from now on once it can.`,
              { code: "notWatchedYet", project: group.project },
            );
          }),
        ),
      );
    }
  });

  /** When each watched project was last tried, and how many tries in a row failed. */
  const tried = new Map<
    string,
    { readonly at: number; readonly failures: number; readonly isLost?: boolean }
  >();
  /**
   * Until when each watched project may have been read: its last read that worked, or when it was
   * first watched, as nothing tells of before.
   */
  const workedAt = new Map<string, DateTime.Utc>();
  const retryAfter = (last: { readonly failures: number; readonly isLost?: boolean }) =>
    Math.min(
      Duration.toMillis(LOOK_EVERY) * 2 ** last.failures,
      Duration.toMillis(last.isLost === true ? LOST_ACCOUNT_RETRY_AT_MOST : RETRY_AT_MOST),
    );

  /**
   * Reads each watched project once a minute, shared by every automation watching it. One that
   * fails marks its automations, says so once in the inbox, and is tried less and less often.
   */
  const watch = Effect.fn("AutomationRuns.watch")(function* (now: DateTime.Utc) {
    const watched = yield* watchedGroups();
    for (const key of workedAt.keys()) if (!watched.has(key)) workedAt.delete(key);
    for (const key of watched.keys()) if (!workedAt.has(key)) workedAt.set(key, now);
    const at = DateTime.toEpochMillis(now);
    const lastTry = (key: string) => tried.get(key)?.at ?? 0;
    const due = [...watched.keys()]
      .filter((key) => at - lastTry(key) >= retryAfter(tried.get(key) ?? { failures: 0 }))
      .toSorted((left, right) => lastTry(left) - lastTry(right))
      .slice(0, READS_PER_SWEEP);
    for (const key of due) {
      const group = watched.get(key);
      if (group === undefined) continue;
      const ids = group.versions.map((version) => version.id);
      const failures = tried.get(key)?.failures ?? 0;
      yield* lookAt(group).pipe(
        Effect.tapCause(() =>
          Effect.forEach(
            group.versions,
            ({ id, version }) => inbox.watchFrom(id, version, DateTime.formatIso(now)),
            { discard: true },
          ),
        ),
        Effect.andThen(() => {
          tried.set(key, { at, failures: 0 });
          workedAt.set(key, now);
          return inbox.watchRecovered(ids);
        }),
        Effect.andThen((recovered) =>
          Effect.forEach(
            ids.filter((id) => recovered.includes(id) || readAtLast.has(id)),
            (id) => {
              readAtLast.delete(id);
              return noted(id, "recovered", `${group.project} can be read again.`, {
                code: "answersAgain",
                project: group.project,
              });
            },
            { discard: true },
          ),
        ),
        Effect.catchTags({
          WorkflowForgeError: (error) => {
            tried.set(key, {
              at,
              failures: failures + 1,
              isLost:
                error.isLost === true ||
                error.trouble === "disconnected" ||
                error.trouble === "missingTool",
            });
            // The owner reads what to do in the inbox; the service's own words go to the history.
            return Effect.andThen(
              Effect.forEach(
                ids,
                (id) =>
                  error.unread === undefined
                    ? noted(id, "failed", error.reason, {
                        code: error.trouble ?? "unavailable",
                        project: error.project ?? group.project,
                        ...(error.service === undefined ? {} : { name: error.service }),
                      })
                    : notedUnread(id, group.project, error.unread),
                { discard: true },
              ),
              inbox.watchFailed({
                account: error.account ?? error.service ?? group.project,
                service: error.service ?? "",
                trouble: error.trouble ?? "unavailable",
                items: group.kind === "pullRequests" ? "pullRequests" : "issues",
                project: error.project ?? group.project,
                automations: group.versions.map((version) => ({
                  id: version.id,
                  name: version.name,
                })),
                at: DateTime.formatIso(now),
                workedAt: DateTime.formatIso(workedAt.get(key) ?? now),
              }),
            );
          },
        }),
        Effect.catchCause((cause) => {
          tried.set(key, { at, failures: failures + 1 });
          return Effect.logWarning("A project could not be read", { key, cause });
        }),
      );
    }
  });

  const health = yield* StorageHealth;
  /** An outage is said once by `health`, not by each that meets it. */
  const orNotLeftBehind = (id?: AutomationId) =>
    Effect.catchCause(<E>(cause: Cause.Cause<E>) =>
      isOutageCause(cause)
        ? health.refused
        : Effect.logWarning("The time of an automation that cannot run was not left behind", {
            id,
            cause,
          }),
    );
  const timeBack = makeTimeBack(sql, health, "approvals", inbox.deadlinesMoved);
  const sweep = Effect.gen(function* () {
    const now = yield* DateTime.now;
    const isAllOn = yield* isOn;
    // Written first, on or off, as it tells whether the rest can be stored.
    yield* inbox.forgetMade(
      DateTime.formatIso(DateTime.subtract(now, { days: Duration.toDays(MADE_KEPT) })),
    );
    if (!isAllOn) {
      // Off, every automation forgets when it was next due and since when it looks at new items,
      // in the database, so turned on again, after a restart or not, it counts from then: what was
      // missed or came in while off starts nothing.
      yield* inbox.forgetWatch(null);
      yield* inbox.forgetIssues(null);
      yield* sql`DELETE FROM automation_schedules`;
    }
    yield* health.taken;
    yield* timeBack;
    // Waits and approvals end on moments kept apart from the engine, whose timers start over.
    const due = yield* inbox.due(DateTime.formatIso(now));
    // Off, only the scheduled tasks still run.
    const running = isAllOn
      ? null
      : new Set(
          (yield* sql<{ readonly runId: string }>`
            SELECT r.run_id AS "runId" FROM workflow_runs r JOIN automation_tasks t
              ON r.workflow = ${Automations.AUTOMATION_PREFIX} || t.automation_id
            WHERE r.ended_at IS NULL
          `).map(({ runId }) => runId),
        );
    const isRunning = ({ runId }: { readonly runId: string }) => running?.has(runId) ?? true;
    const wakes = due.wakes.filter(isRunning);
    const overdue = due.overdue.filter(isRunning);
    for (const { runId, step } of wakes) {
      yield* workflows
        .signal({ runId, wait: step }, null, { id: `wake:${runId}:${step}`, from: "own" })
        .pipe(
          Effect.andThen(inbox.woke(runId, step)),
          Effect.catchCause((cause) => Effect.logWarning("A wait did not end on time", cause)),
        );
    }
    for (const { runId, step } of overdue) {
      yield* workflows
        .withdraw(runId, step, { by: "the deadline", reason: "No answer came before it." })
        .pipe(Effect.catchCause((cause) => Effect.logWarning("An approval did not expire", cause)));
    }
    if (!isAllOn) return;
    yield* inbox
      .waitingForMachines(DateTime.formatIso(now))
      .pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("What waits for a machine that is off was not said", cause),
        ),
      );
    yield* workflows.pausedForPerson.pipe(
      Effect.flatMap((paused) => inbox.pausedWorkflows(paused, DateTime.formatIso(now))),
      Effect.catchCause((cause) =>
        Effect.logWarning("What waits for a paused workflow was not said", cause),
      ),
    );
    // A message an earlier version left behind, or one a deletion could not put away.
    yield* inbox.settleAll.pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("The messages of outages that are over were not put away", cause),
      ),
    );
    yield* watch(now);
    // What a full queue, a failure or a restart left when it was turned back on.
    // One start each in turn, the one that started longest ago first: none keeps the others from
    // the hour.
    const holding = yield* sql<{ readonly id: AutomationId }>`
      SELECT automation_id AS "id" FROM automations a
      WHERE enabled = 1 AND EXISTS (
        SELECT 1 FROM automation_held_starts h WHERE h.automation_id = a.automation_id
      )
      ORDER BY (
        SELECT MAX(started_at) FROM workflow_runs r
        WHERE r.workflow = ${Automations.AUTOMATION_PREFIX} || a.automation_id
      ), automation_id
    `;
    if (holding.length > 0) {
      yield* sql`
        DELETE FROM automation_released_starts
        WHERE made_at < ${DateTime.formatIso(DateTime.subtract(now, { days: 1 }))}
      `;
    }
    yield* inPass((pass) =>
      Effect.gen(function* () {
        let turn = holding.map(({ id }) => ({ id, sweep: newSweep(pass) }));
        while (turn.length > 0) {
          turn = yield* Effect.filter(turn, ({ id, sweep }) =>
            releaseHeld(id, true, sweep).pipe(
              Effect.catchCause((cause) =>
                Effect.as(Effect.logWarning("Kept starts did not start", { id, cause }), false),
              ),
            ),
          );
        }
      }),
    );
    // Before the others: what is left behind here is no longer due below. Whatever comes of it,
    // they start on time.
    yield* dueButStopped(now).pipe(
      Effect.flatMap((due) =>
        Effect.forEach(due, ({ id }) => passOver(id, now).pipe(orNotLeftBehind(id)), {
          discard: true,
        }),
      ),
      orNotLeftBehind(),
    );
    for (const version of yield* automations.startingOn(["time", "interval"])) {
      yield* sweepOne(version, now).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("An automation's schedule did not run", { id: version.id, cause }),
        ),
      );
    }
  }).pipe(
    Effect.catchCause((cause) =>
      isOutageCause(cause)
        ? health.refused
        : Effect.logWarning("Automation schedules failed", cause),
    ),
    Effect.withSpan("AutomationRuns.sweep"),
  );

  if (sweeping) {
    yield* sweep.pipe(Effect.repeat(Schedule.spaced(SWEEP_EVERY)), Effect.forkScoped);
  }

  /**
   * New items are told by their creation, so a trigger on them needs a tracker or a host that
   * lists newest created first. One that cannot is refused, not read some other way.
   */
  const watchProblems = Effect.fn("AutomationRuns.watchProblems")(function* (
    graph: AutomationGraph,
  ) {
    const trigger = graph.trigger;
    if (
      trigger?.type !== "issueOpened" &&
      trigger?.type !== "issueChanged" &&
      trigger?.type !== "pullRequestOpened"
    ) {
      return [];
    }
    if (trigger.project === undefined) return [];
    // A tracker that lists in its own order cannot be read down to a marker, by date of any kind.
    const hosts =
      trigger.type === "pullRequestOpened"
        ? yield* forge.pullRequests
            .notListingByCreation(trigger.project)
            .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []))
        : (yield* forge.issues
              .listsByCreation(trigger.project)
              .pipe(Effect.orElseSucceed(() => true)))
          ? []
          : [""];
    if (hosts.length === 0) {
      if (trigger.type !== "issueChanged" || trigger.change !== "state") return [];
      // A state has to be one the tracker can be asked for, or the trigger would wait forever.
      const to = trigger.to ?? "";
      const states = yield* forge.issues
        .stateNames(trigger.project)
        .pipe(Effect.orElseSucceed((): ReadonlyArray<string> | null => [to]));
      const known =
        states === null
          ? to.toLowerCase() === "open" || to.toLowerCase() === "closed"
          : states.includes(to);
      if (known) return [];
      const missing: AutomationProblem = {
        code: "cannotWatch",
        step: "trigger",
        detail: "to",
        message:
          states === null
            ? `This service only knows open and closed issues: Yunoo cannot watch the state "${to}".`
            : `The state "${to}" does not exist in ${trigger.project}.`,
      };
      return [missing];
    }
    const problem: AutomationProblem = {
      code: "cannotWatch",
      step: "trigger",
      detail: "project",
      message:
        trigger.type === "issueOpened"
          ? "Yunoo cannot watch new issues on this service yet."
          : trigger.type === "issueChanged"
            ? "Yunoo cannot watch issue changes on this service yet."
            : `Yunoo cannot watch new pull requests on ${hosts.join(", ")} yet.`,
    };
    return [problem];
  });

  const workflowNames = Effect.map(definitions.read, (files) => {
    const names = new Set<string>();
    for (const file of files.files) {
      for (const tag of file.workflows) names.add(tag.slice(0, tag.lastIndexOf("@")));
    }
    return names;
  });

  const problemsOf = Effect.fnUntraced(function* (
    id: AutomationId,
    graph: AutomationGraph,
    mayRunCode: boolean,
    watching: ReadonlyArray<AutomationProblem>,
  ) {
    return [
      ...serverProblems(graph, yield* workflowNames, mayRunCode),
      ...watching,
      ...(yield* botProblems(graph)),
      ...(yield* callProblems(id, graph)),
      ...(yield* taskProblems(id, graph)),
    ];
  });

  // In memory: after a restart, a try is to be made again.
  const tries = new Map<string, Try>();
  /** The tries still reading, with what was run for real since each began. */
  const triesGoing = new Set<{
    readonly automation: AutomationId;
    readonly ran: Set<string | null>;
  }>();
  const keepTry = Effect.fnUntraced(function* (tried: Try) {
    const tryId = yield* random.uuidV4();
    tries.set(tryId, tried);
    const [oldest] = tries.keys();
    if (tries.size > TRIES_KEPT && oldest !== undefined) tries.delete(oldest);
    return tryId;
  });
  const forgetKey: AutomationRuns["Service"]["forgetKey"] = Effect.fn("AutomationRuns.forgetKey")(
    function* (id, key) {
      const [row] = yield* sql<{ readonly example: string | null }>`
        SELECT example_json AS "example" FROM automation_hooks WHERE automation_id = ${id}
      `.pipe(Effect.mapError(readFailed));
      const before = row?.example ?? null;
      if (before === null) return;
      const after = yield* withoutKey(before, key);
      yield* sql`
        UPDATE automation_hooks SET example_json = ${after} WHERE automation_id = ${id}
      `.pipe(Effect.mapError(storageFailed));
      const digestOf = (json: string) =>
        decodeCall(json).pipe(
          Effect.flatMap(callDigest),
          Effect.orElseSucceed(() => null),
        );
      const was = yield* digestOf(before);
      const is = yield* digestOf(after);
      for (const tried of tries.values()) {
        if (was === null || tried.automation !== id || tried.on !== was) continue;
        tried.on = is;
        tried.thing = is;
      }
    },
  );
  const runKeyOf = ({ id, tryId }: TriedRun) => `manual:${id}:${tryId}`;
  /** The try a run for real goes by, unless what it was on was run for real since. */
  const tryOf = Effect.fnUntraced(function* (input: TriedRun) {
    const known = tries.get(input.tryId);
    if (known?.used === true || (yield* isStored(input.id, runKeyOf(input)))) {
      return yield* new AutomationRunError({
        problem: "It was run for real since this try. Try it again to run it once more.",
        code: "tryUsed",
      });
    }
    if (known === undefined || known.automation !== input.id) {
      return yield* new AutomationRunError({
        problem: "This try is no longer known here, so nothing was written. Try it again.",
        code: "tryForgotten",
      });
    }
    return known;
  });

  /** On, and still the version the person saw: published again meanwhile, it is a conflict. */
  const runnable = Effect.fnUntraced(function* (input: TriedRun) {
    const automation = yield* automations.findPublished(input);
    if (!automation.enabled || automation.publishedVersion === null) {
      return yield* new AutomationPausedError({ id: input.id });
    }
    if (input.version !== automation.publishedVersion) {
      return yield* new AutomationConflictError({ what: "version" });
    }
    return {
      graph: automation.published ?? (yield* automations.find(input)).draft.graph,
      version: automation.publishedVersion,
    };
  });

  /** A service that could not be read, with why, so the person is told in their language. */
  const unread = (error: WorkflowForgeError) =>
    Effect.flatMap(secrets, (mask) => {
      const { code, service } = causeOf(error);
      return Effect.fail(
        new AutomationRunError({
          problem: mask.text(error.reason),
          ...(code === "missingTool"
            ? { trouble: "disconnected" as const, toolMissing: true as const }
            : code === "disconnected" || code === "unavailable" || code === "waiting"
              ? { trouble: code }
              : {}),
          ...(service === undefined ? {} : { service }),
        }),
      );
    });

  /** The item a run for real is on, read before the lock: a slow tracker holds up nothing. */
  const itemToRun = Effect.fnUntraced(function* (graph: AutomationGraph, item: string | null) {
    const { trigger } = graph;
    if (kindOf(trigger) === null) return null;
    if (item === null) {
      return yield* new AutomationRunError({
        problem: "Choose the issue or pull request to run it on.",
      });
    }
    return yield* itemAt(trigger, item, { body: usesTriggerBody(graph) }).pipe(
      Effect.provideService(WorkflowForge, forge),
      Effect.catchTags({ WorkflowForgeError: unread }),
    );
  });

  const notAnswered = new AutomationRunError({
    problem: "The answer was not taken: automations are starting again. Answer in a moment.",
  });

  const alreadyKept = new AutomationRunError({
    problem: "This request already has an answer. It is kept, and the run goes on once it can.",
  });

  const cannotGoOn = new AutomationRunError({
    problem:
      "The answer was not taken: this automation cannot run for now. Answer again once it can.",
    code: "cannotGoOn",
  });

  const notLoadedYet = new AutomationRunError({
    problem:
      "The answer was not taken: this automation is not loaded yet. Answer again in a moment.",
    code: "notLoadedYet",
  });

  const runNowLocked = Effect.fnUntraced(function* (
    input: TriedRun,
    by: string,
    fired: { readonly [key: string]: Schema.Json } | null,
  ) {
    const { graph, version } = yield* runnable(input);
    // Read again under the lock: the same try, or one of the same item, may just have run.
    const tried = yield* tryOf(input);
    if (tried.stopped) {
      return yield* new AutomationRunError({
        problem: "A step of this try failed, so what comes after it was not shown. Try it again.",
        code: "tryStopped",
      });
    }
    if ((yield* textDigest(automationGraphText(graph))) !== tried.graph) {
      return yield* new AutomationRunError({
        problem: "What was tried is not what runs, so nothing was written. Try it again.",
        code: "tryOther",
      });
    }
    // By hand as by any trigger: a run going on can turn it down, and says why.
    const refused = yield* turnedDown(input.id, graph);
    if (refused !== null) {
      return yield* new AutomationRunError({
        problem:
          refused.kind === "skipped"
            ? "A run is still going on, and this automation skips a start while one does."
            : `${QUEUED_AT_MOST} runs already wait their turn. Start it again once fewer do.`,
        code: refused.about.code,
      });
    }
    // On an issue or a pull request, the one a try showed, read again now: it runs only if it
    // still suits what starts the automation, and reads as it did then.
    const { trigger } = graph;
    if (kindOf(trigger) !== null && (fired === null || !suits(trigger, fired))) {
      return yield* new AutomationRunError({
        problem: "It no longer suits what starts the automation, so nothing was written.",
        code: "noLongerSuits",
      });
    }
    if (fired !== null && (yield* textDigest(readOf(graph, fired))) !== tried.read) {
      return yield* new AutomationRunError({
        problem: "It changed since the try, so nothing was written. Try it again.",
        code: "itemChanged",
      });
    }
    const call = trigger?.type === "webhook" ? yield* triedCall(input.id, tried, trigger) : null;
    if (trigger?.type === "webhook" && call === null) {
      return yield* tried.on === null
        ? new AutomationRunError({
            problem: "No call was received yet: wait for one first, and it runs on that one.",
          })
        : new AutomationRunError({
            problem:
              "The call this try was on is no longer kept: nothing was written. Try it again.",
            code: "callGone",
          });
    }
    const payload =
      call !== null
        ? { trigger: call }
        : (fired ?? { trigger: { startedBy: by, startedAt: yield* nowIso } });
    const key = runKeyOf(input);
    // The other tries of the same thing. This one needs no mark: under its key, a second start is
    // the same run.
    const others = [...tries.values()].filter(
      (each) =>
        each !== tried && !each.used && each.automation === input.id && each.thing === tried.thing,
    );
    const going = [...triesGoing].filter(
      (each) => each.automation === input.id && !each.ran.has(tried.thing),
    );
    for (const each of others) each.used = true;
    for (const each of going) each.ran.add(tried.thing);
    // What plans the task starts it, as it does on time: its last run and its count are kept there.
    const task = yield* taskIn(input.id, graph);
    if (task !== null) {
      tried.used = true;
      return yield* task.service.startNow(task.id).pipe(
        Effect.map((runId) => ({ runId })),
        Effect.mapError(({ message }) => {
          for (const each of [tried, ...others]) each.used = false;
          for (const each of going) each.ran.delete(tried.thing);
          return new AutomationRunError({ problem: message });
        }),
      );
    }
    return yield* workflows
      .start(Automations.workflowName(input.id), payload, {
        idempotencyKey: key,
        version,
        from: "own",
      })
      .pipe(
        // Turned on or published a moment ago, the engine may still be taking the version in, or
        // stop halfway.
        Effect.sandbox,
        Effect.retry({
          times: 20,
          schedule: Schedule.spaced("250 millis"),
          while: (cause) =>
            Option.getOrUndefined(Cause.findErrorOption(cause))?._tag !== "WorkflowInputError",
        }),
        Effect.catch((cause) =>
          Effect.gen(function* () {
            const refused = Option.getOrUndefined(Cause.findErrorOption(cause));
            if (refused === undefined) {
              yield* Effect.logWarning("Whether a run for real started is not known", cause);
              return yield* new AutomationRunError({
                problem: "It may not have started. Run it again: a try never writes twice.",
                code: "startUnknown",
              });
            }
            // Refused, it wrote nothing: the other tries can still run too.
            if (!(yield* isStored(input.id, key))) {
              for (const each of others) each.used = false;
              for (const each of going) each.ran.delete(tried.thing);
            }
            return yield* new AutomationRunError({
              problem:
                refused._tag === "WorkflowNotRegisteredError"
                  ? "This automation cannot run for now, so nothing was written. Run it again once it can."
                  : refused.message,
            });
          }),
        ),
      );
  });
  const runNow = Effect.fn("AutomationRuns.runNow")(function* (
    input: AutomationRunNowInput,
    by: string,
  ) {
    const { id, tryId, version } = input;
    if (tryId === undefined || version === undefined) {
      return yield* new AutomationRunError({
        problem: "Try it first: a run for real does what a try showed.",
        code: "tryNeeded",
      });
    }
    const run: TriedRun = { id, tryId, version };
    const { graph } = yield* runnable(run);
    const { on } = yield* tryOf(run);
    const fired = yield* itemToRun(graph, on);
    return yield* lockOf(id).withPermits(1)(runNowLocked(run, by, fired));
  });

  /** Stops the runs that are not over, then deletes the automation. */
  const removeLocked = Effect.fnUntraced(function* (input: AutomationDeleteInput) {
    yield* requireOn;
    // Not read: one whose steps make no sense any more can only be deleted.
    const known = yield* sql`
      SELECT 1 FROM automations WHERE automation_id = ${input.id}
    `.pipe(Effect.mapError(storageFailed));
    if (known.length === 0) return yield* new AutomationNotFoundError({ id: input.id });
    const running = yield* unfinished(input.id);
    for (const runId of running) {
      yield* workflows
        .cancel(runId, "The automation was deleted.")
        .pipe(Effect.mapError((error) => new AutomationRunError({ problem: error.message })));
    }
    yield* automations.delete(input);
    // Deleted all the same if this fails: the next sweep does it.
    yield* inbox.settleAll.pipe(Effect.ignore);
    heldFailing.forgetAll(input.id);
    retryFailing.forgetAll(input.id);
    return { stoppedRuns: running.length };
  });
  const remove = Effect.fn("AutomationRuns.delete")(function* (input: AutomationDeleteInput) {
    return yield* lockOf(input.id).withPermits(1)(removeLocked(input));
  });

  /** `hasNames`, null when the service does not say in time: what waits is then kept. */
  const hasNamesSoon = (trigger: AutomationGraph["trigger"]) =>
    hasNames(trigger).pipe(
      Effect.timeoutOption("3 seconds"),
      Effect.map(Option.getOrNull),
      Effect.orElseSucceed(() => null),
    );
  /**
   * What the version after `version` gives up of what waits, once `next` starts it. A start is
   * given up when `next` could never start on it: one that cannot be checked now is kept, and
   * looked at when its turn comes. The same start gives up nothing.
   */
  const lossOf = Effect.fnUntraced(
    function* (
      id: AutomationId,
      version: number | null,
      next: AutomationGraph["trigger"],
      names: boolean | null,
    ) {
      const start =
        version === null ? Option.some(null) : yield* automations.triggerOf(id, version);
      const isSame = Option.exists(start, (before) => Automations.isSameTrigger(before, next));
      // A version that watches what the last one did reads on from the same place; one that watches
      // another project reads it anew, and so does one after a version nobody can read.
      const isWatchNew = !Option.exists(start, (before) => watchedBy(before) === watchedBy(next));
      // The issues that already match are others.
      const isPlaceNew =
        isWatchNew ||
        !Option.exists(
          start,
          (before) => Automations.awaitedOf(before) === Automations.awaitedOf(next),
        );
      const none = {
        held: [],
        retries: [],
        dropped: [],
        starts: 0,
        deletesAddress: false,
        isMoreUnread: false,
        keepsHeld: false,
        isWatchNew,
        isPlaceNew,
        isUnreadable: false,
      };
      if (isSame) return none;
      const watched = Automations.watchedOf(next);
      // Only an item is looked at again: a call can be a megabyte, and starts any version.
      const looksAt = kindOf(next) !== null && !(next?.type === "issueChanged" && names === null);
      const waiting = (table: "automation_held_starts" | "automation_retries", at: string) =>
        sql<{
          readonly key: string;
          readonly watched: string | null;
          readonly trigger: string | null;
        }>`
        SELECT start_key AS "key", watched,
          ${looksAt ? sql`trigger_json` : sql`NULL`} AS "trigger"
        FROM ${sql(table)} WHERE automation_id = ${id} ORDER BY ${sql(at)}, start_key
      `;
      const isDropped = (each: {
        readonly watched: string | null;
        readonly trigger: string | null;
      }) => {
        if (each.watched !== null && each.watched !== watched) return true;
        const fired = each.trigger === null ? Option.none() : triggerOf(each.trigger);
        if (Option.isNone(fired)) return false;
        if (next?.type === "issueChanged" && Option.isNone(issueOf(fired.value))) return false;
        return mismatchOf(next, fired.value, names === true) !== null;
      };
      const kept = yield* waiting("automation_held_starts", "held_at");
      const held = kept.filter(isDropped);
      const retries = (yield* waiting("automation_retries", "failed_since")).filter(
        (each) => isWatchNew || isDropped(each),
      );
      const [task] = yield* sql<{ readonly calls: number; readonly hasAddress: number }>`
      SELECT ${waitingCalls(sql, sql`t.task_id`)} AS "calls",
        t.webhook_token IS NOT NULL AS "hasAddress"
      FROM automation_tasks t WHERE t.automation_id = ${id}
    `;
      const stopsCalls = task !== undefined && !takesTaskCalls(next);
      const watch = isPlaceNew ? yield* inbox.watch(id) : undefined;
      const isUnreadable =
        version !== null && Option.isNone(yield* automations.version(id, version));
      const isMoreUnread =
        watch !== undefined &&
        (isUnreadable ||
          waitsForRoom.has(id) ||
          (yield* keptFor(id)).full ||
          [...watch.sources.values()].some(({ downSince }) => downSince !== null) ||
          (yield* inbox.cannotRead(id)));
      return {
        held: held.map(({ key }) => key),
        retries: retries.map(({ key }) => key),
        dropped: [...held, ...retries],
        starts: held.length + retries.length + (stopsCalls ? task.calls : 0),
        deletesAddress: stopsCalls && task.hasAddress === 1,
        isMoreUnread,
        keepsHeld: held.length < kept.length,
        isWatchNew,
        isPlaceNew,
        isUnreadable,
      };
    },
    Effect.mapError((cause) =>
      cause._tag === "AutomationStorageError" ? cause : readFailed(cause),
    ),
  );
  /** Deletes the starts `loss` tells of, and says so in the history. Calls go with their address. */
  const giveUp = Effect.fnUntraced(function* (
    id: AutomationId,
    {
      dropped,
      held,
      isMoreUnread,
      isUnreadable,
      retries,
    }: Effect.Success<ReturnType<typeof lossOf>>,
  ) {
    for (const key of held) {
      yield* sql`
        DELETE FROM automation_held_starts WHERE automation_id = ${id} AND start_key = ${key}
      `;
    }
    for (const key of retries) {
      yield* sql`
        DELETE FROM automation_retries WHERE automation_id = ${id} AND start_key = ${key}
      `;
    }
    const [one, ...others] = dropped;
    if (one !== undefined) {
      const { reason, ...about } = droppedByPublishing(dropped.length);
      const fired =
        others.length > 0 || one.trigger === null ? Option.none() : triggerOf(one.trigger);
      yield* noted(id, "skipped", reason, {
        ...about,
        ...itemIn(Option.getOrElse(fired, () => ({}))),
      });
    }
    if (!isMoreUnread) return;
    yield* isUnreadable
      ? noted(id, "missed", "What came in while it could not be read starts nothing.", {
          code: "notReadMeanwhile",
        })
      : noted(id, "missed", "What it had not read yet when it was published starts nothing.", {
          code: "notReadBefore",
        });
  });
  /** What its owner is told of it. */
  const toldOf = ({
    deletesAddress,
    isMoreUnread,
    starts,
  }: AutomationPublishLoss): AutomationPublishLoss => ({ starts, deletesAddress, isMoreUnread });
  const isMoreThan = (loss: AutomationPublishLoss, agreed: AutomationPublishLoss) =>
    loss.starts > agreed.starts ||
    (loss.deletesAddress && !agreed.deletesAddress) ||
    (loss.isMoreUnread && !agreed.isMoreUnread);

  /** The runs left on older versions that cannot run, by workflow, in the order they started. */
  const stuckRuns = Effect.fnUntraced(function* (aside: WorkflowHealth["aside"]) {
    if (aside.size === 0) return new Map<string, never>();
    const rows = yield* sql<{
      readonly workflow: string;
      readonly version: number;
      readonly runId: string;
      readonly status: string;
    }>`
      SELECT r.workflow, r.version, r.run_id AS "runId", r.status
      FROM workflow_runs r JOIN automations a
        ON r.workflow = ${Automations.AUTOMATION_PREFIX} || a.automation_id
      WHERE r.ended_at IS NULL AND r.version IS NOT a.published_version
      ORDER BY r.started_at, r.run_id
    `.pipe(Effect.mapError(readFailed));
    return Map.groupBy(
      rows.filter(({ version, workflow }) => aside.has(engineTag({ name: workflow, version }))),
      ({ workflow }) => workflow,
    );
  });
  /** Those runs, and what they do to the starts of the version that runs now. */
  const withStuck = Effect.fnUntraced(function* (
    each: AutomationSummary,
    stuck: Effect.Success<ReturnType<typeof stuckRuns>>,
  ) {
    const runs = stuck.get(Automations.workflowName(each.id));
    if (runs === undefined || each.publishedVersion === null) return each;
    const graph = yield* automations.version(each.id, each.publishedVersion);
    const whileRunning = Option.getOrNull(Option.map(graph, whileRunningOf));
    // One that stopped on an error gave its place back: the next goes in.
    const isHolding =
      whileRunning === "skip" ||
      (whileRunning === "queue" && runs.some(({ status }) => status !== "paused"));
    return {
      ...each,
      stuckRuns: {
        runIds: runs.map(({ runId }) => runId),
        ...(isHolding ? { holds: whileRunning } : {}),
      },
    };
  });

  /** Those with as many unfinished runs as a queue takes, and how many an error blocks. */
  const filledQueues = sql<{
    readonly workflow: string;
    readonly count: number;
    readonly blocked: number;
  }>`
    SELECT workflow, COUNT(*) AS count, COUNT(*) FILTER (WHERE status = 'paused') AS blocked
    FROM workflow_runs WHERE ended_at IS NULL
    GROUP BY workflow HAVING COUNT(*) > ${QUEUED_AT_MOST}
  `.pipe(
    Effect.map((rows) => new Map(rows.map((row) => [row.workflow, row]))),
    Effect.mapError(readFailed),
  );
  /** What fills the queue of one that is on, as `turnedDown` finds it. */
  const withQueue = Effect.fnUntraced(function* (
    each: AutomationSummary,
    filled: Effect.Success<typeof filledQueues>,
  ) {
    const runs = filled.get(Automations.workflowName(each.id));
    if (!each.enabled || runs === undefined || each.publishedVersion === null) return each;
    const graph = yield* automations.version(each.id, each.publishedVersion);
    if (!Option.exists(graph, (known) => whileRunningOf(known) === "queue")) return each;
    const { count, blocked } = runs;
    return {
      ...each,
      queueFull:
        blocked === count
          ? { count, by: "blocked" }
          : // One of the others is going on, and waits for nothing.
            { count: count - 1, by: blocked === 0 ? "turn" : "mixed" },
    };
  });

  /** How one that is on again makes the starts it kept, while some wait. */
  const withReleasing = Effect.fnUntraced(function* (
    each: AutomationSummary,
    all: ReadonlyArray<AutomationSummary>,
  ) {
    const waiting = each.heldStarts ?? 0;
    if (!each.enabled || waiting === 0 || each.publishedVersion === null) return each;
    const graph = yield* automations.version(each.id, each.publishedVersion);
    if (!Option.exists(graph, isCounted)) return each;
    const now = DateTime.toEpochMillis(yield* DateTime.now);
    const own = yield* lastStarts(each.id).pipe(Effect.mapError(readFailed));
    const last = lastStartAt(own, waiting, now);
    const byBots = Option.exists(graph, hasBot) ? yield* botRunsSince(sql`${yield* hourAgo}`) : [];
    const startsOf = (id: AutomationId) => total(byBots.filter((row) => row.id === id));
    // What the machine's hour has to hold besides its own pace: what it started before it was on
    // again, what the others start, and what they kept. Past that room, no time can be told.
    const besides = all.reduce(
      (sum, other) =>
        other.id === each.id
          ? sum
          : sum +
            Math.max(
              startsOf(other.id),
              other.enabled && other.steps?.includes("bot") !== false
                ? Math.min(STARTS_PER_HOUR, other.heldStarts ?? 0)
                : 0,
            ),
      Math.max(0, startsOf(each.id) - own.length),
    );
    const sharesRoom =
      total(byBots) >= HELD_BOT_STARTS_PER_HOUR_HERE ||
      (Option.exists(graph, hasBot) && (yield* isRoomWanted)) ||
      (Option.exists(graph, hasBot) && besides > HELD_BOT_STARTS_PER_HOUR_HERE - STARTS_PER_HOUR);
    return {
      ...each,
      releasing: {
        perHour: STARTS_PER_HOUR,
        // Not said when it is about to go, nor when something else than the pace decides.
        ...(sharesRoom || heldBack.has(each.id) || last - now < Duration.toMillis(SOON)
          ? {}
          : { lastAt: DateTime.formatIso(DateTime.makeUnsafe(last)) }),
        ...(total(byBots) >= BOT_STARTS_PER_HOUR_HERE
          ? { machineFull: BOT_STARTS_PER_HOUR_HERE }
          : {}),
      },
    };
  });

  const list = Effect.gen(function* () {
    const listed = yield* automations.list;
    const { stopped, aside } = yield* definitions.health;
    const filled = yield* filledQueues;
    const stuck = yield* stuckRuns(aside);
    return {
      ...listed,
      ...(stopped ? { stopped } : {}),
      automations: yield* Effect.forEach(listed.automations, (found) =>
        Effect.gen(function* () {
          const each = yield* withStuck(found, stuck);
          const why =
            each.publishedVersion === null
              ? undefined
              : aside.get(tagOf(each.id, each.publishedVersion));
          if (why === undefined) {
            return yield* withQueue(yield* withReleasing(each, listed.automations), filled);
          }
          const read = yield* Effect.option(automations.find({ id: each.id }));
          if (Option.isNone(read)) return { ...each, cannotStart: "unreadable" };
          // Published as it is, the same graph breaks the same way.
          if (why === "broken") return { ...each, cannotStart: "change" };
          const { draft } = read.value;
          const { trigger } = draft.graph;
          const lost = yield* lossOf(each.id, each.publishedVersion, trigger, hadNames(trigger));
          return {
            ...each,
            // One that would be refused as it is has to be changed first.
            cannotStart: draft.problems.length === 0 ? "publish" : "change",
            ...(lost.starts > 0 || lost.isMoreUnread
              ? { publishGivesUp: true, ...(lost.keepsHeld ? { publishKeepsHeld: true } : {}) }
              : {}),
          };
        }).pipe(
          // What one automation holds must not keep the others from being listed.
          Effect.catchDefect((defect) =>
            Effect.as(
              Effect.logWarning("An automation is listed without its state", {
                id: found.id,
                defect,
              }),
              found,
            ),
          ),
        ),
      ),
    };
  }).pipe(Effect.withSpan("AutomationRuns.list"));

  const reading = readingOnly(forge);
  /**
   * Walks a graph on the item asked for, read now as a run for real will; else on the newest that
   * suits, the last run's first. `callsOf`: the automation whose last call a call's trigger takes.
   */
  const tryOn = Effect.fnUntraced(
    function* (
      { graph, item }: Omit<AutomationTryInput, "id">,
      fired: { readonly [key: string]: Schema.Json } | null,
      answered: Readonly<Record<string, Schema.Json>>,
      callsOf: AutomationId | null,
    ) {
      const { trigger } = graph;
      const body = usesTriggerBody(graph);
      const { items, unanswered, waiting, isRead } = yield* tryItems(trigger, fired, { body });
      const [newest] = items;
      const newestUrl = newest?.["url"];
      // A trigger with no item is tried on what last started it, its time or the person who did.
      const found =
        item !== undefined
          ? yield* itemAt(trigger, item, { body })
          : trigger?.type === "webhook"
            ? callsOf === null
              ? null
              : yield* exampleCall(callsOf, fired)
            : kindOf(trigger) === null
              ? fired
              : ((typeof newestUrl === "string" && !isRead
                  ? yield* itemAt(trigger, newestUrl, { body }).pipe(
                      Effect.orElseSucceed(() => null),
                    )
                  : null) ??
                newest ??
                null);
      const chosen = isCall(found) ? exampleOf(found, trigger) : found;
      if (item !== undefined && chosen === null) {
        return yield* new WorkflowForgeError({
          reason: "This issue or pull request does not suit what starts the automation.",
        });
      }
      const tried = yield* tryGraph(graph, chosen, items, answered, unanswered, waiting);
      return { tried, found, chosen };
    },
    Effect.catchTags({ WorkflowForgeError: unread }),
  );

  return AutomationRuns.of({
    list,

    tryIt: Effect.fn("AutomationRuns.tryIt")(function* (input) {
      yield* requireOn;
      const last = yield* lastRun(input.id);
      const answered = last === null ? {} : yield* resultsOf(last.runId);
      const trigger = input.graph.trigger;
      const going = { automation: input.id, ran: new Set<string | null>() };
      triesGoing.add(going);
      return yield* Effect.gen(function* () {
        const { tried, found, chosen } = yield* tryOn(
          input,
          last?.fired ?? null,
          answered,
          input.id,
        ).pipe(Effect.provideService(WorkflowForge, reading));
        const url = chosen !== null && "url" in chosen ? chosen["url"] : null;
        const onItem = kindOf(trigger) !== null && chosen !== null && typeof url === "string";
        // Of the call as it is stored: what is withheld of it can change while it stays the same.
        const on = isCall(found) ? yield* callDigest(found) : onItem ? url : null;
        const thing = onItem ? thingOf(chosen) : on;
        const tryId = yield* keepTry({
          automation: input.id,
          on,
          thing,
          read: onItem ? yield* textDigest(readOf(input.graph, chosen)) : null,
          graph: yield* textDigest(automationGraphText(input.graph)),
          stopped: [tried, ...(tried.refusals ?? [])].some((path) =>
            path.steps.some((each) => each.outcome === "failed"),
          ),
          lastRun: last?.runId ?? null,
          used: going.ran.has(thing),
        });
        return { ...maskedTry(yield* secrets, tried), tryId };
      }).pipe(Effect.ensuring(Effect.sync(() => triesGoing.delete(going))));
    }),

    tryForBot: Effect.fn("AutomationRuns.tryForBot")(function* (input) {
      yield* requireOn;
      const used = input.graph.trigger === null ? startUse(input.graph) : null;
      if (used !== null) {
        return yield* new AutomationRunError({
          problem: `Choose a start first: "${used.step.title.trim() || used.step.id}" uses ${used.info} of what starts the automation.`,
        });
      }
      // The bot writes the addresses its steps read: only those of the project each step names.
      const { tried } = yield* tryOn(input, null, {}, null).pipe(
        Effect.provideService(WorkflowForge, readingOwn(reading)),
      );
      return maskedTry(yield* secrets, tried);
    }),

    examples: Effect.fn("AutomationRuns.examples")(function* (input) {
      yield* requireOn;
      const last = yield* lastRun(input.id);
      // An old run counts only if what started it still suits what starts the draft.
      const trigger = (yield* automations.find(input)).draft.graph.trigger;
      const call =
        trigger?.type === "webhook" ? yield* exampleCall(input.id, last?.fired ?? null) : null;
      const mask = yield* secrets;
      const kept = call === null ? {} : { trigger: mask.json(exampleOf(call, trigger)) };
      if (last === null || (trigger?.type === "webhook" && !isCall(last.fired))) {
        return { results: kept };
      }
      if (kindOf(trigger) !== null && (last.fired === null || !suits(trigger, last.fired))) {
        return { results: {} };
      }
      const results = yield* resultsOf(last.runId);
      const body = results[TRIGGER_BODY];
      const fired = isCall(last.fired) ? exampleOf(last.fired, trigger) : last.fired;
      return {
        results: {
          ...results,
          ...(fired === null
            ? {}
            : {
                trigger: {
                  ...(typeof body === "string" ? { body } : {}),
                  ...Object.fromEntries(
                    Object.entries(fired).map(([name, value]) => [name, mask.json(value)]),
                  ),
                },
              }),
          ...kept,
        },
      };
    }),

    runNow,

    delete: remove,

    setEnabled,
    pauseAll,
    resumeAll,

    pauseForBot,

    startOnCall,

    noteCall,

    closeCopied,

    forgetKey,

    events: Effect.fn("AutomationRuns.events")(function* (input) {
      yield* automations.findPublished(input);
      const events = yield* sql`
        SELECT kind, reason, about_json AS "about", first_at AS "firstAt", last_at AS "lastAt", count
        FROM automation_events WHERE automation_id = ${input.id}
        ORDER BY last_at DESC, event_id DESC LIMIT ${EVENTS_KEPT * 2}
      `.pipe(Effect.flatMap(decodeEvents), Effect.mapError(readFailed));
      const mask = yield* secrets;
      return {
        events: events.map(({ about, ...event }) => ({
          ...event,
          reason: mask.text(event.reason),
          ...(about === null ? {} : { about: KnownSecrets.maskedAbout(mask, about) }),
        })),
      };
    }),

    publishProblems: Effect.fn("AutomationRuns.publishProblems")(function* (id, graph, mayRunCode) {
      const watching = yield* watchProblems(graph).pipe(Effect.timeoutOption("3 seconds"));
      return yield* problemsOf(
        id,
        graph,
        mayRunCode,
        Option.getOrElse(watching, () => []),
      );
    }),

    publishLoss: Effect.fn("AutomationRuns.publishLoss")(function* (id, proposed) {
      yield* requireOn;
      const automation = proposed === undefined ? yield* automations.find({ id }) : null;
      const trigger = (proposed?.graph ?? automation?.draft.graph)?.trigger ?? null;
      const version = proposed?.baseVersion ?? automation?.publishedVersion ?? null;
      return toldOf(yield* lossOf(id, version, trigger, yield* hasNamesSoon(trigger)));
    }),

    publish: Effect.fn("AutomationRuns.publish")(function* (input, mayRunCode, proposed) {
      yield* requireOn;
      const automation = proposed?.isNew === true ? null : yield* automations.find(input);
      const graph = proposed?.graph ?? automation?.draft.graph ?? EMPTY_AUTOMATION_GRAPH;
      const problems = yield* problemsOf(input.id, graph, mayRunCode, yield* watchProblems(graph));
      if (problems.length > 0) return yield* new AutomationGraphError({ problems });
      // Asked before anything is held: a service can be slow to answer.
      const names = yield* hasNamesSoon(graph.trigger);
      let given: Effect.Success<ReturnType<typeof lossOf>> | undefined;
      // Under its lock, a start that waits either went before, or is given up and counted.
      const published = yield* automations
        .publish(
          input,
          Effect.fnUntraced(function* ({ trigger }) {
            const loss = yield* lossOf(input.id, input.baseVersion, trigger, names);
            if (input.agreed !== undefined && isMoreThan(loss, input.agreed)) {
              return yield* new AutomationLossError({ loss: toldOf(loss) });
            }
            given = loss;
            yield* checkInternet(input.id, trigger);
            if (input.baseVersion !== null && (yield* isStopped(input.id, input.baseVersion))) {
              yield* Effect.flatMap(DateTime.now, (now) => passOver(input.id, now)).pipe(
                Effect.mapError(storageFailed),
              );
            }
            // All of it is stored with the version, or a server stopped in between would start on
            // what was given up, or read on from the place of the last.
            yield* giveUp(input.id, loss).pipe(Effect.mapError(storageFailed));
            if (loss.isWatchNew) yield* inbox.forgetWatch(input.id);
            else if (loss.isPlaceNew) yield* inbox.forgetPlace(input.id);
            if (loss.isPlaceNew) yield* inbox.forgetIssues(input.id);
          }),
          proposed?.first,
        )
        .pipe(lockOf(input.id).withPermits(1));
      for (const key of given?.held ?? []) heldFailing.forget(input.id, key);
      for (const key of given?.retries ?? []) retryFailing.forget(input.id, key);
      if (given?.isPlaceNew === true) yield* startWatching(input.id).pipe(Effect.ignore);
      return published;
    }),

    stopForBot: Effect.fn("AutomationRuns.stopForBot")(function* (botId, name) {
      if (Option.isNone(threads)) return;
      const working = yield* sql`
        SELECT s.run_id AS "runId", s.thread_id AS "threadId" FROM workflow_steps s
        JOIN workflow_runs r ON r.run_id = s.run_id
        WHERE r.ended_at IS NULL AND s.status = 'running' AND s.thread_id IS NOT NULL
          AND s.environment_id IS NULL AND r.workflow LIKE ${`${Automations.AUTOMATION_PREFIX}%`}
      `.pipe(
        Effect.flatMap(decodeWorkingRows),
        Effect.orElseSucceed(() => []),
      );
      for (const row of working) {
        const shell = yield* threads.value
          .getThreadShell(ThreadId.make(row.threadId))
          .pipe(Effect.orElseSucceed(() => null));
        if (shell?.botId !== botId) continue;
        yield* workflows
          .cancel(row.runId, `${name} was deleted, so its job stopped.`)
          .pipe(Effect.ignore);
      }
      // Its jobs from linked machines: the run is there, and reads why its thread here stopped.
      const active = yield* threads.value
        .listProjectThreads({ includeSubagents: true })
        .pipe(Effect.orElseSucceed(() => []));
      for (const { id, projectId, lineage, settledAt } of active) {
        if (lineage.workflowStep !== true || settledAt !== null) continue;
        const shell = yield* threads.value
          .getThreadShell(id)
          .pipe(Effect.orElseSucceed(() => null));
        if (shell?.botId !== botId || shell.linkOrigin === undefined) continue;
        yield* threads.value
          .interruptThread({
            projectId,
            threadId: id,
            commandId: CommandId.make(`automation:bot-deleted:${id}`),
            reason: `${name} was deleted, so its job stopped.`,
          })
          .pipe(Effect.ignoreCause({ log: true }));
      }
    }),
    answer: Effect.fn("AutomationRuns.answer")(function* (input, by) {
      yield* requireOn;
      const asked = Effect.gen(function* () {
        const item = yield* inbox.item(input.id);
        if (item === undefined || item.kind !== "approval" || item.outcome !== null) return null;
        const { run, questions } = yield* workflows.get(item.runId);
        if (run.endedAt !== null) return null;
        const { aside, unread } = yield* definitions.health;
        const isAside = aside.has(engineTag({ name: run.workflow, version: run.version }));
        const isStuck = run.retired || isAside;
        const open = !isStuck && questions.some((question) => question.name === item.step);
        return { ...item, open, isAside, isStuck, unread };
      }).pipe(
        Effect.catchTags({
          WorkflowRunNotFoundError: () => Effect.succeed(null),
          WorkflowInputError: () => Effect.fail(notAnswered),
        }),
      );
      // The engine refuses an answer to a question that is not open, as one is for a moment
      // while a restarted server takes its run back: it is waited for, and said if it is long.
      const item = yield* asked.pipe(
        Effect.repeat({
          until: (seen) => seen === null || seen.open || seen.isAside,
          times: 20,
          schedule: Schedule.spaced("250 millis"),
        }),
      );
      if (item === null) return yield* new AutomationAnswerClosedError({ id: input.id });
      if (item.isStuck) return yield* item.unread && !item.isAside ? notLoadedYet : cannotGoOn;
      if (!item.open) {
        const taken = yield* sql`
          SELECT 1 FROM workflow_waits
          WHERE run_id = ${item.runId} AND name = ${item.step} AND signalled_at IS NOT NULL
        `.pipe(Effect.mapError(storageFailed));
        return yield* taken.length > 0 ? alreadyKept : notAnswered;
      }
      yield* workflows
        .answer(item.runId, item.step, { choice: input.approve ? "approve" : "refuse" }, by)
        .pipe(
          Effect.catch((error) =>
            Effect.flatMap(asked, (still) =>
              Effect.fail(
                still === null
                  ? new AutomationAnswerClosedError({ id: input.id })
                  : error._tag === "WorkflowAnswerHeldError"
                    ? error.isLoading
                      ? notLoadedYet
                      : cannotGoOn
                    : error.problem === UNSAVED
                      ? new AutomationRunError({ problem: error.problem })
                      : error.problem === Workflows.ANSWERED_ALREADY
                        ? alreadyKept
                        : notAnswered,
              ),
            ),
          ),
        );
    }),

    inbox: Stream.unwrap(Effect.as(requireOn, inbox.list)),

    inboxDone: Effect.fn("AutomationRuns.inboxDone")(function* (input) {
      yield* requireOn;
      if (input.putAway !== true) return yield* inbox.done(input.ids, "reading");
      // The step closes first: its message stays when it cannot yet.
      const starting = yield* Effect.filter(yield* inbox.inDoubt(input.ids), ({ runId, step }) =>
        workflows.sayStopped(runId, step).pipe(
          Effect.map((said) => said === "tooSoon"),
          Effect.catchTags({ WorkflowRunNotFoundError: () => Effect.succeed(false) }),
          Effect.mapError(({ message }) => new AutomationRunError({ problem: message })),
        ),
      );
      const kept = new Set(starting.map(({ id }) => id));
      yield* inbox.done(
        input.ids.filter((id) => !kept.has(id)),
        "person",
      );
      if (kept.size > 0) {
        return yield* new AutomationRunError({
          problem: new WorkflowStepStartingError({}).message,
          code: "stepStarting",
        });
      }
    }),

    sweep,
  });
});

export const layer = Layer.effect(AutomationRuns, make(true));

/** Without the sweep running by itself, for a test that calls it. */
export const layerTest = Layer.effect(AutomationRuns, make(false));
