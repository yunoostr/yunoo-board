import {
  OrchestratorMcpFailure,
  type ThreadId,
  type WorkflowQuestion,
  type WorkflowRun,
  type WorkflowStep,
} from "@yunoo/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";

import { AUTOMATION_PREFIX } from "../../../automations/Automations.ts";
import * as RunAppData from "../../../composio/RunAppData.ts";
import * as Workflows from "../../../workflows/Workflows.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { WORKFLOW_READ_ACTIONS, WorkflowToolkit } from "./tools.ts";

const invalid = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });
const required = <A>(value: A | undefined, name: string) =>
  value === undefined
    ? Effect.fail(invalid(`This action needs \`${name}\`.`))
    : Effect.succeed(value);
const refused = (error: { readonly message: string }) => invalid(error.message);
const ownerOnly = invalid(
  "An automation's runs are started, answered, resumed and stopped by its owner, in the app.",
);
const isRead = (action: string): action is (typeof WORKFLOW_READ_ACTIONS)[number] =>
  (WORKFLOW_READ_ACTIONS as ReadonlyArray<string>).includes(action);

const unchecked = (error: { readonly message: string }) =>
  new OrchestratorMcpFailure({ code: "orchestration_error", message: error.message });

/** What the bot that calls may read of runs, or undefined for a caller who reads everything. */
const readerOf = Effect.fn("workflow.readerOf")(function* (input: {
  readonly callerThreadId?: ThreadId | undefined;
}) {
  const scope = yield* McpInvocationContext.McpInvocationContext;
  const data = yield* RunAppData.RunAppData;
  // Whether a bot is behind another machine's call is known there only.
  if (scope.client?.linked === true) {
    return yield* data.readerFor(null).pipe(Effect.mapError(unchecked));
  }
  const threadId = scope.thread?.threadId ?? input.callerThreadId;
  return threadId === undefined
    ? undefined
    : yield* data.readerFor(threadId).pipe(Effect.mapError(unchecked));
});

/** Where what this call gives a run comes from: a caller that names no thread is not known. */
const sourceOf = Effect.fn("workflow.sourceOf")(function* (input: {
  readonly callerThreadId?: ThreadId | undefined;
}) {
  const scope = yield* McpInvocationContext.McpInvocationContext;
  const threadId = scope.thread?.threadId ?? input.callerThreadId;
  return threadId === undefined || scope.client?.linked === true
    ? ("unknown" as const)
    : (`thread:${threadId}` as const);
});

const HIDDEN = "(withheld)";

/** A run without what it received or wrote, nor what its workflow made of it. */
const withoutData = (run: WorkflowRun, why: string): WorkflowRun => ({
  runId: run.runId,
  workflow: run.workflow,
  version: run.version,
  title: HIDDEN,
  status: run.status,
  detail: why,
  result: null,
  pauses: run.pauses,
  retired: run.retired,
  resumesAt: run.resumesAt,
  parentRunId: run.parentRunId,
  parentStep: null,
  startedAt: run.startedAt,
  updatedAt: run.updatedAt,
  endedAt: run.endedAt,
});

const readableRuns = Effect.fn("workflow.readableRuns")(function* (
  runs: ReadonlyArray<WorkflowRun>,
  reader: RunAppData.RunReader | undefined,
  /** The list was asked by a tag or a subject: to find a run there would tell it has it. */
  bySubject: boolean,
) {
  if (reader === undefined) return runs;
  const withheld = yield* reader
    .withheld(runs.map(({ runId }) => runId))
    .pipe(Effect.mapError(unchecked));
  return runs.flatMap((run) => {
    const why = withheld.get(run.runId);
    return why === undefined ? [run] : bySubject ? [] : [withoutData(run, why)];
  });
});

const readableQuestions = Effect.fn("workflow.readableQuestions")(function* (
  questions: ReadonlyArray<WorkflowQuestion>,
  reader: RunAppData.RunReader | undefined,
) {
  if (reader === undefined) return questions;
  const withheld = yield* reader
    .withheld([...new Set(questions.map(({ runId }) => runId))])
    .pipe(Effect.mapError(unchecked));
  return questions.map((question): WorkflowQuestion => {
    const why = withheld.get(question.runId);
    if (why === undefined) return question;
    const { runId, askedAt, kind } = question;
    return {
      runId,
      name: HIDDEN,
      request: why,
      ...(kind === undefined ? {} : { kind }),
      askedAt,
      thread: null,
    };
  });
});

/** One run with its steps, as the caller may read it. */
const runFor = Effect.fn("workflow.runFor")(function* (
  runId: string,
  input: { readonly callerThreadId?: ThreadId | undefined },
) {
  const workflows = yield* Workflows.Workflows;
  const reader = yield* readerOf(input);
  // Judged after it is read: what an app gave meanwhile is not in it.
  const found = yield* workflows.get(runId).pipe(Effect.mapError(refused));
  if (reader === undefined) return found;
  const why = (yield* reader.withheld([runId]).pipe(Effect.mapError(unchecked))).get(runId);
  const steps: ReadonlyArray<WorkflowStep> = [];
  return why === undefined ? found : { run: withoutData(found.run, why), steps };
});

export const layer = McpToolAccess.toLayer(WorkflowToolkit, {
  yunoo_workflow: McpToolAccess.either(
    (input) => isRead(input.action),
    McpToolAccess.reads((input) =>
      Effect.gen(function* () {
        const workflows = yield* Workflows.Workflows;
        if (input.action === "questions") {
          const reader = yield* readerOf(input);
          const questions = yield* workflows.questions.pipe(Effect.mapError(refused));
          return {
            questions: yield* readableQuestions(
              input.kind === undefined
                ? questions
                : questions.filter((question) => question.kind === input.kind),
              reader,
            ),
          };
        }
        if (input.action === "store") {
          const reader = yield* readerOf(input);
          const why =
            reader === undefined
              ? null
              : yield* reader.storeWithheld.pipe(Effect.mapError(unchecked));
          if (why !== null) return { entries: [], withheld: why };
          return {
            entries: yield* workflows.stored(input.key ?? "").pipe(Effect.mapError(refused)),
          };
        }
        if (input.action === "list") {
          const paged = input.limit !== undefined || input.before !== undefined;
          const limit = input.limit ?? 500;
          const bySubject = input.tag !== undefined || input.subject !== undefined;
          const reader = yield* readerOf(input);
          const runs: Array<WorkflowRun> = [];
          let before = input.before;
          let read = 0;
          let more = true;
          // Runs left out are made up for by the next ones, so a page is only short at the end.
          while (more && runs.length <= limit) {
            const next: ReadonlyArray<WorkflowRun> = yield* workflows
              .list({
                ...(input.status === undefined ? {} : { status: input.status }),
                ...(input.tag === undefined ? {} : { tag: input.tag }),
                ...(input.subject === undefined ? {} : { subject: input.subject }),
                // One more than asked, to tell whether more follow.
                ...(paged ? { limit: limit + 1 } : {}),
                ...(before === undefined ? {} : { before }),
              })
              .pipe(Effect.mapError(refused));
            runs.push(...(yield* readableRuns(next, reader, bySubject)));
            read += next.length;
            before = next.at(-1)?.runId;
            more = paged && next.length > limit;
          }
          return {
            runs: paged ? runs.slice(0, limit) : runs,
            ...(paged ? { more: runs.length > limit } : {}),
            ...(runs.length < read ? { withheld: RunAppData.WITHHELD_UNSURE } : {}),
          };
        }
        const runId = yield* required(input.runId, "runId");
        return yield* runFor(runId, input);
      }),
    ),
    McpToolAccess.writesOwnerWork("start or change workflow runs, or read hook paths", (input) =>
      Effect.gen(function* () {
        const workflows = yield* Workflows.Workflows;
        // An agent prepares automations; what their runs do stays the owner's decision.
        const runOf =
          input.runId === undefined ? undefined : yield* Effect.option(workflows.get(input.runId));
        const touched = [
          input.workflow,
          runOf?._tag === "Some" ? runOf.value.run.workflow : undefined,
        ];
        if (touched.some((name) => name?.startsWith(AUTOMATION_PREFIX) === true)) {
          return yield* ownerOnly;
        }
        // A hook's path holds its secret, and posting to it starts a run.
        if (input.action === "hooks") {
          return { hooks: yield* workflows.hooks.pipe(Effect.mapError(refused)) };
        }
        const from = yield* sourceOf(input);
        if (input.action === "start") {
          const name = yield* required(input.workflow, "workflow");
          const idempotencyKey = yield* required(input.idempotencyKey, "idempotencyKey");
          const { runId } = yield* workflows
            .start(name, input.input === undefined ? {} : input.input, { idempotencyKey, from })
            .pipe(Effect.mapError(refused));
          return yield* runFor(runId, input);
        }
        if (input.action === "signal") {
          const value = yield* required(input.value, "value");
          const byRun = input.runId !== undefined || input.wait !== undefined;
          const byChannel = input.workflow !== undefined || input.channel !== undefined;
          if (byRun && byChannel) {
            return yield* invalid(
              "Address a signal with `runId` and `wait`, or with `workflow` and `channel`, not both.",
            );
          }
          const address =
            input.runId !== undefined && input.wait !== undefined
              ? { runId: input.runId, wait: input.wait }
              : input.workflow !== undefined && input.channel !== undefined
                ? { workflow: input.workflow, channel: input.channel }
                : undefined;
          if (address === undefined) {
            return yield* invalid(
              "Address a signal with `runId` and `wait`, or `workflow` and `channel`.",
            );
          }
          const random = yield* SecureRandom.SecureRandom;
          const id = input.signalId ?? (yield* random.uuidV4());
          // The server refuses a thread's call to this tool, so the caller is a client. An agent
          // answers through the CLI, a client it names after its thread.
          const answeredBy = (yield* McpInvocationContext.McpInvocationContext).client?.label;
          const delivery = yield* workflows
            .signal(address, value, {
              id,
              from,
              refusesLate: true,
              ...(answeredBy === undefined ? {} : { answeredBy }),
            })
            .pipe(Effect.mapError(refused));
          // Older CLIs read only `delivered` and `buffered`.
          return delivery === "already_delivered"
            ? { delivery: "delivered", alreadyDelivered: true }
            : { delivery };
        }
        if (input.action === "withdraw") {
          const runId = yield* required(input.runId, "runId");
          const wait = yield* required(input.wait, "wait");
          const scope = yield* McpInvocationContext.McpInvocationContext;
          const by =
            scope.thread !== undefined
              ? `thread ${scope.thread.threadId}`
              : (scope.client?.label ?? "a person");
          const withdrawal = yield* workflows
            .withdraw(runId, wait, { by, reason: input.reason, from })
            .pipe(Effect.mapError(refused));
          return { withdrawal, ...(yield* runFor(runId, input)) };
        }
        if (input.action === "store_set" || input.action === "store_delete") {
          const key = yield* required(input.key, "key");
          const value =
            input.action === "store_set" ? yield* required(input.value, "value") : undefined;
          yield* (
            value === undefined ? workflows.storeDelete(key) : workflows.storeSet(key, value)
          ).pipe(Effect.mapError(refused));
          // A bot is shown what it wrote, not the other keys that start the same.
          if ((yield* readerOf(input)) !== undefined) {
            return { entries: value === undefined ? [] : [{ key, value }] };
          }
          return { entries: yield* workflows.stored(key).pipe(Effect.mapError(refused)) };
        }
        const runId = yield* required(input.runId, "runId");
        yield* (
          input.action === "resume"
            ? workflows.resume(runId)
            : workflows.cancel(runId, input.reason, { from })
        ).pipe(Effect.mapError(refused));
        return yield* runFor(runId, input);
      }),
    ),
  ),
});
