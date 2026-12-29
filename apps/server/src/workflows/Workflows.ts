import {
  type WorkflowCounts,
  type WorkflowHistoryInput,
  type WorkflowHistoryResult,
  type WorkflowHook,
  WorkflowQuestion,
  type WorkflowPausedBelow,
  type WorkflowRunReference,
  type WorkflowRunsAboutInput,
  applyWorkflowRunsUpdate,
  type WorkflowRunsSnapshot,
  type WorkflowRunsUpdate,
  WorkflowDoubtError,
} from "@yunoo/contracts";
import * as Context from "effect/Context";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import type { WebhookRequest } from "./triggers.ts";
import type { WorkflowDefinition } from "./workflow.ts";
import type * as WorkflowStore from "./WorkflowStore.ts";

/** Hook ids of workflows start with this; a scheduled task's hook id never does. */
export const HOOK_PREFIX = "wf-";

// The dot between the two parts is never in either, so no two hooks share an id.
const hookPart = (part: string) => encodeURIComponent(part).replaceAll(".", "%2E");
/** The id of the hook `name` of `workflow`, which its URL and its secret are kept by. */
export const hookId = (workflow: string, name: string) =>
  `${HOOK_PREFIX}${hookPart(workflow)}.${hookPart(name)}`;

export class WorkflowNotRegisteredError extends Schema.TaggedError<WorkflowNotRegisteredError>()(
  "WorkflowNotRegisteredError",
  {
    workflow: Schema.String,
    version: Schema.optional(Schema.Number),
    /** A run that is there already asked for it, to go on. */
    ofRun: Schema.optional(Schema.Literal(true)),
  },
) {
  override get message(): string {
    // Whoever reads it sees the run, and the workflow of an automation is named by an id.
    if (this.ofRun)
      return "This run cannot go on for now: its version cannot run. It stays paused.";
    return this.version === undefined
      ? `No workflow named ${this.workflow} is registered.`
      : `Version ${this.version} of workflow ${this.workflow} is not registered.`;
  }
}

export class WorkflowRunNotFoundError extends Schema.TaggedError<WorkflowRunNotFoundError>()(
  "WorkflowRunNotFoundError",
  { runId: Schema.String },
) {
  override get message(): string {
    return `Workflow run ${this.runId} was not found.`;
  }
}

/**
 * Whether a workflow that an engine is not given may exist all the same: what defines it could not
 * be read, or the engine only stands in for one that did not start. It is not taken for removed.
 */
export const MayExist = Context.Reference<(workflow: string) => boolean>(
  "yunoo/workflows/MayExist",
  { defaultValue: () => () => false },
);

export class WorkflowInputError extends Schema.TaggedError<WorkflowInputError>()(
  "WorkflowInputError",
  {
    problem: Schema.String,
    /** The same start would be refused again, whatever the state of the engine. */
    final: Schema.optional(Schema.Literal(true)),
  },
) {
  override get message(): string {
    return this.problem;
  }
}

/** Why an answer is refused when its question took another one. */
export const ANSWERED_ALREADY =
  "This question already has another answer, so this one was not taken.";
/** Why an answer is refused when its question ended without one: withdrawn, expired or cancelled. */
export const QUESTION_CLOSED = "This question is closed, so the answer was not taken.";

/** An answer to a run that cannot go on now: it was not taken, and the question stays open. */
export class WorkflowAnswerHeldError extends Schema.TaggedError<WorkflowAnswerHeldError>()(
  "WorkflowAnswerHeldError",
  {
    workflow: Schema.String,
    /** Its version may only not be loaded yet: it is read again by itself, in a moment. */
    isLoading: Schema.Boolean,
  },
) {
  override get message(): string {
    return this.isLoading
      ? "Your answer was not taken: the version this run follows is not loaded yet. Answer again in a moment."
      : "Your answer was not taken: this run cannot go on, because the version of the workflow it follows is not loaded. Its file may be broken or gone, or workflow files may be turned off. The question stays open: answer it once the workflow is back, or stop the run.";
  }
}

/** A hook that has started as many runs as it may for now. */
export class WorkflowHookBusyError extends Schema.TaggedError<WorkflowHookBusyError>()(
  "WorkflowHookBusyError",
  { hook: Schema.String },
) {
  override get message(): string {
    return `Hook ${this.hook} has started as many runs as it may in a minute.`;
  }
}

/**
 * The server stops, or its engine went away under a delivery, and no run of it is known to be
 * stored: it is to be sent again.
 */
export class WorkflowsStoppingError extends Schema.TaggedError<WorkflowsStoppingError>()(
  "WorkflowsStoppingError",
  {},
) {
  override get message(): string {
    return "Workflows are stopping or starting again. Try again in a moment.";
  }
}

export { WorkflowQuestion };

export type WorkflowError =
  | WorkflowNotRegisteredError
  | WorkflowRunNotFoundError
  | WorkflowInputError
  | WorkflowHookBusyError;

/** Holds an action to one pause of a run, by the `updatedAt` it had: past it, nothing is done. */
export interface AtPause {
  readonly pausedAt?: string | undefined;
}

export class Workflows extends Context.Service<
  Workflows,
  {
    /** Start a run. A second start with the same key is the same run. */
    readonly start: (
      workflow: string,
      input: unknown,
      options: {
        readonly idempotencyKey: string;
        /** The run that waits for this one. A run started with a key has one parent or none. */
        readonly parent?: WorkflowStore.RunParent;
        /** The version to run, when the caller holds a definition. Without it, the newest. */
        readonly version?: number;
        /** What a new run is about. A start that finds its run already there leaves it be. */
        readonly subject?: WorkflowStore.ReferenceInput;
        /** Where the input comes from. Left out, who may read the run counts as not known. */
        readonly from?: WorkflowStore.RunSource;
      },
    ) => Effect.Effect<{ readonly runId: string }, WorkflowError>;
    /**
     * Say that something a run waits on happened. `delivered` woke a wait; `buffered` is kept for
     * a wait that has not opened yet, for `ttl` (seven days by default); `already_delivered` is a
     * retry of an id that already woke a wait, so it woke nothing.
     */
    readonly signal: (
      address: WorkflowStore.SignalAddress,
      value: Schema.Json,
      options: {
        readonly id: string;
        readonly ttl?: Duration.Input;
        /** Where the value comes from. Left out, who may read the run counts as not known. */
        readonly from?: WorkflowStore.RunSource | undefined;
        /** Who sent it, kept with an answer to a question. */
        readonly answeredBy?: string | undefined;
        /** The client session that sent it, where one did. A name is shared; this is not. */
        readonly answeredBySession?: string | undefined;
        /**
         * Refuses the signal instead of keeping it when nothing is left to take it: its question
         * is closed, or its run is over or unknown. The answer a question has is a retry of it.
         * An answer to a run that cannot go on now is refused too, and its question stays open.
         */
        readonly refusesLate?: boolean | undefined;
      },
    ) => Effect.Effect<
      "delivered" | "buffered" | "already_delivered",
      WorkflowInputError | WorkflowAnswerHeldError
    >;
    /**
     * Answer the question a run asks a person. One answer per time it is asked: the same one
     * again, a double click, changes nothing, and any other is refused. None is kept for later.
     */
    readonly answer: (
      runId: string,
      name: string,
      value: Schema.Json,
      /** Who answered, as the server knows them; kept with the answer. */
      answeredBy?: { readonly label: string; readonly sessionId?: string | undefined },
    ) => Effect.Effect<void, WorkflowInputError | WorkflowAnswerHeldError>;
    /**
     * Run a paused run's failed step again: false when it was not paused, or no longer `at`. With
     * `isStepDone`, take that step as done instead: false too when its failure is not `skippable`.
     * Fails when `isDoubtShown` is false and that step may be done already, which nothing can check.
     * `along` is written with the resume, or neither is.
     */
    readonly resume: (
      runId: string,
      at?: AtPause & {
        readonly isStepDone?: boolean | undefined;
        readonly isDoubtShown?: boolean | undefined;
        readonly along?: Effect.Effect<void> | undefined;
      },
    ) => Effect.Effect<boolean, WorkflowError | WorkflowDoubtError>;
    /**
     * Stop a run for good: false when it had ended, or went on from the pause `at`. `from` is
     * where the reason comes from, when neither the server nor its owner gives it.
     */
    readonly cancel: (
      runId: string,
      reason?: string,
      at?: AtPause & { readonly from?: WorkflowStore.RunSource },
    ) => Effect.Effect<boolean, WorkflowError>;
    /**
     * Take its owner's word that the agent of a cancelled run's step has stopped: the step closes,
     * and its machine is no longer asked.
     */
    readonly sayStopped: (
      runId: string,
      step: string,
    ) => Effect.Effect<WorkflowStore.StopSaid, WorkflowError>;
    /**
     * Cancel a run only while it waits for its workflow's `concurrency` to let it in: true once it
     * is cancelled. One that was let in, or that waits for nobody, goes on and gives false.
     */
    readonly cancelQueued: (runId: string, reason: string) => Effect.Effect<boolean, WorkflowError>;
    /**
     * End a run's open question unanswered, as its timeout would: its `ask` returns `None` and the
     * run goes on. `not_open` when the question was answered, timed out or never asked. `from` is
     * where the reason comes from, when neither the server nor its owner gives it.
     */
    readonly withdraw: (
      runId: string,
      name: string,
      options: {
        readonly by: string;
        readonly reason?: string | undefined;
        readonly from?: WorkflowStore.RunSource;
      },
    ) => Effect.Effect<"withdrawn" | "not_open", WorkflowError>;
    readonly get: (runId: string) => Effect.Effect<
      {
        readonly run: WorkflowStore.WorkflowRun;
        readonly steps: ReadonlyArray<WorkflowStore.WorkflowStep>;
        readonly references: ReadonlyArray<WorkflowRunReference>;
        /** Its open questions. */
        readonly questions: ReadonlyArray<WorkflowQuestion>;
        readonly children?: ReadonlyArray<WorkflowStore.WorkflowRun>;
        readonly pausedBelow?: ReadonlyArray<WorkflowPausedBelow>;
      },
      WorkflowRunNotFoundError | WorkflowInputError
    >;
    readonly list: (filter?: {
      readonly status?: WorkflowStore.WorkflowRunStatus;
      /** Only runs their workflow tagged with this. */
      readonly tag?: string;
      /** Only runs about this: their subject's web address, or its key, such as a thread id. */
      readonly subject?: string;
      /**
       * With `limit`, one page of a single ordered list: only runs after the run with this id.
       * A page leaves out skipped runs no other run invoked unless `status` asks for them.
       */
      readonly before?: string;
      readonly limit?: number;
    }) => Effect.Effect<ReadonlyArray<WorkflowStore.WorkflowRun>, WorkflowInputError>;
    /**
     * The runs about an item, by its web address (as `list` reads `subject`) or by the issue or
     * pull request it is, and the questions they have open, for the item's own view: the runs
     * list is the newest runs of every subject.
     */
    readonly about: (item: WorkflowRunsAboutInput) => Effect.Effect<
      {
        readonly runs: ReadonlyArray<WorkflowStore.WorkflowRun>;
        readonly questions: ReadonlyArray<WorkflowQuestion>;
      },
      WorkflowInputError
    >;
    /** Every run kept of one workflow, newest first, a page at a time: `list` stops at a limit. */
    readonly history: (
      input: WorkflowHistoryInput,
    ) => Effect.Effect<WorkflowHistoryResult, WorkflowInputError>;
    /** The run once `done` holds for it. Looks now, then on every change to the run. */
    readonly waitFor: (
      runId: string,
      done: (run: WorkflowStore.WorkflowRun) => boolean,
    ) => Effect.Effect<WorkflowStore.WorkflowRun>;
    /** The questions runs are waiting on a person to answer, oldest first. */
    readonly questions: Effect.Effect<ReadonlyArray<WorkflowQuestion>, WorkflowInputError>;
    /** What each run that has not ended is a run of, however many: no list limit applies. */
    readonly unfinished: Effect.Effect<
      ReadonlyArray<{ readonly workflow: string; readonly version: number }>
    >;
    /**
     * The runs paused until a person resumes them, below another run, with that run and the wait
     * of it they hold up, however many: no list limit applies.
     */
    readonly pausedForPerson: Effect.Effect<
      ReadonlyArray<WorkflowPausedBelow & { readonly above: string; readonly pausedAt: string }>,
      WorkflowInputError
    >;
    /** The hook URLs of the registered workflows. */
    readonly hooks: Effect.Effect<ReadonlyArray<WorkflowHook>, WorkflowInputError>;
    /**
     * Start the run a request to a hook asks for. Nothing, for a hook or token that is not known.
     * `deliveryId` names the delivery when its carrier vouches for one, so its retry is one run.
     * A hook starts a bounded number of new runs a minute and is busy past that.
     */
    readonly deliver: (delivery: {
      readonly hookId: string;
      readonly token: string;
      readonly request: WebhookRequest;
      readonly deliveryId?: string;
    }) => Effect.Effect<
      Option.Option<{ readonly runId: string }>,
      WorkflowError | WorkflowsStoppingError
    >;
    /** What workflows keep in the store under keys starting with `prefix`, for a person to see. */
    readonly stored: (
      prefix: string,
    ) => Effect.Effect<
      ReadonlyArray<{ readonly key: string; readonly value: Schema.Json }>,
      WorkflowInputError
    >;
    /** Set a key of the store from outside a run, as a person flipping a switch does. */
    readonly storeSet: (key: string, value: Schema.Json) => Effect.Effect<void, WorkflowInputError>;
    readonly storeDelete: (key: string) => Effect.Effect<void, WorkflowInputError>;
    /** Recent runs and open questions now, then what changed of them after every change. */
    readonly watch: Stream.Stream<WorkflowRunsUpdate>;
    /** How much is going on, now and again whenever a count changes. */
    readonly counts: Stream.Stream<WorkflowCounts>;
    /**
     * Deliver timeouts to waits past their deadline, drop expired mail, and resume paused runs
     * whose rest is over. Runs by itself every few seconds.
     */
    readonly sweep: Effect.Effect<void>;
  }
>()("yunoo/workflows/Workflows") {}

/** Changes what an engine runs while it is up. Absent from one that was started with nothing. */
export class LiveVersions extends Context.Service<
  LiveVersions,
  {
    /**
     * Runs `definitions` from now on, all of them or, when this fails, none of the change. A step
     * under way ends on the code it began with, once, and its run takes the new code from its next
     * step. A version left out takes no start any more, and stays until its last run is over. It
     * reads `MayExist`, as an engine that starts does.
     */
    readonly replace: (definitions: ReadonlyArray<WorkflowDefinition>) => Effect.Effect<void>;
    /** The versions it runs, by engine tag, those left out that still have runs among them. */
    readonly tags: Effect.Effect<ReadonlySet<string>>;
  }
>()("yunoo/workflows/Workflows/LiveVersions") {}

const refuse = Effect.fn("Workflows.disabled")(function* () {
  return yield* new WorkflowInputError({
    problem:
      "This server defines no workflows yet. Add a file to the workflows folder of its Yunoo home.",
  });
});

/** The service with nothing registered and no engine behind it. */
export const disabled = Workflows.of({
  start: refuse,
  signal: refuse,
  answer: refuse,
  resume: refuse,
  cancel: refuse,
  sayStopped: refuse,
  cancelQueued: refuse,
  withdraw: refuse,
  get: Effect.fn("Workflows.get")(function* (runId) {
    return yield* new WorkflowRunNotFoundError({ runId });
  }),
  list: Effect.fn("Workflows.list")(function* () {
    return yield* Effect.succeed<ReadonlyArray<WorkflowStore.WorkflowRun>>([]);
  }),
  about: Effect.fn("Workflows.about")(function* () {
    return yield* Effect.succeed({ runs: [], questions: [] });
  }),
  history: Effect.fn("Workflows.history")(function* () {
    return yield* Effect.succeed({ entries: [], next: null, skipped: 0 });
  }),
  waitFor: Effect.fn("Workflows.waitFor")(function* () {
    return yield* Effect.never;
  }),
  questions: Effect.succeed([]),
  unfinished: Effect.succeed([]),
  pausedForPerson: Effect.succeed([]),
  hooks: Effect.succeed([]),
  deliver: Effect.fn("Workflows.deliver")(function* () {
    return yield* Effect.succeed(Option.none<{ readonly runId: string }>());
  }),
  stored: Effect.fn("Workflows.stored")(function* () {
    return yield* Effect.succeed<ReadonlyArray<{ key: string; value: Schema.Json }>>([]);
  }),
  storeSet: refuse,
  storeDelete: refuse,
  watch: Stream.concat(Stream.make({ workflows: [], runs: [], questions: [] }), Stream.never),
  counts: Stream.concat(Stream.make({ needsYou: 0, active: 0, total: 0 }), Stream.never),
  sweep: Effect.void,
});
export const layerDisabled = Layer.succeed(Workflows, disabled);

/** What `watch` sends, as the whole list every time: for a client that did not ask for changes. */
export const wholeLists = (updates: Stream.Stream<WorkflowRunsUpdate>) =>
  updates.pipe(
    Stream.mapAccum(
      (): WorkflowRunsSnapshot | undefined => undefined,
      (list, update) => {
        const next = applyWorkflowRunsUpdate(list, update);
        return [next, [next]] as const;
      },
    ),
  );

export const OFF =
  "Workflows are off on this server. Only a person can allow them: ask the user to choose “Open workflow files” in the command palette of Yunoo, on the web or on desktop, and to read what it says there.";

const refuseOff = Effect.fn("Workflows.off")(function* () {
  return yield* new WorkflowInputError({ problem: OFF });
});

/**
 * The service while workflows are off: every request is refused, and a hook answers as one that
 * is not there.
 */
export const off = Workflows.of({
  ...disabled,
  start: refuseOff,
  signal: refuseOff,
  answer: refuseOff,
  resume: refuseOff,
  cancel: refuseOff,
  sayStopped: refuseOff,
  cancelQueued: refuseOff,
  withdraw: refuseOff,
  get: refuseOff,
  list: refuseOff,
  about: refuseOff,
  history: refuseOff,
  questions: refuseOff(),
  pausedForPerson: refuseOff(),
  hooks: refuseOff(),
  stored: refuseOff,
  storeSet: refuseOff,
  storeDelete: refuseOff,
});
