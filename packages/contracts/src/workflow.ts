import * as Schema from "effect/Schema";

import { PositiveInt } from "./baseSchemas.ts";
import { IssueRef } from "./issue.ts";
import { PullRequestRef } from "./pullRequest.ts";

export const WorkflowRunStatus = Schema.Literals([
  "running",
  "waiting",
  "paused",
  "completed",
  "stopped",
  /** Ended by the workflow as not its to do. Lists leave these out unless asked. */
  "skipped",
  "cancelled",
]);
export type WorkflowRunStatus = typeof WorkflowRunStatus.Type;

/**
 * The one thing a run is about, as the workflow declared it: an issue, a pull request, a thread
 * or a web address. Its `kind`, `key` and `address` read as a `WorkflowRunReference`'s.
 */
export const WorkflowRunSubject = Schema.Struct({
  kind: Schema.String,
  key: Schema.String,
  address: Schema.Json,
  /** Empty until something that touched it knew its title. */
  title: Schema.String,
  url: Schema.NullOr(Schema.String),
});
export type WorkflowRunSubject = typeof WorkflowRunSubject.Type;

/**
 * Where a run is, in a line: how many of its steps finished and failed, and the step it is on
 * now. Lists draw progress from it without reading each run's steps.
 */
export const WorkflowRunProgress = Schema.Struct({
  done: Schema.Number,
  failed: Schema.Number,
  /** The step started last, with what kind it is and where it stands. */
  step: Schema.NullOr(
    Schema.Struct({
      name: Schema.String,
      kind: Schema.String,
      status: Schema.String,
      startedAt: Schema.String,
    }),
  ),
  /** What is known of the step that failed last, for a list to say it. The step has the rest. */
  failure: Schema.optionalKey(
    Schema.Struct({
      code: Schema.String,
      service: Schema.optionalKey(Schema.String),
      unsure: Schema.optionalKey(Schema.Boolean),
    }),
  ),
});
export type WorkflowRunProgress = typeof WorkflowRunProgress.Type;

export const WorkflowRun = Schema.Struct({
  runId: Schema.String,
  workflow: Schema.String,
  version: Schema.Number,
  title: Schema.String,
  status: WorkflowRunStatus,
  /** Why it is paused, what it waits on, or how it ended. */
  detail: Schema.NullOr(Schema.String),
  result: Schema.NullOr(Schema.Json),
  /** How many times in a row it has been paused by a failing step. */
  pauses: Schema.Number,
  /** Its version is no longer registered, so it cannot go on until that version is back. */
  retired: Schema.Boolean,
  /** When a paused run is resumed without anyone asking; null when it waits for a person. */
  resumesAt: Schema.NullOr(Schema.String),
  /** The run that invoked this one and waits for it; null for a run started by itself. */
  parentRunId: Schema.NullOr(Schema.String),
  /** The step of that run this one was invoked as. */
  parentStep: Schema.NullOr(Schema.String),
  /** What the workflow tagged the run with, for filtering. Absent for a run with no tags. */
  tags: Schema.optional(Schema.Array(Schema.String)),
  /** What the run is about. Absent for a run that declared nothing. */
  subject: Schema.optional(WorkflowRunSubject),
  /** In lists only: where the run is. Absent for a run with no steps yet. */
  progress: Schema.optional(WorkflowRunProgress),
  startedAt: Schema.String,
  updatedAt: Schema.String,
  endedAt: Schema.NullOr(Schema.String),
});
export type WorkflowRun = typeof WorkflowRun.Type;

/**
 * Why a step failed, as data: a client says it in its own language and offers what to do about it.
 * Only a step that knows gives one.
 */
export const WorkflowStepFailure = Schema.Struct({
  /** Such as `disconnected` or `missingItem`. Read as text: a newer server may add one. */
  code: Schema.String,
  /** The tracker, the host or the app, by kind: `linear`, `github`. */
  service: Schema.optional(Schema.String),
  account: Schema.optional(Schema.String),
  /** The project the step works in. */
  project: Schema.optional(Schema.String),
  /** What is missing or does not fit: the name of a state, of a workflow, the text of a value. */
  name: Schema.optional(Schema.String),
  /** The text the step was going to write. */
  writes: Schema.optional(Schema.String),
  /** Why the service turned the write down, in its own words and language. */
  said: Schema.optional(Schema.String),
  /** The write was sent and no answer said whether it went through. */
  unsure: Schema.optional(Schema.Boolean),
  /** With `unsure`: a next try does nothing twice. Unsaid, a person looks in the service first. */
  checkable: Schema.optional(Schema.Boolean),
  /** With `checkable`: it makes the same change again, which cannot be looked for first. */
  repeats: Schema.optional(Schema.Boolean),
  /**
   * With `unsure`: nothing after the step needs what it gives, so a person who finds it done may
   * say so with `isStepDone` of `WorkflowRunResumeInput`.
   */
  skippable: Schema.optional(Schema.Boolean),
  /** With `mayStillWork`: the machine is not asked to stop it, as its turn there is not known. */
  notAsked: Schema.optional(Schema.Boolean),
  /** With `agentMachineOff`: the machine never confirmed that the agent got its instructions. */
  notConfirmed: Schema.optional(Schema.Boolean),
  /** What the step was to write can be corrected for this run, with `automations.fixStep`. */
  fixable: Schema.optional(Schema.Boolean),
  /**
   * With `badPayload`: the fields of the workflow `name` that were given nothing, those given
   * something else than they take, and, when what was given has none of its fields, those it takes.
   * Only names the workflow declares, never what was given.
   */
  misfit: Schema.optional(
    Schema.Struct({
      missing: Schema.Array(Schema.String),
      wrong: Schema.Array(Schema.String),
      takes: Schema.Array(Schema.String),
    }),
  ),
});
export type WorkflowStepFailure = typeof WorkflowStepFailure.Type;

export const WorkflowStep = Schema.Struct({
  name: Schema.String,
  // A sleep's `detail` is when it wakes, as an ISO time. A `queue` step waits for a place in a pool.
  kind: Schema.Literals(["step", "wait", "agent", "ask", "sleep", "queue"]),
  status: Schema.Literals(["running", "completed", "failed"]),
  attempts: Schema.Number,
  detail: Schema.NullOr(Schema.String),
  /** With `failed`, why, for a step that says it as data. */
  failure: Schema.optional(WorkflowStepFailure),
  /** The thread an agent step ran in. */
  threadId: Schema.NullOr(Schema.String),
  /** The linked environment that thread is in; null when it is this one. */
  environmentId: Schema.NullOr(Schema.String),
  /** What it produced: a step's value, an agent's data or reply, the answer to a question. */
  result: Schema.NullOr(Schema.Json),
  /** What an agent said in closing, when its result is data and not that reply. */
  said: Schema.NullOr(Schema.String),
  /** For a `queue` step still waiting, how many asked for a place in its pool before it. */
  ahead: Schema.optional(Schema.Number),
  startedAt: Schema.String,
  endedAt: Schema.NullOr(Schema.String),
});
export type WorkflowStep = typeof WorkflowStep.Type;

/** A question a run asked. Answer it with a signal to its run and name. */
export const WorkflowQuestion = Schema.Struct({
  runId: Schema.String,
  name: Schema.String,
  /** What `ask` was given: a title, the choices, and data to lay out. */
  request: Schema.Json,
  /** The kind of question its workflow declared for it. Absent for a question asked without one. */
  kind: Schema.optional(Schema.String),
  askedAt: Schema.String,
  /** The run's latest agent thread, for talking it through before answering. */
  thread: Schema.NullOr(
    Schema.Struct({ threadId: Schema.String, environmentId: Schema.NullOr(Schema.String) }),
  ),
});
export type WorkflowQuestion = typeof WorkflowQuestion.Type;

/** Where a workflow takes requests. `path` holds the hook's secret. */
export const WorkflowHook = Schema.Struct({
  workflow: Schema.String,
  name: Schema.String,
  path: Schema.String,
});
export type WorkflowHook = typeof WorkflowHook.Type;

/** A workflow this server has registered, at its newest version, and what starts it. */
export const WorkflowSummary = Schema.Struct({
  name: Schema.String,
  version: Schema.Number,
  /** In words: "every 1h", "daily at 09:00", "webhook issues". Empty when only started by hand. */
  triggers: Schema.Array(Schema.String),
  /** The kinds of question it declares, in that order, each with its label. Absent when none. */
  asks: Schema.optional(Schema.Array(Schema.Struct({ kind: Schema.String, label: Schema.String }))),
  /** The file that defines it. Absent for one made of an automation, and on an older server. */
  file: Schema.optionalKey(Schema.String),
  /** Set when that file has a problem: what runs is the last version of it that loaded. */
  hasProblem: Schema.optionalKey(Schema.Boolean),
  /** Set, with `file` left out, when that file was deleted while a run of it was not over. */
  isFileGone: Schema.optionalKey(Schema.Boolean),
});
export type WorkflowSummary = typeof WorkflowSummary.Type;

/** Something wrong with the definitions: in `file` when it is one file's, at `line` when it names one. */
export const WorkflowDefinitionProblem = Schema.Struct({
  message: Schema.String,
  file: Schema.optional(Schema.String),
  line: Schema.optional(Schema.Number),
  /** Set when the change would drop a version that so many of its runs still need. */
  neededBy: Schema.optionalKey(
    Schema.Struct({ workflow: Schema.String, version: Schema.Number, runs: Schema.Number }),
  ),
});
export type WorkflowDefinitionProblem = typeof WorkflowDefinitionProblem.Type;

/** Which loading of the definitions file is running, and what is wrong with the file now. */
export const WorkflowDefinitionState = Schema.Struct({
  /** Goes up whenever the file is loaded or found wrong, so a client knows to read it again. */
  revision: Schema.Number,
  /** Why the file on disk is not what runs. The last version that loaded keeps running. */
  problem: Schema.NullOr(Schema.String),
});

export const WorkflowDefinitionFile = Schema.Struct({
  name: Schema.String,
  /** The file as it is on disk, which is not what runs while it has problems. */
  source: Schema.String,
  /** The workflows its last good version defines, each as `name@version`. */
  workflows: Schema.Array(Schema.String),
  problems: Schema.Array(WorkflowDefinitionProblem),
});
export type WorkflowDefinitionFile = typeof WorkflowDefinitionFile.Type;

/** The files that define this server's workflows. */
export const WorkflowDefinitionFiles = Schema.Struct({
  /** The folder the files are in. */
  directory: Schema.String,
  /** The server was pointed at one file: no file can be added beside it or taken away. */
  single: Schema.Boolean,
  files: Schema.Array(WorkflowDefinitionFile),
  /** What is wrong between files, such as one workflow defined in two of them. */
  problems: Schema.Array(WorkflowDefinitionProblem),
  ...WorkflowDefinitionState.fields,
});
export type WorkflowDefinitionFiles = typeof WorkflowDefinitionFiles.Type;

export const WorkflowDefinitionGetInput = Schema.Struct({});
/** A file by its name in the folder. Saving a name that is not there yet makes the file. */
export const WorkflowDefinitionSaveInput = Schema.Struct({
  name: Schema.String,
  source: Schema.String,
  /**
   * The text on disk that `source` was written over, empty for a file that was not there. Another
   * one on disk refuses the save. A client from before it leaves it out, and always writes.
   */
  from: Schema.optionalKey(Schema.String),
});
export const WorkflowDefinitionDeleteInput = Schema.Struct({ name: Schema.String });
export const WorkflowDefinitionChangeResult = Schema.Struct({
  /** The file was written or deleted. */
  changed: Schema.Boolean,
  /** Empty when the change is what runs now. With `changed`, why it does not run yet. */
  problems: Schema.Array(WorkflowDefinitionProblem),
  /** Refused, as the file is no longer the one it was written over: its text now, empty when gone. */
  onDisk: Schema.optionalKey(Schema.String),
});
export type WorkflowDefinitionChangeResult = typeof WorkflowDefinitionChangeResult.Type;

/** One file of the workflows folder as a person reads it before letting the server run it. */
export const WorkflowReviewedFile = Schema.Struct({
  name: Schema.String,
  /** Its text, the start of it with `isCut`. Null when it cannot be read; it runs once it can. */
  source: Schema.NullOr(Schema.String),
  /** There is more in the file than `source` shows. */
  isCut: Schema.Boolean,
  /** Where the file really is, when its name in the folder is a link. */
  linksTo: Schema.NullOr(Schema.String),
});
export type WorkflowReviewedFile = typeof WorkflowReviewedFile.Type;

/** The code a server would run as workflows, and whether a person lets it. Reading it runs none. */
export const WorkflowFilesReview = Schema.Struct({
  isAllowed: Schema.Boolean,
  /** The organization that keeps workflows off here, so nobody can allow them. */
  offBy: Schema.NullOr(Schema.String),
  directory: Schema.String,
  /** Where the folder really is, when `directory` goes through a link. */
  directoryLinksTo: Schema.NullOr(Schema.String),
  /** The server was pointed at one file: no other file in the folder runs. */
  single: Schema.Boolean,
  files: Schema.Array(WorkflowReviewedFile),
  /** Runs these files left unfinished, which go on once allowed. Null when not known. */
  unfinishedRuns: Schema.NullOr(Schema.Number),
  /** Names exactly these files and texts. Null when the folder cannot be read. */
  digest: Schema.NullOr(Schema.String),
});
export type WorkflowFilesReview = typeof WorkflowFilesReview.Type;

export const WorkflowFilesReviewInput = Schema.Struct({});
/** `digest` is of the review the person read: anything else since is not allowed unseen. */
export const WorkflowFilesAllowInput = Schema.Struct({ digest: Schema.String });
export const WorkflowFilesStopInput = Schema.Struct({});

/**
 * What waits on a person that the list leaves out: it holds only the newest runs paused or with a
 * question open. `WorkflowCounts` counts them all.
 */
export const WorkflowRunsUnlisted = Schema.Struct({
  runs: Schema.Number,
  questions: Schema.Number,
});
export type WorkflowRunsUnlisted = typeof WorkflowRunsUnlisted.Type;

/** What a client shows of workflows: recent runs, newest first, and the questions still open. */
export const WorkflowRunsSnapshot = Schema.Struct({
  workflows: Schema.Array(WorkflowSummary),
  /** In a list, a large `result` is cut to its first line; the run alone has all of it. */
  runs: Schema.Array(WorkflowRun),
  questions: Schema.Array(WorkflowQuestion),
  definition: Schema.optional(WorkflowDefinitionState),
  /** Absent when the list leaves nothing out. */
  unlisted: Schema.optional(WorkflowRunsUnlisted),
});

/** How much is going on, for a badge that must not cost a list of runs to keep current. */
export const WorkflowCounts = Schema.Struct({
  /** Open questions and paused runs: what waits on a person. */
  needsYou: Schema.Number,
  /** Runs that have not ended. */
  active: Schema.Number,
  /** Runs there have ever been, so a client knows whether workflows are in use at all. */
  total: Schema.Number,
});
export type WorkflowCounts = typeof WorkflowCounts.Type;
export type WorkflowRunsSnapshot = typeof WorkflowRunsSnapshot.Type;

/** What changed in the runs list since the last frame a watcher was sent. */
export const WorkflowRunsChange = Schema.TaggedStruct("changed", {
  /** Runs new to the list or different from what was last sent. */
  runs: Schema.Array(WorkflowRun),
  /** Runs that left the list. */
  removed: Schema.Array(Schema.String),
  /** Questions newly asked or different from what was last sent. */
  questions: Schema.Array(WorkflowQuestion),
  /** Questions no longer open, by run and question name. */
  closed: Schema.Array(Schema.Struct({ runId: Schema.String, name: Schema.String })),
  /** What the list leaves out now. Absent when it leaves nothing out. */
  unlisted: Schema.optional(WorkflowRunsUnlisted),
});

/**
 * A frame of `workflows.subscribe`: the whole list, or with `changes` asked for, what changed
 * since the last frame. A server older than `changes` ignores it and sends whole lists.
 */
export const WorkflowRunsUpdate = Schema.Union([WorkflowRunsSnapshot, WorkflowRunsChange]);
export type WorkflowRunsUpdate = typeof WorkflowRunsUpdate.Type;

/** The list once `update` is applied, in the order the server lists runs: newest first. */
export function applyWorkflowRunsUpdate(
  snapshot: WorkflowRunsSnapshot | undefined,
  update: WorkflowRunsUpdate,
): WorkflowRunsSnapshot {
  if (!("_tag" in update)) return update;
  const { unlisted: _, ...base } = snapshot ?? { workflows: [], runs: [], questions: [] };
  // Stable sorts, so entries of the same moment keep the order they were sent in.
  const runs = merged(base.runs, update.runs, update.removed, (run) => run.runId).sort(
    (left, right) =>
      left.startedAt === right.startedAt ? 0 : left.startedAt < right.startedAt ? 1 : -1,
  );
  const questions = merged(
    base.questions,
    update.questions,
    update.closed.map(workflowQuestionKey),
    workflowQuestionKey,
  ).sort(
    (left, right) =>
      // As the server orders them, so a question added later sits where a whole list puts it.
      byText(left.askedAt, right.askedAt) ||
      byText(left.runId, right.runId) ||
      byText(left.name, right.name),
  );
  return {
    ...base,
    runs,
    questions,
    ...(update.unlisted === undefined ? {} : { unlisted: update.unlisted }),
  };
}

const byText = (left: string, right: string) => (left === right ? 0 : left < right ? -1 : 1);

/** What names an open question: one run asks one question of a name at a time. */
export const workflowQuestionKey = (question: { readonly runId: string; readonly name: string }) =>
  JSON.stringify([question.runId, question.name]);

/** `held` with `changed` put in place of their earlier versions and `gone` left out. */
function merged<A>(
  held: ReadonlyArray<A>,
  changed: ReadonlyArray<A>,
  gone: ReadonlyArray<string>,
  key: (entry: A) => string,
): Array<A> {
  const fresh = new Map(changed.map((entry) => [key(entry), entry]));
  const left = new Set(gone);
  const kept = held.flatMap((entry) => {
    const id = key(entry);
    if (left.has(id)) return [];
    const next = fresh.get(id);
    fresh.delete(id);
    return [next ?? entry];
  });
  return [...fresh.values(), ...kept];
}

export const WorkflowRunsSubscribeInput = Schema.Struct({
  /** Send what changed after the first list instead of the whole list every time. */
  changes: Schema.optionalKey(Schema.Boolean),
});

export const WorkflowRunGetInput = Schema.Struct({ runId: Schema.String });

/**
 * Runs whose subject is at the web address `subject`, or is the `issue` or `pullRequest` given:
 * a listing and an item's own view do not always write one item's address the same way.
 */
export const WorkflowRunsAboutInput = Schema.Struct({
  subject: Schema.String,
  issue: Schema.optionalKey(IssueRef),
  pullRequest: Schema.optionalKey(PullRequestRef),
});
export type WorkflowRunsAboutInput = typeof WorkflowRunsAboutInput.Type;
/** Those runs, newest first and 500 at most, with the questions they have open. */
export const WorkflowRunsAbout = Schema.Struct({
  runs: Schema.Array(WorkflowRun),
  questions: Schema.Array(WorkflowQuestion),
});
export type WorkflowRunsAbout = typeof WorkflowRunsAbout.Type;

/**
 * Where a run stands in its workflow's history, which goes from the greatest place to the least,
 * compared as text. A page starts and ends on one. Written as the place of an automation's run, so
 * a client pages through both alike.
 */
export const workflowHistoryPlace = (run: Pick<WorkflowRun, "runId" | "startedAt">) =>
  `${run.startedAt} run:${run.runId}`;

const WorkflowHistoryPlace = Schema.String.check(Schema.isMaxLength(500));

export const WorkflowHistoryInput = Schema.Struct({
  workflow: Schema.String,
  /** `next` of the page before; absent for the latest. */
  before: Schema.optionalKey(WorkflowHistoryPlace),
  /**
   * The last place of the page, its own run included. One that no longer fits `limit` gives the
   * first half, and `next` says where the rest starts.
   */
  until: Schema.optionalKey(WorkflowHistoryPlace),
  limit: Schema.optionalKey(PositiveInt.check(Schema.isLessThanOrEqualTo(100))),
  /** With the runs it skipped as not its to do. One that another run invoked is always there. */
  withSkipped: Schema.optionalKey(Schema.Boolean),
});
export type WorkflowHistoryInput = typeof WorkflowHistoryInput.Type;

/** Every run kept of one workflow, the latest first, a page at a time. */
export const WorkflowHistoryResult = Schema.Struct({
  /** As in a list, a large `result` is cut to its first line. */
  entries: Schema.Array(WorkflowRun),
  /** Where the next page starts; null when nothing more comes, before `until` if there is one. */
  next: Schema.NullOr(Schema.String),
  /** How many runs it skipped are kept, whether they are on the page or not. */
  skipped: Schema.Number,
});
export type WorkflowHistoryResult = typeof WorkflowHistoryResult.Type;

/**
 * Something a run touched: an issue, a pull request, or a kind added later. `kind` is open, so a
 * client shows a kind it does not know by its title and `url`. `key` is the thing's identity in
 * its kind; `address` is whatever that kind needs to open it.
 */
export const WorkflowRunReference = Schema.Struct({
  ...WorkflowRunSubject.fields,
  /** A word for where it stands, such as `open`, `merged` or `closed`. */
  state: Schema.NullOr(Schema.String),
  /** The steps that touched it, in the order they first did. */
  steps: Schema.Array(Schema.String),
  origin: Schema.Literals(["trigger", "step"]),
});
export type WorkflowRunReference = typeof WorkflowRunReference.Type;

/**
 * The kinds of reference runs record today. `address` is an `IssueRef`, a `PullRequestRef`,
 * `{ threadId }` or `{ url }`.
 */
export const WorkflowReferenceKind = {
  issue: "issue",
  pullRequest: "pullRequest",
  thread: "thread",
  url: "url",
} as const;
export const WorkflowIssueAddress = IssueRef;
export const WorkflowPullRequestAddress = PullRequestRef;

export const WorkflowPausedBelow = Schema.Struct({
  step: Schema.String,
  workflow: Schema.String,
  runId: Schema.String,
});
export type WorkflowPausedBelow = typeof WorkflowPausedBelow.Type;

/** One run with its steps, in the order they started, and what it touched. */
export const WorkflowRunDetail = Schema.Struct({
  run: WorkflowRun,
  steps: Schema.Array(WorkflowStep),
  references: Schema.Array(WorkflowRunReference),
  /** The questions it has open, for a run the list leaves out. Absent from an older server. */
  questions: Schema.optional(Schema.Array(WorkflowQuestion)),
  /** Summaries of the runs it directly invoked, including runs the list leaves out. */
  children: Schema.optional(Schema.Array(WorkflowRun)),
  /**
   * The runs below it, at any depth, paused until a person resumes them, each with the step of this
   * run that waits for it. Absent when there are none, and from an older server.
   */
  pausedBelow: Schema.optional(Schema.Array(WorkflowPausedBelow)),
});
export type WorkflowRunDetail = typeof WorkflowRunDetail.Type;

/** A person's answer to a `WorkflowQuestion`: one of its choices and, if they gave one, why. */
export const WorkflowAnswerInput = Schema.Struct({
  runId: Schema.String,
  name: Schema.String,
  choice: Schema.String,
  reason: Schema.optional(Schema.String),
});

export const WorkflowRunResumeInput = Schema.Struct({
  runId: Schema.String,
  /** The `updatedAt` of the pause to resume: once the run went on from it, nothing is done. */
  pausedAt: Schema.optional(Schema.String),
  /**
   * The person found the failed step done: the run goes on after it, without doing it. Only for
   * the pause at `pausedAt`, on a failure that is `skippable`.
   */
  isStepDone: Schema.optional(Schema.Boolean),
  /**
   * Whether the person was told that the failed step may be done already. False, a step nothing can
   * check is not done again. A client from before does not say, and is told as it asks.
   */
  isDoubtShown: Schema.optional(Schema.Boolean),
});

export const WorkflowRunCancelInput = Schema.Struct({
  runId: Schema.String,
  reason: Schema.optional(Schema.String),
  /** The `updatedAt` of the pause to stop it at: once the run went on from it, nothing is done. */
  pausedAt: Schema.optional(Schema.String),
});

/** Its owner says that the agent of this step, which may still be at work, has stopped. */
export const WorkflowStepStoppedInput = Schema.Struct({
  runId: Schema.String,
  step: Schema.String,
});

/** Nothing was done: the run went on from the pause it was asked for, or ended since. */
export class WorkflowMovedOnError extends Schema.TaggedError<WorkflowMovedOnError>()(
  "WorkflowMovedOnError",
  {},
) {
  override get message(): string {
    return "The run went on in the meantime, so nothing was done.";
  }
}

/** The step stays open: a turn its owner cannot know of may be starting, and is stopped first. */
export class WorkflowStepStartingError extends Schema.TaggedError<WorkflowStepStartingError>()(
  "WorkflowStepStartingError",
  {},
) {
  override get message(): string {
    return "The bot of this step may be starting there right now, so the step was not closed. Try again in a minute.";
  }
}

/** Nothing was done: the failed step may be done already, and the person was not told so. */
export class WorkflowDoubtError extends Schema.TaggedError<WorkflowDoubtError>()(
  "WorkflowDoubtError",
  { pausedAt: Schema.String },
) {
  override get message(): string {
    return "This step may already be done, so the run was not resumed. Look in its service first: if it is there, resuming does it a second time.";
  }
}

export class WorkflowRequestError extends Schema.TaggedError<WorkflowRequestError>()(
  "WorkflowRequestError",
  {
    message: Schema.String,
    /** The question took another answer, so this one was not. A server from before never says so. */
    isAnswered: Schema.optional(Schema.Boolean),
    /** The question ended without an answer, and takes none. A server from before never says so. */
    isClosed: Schema.optional(Schema.Boolean),
    /**
     * The run cannot go on now, so the answer was not taken and the question stays open: its
     * workflow is not loaded yet, or cannot be. A server from before never says so.
     */
    isLoading: Schema.optional(Schema.Boolean),
    isStuck: Schema.optional(Schema.Boolean),
  },
) {}

/**
 * Kept in the database as why a run is paused, and what an app knows such a run by, to say it in
 * the language of who reads it. Changing it leaves the runs already kept in English.
 */
export const WORKFLOW_RUN_CUT_OFF =
  "Yunoo could not load the version of this workflow for a while, and this run was cut off. It does not go on by itself: resume it where it was, or stop it.";
