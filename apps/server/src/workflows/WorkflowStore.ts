import {
  type MilestoneEvent,
  MilestoneId,
  type WorkflowCounts,
  type WorkflowRunProgress,
  WorkflowReferenceKind,
  WorkflowRun,
  type WorkflowRunReference,
  WorkflowRunStatus,
  type WorkflowRunSubject,
  WorkflowStep,
  WorkflowStepFailure,
} from "@yunoo/contracts";
import { splitsSurrogatePair } from "@yunoo/shared/assistantCitations";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import * as MilestoneHub from "../milestones/MilestoneHub.ts";
import * as LogMask from "../observability/LogMask.ts";
import * as KnownSecrets from "../secrets/KnownSecrets.ts";
import { AgentSent } from "./WorkflowAgents.ts";
import { deadlinePast, isOutageCause, type Outage, stored } from "./storageWait.ts";

export { WorkflowRun, WorkflowRunStatus, WorkflowStep };

/** Where a signal goes: one wait of one run, or whichever run of a workflow waits on a channel. */
export type SignalAddress =
  | { readonly runId: string; readonly wait: string }
  | { readonly workflow: string; readonly channel: string };

/**
 * Who sent a signal and when it was received, as the server saw it. A question's answer is stamped
 * with this and with nothing the signal's own value says about them.
 */
export interface SignalSender {
  readonly answeredBy?: string | undefined;
  readonly answeredBySession?: string | undefined;
  readonly answeredAt: string;
  /** Where the signal's value comes from; one kept before this was recorded does not say. */
  readonly from?: RunSource | undefined;
}

/**
 * Where something a run was given comes from, kept to tell who may read the run. `own` is the
 * server itself or its owner, `shared` what other runs left for any to read. A thread is as its
 * caller named it: enough to withhold a run, never to open one.
 */
export type RunSource = "own" | "shared" | "unknown" | `thread:${string}` | `run:${string}`;

/** Stored with a change of a run, or neither is. What it gives is done once both are. */
export type Beside = Effect.Effect<Effect.Effect<void>>;

/** The run that invoked another, and the wait in it that hears how the other ended. */
export interface RunParent {
  readonly runId: string;
  readonly wait: string;
}

/** A run as lists show it: everything but what it was started with, which can be a whole payload. */
export interface RunSummaryRow {
  readonly run_id: string;
  readonly workflow: string;
  readonly idempotency_key: string;
  readonly version: number | bigint;
  readonly engine_tag: string;
  readonly title: string;
  /** The run's tags, as a JSON list of text. */
  readonly tags_json: string;
  /** What the run is about, as a `WorkflowRunSubject` in JSON; null when it declared nothing. */
  readonly subject_json: string | null;
  readonly status: WorkflowRunStatus;
  readonly detail: string | null;
  readonly result_json: string | null;
  readonly parent_run_id: string | null;
  readonly parent_wait: string | null;
  readonly pauses: number | bigint;
  /** Paused until a person resumes it, whatever the workflow's `resumeAfter` says. */
  readonly held: number | bigint;
  readonly started_at: string;
  readonly updated_at: string;
  readonly ended_at: string | null;
}
export interface RunRow extends RunSummaryRow {
  readonly input_json: string | null;
}
const CANCEL_STOP_PASS = "engine/cancel-stop-pass";

/** The mark of since when, in epoch milliseconds, the machine of a run's agent step is off; 0 when it is not. */
export const awayMark = (step: string) => `away-since:${step}`;

/**
 * What came of its owner's word that the agent of a step has stopped: the step is `closed`, was
 * `settled` before, or it is `tooSoon`: a turn they cannot know of may be starting there.
 */
export type StopSaid = "closed" | "settled" | "tooSoon";

/** A start that was not sent again: an earlier try may be at work on a linked machine. */
export const MAYBE_STARTED = "maybeStarted";
/** A linked machine did not confirm that the agent of a cancelled run stopped. */
export const MAY_STILL_WORK = "mayStillWork";

interface RunningThread {
  readonly name: string;
  readonly turn: {
    readonly threadId: string;
    readonly environment?: string;
    readonly turnId?: string;
    readonly sent?: AgentSent;
  };
  /** What it was asked for by, for one sent to a linked machine. */
  readonly request?: string;
  /** The row it was read from: one that changed since is another turn's. */
  readonly row: string;
}
const encodeSent = Schema.encodeSync(Schema.fromJsonString(AgentSent));
const decodeSent = Schema.decodeUnknownOption(Schema.fromJsonString(AgentSent));
/** `sent` as its step's note, with those of `earlier` that are not it. */
const noteOf = (sent: AgentSent, earlier: ReadonlyArray<AgentSent>): AgentSent => {
  const { earlier: _, ...own } = sent;
  const others = earlier.flatMap(({ earlier: _, ...each }) =>
    each.request === own.request ? [] : [each],
  );
  return others.length === 0 ? own : { ...own, earlier: others };
};
/** What to stop of a start whose answer never came: the thread it asked for, or a message in one. */
const unansweredTurn = (sent: AgentSent): RunningThread["turn"] => ({
  threadId: sent.thread ?? "",
  environment: sent.environment,
  ...(sent.thread === null ? { turnId: sent.request } : {}),
  sent,
});

export interface StepRow {
  readonly name: string;
  readonly kind: WorkflowStep["kind"];
  readonly status: WorkflowStep["status"];
  readonly attempts: number | bigint;
  readonly detail: string | null;
  /** With `failed`, why as data, when the step said so. */
  readonly failure_json: string | null;
  readonly thread_id: string | null;
  readonly environment_id: string | null;
  readonly result_json: string | null;
  readonly said: string | null;
  readonly started_at: string;
  readonly ended_at: string | null;
  /** For a step queued for a place, how many asked for one in its pool before it. */
  readonly ahead: number | bigint | null;
}
export interface WaitRow {
  readonly run_id: string;
  readonly name: string;
  readonly token: string;
  readonly schema_json: string;
  readonly request_json: string | null;
  readonly watch_json: string | null;
  readonly deadline: string | null;
  readonly opened_at: string;
  /** What it was woken with, once it has been. */
  readonly woke_json: string | null;
}

/** Something a run touched, as the one that touched it knows it. */
export interface ReferenceInput {
  readonly kind: string;
  readonly key: string;
  readonly address: Schema.Json;
  /** Empty when the toucher does not know it; a title already kept stays. */
  readonly title: string;
  readonly url?: string | null | undefined;
  readonly state?: string | null | undefined;
}
interface ReferenceRow {
  readonly kind: string;
  readonly key: string;
  readonly address_json: string;
  readonly title: string;
  readonly url: string | null;
  readonly state: string | null;
  readonly steps_json: string;
  readonly origin: WorkflowRunReference["origin"];
}

// Rows keep JSON as text. Everything stored was a JSON value when it was written.
export const jsonText = (value: Schema.Json): string => JSON.stringify(value);
export const jsonValue = (text: string): Schema.Json => JSON.parse(text) as Schema.Json;

const textGraphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

// Cut between grapheme clusters so a flag, joined emoji, or combining mark is never split.
const cutGraphemes = (text: string, maxLength: number): string => {
  if (maxLength <= 0) return "";
  if (text.length <= maxLength) return text;
  let end = 0;
  for (const { index, segment } of textGraphemes.segment(text)) {
    if (index + segment.length > maxLength) break;
    end = index + segment.length;
  }
  if (end === 0) {
    end = splitsSurrogatePair(text, maxLength) ? maxLength - 1 : maxLength;
  }
  return text.slice(0, end);
};

// A list shows a run's result as one line, so a larger one is sent as that line alone.
const LISTED_RESULT_BYTES = 2_000;
const LISTED_LINE_KEPT = 300;
const listedLine = (text: string, kept = LISTED_LINE_KEPT) => {
  const line = text
    .trim()
    .split(/\r\n|\r|\n/, 1)[0]!
    .trim();
  if (line.length <= kept) return line;
  // One short of `kept`, so the ellipsis keeps it within.
  return `${cutGraphemes(line, kept - 1)}…`;
};
const shortenResult = (result: Schema.Json): Schema.Json => {
  if (typeof result === "string") return listedLine(result);
  if (Array.isArray(result)) return listedLine(jsonText(result));
  if (result === null || typeof result !== "object") return result;
  const first = Object.entries(result)[0];
  if (first === undefined) return result;
  const [label, value] = first;
  const text = typeof value === "string" ? value : jsonText(value);
  // A list reads it as `label: value`; a label too long for that line is sent as the line alone.
  const room = LISTED_LINE_KEPT - label.length - 2;
  return /[\r\n]/.test(label) || room <= 0
    ? listedLine(`${label}: ${text}`)
    : { [label]: listedLine(text, room) };
};

/** Masked before it is cut: half a secret would no longer be known. */
const resultPreviewJson = (json: string | null, mask: KnownSecrets.Mask) =>
  json === null || Buffer.byteLength(json) <= LISTED_RESULT_BYTES
    ? null
    : jsonText(shortenResult(mask.json(jsonValue(json))));

/** A `subject_json` as this store wrote it. */
export const subjectOf = (text: string) => JSON.parse(text) as WorkflowRunSubject;

const now = Effect.map(DateTime.now, DateTime.formatIso);

type WorkflowMilestone = Extract<MilestoneEvent, { readonly workflowRunId: string }>;
/** What a workflow milestone says beyond its envelope and its run. */
type WorkflowMilestoneNews = WorkflowMilestone extends infer Event
  ? Event extends WorkflowMilestone
    ? Omit<
        Event,
        | "id"
        | "occurredAt"
        | "projectId"
        | "threadId"
        | "parentThreadId"
        | "actor"
        | "isSubagentChild"
        | "workflowRunId"
        | "workflow"
        | "runTitle"
        | "parentWorkflowRunId"
      >
    : never
  : never;
// A wake is one write away from its claim. A claim this old without its run moving had none.
const WAKE_REDONE_AFTER = Duration.seconds(30);
// Long enough for a sender's retries, short enough that the table stays small.
// Enough to read what a step said; the page that shows it is not a place for a whole report.
const STEP_RESULT_KEPT = 8_000;
/** How much of a result is looked through for secrets, which is more than is kept. */
const STEP_RESULT_MASKED = 4 * STEP_RESULT_KEPT;
const encodeFailure = Schema.encodeSync(Schema.fromJsonString(WorkflowStepFailure));
const keptFailure = (failure: WorkflowStepFailure) =>
  encodeFailure({
    ...failure,
    ...(failure.writes === undefined || failure.writes.length <= STEP_RESULT_KEPT
      ? {}
      : { writes: stepResultCut(failure.writes) }),
    ...(failure.said === undefined ? {} : { said: detailCut(failure.said) }),
  });
const stepResultCut = (text: string) => `${cutGraphemes(text, STEP_RESULT_KEPT)}…`;
/** The most runs waiting on a person the whole list holds, newest first. */
export const WAITING_LISTED = 500;

/** Where a run stands among those of its workflow. */
export interface RunPlace {
  readonly at: string;
  readonly runId: string;
}
const DETAIL_KEPT = 2_000;
export const detailCut = (text: string) => cutGraphemes(text, DETAIL_KEPT);
const SIGNAL_IDS_KEPT = Duration.days(7);
const REFERENCE_TITLE_KEPT = 300;
const SUBJECT_TITLE_KEPT = 200;
const subjectTitle = (title: string) => cutGraphemes(title, SUBJECT_TITLE_KEPT);
const idsKeptUntil = Effect.map(DateTime.now, (at) =>
  DateTime.formatIso(DateTime.addDuration(at, SIGNAL_IDS_KEPT)),
);
const senderText = (sender: SignalSender) =>
  jsonText({
    ...(sender.answeredBy === undefined ? {} : { answeredBy: sender.answeredBy }),
    ...(sender.answeredBySession === undefined
      ? {}
      : { answeredBySession: sender.answeredBySession }),
    answeredAt: sender.answeredAt,
    ...(sender.from === undefined ? {} : { from: sender.from }),
  });
const senderOf = (text: string) => jsonValue(text) as unknown as SignalSender;
// A tuple, so no name or key can be read as part of the other.
const mailAddress = (address: SignalAddress) =>
  JSON.stringify(
    "runId" in address
      ? ["run", address.runId, address.wait]
      : ["key", address.workflow, address.channel],
  );
// Smallest string above every key starting with `prefix` in SQLite's UTF-8 byte order, or null when none exists.
export const prefixUpperBound = (prefix: string): string | null => {
  const normalized = prefix.toWellFormed();
  for (let i = normalized.length; i > 0;) {
    const prev = normalized.charCodeAt(i - 1);
    const start = prev >= 0xdc00 && prev <= 0xdfff ? i - 2 : i - 1;
    const codePoint = normalized.codePointAt(start);
    if (codePoint !== undefined && codePoint < 0x10ffff) {
      const next = codePoint === 0xd7ff ? 0xe000 : codePoint + 1;
      return `${normalized.slice(0, start)}${String.fromCodePoint(next)}`;
    }
    i = start;
  }
  return null;
};

export class WorkflowStore extends Context.Service<
  WorkflowStore,
  {
    readonly changes: PubSub.PubSub<string>;
    readonly runStarted: (run: {
      readonly runId: string;
      readonly workflow: string;
      readonly version: number;
      readonly engineTag: string;
      readonly idempotencyKey: string;
      readonly input: Schema.Json;
      readonly parent?: RunParent | undefined;
      /** Where its input comes from. Left out, the run counts as started by nobody known. */
      readonly from?: RunSource | undefined;
    }) => Effect.Effect<void>;
    /** Records where something a run is given comes from. */
    readonly runFed: (runId: string, from: RunSource) => Effect.Effect<void>;
    readonly runStatus: (
      runId: string,
      status: "running" | "waiting",
      detail: string | null,
    ) => Effect.Effect<void>;
    /** Says the run's agent `step` waits for a person's answer, or works again. */
    readonly runAsking: (runId: string, step: string, asking: boolean) => Effect.Effect<void>;
    /**
     * Says the run's agent `step` waits for `machine`, which is off, or works again when undefined.
     * Returns how long, in milliseconds, its machine has been off in all since `startedAt`.
     */
    readonly runAway: (
      runId: string,
      step: string,
      machine: string | undefined,
      startedAt: number | undefined,
    ) => Effect.Effect<number>;
    /**
     * A wait or an agent of the run is over. The run is running again, unless another it started
     * side by side is still out, which it then waits on.
     */
    readonly runResumed: (runId: string) => Effect.Effect<void>;
    /**
     * `held` unsaid keeps what the run had: a run put back to paused is still held. False when
     * the pause is stored and `beside` never can be.
     */
    readonly runPaused: (
      runId: string,
      detail: string,
      held?: boolean,
      beside?: Beside,
    ) => Effect.Effect<boolean>;
    /**
     * A paused run is running again. With `current`, only while that is still the pause: the
     * sweep's deadline was worked out from it. False when the run was not changed.
     */
    readonly runUnpaused: (
      runId: string,
      current?: { readonly pauses: number; readonly updatedAt: string },
      beside?: Beside,
    ) => Effect.Effect<boolean>;
    /**
     * The resume has reached the engine, so the run no longer waits for a person, and the places
     * given back to it are its own again.
     */
    readonly runUnheld: (runId: string) => Effect.Effect<void>;
    readonly runEnded: (
      runId: string,
      status: "completed" | "stopped" | "skipped" | "cancelled",
      detail: string | null,
      result: Schema.Json,
      /** Looked at in the same write that ends it: false, and nothing done, when it is not so. */
      only?: {
        /**
         * Only while it did nothing but queue. `placed` takes one given its place too, for a run
         * that cannot begin.
         */
        readonly queued?: true | "placed";
        /** Only while it is still at this pause, by the run's `updatedAt`. */
        readonly pausedAt?: string | undefined;
      },
      /** The run ends even when this never can be stored. */
      beside?: Beside,
    ) => Effect.Effect<boolean>;
    readonly runTitle: (runId: string, title: string) => Effect.Effect<void>;
    /** The run's tags from now on, in place of any it had. */
    readonly runTags: (runId: string, tags: ReadonlyArray<string>) => Effect.Effect<void>;
    /** What the run is about from now on, in place of anything it said before. */
    readonly runSubject: (runId: string, subject: ReferenceInput) => Effect.Effect<void>;
    /** Marks the step running and returns how many times it has now been started. */
    readonly stepStarted: (
      runId: string,
      name: string,
      kind: WorkflowStep["kind"],
    ) => Effect.Effect<number>;
    readonly stepEnded: (
      runId: string,
      name: string,
      status: "completed" | "failed",
      detail: string | null,
      /** Why it failed, as data, when it said so. */
      failure?: WorkflowStepFailure,
    ) => Effect.Effect<void>;
    readonly waitOpened: (wait: {
      readonly runId: string;
      readonly name: string;
      readonly workflow: string;
      readonly key: string | undefined;
      readonly token: string;
      readonly schemaJson: string;
      /** What a person is asked, when this wait is a question. */
      readonly requestJson: string | null;
      /** What the engine looks at to end this wait by itself. */
      readonly watchJson: string | null;
      readonly deadline: string | null;
    }) => Effect.Effect<void>;
    readonly waitClosed: (runId: string, name: string) => Effect.Effect<void>;
    /**
     * The wait takes signals again, under a fresh wake: what woke it was not for it. False for one
     * that is closed, which has to be opened anew.
     */
    readonly waitReopened: (runId: string, name: string, token: string) => Effect.Effect<boolean>;
    /** Takes the wait for one signal. False when another signal already has it. */
    /**
     * Claims an open wait for one wake and keeps what it is woken with. False when something else
     * already claimed it. A signal's id is recorded with the claim, so a retry never claims twice,
     * and so is where its value comes from.
     */
    readonly waitSignalled: (
      runId: string,
      name: string,
      woke: Schema.Json,
      signalId?: string,
      from?: RunSource,
    ) => Effect.Effect<boolean>;
    /** Waits claimed a while ago whose runs are still not past them: their wake is redone. */
    readonly waitsToWake: Effect.Effect<ReadonlyArray<WaitRow>>;
    /** The run's waits that were claimed and are still open, whose wakes a resume sends. */
    readonly waitsClaimed: (runId: string) => Effect.Effect<ReadonlyArray<WaitRow>>;
    /**
     * Hands one buffered signal to one wait, or to none: the claim and the removal happen
     * together. `gone` when the signal is expired or absent, `claimed` when the wait was already woken.
     * `from` is where `woke` comes from when it is not the kept copy's own value.
     */
    readonly mailDeliver: (
      signalId: string,
      runId: string,
      name: string,
      woke: Schema.Json,
      from?: RunSource,
    ) => Effect.Effect<"delivered" | "gone" | "claimed">;
    /** Runs that were not ended while the run that invoked them was cancelled. */
    readonly orphans: Effect.Effect<ReadonlyArray<RunRow>>;
    /** Runs ended before `before`, with no step still going, whose engine journal is still kept. */
    readonly prunable: (
      before: string,
      limit: number,
    ) => Effect.Effect<ReadonlyArray<{ readonly run_id: string; readonly engine_tag: string }>>;
    readonly enginePruned: (runId: string) => Effect.Effect<void>;
    /**
     * Deletes up to `limit` skipped top-level runs per call past each workflow's latest `kept`, once
     * their engine journal is gone, with their steps. A run that invoked others is kept.
     */
    readonly pruneSkipped: (kept: number, limit: number) => Effect.Effect<number>;
    /**
     * Every run in this state, however many: the sweep must not miss old ones past a page. In the
     * order they came, which is the one they then queue in.
     */
    readonly everyRun: (
      status: "running" | "waiting" | "paused",
    ) => Effect.Effect<ReadonlyArray<RunRow>>;
    /** What each run that has not ended is a run of, with no limit. */
    readonly unfinished: Effect.Effect<
      ReadonlyArray<{ readonly workflow: string; readonly version: number }>
    >;
    /** Whether a signal with this id already woke a wait. */
    readonly signalSeen: (signalId: string) => Effect.Effect<boolean>;
    /** Counts one more arrival at `name` in this run and returns the count. */
    readonly mark: (runId: string, name: string) => Effect.Effect<number>;
    /** The runs this one directly invoked. */
    readonly children: (
      runId: string,
      state: "all" | "unfinished",
      result?: "preview",
    ) => Effect.Effect<ReadonlyArray<RunSummaryRow>>;
    /**
     * The paused runs below another, at any depth, with the run above and the wait of it they hold
     * up: below `runId`, or below any run.
     */
    readonly pausedBelow: (
      runId?: string,
    ) => Effect.Effect<
      ReadonlyArray<RunSummaryRow & { readonly above: string; readonly below: string }>
    >;
    /** Close steps with no agent turn to stop, and steps whose turn is already stopped or ended. */
    readonly stepsCancelled: (
      runId: string,
      except: string,
      stopped: ReadonlyArray<RunningThread>,
      closeAgentSteps: boolean,
    ) => Effect.Effect<void>;
    /** Closes a step in doubt on its owner's word, if its turn is still the `known` one. */
    readonly stopSaid: (
      runId: string,
      step: string,
      known: string | undefined,
    ) => Effect.Effect<StopSaid>;
    /** Whether cleanup can start after giving recorded turns a chance to stop. */
    readonly cancelStopReady: (runId: string) => Effect.Effect<boolean>;
    /** Cancelled runs whose `onEnd` has not completed and may still be tried, with its tries. */
    readonly runsToEnd: (
      step: string,
      tries: number,
    ) => Effect.Effect<
      ReadonlyArray<
        RunRow & {
          readonly end_attempts: number | bigint | null;
          readonly end_ended_at: string | null;
        }
      >
    >;
    /** Cancelled runs whose steps, apart from `except`, still need to be stopped or closed. */
    readonly cancelsCutShort: (except: string) => Effect.Effect<ReadonlyArray<RunRow>>;
    /** Ended runs whose parent still waits to hear of it. */
    readonly untold: Effect.Effect<ReadonlyArray<RunRow>>;
    readonly stepThread: (
      runId: string,
      name: string,
      /** Null with an environment: a start whose answer never came, which `turnId` is the key of. */
      threadId: string | null,
      environment: string | null,
      turnId: string | null,
    ) => Effect.Effect<void>;
    /**
     * Notes a start about to leave for a linked machine. Gives back an earlier one to the same
     * place that has no answer yet, and then notes nothing unless this one goes `instead` of it.
     * One without an answer that this one replaces stays noted beside it.
     */
    readonly stepSending: (
      runId: string,
      name: string,
      sent: AgentSent,
      instead?: boolean,
    ) => Effect.Effect<AgentSent | undefined>;
    /** Forgets a start its machine turned down. */
    readonly stepUnsent: (runId: string, name: string, request: string) => Effect.Effect<void>;
    /** Of a step with an agent that may still be at work, notes those that stopped. */
    readonly turnsStopped: (
      runId: string,
      stopped: ReadonlyArray<RunningThread>,
    ) => Effect.Effect<void>;
    /** The agents a cancelled run has to stop: those at work, and those that may be. */
    readonly runningThreads: (runId: string) => Effect.Effect<ReadonlyArray<RunningThread>>;
    /** Says of steps whose machine did not confirm a stop that they may still be at work. */
    readonly stopsUnconfirmed: (
      runId: string,
      steps: ReadonlyArray<{
        readonly thread: RunningThread;
        readonly machine: string;
        /** It was not asked: which turn to stop is not known. */
        readonly notAsked: boolean;
      }>,
    ) => Effect.Effect<ReadonlyArray<string>>;
    readonly waitAt: (address: SignalAddress) => Effect.Effect<WaitRow | undefined>;
    /** Every open wait on `key`, in one workflow or in all of them. */
    readonly waitsOn: (
      key: string,
      workflow: string | undefined,
    ) => Effect.Effect<ReadonlyArray<WaitRow>>;
    /** Gives open waits back the time of `outage`, in which nobody's answer could be stored. */
    readonly deadlinesMoved: (outage: Outage) => Effect.Effect<void>;
    /** Stores by itself what a change was stored without: false when it is refused again. */
    readonly savedBeside: (beside: Beside) => Effect.Effect<boolean>;
    readonly waitsPastDeadline: Effect.Effect<ReadonlyArray<WaitRow>>;
    readonly requests: Effect.Effect<ReadonlyArray<WaitRow>>;
    /** The open questions of these runs. */
    readonly requestsOf: (runIds: ReadonlyArray<string>) => Effect.Effect<ReadonlyArray<WaitRow>>;
    /** Those of these runs that wait on a person: paused or with a question open. */
    readonly waitingAmong: (
      runIds: ReadonlyArray<string>,
    ) => Effect.Effect<ReadonlyArray<RunSummaryRow>>;
    /** How many runs wait on a person, paused or with a question open, and how many questions. */
    readonly waitingOnPerson: Effect.Effect<{ readonly runs: number; readonly questions: number }>;
    /** Open waits the engine ends by looking at something. */
    readonly watches: Effect.Effect<ReadonlyArray<WaitRow>>;
    /** The thread of each run's latest agent step, for the runs that have had one. */
    readonly latestThreads: (
      runIds: ReadonlyArray<string>,
    ) => Effect.Effect<
      ReadonlyMap<string, { readonly threadId: string; readonly environmentId: string | null }>
    >;
    readonly counts: Effect.Effect<WorkflowCounts>;
    /** Each run's progress, by run, for the runs a list holds. One query for all of them. */
    readonly progress: (
      runIds: ReadonlyArray<string>,
    ) => Effect.Effect<ReadonlyMap<string, WorkflowRunProgress>>;
    /** Keep what a step produced for a person to read. A large value is kept as its start. */
    readonly stepResult: (
      runId: string,
      name: string,
      value: Schema.Json,
      /** What an agent said in closing, when its result is data and not that reply. */
      said?: string,
    ) => Effect.Effect<void>;
    /** Say something about a step that is under way, such as when its sleep ends. */
    readonly stepDetail: (runId: string, name: string, detail: string) => Effect.Effect<void>;
    /**
     * A reason the run goes on with, no longer than one it shows. Not masked, as the run may use
     * it, and cut through no secret, so it is still masked whole wherever it is shown.
     */
    readonly cut: (reason: string) => Effect.Effect<string>;
    readonly mailPut: (mail: {
      readonly signalId: string;
      readonly address: SignalAddress;
      readonly valueJson: string;
      readonly expiresAt: string;
      /** Kept beside the value, never in it: the wait that takes the signal may be a question. */
      readonly sender: SignalSender;
    }) => Effect.Effect<void>;
    /** The oldest signal kept for any of these addresses, but `passed`. It stays until `mailDelete`. */
    readonly mailNext: (
      addresses: ReadonlyArray<SignalAddress>,
      passed?: ReadonlySet<string>,
    ) => Effect.Effect<
      | {
          readonly signalId: string;
          readonly valueJson: string;
          readonly address: SignalAddress;
          /** Undefined for a signal kept before signals kept their sender. */
          readonly sender: SignalSender | undefined;
        }
      | undefined
    >;
    /** Who sent the kept signal and when it came. Undefined when none is kept, or it kept neither. */
    readonly mailSender: (signalId: string) => Effect.Effect<SignalSender | undefined>;
    readonly mailDelete: (signalId: string) => Effect.Effect<void>;
    /** Always writes, so it also tells whether the database takes writes. */
    readonly mailExpire: Effect.Effect<void>;
    readonly run: (runId: string) => Effect.Effect<RunRow | undefined>;
    /** The run a workflow was started as under `key`, of whichever version. */
    readonly runByKey: (workflow: string, key: string) => Effect.Effect<RunRow | undefined>;
    /** Whether a run was started under `key`, including a skipped one the sweep has deleted. */
    readonly runSeen: (workflow: string, key: string) => Effect.Effect<boolean>;
    /** Whether the run started under `key` was a skipped one the sweep has deleted. */
    readonly runPruned: (workflow: string, key: string) => Effect.Effect<boolean>;
    readonly runs: (
      status: WorkflowRunStatus | undefined,
      result?: "preview",
    ) => Effect.Effect<ReadonlyArray<RunSummaryRow>>;
    /** Runs by what they are a run of and what they were started as, newest first. */
    readonly runsWhere: (filter: {
      readonly workflow?: string | undefined;
      readonly status?: WorkflowRunStatus | undefined;
      readonly keyPrefix?: string | undefined;
      /** Runs with an open question of this kind. */
      readonly kind?: string | undefined;
      /** Runs tagged with this. */
      readonly tag?: string | undefined;
      /** Runs about this or that touched it as an issue or pull request: its kind and key, or text that is its web address or key. */
      readonly subject?: { readonly kind: string; readonly key: string } | string | undefined;
      /** Only skipped runs no other run invoked (true), or only the rest (false). */
      readonly skippedTopLevel?: boolean | undefined;
      /** Only runs listed after this run, by id: older, or as old and started before it. */
      readonly before?: string | undefined;
      /** At most this many. Defaults to 500. */
      readonly limit?: number | undefined;
    }) => Effect.Effect<ReadonlyArray<RunSummaryRow>>;
    /** The newest run of each of these workflows, however old: a skipped one if all were. */
    readonly latestRuns: (
      workflows: ReadonlyArray<string>,
    ) => Effect.Effect<ReadonlyArray<RunSummaryRow>>;
    /** The runs of one workflow between two places of its history, newest first, results cut. */
    readonly runsBetween: (range: {
      readonly workflow: string;
      readonly before: RunPlace | null;
      /** The run at this place is in the range. */
      readonly until: RunPlace | null;
      readonly withSkipped: boolean;
      readonly limit: number;
    }) => Effect.Effect<ReadonlyArray<RunSummaryRow>>;
    /** How many skipped runs that no other run invoked are kept of a workflow. */
    readonly skippedOf: (workflow: string) => Effect.Effect<number>;
    readonly triggerNext: (triggerId: string) => Effect.Effect<string | undefined>;
    readonly triggerSet: (triggerId: string, nextAt: string) => Effect.Effect<void>;
    /** Forgets every trigger but these, so one that comes back starts over. */
    readonly triggerIds: Effect.Effect<ReadonlyArray<string>>;
    readonly triggersKeep: (triggerIds: ReadonlyArray<string>) => Effect.Effect<void>;
    /** The hook's token: the one kept for it, or `fresh` from now on. */
    readonly hookToken: (hookId: string, fresh: string) => Effect.Effect<string>;
    readonly steps: (runId: string) => Effect.Effect<ReadonlyArray<StepRow>>;
    /** The actions the engine has a result of, in the order it stored them. */
    readonly actionsDone: (
      engineTag: string,
      runId: string,
    ) => Effect.Effect<ReadonlyArray<string>>;
    /** Whether the run's step of that name waits for a place in a pool. */
    readonly queuesForPlace: (runId: string, name: string) => Effect.Effect<boolean>;
    /**
     * Keep that the run touched something: from a step, or with no step from what started it. A
     * later touch of the same thing keeps what it knows that is new and adds its step.
     */
    readonly referenceNoted: (
      runId: string,
      step: string | null,
      reference: ReferenceInput,
    ) => Effect.Effect<void>;
    /** What the run touched, in the order it first did. */
    readonly references: (runId: string) => Effect.Effect<ReadonlyArray<WorkflowRunReference>>;
    /**
     * Queues the step `name` for a place in `pool`, once, and gives out the places that are free.
     * Says whether this one holds its place now, and which others were given.
     */
    readonly placeAsked: (place: {
      readonly runId: string;
      readonly name: string;
      readonly pool: string;
      readonly size: number;
    }) => Effect.Effect<{ readonly held: boolean; readonly given: ReadonlyArray<PlaceRow> }>;
    /** The step is done with its place. */
    readonly placeLeft: (runId: string, name: string) => Effect.Effect<void>;
    /**
     * A resumed run asks again for the places its pause gave up, ahead of the queue. True when it
     * has to wait for one: it is then marked waiting, and whoever gives it the last goes on with it.
     */
    readonly placesBack: (runId: string) => Effect.Effect<boolean>;
    /** Whether the run waits for places it gave up when it paused. */
    readonly placesReturning: (runId: string) => Effect.Effect<boolean>;
    /** Whether the run waits for places it gave up, or for the resume they were given back for. */
    readonly placesPending: (runId: string) => Effect.Effect<boolean>;
    /** Gives out the places that are free, in every pool, and returns the places given. */
    readonly placesGiven: Effect.Effect<ReadonlyArray<PlaceRow>>;
    /**
     * Places given to a queued step whose wait is still not woken, and places given back to a
     * resumed run whose engine was not resumed yet: a crash lost the wake or the resume.
     */
    readonly placesUnwoken: Effect.Effect<ReadonlyArray<PlaceRow>>;
  }
>()("yunoo/workflows/WorkflowStore") {}

/** A place in a pool as it was given: `state` is what it was before, `queued` or `returning`. */
export interface PlaceRow {
  readonly seq: number | bigint;
  readonly pool: string;
  readonly run_id: string;
  readonly name: string;
  readonly state: "queued" | "returning";
}

export const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const changes = yield* PubSub.unbounded<string>();
  const secrets = yield* KnownSecrets.mask;
  const refreshLogMask = yield* LogMask.refresh;
  // A write here is bookkeeping for a run the engine already journaled: failing it would park a
  // healthy run, so a database that cannot take it is a defect of the process instead.
  const write = <A, E>(runId: string, effect: Effect.Effect<A, E>) =>
    stored(effect).pipe(
      Effect.orDie,
      Effect.andThen(PubSub.publish(changes, runId)),
      Effect.asVoid,
    );
  /** The server's own and the run's own words say nothing of who may read it. */
  const fed = (runId: string, from: RunSource) =>
    from === "own" || from === `run:${runId}`
      ? Effect.void
      : Effect.asVoid(sql`
          INSERT INTO workflow_run_feeds (run_id, source) VALUES (${runId}, ${from})
          ON CONFLICT DO NOTHING
        `);
  const isUnanswered = sql`(
    sent_json IS NOT NULL AND (
      json_extract(sent_json, '$.answered') IS NOT 1
      OR COALESCE(json_array_length(sent_json, '$.earlier'), 0) > 0
    )
  )`;
  /** Cancelling its run ends the step, or its doubt; any other keeps how it ended. */
  const isOpenStep = sql`(
    status = 'running'
    OR COALESCE(json_extract(failure_json, '$.code'), '') IN (${MAYBE_STARTED}, ${MAY_STILL_WORK})
  )`;
  /** A step to stop once its run is cancelled: a start without an answer may work, however it ended. */
  const unstopped = sql`(${isOpenStep} OR ${isUnanswered})`;
  /** It had its result, and only an earlier start of it kept it open. */
  const isDone = sql`(result_json IS NOT NULL AND status != 'running')`;
  /** What becomes of an unstopped step once its agents have stopped. */
  const closedStep = (at: string) => sql`
    status = CASE WHEN ${isDone} THEN 'completed' WHEN ${isOpenStep} THEN 'failed' ELSE status END,
    detail = CASE WHEN ${isDone} THEN NULL WHEN ${isOpenStep} THEN 'cancelled' ELSE detail END,
    failure_json = CASE WHEN ${isOpenStep} THEN NULL ELSE failure_json END,
    ended_at = CASE WHEN ${isOpenStep} AND NOT ${isDone} THEN ${at} ELSE ended_at END,
    sent_json = NULL
  `;
  /** A step that changes once its run has ended moves the run: a screen reads it again on that. */
  const endedRunMoved = (runId: string, at: string) =>
    sql`UPDATE workflow_runs SET updated_at = ${at} WHERE run_id = ${runId} AND ended_at IS NOT NULL`;
  /** What says which turn a step is on. */
  const turnRow = sql`json_array(thread_id, environment_id, turn_id, sent_json)`;
  const waitColumns = sql`run_id, name, token, schema_json, request_json, watch_json, deadline, opened_at, woke_json`;
  // A run is also about each issue and pull request it touched, such as one it opened.
  const touchedKinds = [WorkflowReferenceKind.issue, WorkflowReferenceKind.pullRequest];
  const subjectMatch = (subject: { readonly kind: string; readonly key: string } | string) =>
    typeof subject === "string"
      ? sql`(subject_url = ${subject} OR subject_key = ${subject} OR run_id IN (
          SELECT run_id FROM workflow_run_references
          WHERE ${sql.in("kind", touchedKinds)} AND (url = ${subject} OR key = ${subject})
        ))`
      : sql`((subject_kind = ${subject.kind} AND subject_key = ${subject.key}) OR run_id IN (
          SELECT run_id FROM workflow_run_references
          WHERE ${sql.in("kind", touchedKinds)} AND kind = ${subject.kind} AND key = ${subject.key}
        ))`;
  const runColumns = sql`run_id, workflow, idempotency_key, version, engine_tag, title, status, detail, parent_run_id, parent_wait, pauses, held, tags_json, subject_json, started_at, updated_at, ended_at`;
  const summaryColumns = sql`${runColumns}, result_json`;
  const previewColumns = sql`${runColumns}, COALESCE(
    (SELECT preview_json FROM workflow_run_result_previews WHERE run_id = workflow_runs.run_id),
    result_json
  ) AS result_json`;
  // Fill in previews for older results as they are listed, so upgrading never scans the history.
  const cacheResultPreviews = Effect.fn("WorkflowStore.cacheResultPreviews")(function* (
    rows: ReadonlyArray<RunSummaryRow>,
  ) {
    const missing: Array<[runId: string, preview: string]> = [];
    const mask = yield* secrets;
    const listed = rows.map((row) => {
      const preview = resultPreviewJson(row.result_json, mask);
      if (preview === null) return row;
      missing.push([row.run_id, preview]);
      return { ...row, result_json: preview };
    });
    if (missing.length > 0) {
      yield* sql`
        INSERT INTO workflow_run_result_previews (run_id, preview_json)
        SELECT run.run_id, entry.value ->> 1
        FROM json_each(${jsonText(missing)}) AS entry
        JOIN workflow_runs AS run ON run.run_id = entry.value ->> 0
        WHERE run.ended_at IS NOT NULL
        ON CONFLICT (run_id) DO NOTHING
      `.pipe(Effect.orDie);
    }
    return listed;
  });
  const openQuestionRuns = sql`
    SELECT run_id FROM workflow_waits WHERE request_json IS NOT NULL AND signalled_at IS NULL
  `;

  /**
   * A run's subject is also among what it touched: when a touch learns that thing's title or web
   * address, the subject the lists show learns it too. A title it has is replaced only by another.
   */
  const subjectLearned = Effect.fn("WorkflowStore.subjectLearned")(function* (
    runId: string,
    reference: { readonly kind: string; readonly key: string },
    title: string,
    url: string | null,
  ) {
    const rows = yield* sql<{ readonly subject_json: string }>`
      SELECT subject_json FROM workflow_runs
      WHERE run_id = ${runId} AND subject_kind = ${reference.kind}
        AND subject_key = ${reference.key}
    `;
    const row = rows[0];
    if (row === undefined) return;
    const held = subjectOf(row.subject_json);
    const next = {
      ...held,
      title: title === "" ? held.title : subjectTitle(title),
      url: held.url ?? url,
    };
    if (next.title === held.title && next.url === held.url) return;
    yield* sql`
      UPDATE workflow_runs SET subject_url = ${next.url}, subject_json = ${jsonText(next)}
      WHERE run_id = ${runId}
    `;
  });

  const hub = yield* Effect.serviceOption(MilestoneHub.MilestoneHub);
  /** Stores `beside` in the transaction of a change that is kept even when `beside` never can be. */
  const saved = Effect.fnUntraced(function* (beside: Beside | undefined) {
    const said = yield* Effect.exit(
      beside === undefined ? Effect.succeed(Effect.void) : sql.withTransaction(beside),
    );
    // An outage undoes the change too, and both are stored once it is over.
    if (Exit.isFailure(said) && isOutageCause(said.cause)) {
      return yield* Effect.failCause(said.cause);
    }
    return said;
  });
  const told = (said: Exit.Exit<Effect.Effect<void>, SqlError.SqlError>) =>
    Exit.isSuccess(said)
      ? Effect.as(said.value, true)
      : Effect.as(
          Effect.logWarning("A run changed without what goes with it being stored", said.cause),
          false,
        );
  /** Tells the milestone hub of a transition this store just wrote, under an id stable for it. */
  const tell = Effect.fn("WorkflowStore.tell")(function* (
    runId: string,
    key: string,
    at: string,
    news: WorkflowMilestoneNews,
  ) {
    if (Option.isNone(hub)) return;
    const [run] = yield* sql<Pick<RunRow, "workflow" | "title" | "parent_run_id">>`
      SELECT workflow, title, parent_run_id FROM workflow_runs WHERE run_id = ${runId}
    `.pipe(Effect.orDie);
    if (run === undefined) return;
    const mask = yield* secrets;
    yield* hub.value.publish({
      id: MilestoneId.make(`${news.type}:${key}`),
      occurredAt: at,
      projectId: null,
      threadId: null,
      parentThreadId: null,
      actor: { type: "system" },
      isSubagentChild: run.parent_run_id !== null,
      workflowRunId: runId,
      workflow: run.workflow,
      runTitle: mask.text(run.title),
      parentWorkflowRunId: run.parent_run_id,
      ...news,
      ...("question" in news ? { question: mask.text(news.question) } : {}),
      ...("reason" in news ? { reason: mask.text(news.reason) } : {}),
      ...("detail" in news && news.detail !== null ? { detail: mask.text(news.detail) } : {}),
    } as WorkflowMilestone);
  });
  const questionTitle = (wait: Pick<WaitRow, "name" | "request_json">) => {
    const request = wait.request_json === null ? null : jsonValue(wait.request_json);
    const title =
      request !== null && typeof request === "object" && !Array.isArray(request)
        ? (request as { readonly title?: unknown }).title
        : undefined;
    return typeof title === "string" && title.trim() !== "" ? title : wait.name;
  };
  /** A question claimed by an answer or its timeout is resolved, whichever claimed it. */
  const questionClaimed = Effect.fn("WorkflowStore.questionClaimed")(function* (
    runId: string,
    name: string,
    woke: Schema.Json,
    at: string,
  ) {
    if (Option.isNone(hub)) return;
    const [wait] = yield* sql<Pick<WaitRow, "request_json" | "opened_at">>`
      SELECT request_json, opened_at FROM workflow_waits WHERE run_id = ${runId} AND name = ${name}
    `.pipe(Effect.orDie);
    if (wait === undefined || wait.request_json === null) return;
    const claim =
      woke !== null && typeof woke === "object"
        ? (woke as { readonly expired?: unknown; readonly withdrawn?: unknown })
        : {};
    yield* tell(runId, `${runId}:${name}:${wait.opened_at}`, at, {
      type: "workflow.input_resolved",
      step: name,
      resolution:
        claim.withdrawn !== undefined
          ? "withdrawn"
          : claim.expired === true
            ? "expired"
            : "answered",
    });
  });

  // A request goes in while the pool holds fewer than its limit and than the smallest limit of
  // those inside; queued ones in the order they asked, the first to wait holding back the rest.
  // A resumed run goes ahead of them and takes back all its places, in every pool, or none: a run
  // that is not going holds nothing. A paused run is passed over. Run inside a transaction.
  const give = Effect.gen(function* () {
    const places = yield* sql<
      Omit<PlaceRow, "state"> & {
        readonly state: PlaceRow["state"] | "held" | "back";
        readonly size: number | bigint;
        readonly paused: number | bigint;
      }
    >`
      SELECT p.seq, p.pool, p.size, p.run_id, p.name, p.state, r.status = 'paused' AS paused
      FROM workflow_pool_places p JOIN workflow_runs r ON r.run_id = p.run_id
      WHERE p.state != 'away' ORDER BY p.seq
    `;
    /** Per pool, how many places are held and the smallest limit among them. */
    const inside = new Map<string, { n: number; limit: number }>();
    const room = (pool: string, n: number, limit: number) => {
      const now = inside.get(pool);
      return (now?.n ?? 0) + n <= Math.min(now?.limit ?? Infinity, limit);
    };
    const enter = (pool: string, n: number, limit: number) => {
      const now = inside.get(pool);
      inside.set(pool, { n: (now?.n ?? 0) + n, limit: Math.min(now?.limit ?? Infinity, limit) });
    };
    /** The places each resumed run waits to take back, runs in the order they first asked. */
    const returning = new Map<string, Array<(typeof places)[number]>>();
    for (const place of places) {
      if (place.state === "held" || place.state === "back") {
        enter(place.pool, 1, Number(place.size));
      }
      if (place.state !== "returning" || Number(place.paused) === 1) continue;
      returning.set(place.run_id, [...(returning.get(place.run_id) ?? []), place]);
    }
    const given: Array<PlaceRow> = [];
    const take = (place: (typeof places)[number], state: PlaceRow["state"]) =>
      given.push({
        seq: place.seq,
        pool: place.pool,
        run_id: place.run_id,
        name: place.name,
        state,
      });
    /** Pools without room for a resumed run or a queued request, which let nobody behind in. */
    const closed = new Set<string>();
    for (const [runId, back] of returning) {
      const wants = new Map<string, { n: number; limit: number }>();
      for (const place of back) {
        const want = wants.get(place.pool);
        wants.set(place.pool, {
          n: (want?.n ?? 0) + 1,
          limit: Math.min(want?.limit ?? Infinity, Number(place.size)),
        });
      }
      const short = [...wants].filter(([pool, want]) => !room(pool, want.n, want.limit));
      if (short.length === 0 && [...wants.keys()].every((pool) => !closed.has(pool))) {
        for (const [pool, want] of wants) enter(pool, want.n, want.limit);
        for (const place of back) take(place, "returning");
        returning.delete(runId);
        continue;
      }
      for (const [pool] of short) closed.add(pool);
    }
    for (const place of places) {
      if (place.state !== "queued" || Number(place.paused) === 1) continue;
      // Its run waits to come back, and would hold this place without going on.
      if (returning.has(place.run_id) || closed.has(place.pool)) continue;
      if (!room(place.pool, 1, Number(place.size))) {
        closed.add(place.pool);
        continue;
      }
      enter(place.pool, 1, Number(place.size));
      take(place, "queued");
    }
    // `back` is held, until the resume it was given back for reaches the engine.
    for (const place of given) {
      yield* sql`
        UPDATE workflow_pool_places
        SET state = ${place.state === "returning" ? "back" : "held"} WHERE seq = ${place.seq}
      `;
    }
    return given;
  });

  return WorkflowStore.of({
    placeAsked: Effect.fn("WorkflowStore.placeAsked")(function* (place) {
      const asked = yield* sql
        .withTransaction(
          Effect.gen(function* () {
            yield* sql`
              INSERT INTO workflow_pool_places (pool, size, run_id, name, state)
              SELECT ${place.pool}, ${place.size}, ${place.runId}, ${place.name}, 'queued'
              FROM workflow_runs WHERE run_id = ${place.runId} AND ended_at IS NULL
              ON CONFLICT (run_id, name) DO NOTHING
            `;
            const given = yield* give;
            // Read back, so asking again after a crash knows a place it was already given.
            const [own] = yield* sql<{ readonly state: string }>`
              SELECT state FROM workflow_pool_places
              WHERE run_id = ${place.runId} AND name = ${place.name}
            `;
            return {
              held: own?.state === "held" || own?.state === "back",
              given: given.filter(
                (other) => other.run_id !== place.runId || other.name !== place.name,
              ),
            };
          }),
        )
        .pipe(stored, Effect.orDie);
      yield* PubSub.publish(changes, place.runId);
      return asked;
    }),
    placeLeft: Effect.fn("WorkflowStore.placeLeft")(function* (runId, name) {
      yield* write(
        runId,
        sql`DELETE FROM workflow_pool_places WHERE run_id = ${runId} AND name = ${name}`,
      );
    }),
    placesBack: Effect.fn("WorkflowStore.placesBack")(function* (runId) {
      const at = yield* now;
      const back = yield* sql
        .withTransaction(
          Effect.gen(function* () {
            const rows = yield* sql<{ readonly pool: string }>`
              UPDATE workflow_pool_places SET state = 'returning'
              WHERE run_id = ${runId} AND state = 'away'
              RETURNING pool
            `;
            const first = rows[0];
            if (first === undefined) return false;
            yield* sql`
              UPDATE workflow_runs
              SET status = 'waiting', detail = ${`queue ${first.pool}`}, updated_at = ${at}
              WHERE run_id = ${runId} AND ended_at IS NULL AND status != 'paused'
            `;
            return true;
          }),
        )
        .pipe(stored, Effect.orDie);
      yield* PubSub.publish(changes, runId);
      return back;
    }),
    placesReturning: Effect.fn("WorkflowStore.placesReturning")(function* (runId) {
      const rows = yield* sql`
        SELECT 1 FROM workflow_pool_places WHERE run_id = ${runId} AND state = 'returning' LIMIT 1
      `.pipe(Effect.orDie);
      return rows.length > 0;
    }),
    placesPending: Effect.fn("WorkflowStore.placesPending")(function* (runId) {
      const rows = yield* sql`
        SELECT 1 FROM workflow_pool_places
        WHERE run_id = ${runId} AND state IN ('returning', 'back') LIMIT 1
      `.pipe(Effect.orDie);
      return rows.length > 0;
    }),
    placesGiven: Effect.gen(function* () {
      const given = yield* sql.withTransaction(give).pipe(stored, Effect.orDie);
      for (const place of given) yield* PubSub.publish(changes, place.run_id);
      return given;
    }),
    placesUnwoken: sql<PlaceRow>`
      SELECT p.seq, p.pool, p.run_id, p.name, 'queued' AS state
      FROM workflow_pool_places p
      JOIN workflow_waits w ON w.run_id = p.run_id AND w.name = p.name
      WHERE p.state = 'held' AND w.signalled_at IS NULL
      UNION ALL
      SELECT seq, pool, run_id, name, 'returning' AS state
      FROM workflow_pool_places WHERE state = 'back'
    `.pipe(Effect.orDie),
    changes,
    runStarted: Effect.fn("WorkflowStore.runStarted")(function* (run) {
      const at = yield* now;
      // A start under a key that already has its run changes nothing, and tells nobody.
      const inserted = yield* sql`
          INSERT INTO workflow_runs (
            run_id, workflow, version, engine_tag, idempotency_key, title, status, input_json,
            parent_run_id, parent_wait, started_by, started_at, updated_at
          ) VALUES (
            ${run.runId}, ${run.workflow}, ${run.version}, ${run.engineTag},
            ${run.idempotencyKey}, ${`${run.workflow} ${run.idempotencyKey}`}, 'running',
            ${jsonText(run.input)}, ${run.parent?.runId ?? null}, ${run.parent?.wait ?? null},
            ${run.from ?? null}, ${at}, ${at}
          )
          ON CONFLICT DO NOTHING
          RETURNING run_id
        `.pipe(stored, Effect.orDie);
      if (inserted.length === 0) return;
      yield* PubSub.publish(changes, run.runId);
      yield* tell(run.runId, run.runId, at, { type: "workflow.run_started" });
    }),
    runFed: Effect.fn("WorkflowStore.runFed")(function* (runId, from) {
      yield* fed(runId, from).pipe(stored, Effect.orDie);
    }),
    runStatus: Effect.fn("WorkflowStore.runStatus")(function* (runId, status, detail) {
      const at = yield* now;
      yield* write(
        runId,
        sql`
          UPDATE workflow_runs
          SET status = ${status}, detail = ${detail}, updated_at = ${at}
          WHERE run_id = ${runId} AND ended_at IS NULL AND status != 'paused'
        `,
      );
    }),
    runAsking: Effect.fn("WorkflowStore.runAsking")(function* (runId, step, asking) {
      const at = yield* now;
      // Only while the run still says it waits on that agent.
      yield* write(
        runId,
        sql`
          UPDATE workflow_runs
          SET detail = ${`${asking ? "asks" : "agent"} ${step}`}, updated_at = ${at}
          WHERE run_id = ${runId} AND ended_at IS NULL AND status = 'waiting'
            AND detail IN (${`agent ${step}`}, ${`asks ${step}`})
        `,
      );
    }),
    runAway: Effect.fn("WorkflowStore.runAway")(function* (runId, step, machine, startedAt) {
      const at = yield* now;
      const nowMs = yield* Clock.currentTimeMillis;
      const sinceMark = awayMark(step);
      // Each try of the step counts its own time.
      const totalMark = `away-ms:${step}:${startedAt ?? ""}`;
      const marks = yield* sql<{ name: string; count: number | bigint }>`
        SELECT name, count FROM workflow_marks
        WHERE run_id = ${runId} AND name IN (${sinceMark}, ${totalMark})
      `.pipe(Effect.orDie);
      const countOf = (name: string) =>
        Number(marks.find((mark) => mark.name === name)?.count ?? 0);
      const since = countOf(sinceMark) || (machine === undefined ? 0 : nowMs);
      const before = countOf(totalMark);
      if (since === 0) return before;
      const total =
        before + (startedAt === undefined ? 0 : Math.max(0, nowMs - Math.max(since, startedAt)));
      const keep = (name: string, count: number) => sql`
        INSERT INTO workflow_marks (run_id, name, count) VALUES (${runId}, ${name}, ${count})
        ON CONFLICT (run_id, name) DO UPDATE SET count = excluded.count
      `;
      const working = `agent ${step}`;
      const off = `away ${step}\n`;
      yield* write(
        runId,
        sql.withTransaction(
          machine === undefined
            ? Effect.all([
                keep(sinceMark, 0),
                keep(totalMark, total),
                sql`
                  UPDATE workflow_runs SET detail = ${working}, updated_at = ${at}
                  WHERE run_id = ${runId} AND ended_at IS NULL AND status = 'waiting'
                    AND substr(detail, 1, ${off.length}) = ${off}
                `,
              ]).pipe(Effect.asVoid)
            : Effect.all([
                keep(sinceMark, since),
                sql`
                  UPDATE workflow_runs
                  SET detail = ${`${off}${machine.replaceAll(/\s+/g, " ")}`}, updated_at = ${at}
                  WHERE run_id = ${runId} AND ended_at IS NULL AND status = 'waiting'
                    AND detail IN (${working}, ${`asks ${step}`})
                `,
              ]).pipe(Effect.asVoid),
        ),
      );
      return total;
    }),
    runResumed: Effect.fn("WorkflowStore.runResumed")(function* (runId) {
      const at = yield* now;
      // One statement, so two of them ending at once cannot leave the run on one that has ended.
      yield* write(
        runId,
        sql`
          WITH out AS (
            SELECT CASE
                WHEN kind IN ('agent', 'sleep') THEN kind || ' ' || name
                WHEN kind = 'queue' THEN 'queue ' || COALESCE(detail, name)
                ELSE name
              END AS detail
            FROM workflow_steps
            WHERE run_id = ${runId} AND status = 'running'
              AND kind IN ('wait', 'ask', 'agent', 'sleep', 'queue')
            ORDER BY started_at, rowid LIMIT 1
          )
          UPDATE workflow_runs
          SET status = CASE WHEN EXISTS (SELECT 1 FROM out) THEN 'waiting' ELSE 'running' END,
              detail = (SELECT detail FROM out), updated_at = ${at}
          WHERE run_id = ${runId} AND ended_at IS NULL AND status != 'paused'
        `,
      );
    }),
    runPaused: Effect.fn("WorkflowStore.runPaused")(function* (runId, detail, held, beside) {
      const at = yield* now;
      const reason = detailCut((yield* secrets).text(detail));
      const paused = yield* sql
        .withTransaction(
          Effect.gen(function* () {
            const rows = yield* sql`
              UPDATE workflow_runs
              SET status = 'paused', detail = ${reason}, pauses = pauses + 1,
                held = ${held === undefined ? sql`held` : held ? 1 : 0}, updated_at = ${at}
              WHERE run_id = ${runId} AND ended_at IS NULL AND status != 'paused'
              RETURNING run_id
            `;
            // Nothing of a paused run goes on, so the places it holds go to the next in line.
            if (rows.length > 0) {
              yield* sql`
                UPDATE workflow_pool_places SET state = 'away'
                WHERE run_id = ${runId} AND state IN ('held', 'back')
              `;
            }
            return { rows, said: yield* saved(rows.length === 0 ? undefined : beside) };
          }),
        )
        .pipe(stored, Effect.orDie);
      yield* PubSub.publish(changes, runId);
      if (paused.rows.length > 0) {
        yield* tell(runId, `${runId}:${at}`, at, { type: "workflow.run_paused", reason });
      }
      return yield* told(paused.said);
    }),
    runUnpaused: Effect.fn("WorkflowStore.runUnpaused")(function* (runId, current, beside) {
      const at = yield* now;
      const said = yield* sql
        .withTransaction(
          Effect.gen(function* () {
            const rows = yield* sql`
              UPDATE workflow_runs SET status = 'running', detail = NULL, updated_at = ${at}
              WHERE run_id = ${runId} AND ended_at IS NULL AND status = 'paused'
                AND (${current === undefined ? 1 : 0} = 1
                  OR (pauses = ${current?.pauses ?? 0} AND updated_at = ${current?.updatedAt ?? ""}))
              RETURNING run_id
            `;
            return rows.length === 0
              ? undefined
              : beside === undefined
                ? Effect.void
                : yield* beside;
          }),
        )
        .pipe(stored, Effect.orDie);
      yield* PubSub.publish(changes, runId);
      if (said === undefined) return false;
      yield* said;
      yield* tell(runId, `${runId}:${at}`, at, { type: "workflow.run_resumed" });
      return true;
    }),
    runUnheld: Effect.fn("WorkflowStore.runUnheld")(function* (runId) {
      // A pause since then set its own `held`, and gave its places up.
      yield* write(
        runId,
        sql.withTransaction(
          Effect.gen(function* () {
            yield* sql`UPDATE workflow_runs SET held = 0 WHERE run_id = ${runId} AND status != 'paused'`;
            yield* sql`
              UPDATE workflow_pool_places SET state = 'held' WHERE run_id = ${runId} AND state = 'back'
            `;
          }),
        ),
      );
    }),
    runEnded: Effect.fn("WorkflowStore.runEnded")(function* (
      runId,
      status,
      reason,
      result,
      only = {},
      beside,
    ) {
      const at = yield* now;
      const mask = yield* secrets;
      const detail = reason === null ? null : mask.text(reason);
      const resultJson = jsonText(result);
      // False when another outcome was recorded first: the run ended some other way.
      const ended = yield* sql
        .withTransaction(
          Effect.gen(function* () {
            const rows = yield* sql`
              UPDATE workflow_runs
              SET status = ${status}, detail = ${detail}, result_json = ${resultJson},
                  pauses = 0, updated_at = ${at}, ended_at = ${at},
                  -- Only a cancelled run's cleanup reads it again; a skipped one has nothing to undo.
                  input_json = CASE
                    WHEN ${status} = 'skipped' AND parent_run_id IS NULL THEN NULL
                    ELSE input_json
                  END
              WHERE run_id = ${runId} AND ended_at IS NULL ${
                only.pausedAt === undefined
                  ? sql``
                  : sql`AND status = 'paused' AND updated_at = ${only.pausedAt}`
              } ${
                only.queued !== undefined
                  ? sql`
                      AND (${only.queued === "placed" ? 1 : 0} = 1 OR NOT EXISTS (
                        SELECT 1 FROM workflow_pool_places
                        WHERE run_id = ${runId} AND state != 'queued'
                      ))
                      AND NOT EXISTS (
                        SELECT 1 FROM workflow_steps WHERE run_id = ${runId} AND kind != 'queue'
                      )
                    `
                  : sql``
              }
              RETURNING run_id
            `;
            if (rows.length === 0 && (only.queued !== undefined || only.pausedAt !== undefined))
              return { ended: false, closed: [], said: Exit.succeed(Effect.void) };
            const closed = yield* sql<Pick<WaitRow, "name" | "request_json" | "opened_at">>`
              DELETE FROM workflow_waits WHERE run_id = ${runId}
              RETURNING name, request_json, opened_at
            `;
            if (rows.length > 0) {
              const preview = resultPreviewJson(resultJson, mask);
              if (preview !== null) {
                yield* sql`
                  INSERT INTO workflow_run_result_previews (run_id, preview_json)
                  VALUES (${runId}, ${preview})
                `;
              }
              yield* sql`DELETE FROM workflow_pool_places WHERE run_id = ${runId}`;
            }
            const said = yield* saved(rows.length === 0 ? undefined : beside);
            return { ended: rows.length > 0, closed, said };
          }),
        )
        .pipe(stored, Effect.orDie);
      yield* PubSub.publish(changes, runId);
      if (!ended.ended) return false;
      yield* told(ended.said);
      for (const wait of ended.closed) {
        if (wait.request_json === null) continue;
        yield* tell(runId, `${runId}:${wait.name}:${wait.opened_at}`, at, {
          type: "workflow.input_resolved",
          step: wait.name,
          resolution: "cancelled",
        });
      }
      yield* tell(runId, runId, at, { type: "workflow.run_ended", outcome: status, detail });
      return true;
    }),
    runTitle: Effect.fn("WorkflowStore.runTitle")(function* (runId, title) {
      const kept = cutGraphemes((yield* secrets).text(title), 200);
      yield* write(runId, sql`UPDATE workflow_runs SET title = ${kept} WHERE run_id = ${runId}`);
    }),
    runTags: Effect.fn("WorkflowStore.runTags")(function* (runId, tags) {
      yield* write(
        runId,
        sql`UPDATE workflow_runs SET tags_json = ${jsonText([...tags])} WHERE run_id = ${runId}`,
      );
    }),
    runSubject: Effect.fn("WorkflowStore.runSubject")(function* (runId, subject) {
      // What a step already learned of it stands in for what the workflow did not say.
      const known = (yield* sql<{ readonly title: string; readonly url: string | null }>`
        SELECT title, url FROM workflow_run_references
        WHERE run_id = ${runId} AND kind = ${subject.kind} AND key = ${subject.key}
      `.pipe(Effect.orDie))[0];
      const kept = {
        kind: subject.kind,
        key: subject.key,
        address: subject.address,
        title: subjectTitle(
          subject.title === "" ? (known?.title ?? "") : (yield* secrets).text(subject.title),
        ),
        url: subject.url ?? known?.url ?? null,
      } satisfies WorkflowRunSubject;
      yield* write(
        runId,
        sql`
          UPDATE workflow_runs
          SET subject_kind = ${kept.kind}, subject_key = ${kept.key}, subject_url = ${kept.url},
            subject_json = ${jsonText(kept)}
          WHERE run_id = ${runId}
        `,
      );
    }),
    // Progress is cached by watchers. Once a step write commits, its notification must go out.
    stepStarted: Effect.fn("WorkflowStore.stepStarted")(function* (runId, name, kind) {
      const at = yield* now;
      const rows = yield* sql<{ attempts: number | bigint }>`
        INSERT INTO workflow_steps (run_id, name, kind, status, attempts, started_at)
        VALUES (${runId}, ${name}, ${kind}, 'running', 1, ${at})
        ON CONFLICT (run_id, name) DO UPDATE
        SET status = 'running', attempts = attempts + 1, detail = NULL, failure_json = NULL,
            ended_at = NULL,
            started_at = excluded.started_at
        RETURNING attempts
      `.pipe(
        stored,
        Effect.orDie,
        Effect.tap(() => PubSub.publish(changes, runId)),
        Effect.uninterruptible,
      );
      return Number(rows[0]?.attempts ?? 1);
    }),
    stepEnded: Effect.fn("WorkflowStore.stepEnded")(
      function* (runId, name, status, detail, failure) {
        const at = yield* now;
        const mask = yield* secrets;
        const why =
          failure === undefined ? null : keptFailure(KnownSecrets.maskedFailure(mask, failure));
        yield* write(
          runId,
          sql.withTransaction(
            Effect.andThen(
              sql`
              UPDATE workflow_steps
              SET status = ${status}, detail = ${detail === null ? null : detailCut(mask.text(detail))},
                failure_json = ${why}, ended_at = ${at}
              WHERE run_id = ${runId} AND name = ${name}
                -- A start given up after the cancel: its step says already that it may be at work.
                AND NOT (${status} = 'failed' AND ${isUnanswered}
                  AND COALESCE(json_extract(failure_json, '$.code'), '') = ${MAY_STILL_WORK})
            `,
              // A step that finished is progress: the next pause is the first in a row again.
              status === "completed"
                ? // Not while paused: a step beside the one that failed is no progress past it.
                  sql`
                  UPDATE workflow_runs SET pauses = 0
                  WHERE run_id = ${runId} AND ended_at IS NULL AND status != 'paused'
                `
                : Effect.void,
            ),
          ),
        ).pipe(Effect.uninterruptible);
      },
    ),
    waitOpened: Effect.fn("WorkflowStore.waitOpened")(function* (wait) {
      const at = yield* now;
      const opened = yield* sql`
        INSERT INTO workflow_waits (
          run_id, name, workflow, token, key, schema_json, request_json, watch_json, deadline,
          opened_at
        ) SELECT
          ${wait.runId}, ${wait.name}, ${wait.workflow}, ${wait.token}, ${wait.key ?? null},
          ${wait.schemaJson}, ${wait.requestJson}, ${wait.watchJson}, ${wait.deadline}, ${at}
        FROM workflow_runs WHERE run_id = ${wait.runId} AND ended_at IS NULL
        ON CONFLICT (run_id, name) DO NOTHING
        RETURNING name
      `.pipe(stored, Effect.orDie);
      if (opened.length === 0) return;
      yield* PubSub.publish(changes, wait.runId);
      if (wait.requestJson === null) return;
      yield* tell(wait.runId, `${wait.runId}:${wait.name}:${at}`, at, {
        type: "workflow.needs_input",
        step: wait.name,
        question: questionTitle({ name: wait.name, request_json: wait.requestJson }),
      });
    }),
    waitClosed: Effect.fn("WorkflowStore.waitClosed")(function* (runId, name) {
      yield* write(
        runId,
        sql`DELETE FROM workflow_waits WHERE run_id = ${runId} AND name = ${name}`,
      );
    }),
    waitReopened: Effect.fn("WorkflowStore.waitReopened")(function* (runId, name, token) {
      const open = yield* sql`
        UPDATE workflow_waits SET token = ${token}, signalled_at = NULL, woke_json = NULL
        WHERE run_id = ${runId} AND name = ${name}
        RETURNING name
      `.pipe(stored, Effect.orDie);
      yield* PubSub.publish(changes, runId);
      return open.length > 0;
    }),
    waitSignalled: Effect.fn("WorkflowStore.waitSignalled")(
      function* (runId, name, woke, signalId, from) {
        const at = yield* now;
        const taken = yield* sql`
          UPDATE workflow_waits SET signalled_at = ${at}, woke_json = ${jsonText(woke)}
          WHERE run_id = ${runId} AND name = ${name} AND signalled_at IS NULL
          RETURNING name
        `;
        if (taken.length > 0 && signalId !== undefined) {
          const receipt = yield* sql`
            INSERT INTO workflow_signals (signal_id, kept_until)
            VALUES (${signalId}, MAX(${yield* idsKeptUntil}, COALESCE(
              (SELECT expires_at FROM workflow_mail WHERE signal_id = ${signalId}), ''
            )))
            ON CONFLICT (signal_id) DO NOTHING
            RETURNING signal_id
          `;
          // The id already woke a wait, so this one is not claimed: the transaction undoes it.
          if (receipt.length === 0) return yield* Effect.fail("seen" as const);
        }
        if (taken.length > 0 && from !== undefined) yield* fed(runId, from);
        return taken.length > 0;
      },
      (effect, runId, name, woke) =>
        stored(sql.withTransaction(effect)).pipe(
          Effect.catchIf(
            (error) => error === "seen",
            () => Effect.succeed(false),
          ),
          Effect.orDie,
          Effect.tap((taken) =>
            taken
              ? Effect.flatMap(now, (at) => questionClaimed(runId, name, woke, at))
              : Effect.void,
          ),
          // A paused run is not woken, so nothing else would tell a watcher the wait is taken.
          Effect.tap((taken) => (taken ? PubSub.publish(changes, runId) : Effect.void)),
        ),
    ),
    waitsToWake: Effect.gen(function* () {
      const before = DateTime.formatIso(
        DateTime.subtractDuration(yield* DateTime.now, WAKE_REDONE_AFTER),
      );
      return yield* sql<WaitRow>`
        SELECT ${waitColumns} FROM workflow_waits
        WHERE woke_json IS NOT NULL AND signalled_at <= ${before}
          AND run_id IN (SELECT run_id FROM workflow_runs WHERE ended_at IS NULL)
      `.pipe(Effect.orDie);
    }),
    waitsClaimed: Effect.fn("WorkflowStore.waitsClaimed")(function* (runId) {
      return yield* sql<WaitRow>`
        SELECT ${waitColumns} FROM workflow_waits WHERE run_id = ${runId} AND woke_json IS NOT NULL
      `.pipe(Effect.orDie);
    }),
    mailDeliver: Effect.fn("WorkflowStore.mailDeliver")(
      function* (signalId, runId, name, woke, from) {
        let at = "";
        const outcome = yield* sql
          .withTransaction(
            Effect.gen(function* () {
              at = yield* now;
              // A kept copy of an id that already woke a wait straight is spent: it is dropped, so
              // it wakes no second wait and is not offered again.
              const seen = yield* sql`SELECT 1 FROM workflow_signals WHERE signal_id = ${signalId}`;
              if (seen.length > 0) {
                yield* sql`DELETE FROM workflow_mail WHERE signal_id = ${signalId}`;
                return "gone" as const;
              }
              const claimed = yield* sql`
              UPDATE workflow_waits SET signalled_at = ${at}, woke_json = ${jsonText(woke)}
              WHERE run_id = ${runId} AND name = ${name} AND signalled_at IS NULL
              RETURNING name
            `;
              if (claimed.length === 0) return "claimed" as const;
              const taken = yield* sql<{ expires_at: string; sender_json: string | null }>`
              DELETE FROM workflow_mail
              WHERE signal_id = ${signalId} AND expires_at > ${at}
              RETURNING expires_at, sender_json
            `;
              // Failing undoes the claim: the wait stays open for a signal that is still there.
              const copy = taken[0];
              if (copy === undefined) return yield* Effect.fail("gone" as const);
              const keep = yield* idsKeptUntil;
              const receipt = yield* sql`
              INSERT INTO workflow_signals (signal_id, kept_until)
              VALUES (${signalId}, ${copy.expires_at > keep ? copy.expires_at : keep})
              ON CONFLICT (signal_id) DO NOTHING
              RETURNING signal_id
            `;
              // Delivered straight in the meantime: undone, and the next look drops the copy above.
              if (receipt.length === 0) return yield* Effect.fail("gone" as const);
              const sender = copy.sender_json === null ? undefined : senderOf(copy.sender_json);
              yield* fed(runId, sender?.from ?? "unknown");
              if (from !== undefined) yield* fed(runId, from);
              return "delivered" as const;
            }),
          )
          .pipe(
            stored,
            Effect.catchIf(
              (error) => error === "gone",
              () => Effect.succeed("gone" as const),
            ),
            Effect.orDie,
          );
        if (outcome === "delivered") {
          yield* questionClaimed(runId, name, woke, at);
          yield* PubSub.publish(changes, runId);
        }
        return outcome;
      },
    ),
    prunable: Effect.fn("WorkflowStore.prunable")(function* (before, limit) {
      return yield* sql<{ run_id: string; engine_tag: string }>`
        SELECT run_id, engine_tag FROM workflow_runs r
        WHERE ended_at IS NOT NULL AND ended_at < ${before} AND engine_pruned_at IS NULL
          AND NOT EXISTS (
            SELECT 1 FROM workflow_steps s WHERE s.run_id = r.run_id AND s.status = 'running'
          )
        ORDER BY ended_at LIMIT ${limit}
      `.pipe(Effect.orDie);
    }),
    enginePruned: Effect.fn("WorkflowStore.enginePruned")(function* (runId) {
      const at = yield* now;
      yield* sql`
        UPDATE workflow_runs SET engine_pruned_at = ${at} WHERE run_id = ${runId}
      `.pipe(Effect.orDie);
    }),
    pruneSkipped: Effect.fn("WorkflowStore.pruneSkipped")(function* (kept, limit) {
      // Named, or SQLite picks the status index and reads every skipped run's row.
      const workflows = yield* sql<{ workflow: string }>`
        SELECT DISTINCT workflow FROM workflow_runs INDEXED BY workflow_runs_skipped
        WHERE status = 'skipped' AND parent_run_id IS NULL
      `;
      let deleted = 0;
      let last: string | undefined;
      // Each batch commits on its own, so a later failure must not hide the earlier deletions.
      return yield* Effect.gen(function* () {
        for (const { workflow } of workflows) {
          if (deleted >= limit) break;
          // rowid breaks ties: a burst of runs can share one started_at across the boundary.
          const [newest] =
            kept === 0
              ? [{ started_at: "\u{10FFFF}", id: 0 }]
              : yield* sql<{ started_at: string; id: number }>`
                  SELECT started_at, rowid AS id FROM workflow_runs
                  INDEXED BY workflow_runs_skipped
                  WHERE workflow = ${workflow} AND status = 'skipped' AND parent_run_id IS NULL
                  ORDER BY started_at DESC, rowid DESC LIMIT 1 OFFSET ${kept - 1}
                `;
          if (newest === undefined) continue;
          const ids = (yield* sql<{ run_id: string }>`
            SELECT run_id FROM workflow_runs r INDEXED BY workflow_runs_skipped
            WHERE workflow = ${workflow} AND status = 'skipped' AND parent_run_id IS NULL
              AND (started_at, rowid) < (${newest.started_at}, ${newest.id})
              AND ended_at IS NOT NULL AND engine_pruned_at IS NOT NULL
              AND NOT EXISTS (SELECT 1 FROM workflow_runs c WHERE c.parent_run_id = r.run_id)
            ORDER BY started_at, rowid LIMIT ${limit - deleted}
          `).map((row) => row.run_id);
          if (ids.length === 0) continue;
          yield* sql.withTransaction(
            Effect.gen(function* () {
              yield* sql`
                INSERT INTO workflow_opened_run_receipts (workflow, idempotency_key)
                SELECT workflow, idempotency_key FROM workflow_runs
                WHERE ${sql.in("run_id", ids)}
                ON CONFLICT DO NOTHING
              `;
              yield* sql`DELETE FROM workflow_steps WHERE ${sql.in("run_id", ids)}`;
              yield* sql`DELETE FROM workflow_marks WHERE ${sql.in("run_id", ids)}`;
              yield* sql`DELETE FROM workflow_run_references WHERE ${sql.in("run_id", ids)}`;
              yield* sql`DELETE FROM workflow_run_feeds WHERE ${sql.in("run_id", ids)}`;
              yield* sql`DELETE FROM workflow_runs WHERE ${sql.in("run_id", ids)}`;
            }),
          );
          deleted += ids.length;
          last = ids.at(-1);
        }
        return deleted;
      }).pipe(
        Effect.ensuring(
          Effect.suspend(() => (last === undefined ? Effect.void : PubSub.publish(changes, last))),
        ),
      );
    }, Effect.orDie),
    orphans: sql<RunRow>`
      SELECT c.* FROM workflow_runs c
      JOIN workflow_runs p ON p.run_id = c.parent_run_id
      WHERE c.ended_at IS NULL AND p.status = 'cancelled'
    `.pipe(Effect.orDie),
    unfinished: sql<{ workflow: string; version: number | bigint }>`
      SELECT workflow, version FROM workflow_runs WHERE ended_at IS NULL
    `.pipe(
      Effect.map((rows) =>
        rows.map((row) => ({ workflow: row.workflow, version: Number(row.version) })),
      ),
      Effect.orDie,
    ),
    everyRun: Effect.fn("WorkflowStore.everyRun")(function* (status) {
      return yield* sql<RunRow>`
        SELECT * FROM workflow_runs WHERE status = ${status} ORDER BY started_at, rowid
      `.pipe(Effect.orDie);
    }),
    signalSeen: Effect.fn("WorkflowStore.signalSeen")(function* (signalId) {
      const rows = yield* sql`
        SELECT 1 FROM workflow_signals WHERE signal_id = ${signalId}
      `.pipe(Effect.orDie);
      return rows.length > 0;
    }),
    mark: Effect.fn("WorkflowStore.mark")(function* (runId, name) {
      const rows = yield* sql<{ count: number | bigint }>`
        INSERT INTO workflow_marks (run_id, name, count) VALUES (${runId}, ${name}, 1)
        ON CONFLICT (run_id, name) DO UPDATE SET count = count + 1
        RETURNING count
      `.pipe(stored, Effect.orDie);
      return Number(rows[0]?.count ?? 1);
    }),
    children: Effect.fn("WorkflowStore.children")(function* (runId, state, result) {
      const columns = result === "preview" ? previewColumns : summaryColumns;
      const rows = yield* sql<RunSummaryRow>`
        SELECT ${columns} FROM workflow_runs WHERE parent_run_id = ${runId}
        ${state === "unfinished" ? sql`AND ended_at IS NULL` : sql``}
      `.pipe(Effect.orDie);
      return result === "preview" ? yield* cacheResultPreviews(rows) : rows;
    }),
    pausedBelow: Effect.fn("WorkflowStore.pausedBelow")(function* (runId) {
      return yield* sql<RunSummaryRow & { readonly above: string; readonly below: string }>`
        WITH RECURSIVE chain(id, above, below) AS (
          SELECT run_id, parent_run_id, parent_wait FROM workflow_runs
          WHERE status = 'paused' AND parent_run_id IS NOT NULL
          UNION ALL
          SELECT chain.id, p.parent_run_id, p.parent_wait FROM chain
          JOIN workflow_runs p ON p.run_id = chain.above AND p.ended_at IS NULL
          WHERE p.parent_run_id IS NOT NULL
        )
        SELECT ${summaryColumns}, above, below FROM chain JOIN workflow_runs ON run_id = id
        ${runId === undefined ? sql`` : sql`WHERE above = ${runId}`}
        ORDER BY started_at, run_id
      `.pipe(Effect.orDie);
    }),
    stepsCancelled: Effect.fn("WorkflowStore.stepsCancelled")(
      function* (runId, except, stopped, closeAgentSteps) {
        const at = yield* now;
        const targets = jsonText(stopped.map(({ name, row }) => [name, row]));
        yield* sql
          .withTransaction(
            Effect.gen(function* () {
              const rows = yield* sql`
              UPDATE workflow_steps
              SET ${closedStep(at)}
              WHERE run_id = ${runId} AND ${unstopped} AND name != ${except}
                AND (
                  (thread_id IS NULL AND environment_id IS NULL AND NOT ${isUnanswered}
                    AND (kind != 'agent' OR ${Number(closeAgentSteps)} = 1))
                  OR (${Number(closeAgentSteps)} = 1 AND EXISTS (
                    SELECT 1 FROM json_each(${targets}) AS target
                    WHERE workflow_steps.name = json_extract(target.value, '$[0]')
                      AND ${turnRow} = json_extract(target.value, '$[1]')
                  ))
                )
              RETURNING name
            `;
              if (rows.length > 0) yield* endedRunMoved(runId, at);
              if (closeAgentSteps) {
                yield* sql`
                INSERT INTO workflow_marks (run_id, name, count)
                SELECT ${runId}, ${CANCEL_STOP_PASS}, 1 WHERE EXISTS (
                  SELECT 1 FROM workflow_steps
                  WHERE run_id = ${runId} AND kind = 'agent' AND status = 'running'
                )
                ON CONFLICT (run_id, name) DO NOTHING
              `;
              }
              return rows.length;
            }),
          )
          .pipe(
            Effect.orDie,
            Effect.tap((closed) => (closed > 0 ? PubSub.publish(changes, runId) : Effect.void)),
            Effect.uninterruptible,
          );
      },
    ),
    stopSaid: Effect.fn("WorkflowStore.stopSaid")(function* (runId, step, known) {
      const at = yield* now;
      return yield* sql
        .withTransaction(
          Effect.gen(function* () {
            const isDoubtful = sql`
              run_id = ${runId} AND name = ${step}
              AND json_extract(failure_json, '$.code') = ${MAY_STILL_WORK}
              AND EXISTS (
                SELECT 1 FROM workflow_runs r WHERE r.run_id = ${runId} AND r.status = 'cancelled'
              )
            `;
            const doubtful = yield* sql`SELECT 1 FROM workflow_steps WHERE ${isDoubtful}`;
            if (doubtful.length === 0) return "settled" as const;
            const closed = yield* sql`
              UPDATE workflow_steps SET ${closedStep(at)}
              WHERE ${isDoubtful} AND ${turnRow} = ${known ?? null}
              RETURNING name
            `;
            if (closed.length === 0) return "tooSoon" as const;
            yield* endedRunMoved(runId, at);
            return "closed" as const;
          }),
        )
        .pipe(
          stored,
          Effect.orDie,
          Effect.tap((said) => (said === "closed" ? PubSub.publish(changes, runId) : Effect.void)),
          Effect.uninterruptible,
        );
    }),
    cancelStopReady: Effect.fn("WorkflowStore.cancelStopReady")(function* (runId) {
      const rows = yield* sql`
        SELECT 1 WHERE EXISTS (
          SELECT 1 FROM workflow_marks WHERE run_id = ${runId} AND name = ${CANCEL_STOP_PASS}
        ) OR NOT EXISTS (
          SELECT 1 FROM workflow_steps
          WHERE run_id = ${runId} AND kind = 'agent' AND status = 'running'
        )
      `.pipe(Effect.orDie);
      return rows.length > 0;
    }),
    runsToEnd: Effect.fn("WorkflowStore.runsToEnd")(function* (step, tries) {
      return yield* sql<
        RunRow & { end_attempts: number | bigint | null; end_ended_at: string | null }
      >`
        SELECT r.*, s.attempts AS end_attempts, s.ended_at AS end_ended_at
        FROM workflow_runs r
        LEFT JOIN workflow_steps s ON s.run_id = r.run_id AND s.name = ${step}
        WHERE r.status = 'cancelled'
          AND (s.status IS NULL OR (s.status != 'completed' AND s.attempts < ${tries}))
      `.pipe(Effect.orDie);
    }),
    cancelsCutShort: Effect.fn("WorkflowStore.cancelsCutShort")(function* (except) {
      return yield* sql<RunRow>`
        SELECT r.* FROM workflow_runs r
        WHERE r.status = 'cancelled' AND EXISTS (
          SELECT 1 FROM workflow_steps s
          WHERE s.run_id = r.run_id AND ${unstopped} AND s.name != ${except}
        )
      `.pipe(Effect.orDie);
    }),
    // CROSS JOIN keeps the few open waits outside: SQLite would otherwise read every run.
    untold: sql<RunRow>`
      SELECT c.* FROM workflow_waits w
      CROSS JOIN workflow_runs c ON c.parent_run_id = w.run_id AND c.parent_wait = w.name
      WHERE w.signalled_at IS NULL AND c.ended_at IS NOT NULL
    `.pipe(Effect.orDie),
    stepThread: Effect.fn("WorkflowStore.stepThread")(
      function* (runId, name, threadId, environment, turnId) {
        yield* write(
          runId,
          sql`
          UPDATE workflow_steps
          SET thread_id = ${threadId}, environment_id = ${environment}, turn_id = ${turnId},
            sent_json = CASE WHEN ${Number(threadId !== null && turnId !== null)} = 1
              THEN json_set(sent_json, '$.answered', json('true')) ELSE sent_json END
          WHERE run_id = ${runId} AND name = ${name}
        `,
        );
      },
    ),
    stepSending: Effect.fn("WorkflowStore.stepSending")(
      function* (runId, name, sent, instead) {
        const [row] = yield* sql<{
          sent_json: string | null;
          thread_id: string | null;
          turn_id: string | null;
          run_started_at: string;
        }>`
          SELECT s.sent_json, s.thread_id, s.turn_id, r.started_at AS run_started_at
          FROM workflow_steps s JOIN workflow_runs r ON r.run_id = s.run_id
          WHERE s.run_id = ${runId} AND s.name = ${name}
        `;
        const noted = Option.getOrUndefined(decodeSent(row?.sent_json));
        const isOpen =
          noted !== undefined &&
          (noted.request === sent.request ||
            (noted.answered !== true &&
              noted.environment === sent.environment &&
              noted.thread === sent.thread));
        if (isOpen && instead !== true) return noted;
        // Sent by a version that noted only its id: kept as such, not as gone over this link.
        const guessed: AgentSent | undefined =
          noted === undefined && instead !== true && row?.thread_id === null && row.turn_id !== null
            ? {
                ...sent,
                request: row.turn_id,
                linkedAt: row.run_started_at,
                requesterId: null,
                isGuessed: true,
              }
            : undefined;
        const replaced =
          noted === undefined
            ? []
            : [...(noted.earlier ?? []), ...(noted.answered === true ? [] : [noted])];
        const next = noteOf(guessed ?? sent, replaced);
        yield* sql`
          UPDATE workflow_steps SET sent_json = ${encodeSent(next)}
          WHERE run_id = ${runId} AND name = ${name}
        `;
        return guessed;
      },
      (effect) => stored(sql.withTransaction(effect)).pipe(Effect.orDie),
    ),
    stepUnsent: Effect.fn("WorkflowStore.stepUnsent")(function* (runId, name, request) {
      yield* write(
        runId,
        sql.withTransaction(
          Effect.gen(function* () {
            const [row] = yield* sql<{ sent_json: string | null }>`
              SELECT sent_json FROM workflow_steps
              WHERE run_id = ${runId} AND name = ${name}
                AND json_extract(sent_json, '$.request') = ${request}
            `;
            if (row === undefined) return;
            // The latest of those it went after is again the one to ask for.
            const earlier = Option.getOrUndefined(decodeSent(row.sent_json))?.earlier ?? [];
            const last = earlier.at(-1);
            const left = last === undefined ? null : encodeSent(noteOf(last, earlier));
            yield* sql`
              UPDATE workflow_steps
              SET sent_json = ${left},
                turn_id = CASE WHEN thread_id IS NULL THEN NULL ELSE turn_id END
              WHERE run_id = ${runId} AND name = ${name}
            `;
          }),
        ),
      );
    }),
    turnsStopped: Effect.fn("WorkflowStore.turnsStopped")(function* (runId, stopped) {
      for (const [name, threads] of Map.groupBy(stopped, (thread) => thread.name)) {
        const isRow = sql`run_id = ${runId} AND name = ${name} AND ${turnRow} = ${threads[0]!.row}`;
        const [row] = yield* sql<{ sent_json: string | null }>`
          SELECT sent_json FROM workflow_steps WHERE ${isRow}
        `;
        const noted = Option.getOrUndefined(decodeSent(row?.sent_json));
        if (noted === undefined) continue;
        const requests = new Set(threads.map(({ request }) => request));
        const left = noteOf(
          requests.has(noted.request) ? { ...noted, answered: true, stopped: true } : noted,
          (noted.earlier ?? []).filter(({ request }) => !requests.has(request)),
        );
        yield* sql`UPDATE workflow_steps SET sent_json = ${encodeSent(left)} WHERE ${isRow}`.pipe(
          stored,
        );
      }
    }, Effect.orDie),
    stopsUnconfirmed: Effect.fn("WorkflowStore.stopsUnconfirmed")(function* (runId, steps) {
      if (steps.length === 0) return [];
      const at = yield* now;
      const targets = jsonText(
        steps.map(({ thread, machine, notAsked }) => [
          thread.name,
          thread.row,
          detailCut(
            notAsked
              ? `It may still be at work on ${machine}. Look at its thread there: Yunoo does not stop it, since someone may have written in it.`
              : `It may still be at work on ${machine}, which did not confirm that it stopped.`,
          ),
          encodeFailure({
            code: MAY_STILL_WORK,
            name: machine,
            unsure: true,
            ...(notAsked ? { notAsked } : {}),
          }),
          Number(notAsked),
        ]),
      );
      const saying = sql<{ name: string }>`
        UPDATE workflow_steps
        SET status = 'failed', detail = json_extract(target.value, '$[2]'),
          failure_json = json_extract(target.value, '$[3]'),
          ended_at = CASE WHEN result_json IS NULL THEN ${at} ELSE ended_at END
        FROM json_each(${targets}) AS target
        WHERE run_id = ${runId} AND workflow_steps.name = json_extract(target.value, '$[0]')
          AND ${unstopped} AND ${turnRow} = json_extract(target.value, '$[1]')
          AND (json_extract(failure_json, '$.code') IS NOT ${MAY_STILL_WORK}
            OR COALESCE(json_extract(failure_json, '$.notAsked'), 0)
              != json_extract(target.value, '$[4]'))
        RETURNING workflow_steps.name AS name
      `;
      const told = yield* sql
        .withTransaction(
          Effect.tap(saying, (rows) => (rows.length > 0 ? endedRunMoved(runId, at) : Effect.void)),
        )
        .pipe(
          stored,
          Effect.orDie,
          Effect.tap((rows) => (rows.length > 0 ? PubSub.publish(changes, runId) : Effect.void)),
          Effect.uninterruptible,
        );
      return told.map((row) => row.name);
    }),
    runningThreads: Effect.fn("WorkflowStore.runningThreads")(function* (runId) {
      const rows = yield* sql<{
        name: string;
        thread_id: string | null;
        environment_id: string | null;
        turn_id: string | null;
        sent_json: string | null;
        row: string;
        is_over: number | bigint;
        run_started_at: string;
      }>`
        SELECT name, (${isDone} OR NOT ${isOpenStep}) AS is_over, thread_id, environment_id, turn_id, sent_json, ${turnRow} AS "row",
          (SELECT started_at FROM workflow_runs r WHERE r.run_id = workflow_steps.run_id)
            AS run_started_at
        FROM workflow_steps
        WHERE run_id = ${runId} AND ${unstopped}
          AND (thread_id IS NOT NULL OR environment_id IS NOT NULL OR ${isUnanswered})
      `.pipe(Effect.orDie);
      return rows.flatMap((row): ReadonlyArray<RunningThread> => {
        const sent = Option.getOrUndefined(decodeSent(row.sent_json));
        const known = { name: row.name, row: row.row };
        const earlier = (sent?.earlier ?? []).map((each) => ({
          ...known,
          request: each.request,
          turn: unansweredTurn(each),
        }));
        if (sent !== undefined && sent.answered !== true) {
          return [...earlier, { ...known, request: sent.request, turn: unansweredTurn(sent) }];
        }
        // Its own turn has ended, or was stopped: only an earlier start keeps the step here.
        if (earlier.length > 0 && (Number(row.is_over) === 1 || sent?.stopped === true))
          return earlier;
        const own: RunningThread = {
          ...known,
          ...(sent === undefined ? {} : { request: sent.request }),
          turn: {
            threadId: row.thread_id ?? "",
            ...(row.environment_id === null ? {} : { environment: row.environment_id }),
            ...(row.turn_id === null ? {} : { turnId: row.turn_id }),
            ...(sent !== undefined
              ? { sent }
              : row.thread_id === null && row.environment_id !== null && row.turn_id !== null
                ? {
                    sent: {
                      request: row.turn_id,
                      thread: null,
                      environment: row.environment_id,
                      machine: "",
                      linkedAt: row.run_started_at,
                      requesterId: null,
                      isGuessed: true,
                    },
                  }
                : {}),
          },
        };
        return [...earlier, own];
      });
    }),
    waitAt: Effect.fn("WorkflowStore.waitAt")(function* (address) {
      const rows = yield* (
        "runId" in address
          ? sql<WaitRow>`
              SELECT ${waitColumns} FROM workflow_waits
              WHERE run_id = ${address.runId} AND name = ${address.wait} AND signalled_at IS NULL
            `
          : sql<WaitRow>`
              SELECT ${waitColumns} FROM workflow_waits
              WHERE workflow = ${address.workflow} AND key = ${address.channel} AND signalled_at IS NULL
              ORDER BY opened_at LIMIT 1
            `
      ).pipe(Effect.orDie);
      return rows[0];
    }),
    waitsOn: Effect.fn("WorkflowStore.waitsOn")(function* (key, workflow) {
      return yield* sql<WaitRow>`
        SELECT ${waitColumns} FROM workflow_waits
        WHERE key = ${key} AND signalled_at IS NULL
          AND (${workflow ?? null} IS NULL OR workflow = ${workflow ?? null})
        ORDER BY opened_at
      `.pipe(Effect.orDie);
    }),
    savedBeside: Effect.fn("WorkflowStore.savedBeside")(function* (beside) {
      const said = yield* saved(beside);
      if (Exit.isFailure(said)) return false;
      yield* said.value;
      return true;
    }, Effect.orDie),
    deadlinesMoved: Effect.fn("WorkflowStore.deadlinesMoved")(function* (outage) {
      yield* sql
        .withTransaction(
          Effect.gen(function* () {
            const open = yield* sql<
              Pick<WaitRow, "run_id" | "name" | "opened_at"> & { deadline: string }
            >`
              SELECT run_id, name, opened_at, deadline FROM workflow_waits
              WHERE deadline IS NOT NULL AND signalled_at IS NULL
            `;
            for (const wait of open) {
              const deadline = deadlinePast(outage, wait.deadline, wait.opened_at);
              if (deadline === wait.deadline) continue;
              yield* sql`
                UPDATE workflow_waits SET deadline = ${deadline}
                WHERE run_id = ${wait.run_id} AND name = ${wait.name}
              `;
            }
          }),
        )
        .pipe(Effect.orDie);
    }),
    waitsPastDeadline: Effect.flatMap(now, (at) =>
      sql<WaitRow>`
        SELECT ${waitColumns} FROM workflow_waits
        WHERE deadline IS NOT NULL AND deadline <= ${at} AND signalled_at IS NULL
      `.pipe(Effect.orDie),
    ),
    latestThreads: Effect.fn("WorkflowStore.latestThreads")(function* (runIds) {
      if (runIds.length === 0) return new Map();
      const rows = yield* sql<{
        run_id: string;
        thread_id: string;
        environment_id: string | null;
      }>`
        SELECT wanted.value AS run_id, step.thread_id, step.environment_id
        FROM json_each(${jsonText([...new Set(runIds)])}) AS wanted
        JOIN workflow_steps AS step ON step.rowid = (
          SELECT rowid FROM workflow_steps
          WHERE run_id = wanted.value AND thread_id IS NOT NULL
          ORDER BY started_at DESC, rowid DESC LIMIT 1
        )
      `.pipe(Effect.orDie);
      return new Map(
        rows.map((row) => [
          row.run_id,
          { threadId: row.thread_id, environmentId: row.environment_id },
        ]),
      );
    }),
    progress: Effect.fn("WorkflowStore.progress")(function* (runIds) {
      if (runIds.length === 0) return new Map<string, WorkflowRunProgress>();
      const rows = yield* sql<{
        run_id: string;
        name: string;
        kind: string;
        status: string;
        started_at: string;
        done: number;
        failed: number;
        code: string | null;
        service: string | null;
        unsure: number | null;
      }>`
        SELECT run_id, name, kind, status, started_at, done, failed,
          failure ->> '$.code' AS code, failure ->> '$.service' AS service,
          failure ->> '$.unsure' AS unsure
        FROM (
          SELECT run_id, name, kind, status, started_at,
            SUM(status = 'completed') OVER (PARTITION BY run_id) AS done,
            SUM(status = 'failed') OVER (PARTITION BY run_id) AS failed,
            -- With steps in parallel, one still running is the current one, not the last started.
            ROW_NUMBER() OVER (
              PARTITION BY run_id ORDER BY status = 'running' DESC, started_at DESC, rowid DESC
            ) AS latest,
            FIRST_VALUE(failure_json) OVER (
              PARTITION BY run_id ORDER BY status = 'failed' DESC, ended_at DESC, rowid DESC
            ) AS failure
          FROM workflow_steps
          WHERE run_id IN (SELECT value FROM json_each(${jsonText([...new Set(runIds)])}))
            AND kind != 'queue'
        ) WHERE latest = 1
      `.pipe(Effect.orDie);
      return new Map(
        rows.map((row) => [
          row.run_id,
          {
            done: Number(row.done),
            failed: Number(row.failed),
            step: {
              name: row.name,
              kind: row.kind,
              status: row.status,
              startedAt: row.started_at,
            },
            ...(row.code === null
              ? {}
              : {
                  failure: {
                    code: row.code,
                    ...(row.service === null ? {} : { service: row.service }),
                    ...(Number(row.unsure) === 1 ? { unsure: true } : {}),
                  },
                }),
          },
        ]),
      );
    }),
    counts: sql<{ questions: number; paused: number; active: number; total: number }>`
      SELECT
        (SELECT COUNT(*) FROM workflow_waits
          WHERE request_json IS NOT NULL AND signalled_at IS NULL) AS questions,
        (SELECT COUNT(*) FROM workflow_runs WHERE status = 'paused') AS paused,
        (SELECT COUNT(*) FROM workflow_runs WHERE ended_at IS NULL) AS active,
        (SELECT COUNT(*) FROM workflow_runs) AS total
    `.pipe(
      Effect.orDie,
      Effect.map((rows) => ({
        needsYou: Number(rows[0]?.questions ?? 0) + Number(rows[0]?.paused ?? 0),
        active: Number(rows[0]?.active ?? 0),
        total: Number(rows[0]?.total ?? 0),
      })),
    ),
    stepResult: Effect.fn("WorkflowStore.stepResult")(function* (runId, name, value, said) {
      const mask = yield* secrets;
      const whole = jsonText(value);
      // Masked before it is cut: half a secret would no longer be known.
      const full =
        whole.length <= STEP_RESULT_MASKED
          ? jsonText(mask.json(value))
          : mask.text(whole.slice(0, mask.cut(whole, STEP_RESULT_MASKED)));
      const kept =
        whole.length <= STEP_RESULT_MASKED && full.length <= STEP_RESULT_KEPT
          ? full
          : jsonText(stepResultCut(full));
      const spoken = said ?? "";
      const words = mask.text(spoken.slice(0, mask.cut(spoken, STEP_RESULT_MASKED))).trim();
      const keptSaid =
        words === "" ? null : words.length <= STEP_RESULT_KEPT ? words : stepResultCut(words);
      yield* sql`
        UPDATE workflow_steps SET result_json = ${kept}, said = ${keptSaid}
        WHERE run_id = ${runId} AND name = ${name}
      `.pipe(stored, Effect.orDie);
    }),
    cut: Effect.fnUntraced(function* (reason) {
      const kept = detailCut(reason);
      return kept === reason ? reason : reason.slice(0, (yield* secrets).cut(reason, kept.length));
    }),
    stepDetail: Effect.fn("WorkflowStore.stepDetail")(function* (runId, name, detail) {
      const shown = detailCut((yield* secrets).text(detail));
      yield* write(
        runId,
        sql`UPDATE workflow_steps SET detail = ${shown} WHERE run_id = ${runId} AND name = ${name}`,
      );
    }),
    requests: sql<WaitRow>`
      SELECT ${waitColumns} FROM workflow_waits
      WHERE request_json IS NOT NULL AND signalled_at IS NULL ORDER BY opened_at, run_id, name
    `.pipe(Effect.orDie),
    requestsOf: Effect.fn("WorkflowStore.requestsOf")(function* (runIds) {
      if (runIds.length === 0) return [];
      return yield* sql<WaitRow>`
        SELECT ${waitColumns} FROM workflow_waits
        WHERE run_id IN (SELECT value FROM json_each(${jsonText([...new Set(runIds)])}))
          AND request_json IS NOT NULL AND signalled_at IS NULL
        ORDER BY opened_at, run_id, name
      `.pipe(Effect.orDie);
    }),
    waitingAmong: Effect.fn("WorkflowStore.waitingAmong")(function* (runIds) {
      if (runIds.length === 0) return [];
      return yield* sql<RunSummaryRow>`
        SELECT ${previewColumns} FROM workflow_runs
        WHERE run_id IN (SELECT value FROM json_each(${jsonText([...new Set(runIds)])}))
          AND (status = 'paused' OR run_id IN (${openQuestionRuns}))
        ORDER BY started_at DESC, rowid DESC
      `.pipe(Effect.orDie, Effect.flatMap(cacheResultPreviews));
    }),
    waitingOnPerson: sql<{ runs: number; questions: number }>`
      SELECT
        (SELECT COUNT(*) FROM workflow_runs
          WHERE status = 'paused' OR run_id IN (${openQuestionRuns})) AS runs,
        (SELECT COUNT(*) FROM workflow_waits
          WHERE request_json IS NOT NULL AND signalled_at IS NULL) AS questions
    `.pipe(
      Effect.orDie,
      Effect.map((rows) => ({
        runs: Number(rows[0]?.runs ?? 0),
        questions: Number(rows[0]?.questions ?? 0),
      })),
      Effect.withSpan("WorkflowStore.waitingOnPerson"),
    ),
    watches: sql<WaitRow>`
      SELECT ${waitColumns} FROM workflow_waits
      WHERE watch_json IS NOT NULL AND signalled_at IS NULL ORDER BY opened_at
    `.pipe(Effect.orDie),
    mailPut: Effect.fn("WorkflowStore.mailPut")(function* (mail) {
      yield* sql
        .withTransaction(
          Effect.andThen(
            sql`
              INSERT INTO workflow_mail (signal_id, address, value_json, expires_at, sender_json)
              VALUES (
                ${mail.signalId}, ${mailAddress(mail.address)}, ${mail.valueJson},
                ${mail.expiresAt}, ${senderText(mail.sender)}
              )
              ON CONFLICT (signal_id) DO NOTHING
            `,
            // A copy kept by a retry that raced the first delivery outlives no receipt of it.
            sql`
              UPDATE workflow_signals SET kept_until = ${mail.expiresAt}
              WHERE signal_id = ${mail.signalId} AND kept_until < ${mail.expiresAt}
            `,
          ),
        )
        .pipe(stored, Effect.orDie);
    }),
    mailNext: Effect.fn("WorkflowStore.mailNext")(function* (addresses, passed = new Set()) {
      const at = yield* now;
      // One query, so a newer signal to one address does not go before an older one to another.
      const rows = yield* sql<{
        signal_id: string;
        address: string;
        value_json: string;
        sender_json: string | null;
      }>`
        SELECT signal_id, address, value_json, sender_json FROM workflow_mail
        WHERE ${sql.in("address", addresses.map(mailAddress))} AND expires_at > ${at}
        ORDER BY rowid
      `.pipe(Effect.orDie);
      const mail = rows.find((row) => !passed.has(row.signal_id));
      const address = addresses.find((each) => mailAddress(each) === mail?.address);
      if (mail === undefined || address === undefined) return undefined;
      return {
        signalId: mail.signal_id,
        valueJson: mail.value_json,
        address,
        sender: mail.sender_json === null ? undefined : senderOf(mail.sender_json),
      };
    }),
    mailSender: Effect.fn("WorkflowStore.mailSender")(function* (signalId) {
      const rows = yield* sql<{ sender_json: string | null }>`
        SELECT sender_json FROM workflow_mail WHERE signal_id = ${signalId}
      `.pipe(Effect.orDie);
      const kept = rows[0]?.sender_json;
      return kept === undefined || kept === null ? undefined : senderOf(kept);
    }),
    mailDelete: Effect.fn("WorkflowStore.mailDelete")(function* (signalId) {
      yield* sql`DELETE FROM workflow_mail WHERE signal_id = ${signalId}`.pipe(Effect.orDie);
    }),
    mailExpire: sql
      .withTransaction(
        Effect.gen(function* () {
          const at = DateTime.formatIso(yield* DateTime.now);
          yield* sql`DELETE FROM workflow_mail WHERE expires_at <= ${at}`;
          // Written to be deleted: a full disk takes a statement that changes nothing.
          yield* sql`
            INSERT INTO workflow_signals (signal_id, kept_until) VALUES ('', ${at})
            ON CONFLICT (signal_id) DO UPDATE SET kept_until = excluded.kept_until
          `;
          yield* sql`DELETE FROM workflow_signals WHERE kept_until <= ${at}`;
        }),
      )
      .pipe(Effect.orDie),
    run: Effect.fn("WorkflowStore.run")(function* (runId) {
      const rows = yield* sql<RunRow>`SELECT * FROM workflow_runs WHERE run_id = ${runId}`.pipe(
        Effect.orDie,
      );
      return rows[0];
    }),
    runSeen: Effect.fn("WorkflowStore.runSeen")(function* (workflow, key) {
      const rows = yield* sql`
        SELECT 1 FROM workflow_runs WHERE workflow = ${workflow} AND idempotency_key = ${key}
        UNION ALL
        SELECT 1 FROM workflow_opened_run_receipts
        WHERE workflow = ${workflow} AND idempotency_key = ${key}
        LIMIT 1
      `.pipe(Effect.orDie);
      return rows.length > 0;
    }),
    runPruned: Effect.fn("WorkflowStore.runPruned")(function* (workflow, key) {
      const rows = yield* sql`
        SELECT 1 FROM workflow_opened_run_receipts
        WHERE workflow = ${workflow} AND idempotency_key = ${key}
      `.pipe(Effect.orDie);
      return rows.length > 0;
    }),
    runByKey: Effect.fn("WorkflowStore.runByKey")(function* (workflow, key) {
      const rows = yield* sql<RunRow>`
        SELECT * FROM workflow_runs WHERE workflow = ${workflow} AND idempotency_key = ${key}
        ORDER BY started_at LIMIT 1
      `.pipe(Effect.orDie);
      return rows[0];
    }),
    runsWhere: Effect.fn("WorkflowStore.runsWhere")(function* (filter) {
      const prefix = filter.keyPrefix ?? null;
      const prefixEnd = prefix === null ? null : prefixUpperBound(prefix);
      // Only the filters given, so SQLite can use an index for them.
      const where = sql.and([
        ...(filter.workflow === undefined ? [] : [sql`workflow = ${filter.workflow}`]),
        ...(filter.status === undefined ? [] : [sql`status = ${filter.status}`]),
        // A range, not LIKE, which would read `%` and `_` in a key as patterns.
        ...(prefix === null ? [] : [sql`idempotency_key >= ${prefix}`]),
        ...(prefixEnd === null ? [] : [sql`idempotency_key < ${prefixEnd}`]),
        ...(filter.skippedTopLevel === undefined
          ? []
          : filter.skippedTopLevel
            ? [sql`status = 'skipped' AND parent_run_id IS NULL`]
            : [sql`NOT (status = 'skipped' AND parent_run_id IS NULL)`]),
        ...(filter.tag === undefined
          ? []
          : [
              sql`EXISTS (SELECT 1 FROM json_each(r.tags_json) WHERE json_each.value = ${filter.tag})`,
            ]),
        ...(filter.subject === undefined ? [] : [subjectMatch(filter.subject)]),
        ...(filter.kind === undefined
          ? []
          : [
              sql`EXISTS (
                SELECT 1 FROM workflow_waits w
                WHERE w.run_id = r.run_id AND w.signalled_at IS NULL AND w.request_json IS NOT NULL
                  AND json_extract(w.request_json, '$.kind') = ${filter.kind}
              )`,
            ]),
        ...(filter.before === undefined
          ? []
          : [
              sql`(r.started_at, r.rowid) < (
                SELECT b.started_at, b.rowid FROM workflow_runs b WHERE b.run_id = ${filter.before}
              )`,
            ]),
      ]);
      // SQLite picks workflow_runs_status_started, which reads every run of the status to get at
      // its tags; this index holds the tags itself, so only tagged runs are read.
      const index =
        filter.status !== undefined &&
        filter.tag !== undefined &&
        filter.workflow === undefined &&
        filter.subject === undefined
          ? sql`INDEXED BY workflow_runs_status_tags`
          : sql``;
      return yield* sql<RunSummaryRow>`
        SELECT ${summaryColumns} FROM workflow_runs r ${index}
        WHERE ${where}
        ORDER BY started_at DESC, rowid DESC LIMIT ${filter.limit ?? 500}
      `.pipe(Effect.orDie);
    }),
    runs: Effect.fn("WorkflowStore.runs")(function* (status, result) {
      const columns = result === "preview" ? previewColumns : summaryColumns;
      const rows = yield* (
        status === undefined
          ? // Skipped runs are counted apart, so a trigger that skips most of what it brings does
            // not push the runs that did something out of the list. Runs waiting on a person are
            // listed however old, up to their own limit, since a busy server has thousands.
            // rowid breaks ties: of a burst of runs sharing one started_at, the newest are kept.
            sql<RunSummaryRow>`
              SELECT ${summaryColumns} FROM (
                SELECT ${columns} FROM workflow_runs
                WHERE NOT (status = 'skipped' AND parent_run_id IS NULL)
                ORDER BY started_at DESC, rowid DESC LIMIT 500
              )
              UNION ALL
              SELECT ${summaryColumns} FROM (
                SELECT ${columns} FROM workflow_runs
                WHERE status = 'skipped' AND parent_run_id IS NULL
                ORDER BY started_at DESC, rowid DESC LIMIT 500
              )
              UNION
              SELECT ${summaryColumns} FROM (
                SELECT ${columns} FROM workflow_runs
                WHERE status = 'paused' OR run_id IN (${openQuestionRuns})
                ORDER BY started_at DESC, rowid DESC LIMIT ${WAITING_LISTED}
              )
              ORDER BY started_at DESC
            `
          : sql<RunSummaryRow>`
              SELECT ${columns} FROM workflow_runs WHERE status = ${status}
              ORDER BY started_at DESC, rowid DESC LIMIT 500
            `
      ).pipe(Effect.orDie);
      return result === "preview" ? yield* cacheResultPreviews(rows) : rows;
    }),
    latestRuns: Effect.fn("WorkflowStore.latestRuns")(function* (workflows) {
      if (workflows.length === 0) return [];
      return yield* sql<RunSummaryRow>`
        SELECT ${previewColumns} FROM workflow_runs WHERE run_id IN (
          SELECT COALESCE(
            (
              SELECT r.run_id FROM workflow_runs r
              WHERE r.workflow = name.value AND NOT (r.status = 'skipped' AND r.parent_run_id IS NULL)
              ORDER BY r.started_at DESC, r.run_id DESC LIMIT 1
            ),
            (
              SELECT r.run_id FROM workflow_runs r WHERE r.workflow = name.value
              ORDER BY r.started_at DESC, r.run_id DESC LIMIT 1
            )
          ) FROM json_each(${jsonText(workflows)}) AS name
        )
      `.pipe(Effect.orDie, Effect.flatMap(cacheResultPreviews));
    }),
    runsBetween: Effect.fn("WorkflowStore.runsBetween")(function* (range) {
      const { before, until } = range;
      return yield* sql<RunSummaryRow>`
        SELECT ${previewColumns} FROM workflow_runs
        WHERE workflow = ${range.workflow}
          ${range.withSkipped ? sql`` : sql`AND NOT (status = 'skipped' AND parent_run_id IS NULL)`}
          ${before === null ? sql`` : sql`AND (started_at, run_id) < (${before.at}, ${before.runId})`}
          ${until === null ? sql`` : sql`AND (started_at, run_id) >= (${until.at}, ${until.runId})`}
        ORDER BY started_at DESC, run_id DESC LIMIT ${range.limit}
      `.pipe(Effect.orDie, Effect.flatMap(cacheResultPreviews));
    }),
    skippedOf: Effect.fn("WorkflowStore.skippedOf")(function* (workflow) {
      // Named, or SQLite counts every run of the workflow to find the skipped ones.
      const rows = yield* sql<{ readonly count: number }>`
        SELECT COUNT(*) AS count FROM workflow_runs INDEXED BY workflow_runs_skipped
        WHERE workflow = ${workflow} AND status = 'skipped' AND parent_run_id IS NULL
      `.pipe(Effect.orDie);
      return Number(rows[0]?.count ?? 0);
    }),
    triggerNext: Effect.fn("WorkflowStore.triggerNext")(function* (triggerId) {
      const rows = yield* sql<{ next_at: string }>`
        SELECT next_at FROM workflow_triggers WHERE trigger_id = ${triggerId}
      `.pipe(Effect.orDie);
      return rows[0]?.next_at;
    }),
    triggerSet: Effect.fn("WorkflowStore.triggerSet")(function* (triggerId, nextAt) {
      yield* sql`
        INSERT INTO workflow_triggers (trigger_id, next_at) VALUES (${triggerId}, ${nextAt})
        ON CONFLICT (trigger_id) DO UPDATE SET next_at = excluded.next_at
      `.pipe(Effect.orDie);
    }),
    triggerIds: sql<{ trigger_id: string }>`SELECT trigger_id FROM workflow_triggers`.pipe(
      Effect.map((rows) => rows.map((row) => row.trigger_id)),
      Effect.orDie,
      Effect.withSpan("WorkflowStore.triggerIds"),
    ),
    triggersKeep: Effect.fn("WorkflowStore.triggersKeep")(function* (triggerIds) {
      yield* sql`
        DELETE FROM workflow_triggers
        WHERE trigger_id NOT IN (SELECT value FROM json_each(${jsonText(triggerIds)}))
      `;
    }, Effect.orDie),
    hookToken: Effect.fn("WorkflowStore.hookToken")(function* (hookId, fresh) {
      yield* sql`
        INSERT INTO workflow_hooks (hook_id, token) VALUES (${hookId}, ${fresh})
        ON CONFLICT (hook_id) DO NOTHING
      `;
      const rows = yield* sql<{ token: string }>`
        SELECT token FROM workflow_hooks WHERE hook_id = ${hookId}
      `;
      yield* refreshLogMask;
      return rows[0]?.token ?? fresh;
    }, Effect.orDie),
    queuesForPlace: Effect.fn("WorkflowStore.queuesForPlace")(function* (runId, name) {
      const rows = yield* sql`
        SELECT 1 FROM workflow_steps WHERE run_id = ${runId} AND name = ${name} AND kind = 'queue'
      `.pipe(Effect.orDie);
      return rows.length > 0;
    }),
    actionsDone: Effect.fn("WorkflowStore.actionsDone")(function* (engineTag, runId) {
      // The engine's own table: it tells a result by its action, but not when it was stored.
      const rows = yield* sql<{ name: string }>`
        SELECT payload ->> '$.name' AS name FROM cluster_messages
        WHERE entity_type = ${`Workflow/${engineTag}`} AND entity_id = ${runId}
          AND tag = 'activity' AND last_reply_id IS NOT NULL
        ORDER BY last_reply_id
      `.pipe(Effect.orDie);
      return rows.map(({ name }) => name);
    }),
    steps: Effect.fn("WorkflowStore.steps")(function* (runId) {
      // A resumed run waiting to take back a held place is queued at that step again, but the
      // places it takes back together do not queue behind each other. Resumed runs go back in the
      // order of their first returning place in any pool, as `give` lets them in.
      return yield* sql<StepRow>`
        SELECT s.name, s.kind,
               CASE WHEN back.seq IS NULL THEN s.status ELSE 'running' END AS status,
               s.attempts, s.detail, s.failure_json, s.thread_id, s.environment_id, s.result_json, s.said,
               s.started_at, CASE WHEN back.seq IS NULL THEN s.ended_at END AS ended_at,
               CASE WHEN s.kind = 'queue' AND (s.status = 'running' OR back.seq IS NOT NULL) THEN (
                 SELECT COUNT(*) FROM workflow_pool_places me
                 JOIN workflow_pool_places other
                   ON other.pool = me.pool
                   AND ((other.state = 'returning' AND (me.state = 'queued'
                     OR (me.state = 'returning' AND other.run_id != me.run_id
                       AND (SELECT MIN(seq) FROM workflow_pool_places
                            WHERE run_id = other.run_id AND state = 'returning')
                         < (SELECT MIN(seq) FROM workflow_pool_places
                            WHERE run_id = me.run_id AND state = 'returning'))))
                     OR (other.state = 'queued' AND me.state = 'queued' AND other.seq < me.seq))
                 JOIN workflow_runs r ON r.run_id = other.run_id AND r.status != 'paused'
                 WHERE me.run_id = s.run_id AND me.name = s.name
               ) END AS ahead
        FROM workflow_steps s
        LEFT JOIN workflow_pool_places back
          ON s.kind = 'queue' AND back.run_id = s.run_id AND back.name = s.name
          AND back.state IN ('returning', 'back')
        WHERE s.run_id = ${runId} ORDER BY s.started_at, s.rowid
      `.pipe(Effect.orDie);
    }),
    referenceNoted: Effect.fn("WorkflowStore.referenceNoted")(function* (runId, step, reference) {
      const at = yield* now;
      const addressJson = jsonText(reference.address);
      const title = cutGraphemes((yield* secrets).text(reference.title), REFERENCE_TITLE_KEPT);
      const changed = yield* sql
        .withTransaction(
          Effect.gen(function* () {
            const rows = yield* sql<ReferenceRow>`
              SELECT kind, key, address_json, title, url, state, steps_json, origin
              FROM workflow_run_references
              WHERE run_id = ${runId} AND kind = ${reference.kind} AND key = ${reference.key}
            `;
            const row = rows[0];
            if (row === undefined) {
              yield* sql`
                INSERT INTO workflow_run_references (
                  run_id, kind, key, address_json, title, url, state, steps_json, origin, noted_at
                ) VALUES (
                  ${runId}, ${reference.kind}, ${reference.key}, ${addressJson}, ${title},
                  ${reference.url ?? null}, ${reference.state ?? null},
                  ${jsonText(step === null ? [] : [step])}, ${step === null ? "trigger" : "step"},
                  ${at}
                )
              `;
              yield* subjectLearned(runId, reference, title, reference.url ?? null);
              return true;
            }
            const steps = jsonValue(row.steps_json) as ReadonlyArray<string>;
            const next = {
              address_json: addressJson,
              title: title === "" ? row.title : title,
              url: reference.url ?? row.url,
              state: reference.state ?? row.state,
              steps_json:
                step === null || steps.includes(step) ? row.steps_json : jsonText([...steps, step]),
            };
            // A touch that says nothing new is no change, so a look every minute costs no list.
            if (
              next.address_json === row.address_json &&
              next.title === row.title &&
              next.url === row.url &&
              next.state === row.state &&
              next.steps_json === row.steps_json
            ) {
              return false;
            }
            yield* sql`
              UPDATE workflow_run_references
              SET address_json = ${next.address_json}, title = ${next.title}, url = ${next.url},
                  state = ${next.state}, steps_json = ${next.steps_json}
              WHERE run_id = ${runId} AND kind = ${reference.kind} AND key = ${reference.key}
            `;
            yield* subjectLearned(runId, reference, next.title, next.url);
            return true;
          }),
        )
        .pipe(stored, Effect.orDie);
      if (changed) yield* PubSub.publish(changes, runId);
    }),
    references: Effect.fn("WorkflowStore.references")(function* (runId) {
      const rows = yield* sql<ReferenceRow>`
        SELECT kind, key, address_json, title, url, state, steps_json, origin
        FROM workflow_run_references WHERE run_id = ${runId} ORDER BY rowid
      `.pipe(Effect.orDie);
      const mask = yield* secrets;
      return rows.map((row) => ({
        kind: row.kind,
        ...mask.json({
          key: row.key,
          address: jsonValue(row.address_json),
          title: row.title,
          url: row.url,
          state: row.state,
        }),
        steps: jsonValue(row.steps_json) as ReadonlyArray<string>,
        origin: row.origin,
      }));
    }),
  });
});

export const layer = Layer.effect(WorkflowStore, make);
