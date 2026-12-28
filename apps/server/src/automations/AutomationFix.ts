// Corrects the step a run is paused on, for that run only. What the step was to write is read as
// the run kept it, and what a person makes of it is saved with the resume, or not at all.
import {
  AUTOMATION_LIMITS,
  type AutomationFixItem,
  type AutomationFixItemInput,
  type AutomationFixItemResult,
  type AutomationFixProblem,
  type AutomationFixStepInput,
  type AutomationFixStepResult,
  AutomationGraph,
  AutomationRunError,
  type AutomationStep,
  type AutomationStepField,
  type AutomationStepToFix,
  type AutomationStepToFixInput,
  type AutomationStepValues,
  AutomationStorageError,
  WorkflowMovedOnError,
} from "@yunoo/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { WITHHELD } from "../scheduledTasks/webhookUrlToken.ts";
import * as KnownSecrets from "../secrets/KnownSecrets.ts";
import { WorkflowForge } from "../workflows/WorkflowForge.ts";
import * as Workflows from "../workflows/Workflows.ts";
import { AutomationInbox } from "./AutomationInbox.ts";
import * as Automations from "./Automations.ts";
import { failureOf, type StepError, type StepFailureCode } from "./stepFailures.ts";

type FixError = Automations.AutomationError | AutomationRunError | WorkflowMovedOnError;
type FixableStep = Extract<AutomationStep, { readonly type: "issue" | "pullRequest" }>;

export class AutomationFix extends Context.Service<
  AutomationFix,
  {
    readonly stepToFix: (
      input: AutomationStepToFixInput,
    ) => Effect.Effect<AutomationStepToFix, FixError>;
    /** What is at an address, for the step the run is paused on. */
    readonly item: (
      input: AutomationFixItemInput,
    ) => Effect.Effect<AutomationFixItemResult, FixError>;
    readonly fixStep: (
      input: AutomationFixStepInput,
    ) => Effect.Effect<AutomationFixStepResult, FixError>;
  }
>()("yunoo/automations/AutomationFix") {}

type ProblemCode =
  | "empty"
  | "tooLong"
  | "tooMany"
  | "hidden"
  | "notFound"
  | "otherProject"
  | "gone"
  | "unread";

const PRIORITIES: ReadonlySet<string> = new Set(["none", "urgent", "high", "medium", "low"]);
/** Nothing was learned of the item: it may be there. */
const UNREAD: ReadonlySet<string> = new Set<StepFailureCode>([
  "disconnected",
  "missingTool",
  "unavailable",
  "waiting",
  "notConnected",
]);

/** An item as it is now, with the states its project has, or why there is none. */
type Found =
  | { readonly item: AutomationFixItem; readonly states: ReadonlyArray<string> }
  | { readonly item: null; readonly problem: ProblemCode };
const there = (item: AutomationFixItem, states: ReadonlyArray<string>): Found => ({ item, states });
const notThere = (problem: ProblemCode): Found => ({ item: null, problem });

const SourceRow = Schema.Struct({ graph: Schema.fromJsonString(AutomationGraph) });
const decodeSource = Schema.decodeUnknownEffect(Schema.Array(SourceRow));

/** A text as the editor takes it: not empty unless it may be, and no longer than a setting is. */
const textProblem = (
  text: string,
  { most, mayBeEmpty = false }: { readonly most: number; readonly mayBeEmpty?: boolean },
): ProblemCode | null =>
  text.trim() === "" && !mayBeEmpty ? "empty" : text.length > most ? "tooLong" : null;

const labelsProblem = (labels: ReadonlyArray<string>): ProblemCode | null =>
  labels.length === 0
    ? "empty"
    : labels.length > AUTOMATION_LIMITS.labels
      ? "tooMany"
      : (labels
          .map((label) => textProblem(label, { most: AUTOMATION_LIMITS.setting }))
          .find((problem) => problem !== null) ?? null);

const valueProblem = (
  field: AutomationStepField,
  values: AutomationStepValues,
  step: FixableStep,
): ProblemCode | null => {
  switch (field) {
    case "labels":
      return labelsProblem(values.labels ?? []);
    case "body":
      return textProblem(values.body ?? "", {
        most: AUTOMATION_LIMITS.text,
        mayBeEmpty: step.action === "create",
      });
    case "priority":
      return PRIORITIES.has(values.priority ?? "") ? null : "gone";
    case "state":
      return textProblem(values.state ?? "", { most: AUTOMATION_LIMITS.setting });
    default:
      return textProblem(values[field] ?? "", { most: AUTOMATION_LIMITS.text });
  }
};

const FIELDS = [
  "item",
  "issueTitle",
  "body",
  "state",
  "priority",
  "labels",
  "assignee",
] as const satisfies ReadonlyArray<AutomationStepField>;

const isSame = (
  left: AutomationStepValues,
  right: AutomationStepValues,
  field: AutomationStepField,
) => JSON.stringify(left[field]) === JSON.stringify(right[field]);
const isMasked = (values: AutomationStepValues, field: AutomationStepField) =>
  JSON.stringify(values[field]).includes(WITHHELD);

/** `sent` where it is not what the person was shown, or what the step has already. */
const changed = (
  sent: AutomationStepValues,
  known: AutomationStepValues,
  shown: AutomationStepValues,
): AutomationStepValues =>
  Object.fromEntries(
    FIELDS.filter(
      (field) =>
        sent[field] !== undefined && ![known, shown].some((each) => isSame(each, sent, field)),
    ).map((field) => [field, sent[field]]),
  );

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const automations = yield* Automations.Automations;
  const workflows = yield* Workflows.Workflows;
  const inbox = yield* AutomationInbox;
  const forge = yield* WorkflowForge;
  const secrets = yield* KnownSecrets.mask;

  const notFixable = new AutomationRunError({ problem: "This step cannot be corrected." });

  /** The step a run is paused on and what it was to write, for the pause the person sees. */
  const pausedOn = Effect.fn("AutomationFix.pausedOn")(function* (input: AutomationStepToFixInput) {
    yield* automations.findPublished({ id: input.id });
    const [source] = yield* sql`
      SELECT versions.graph_json AS "graph"
      FROM workflow_runs AS runs JOIN automation_versions AS versions
        ON versions.automation_id = ${input.id} AND versions.version = runs.version
      WHERE runs.run_id = ${input.runId}
        AND runs.workflow = ${Automations.workflowName(input.id)}
    `.pipe(
      Effect.flatMap(decodeSource),
      Effect.mapError((cause) => new AutomationStorageError({ operation: "read", cause })),
    );
    if (source === undefined) {
      return yield* new AutomationRunError({ problem: "This run is no longer kept." });
    }
    const { run, steps } = yield* workflows
      .get(input.runId)
      .pipe(Effect.mapError((error) => new AutomationRunError({ problem: error.message })));
    if (run.status !== "paused" || run.updatedAt !== input.pausedAt) {
      return yield* new WorkflowMovedOnError({});
    }
    const failed = steps.findLast((step) => step.status === "failed");
    const id = failed?.name.split("/", 1)[0];
    const step = source.graph.steps.find((each) => each.id === id);
    if (failed?.failure?.fixable !== true || step === undefined) return yield* notFixable;
    if (step.type !== "issue" && step.type !== "pullRequest") return yield* notFixable;
    const noted = yield* inbox.notedValues(input.runId, step.id);
    if (noted === null) return yield* notFixable;
    // A server that stopped before the step ran again left a correction that these do not have.
    const fix = yield* inbox.fixOf(input.runId, step.id);
    return { step, values: { ...noted, ...fix?.values } };
  });

  /** The item at an address of the step's own project, as it is now, or why there is none. */
  const readItem = Effect.fn("AutomationFix.readItem")(
    function* (step: FixableStep, url: string) {
      const address = { project: step.project ?? "", url: url.trim() };
      if (step.type === "issue") {
        if (!(yield* forge.issues.owns(address))) return notThere("otherProject");
        const found = yield* forge.issues.read(address, { anew: true });
        // One moved since keeps its old address, and is read at the project it is in now.
        const isMoved = found.url !== address.url;
        if (isMoved && !(yield* forge.issues.owns({ ...address, url: found.url }))) {
          return notThere("otherProject");
        }
        return there(
          {
            name: found.displayKey,
            title: found.title,
            url: found.url,
            service: found.tracker,
            ...(found.state.category === "closed" ? { isClosed: true as const } : {}),
          },
          found.states.map((state) => state.name),
        );
      }
      const found = yield* forge.pullRequests.read(address, { anew: true });
      return there(
        {
          name: `${found.repository}#${found.number}`,
          title: found.title,
          url: found.url,
          service: found.provider,
          ...(found.state === "open" ? {} : { isClosed: true as const }),
        },
        [],
      );
    },
    Effect.catch((error: StepError) => {
      const { code, service } = failureOf(error).failure;
      // A service that failed in some other way did not say the item is missing.
      const isUnread = UNREAD.has(code) || (code === "failed" && service !== undefined);
      return Effect.succeed(notThere(isUnread ? "unread" : "notFound"));
    }),
  );

  const stepToFix = Effect.fn("AutomationFix.stepToFix")(function* (
    input: AutomationStepToFixInput,
  ) {
    const { step, values } = yield* pausedOn(input);
    const mask = yield* secrets;
    const found = values.item === undefined ? null : yield* readItem(step, values.item);
    return {
      step: step.id,
      project: step.project ?? "",
      values: KnownSecrets.maskedValues(mask, values),
      ...(found === null || found.item === null ? {} : { item: mask.json(found.item) }),
      ...((yield* inbox.isApproved(input.runId)) ? { isApproved: true as const } : {}),
    } satisfies AutomationStepToFix;
  });

  const item = Effect.fn("AutomationFix.item")(function* (input: AutomationFixItemInput) {
    const { step, values } = yield* pausedOn(input);
    if (values.item === undefined) return yield* notFixable;
    const found = yield* readItem(step, input.url);
    if (found.item === null) return found;
    return { item: (yield* secrets).json(found.item) };
  });

  const fixStep = Effect.fn("AutomationFix.fixStep")(function* (input: AutomationFixStepInput) {
    const { step, values: known } = yield* pausedOn(input);
    if (step.id !== input.step) return yield* new WorkflowMovedOnError({});
    const shown = KnownSecrets.maskedValues(yield* secrets, known);
    const fix = changed(input.values, known, shown);
    const fields = FIELDS.filter((field) => fix[field] !== undefined);
    if (fields.some((field) => known[field] === undefined)) return yield* notFixable;

    const problems = new Map<AutomationStepField, ProblemCode>();
    for (const field of fields) {
      const problem =
        !isSame(shown, known, field) && isMasked(fix, field)
          ? "hidden"
          : valueProblem(field, fix, step);
      if (problem !== null) problems.set(field, problem);
    }
    const url = fix.item ?? known.item;
    const reads = fix.item !== undefined || fix.state !== undefined;
    const found =
      url === undefined || !reads || problems.has("item") ? null : yield* readItem(step, url);
    if (found?.item === null && fix.item !== undefined) problems.set("item", found.problem);
    const state = fix.state ?? known.state;
    const states = found === null || found.item === null ? null : found.states;
    if (states !== null && state !== undefined && !problems.has("state")) {
      if (!states.includes(state)) problems.set("state", "gone");
    }
    if (problems.size > 0) {
      return {
        problems: [...problems].map(
          ([field, code]) => ({ field, code }) satisfies AutomationFixProblem,
        ),
      };
    }

    const resumed = yield* workflows
      .resume(input.runId, {
        pausedAt: input.pausedAt,
        ...(fields.length === 0
          ? {}
          : {
              along: inbox
                .fix(input.id, input.runId, step.id, {
                  ...fix,
                  // As the service names it: what the run notes of its own writes goes by that.
                  ...(fix.item === undefined || found === null || found.item === null
                    ? {}
                    : { item: found.item.url }),
                })
                .pipe(Effect.orDie),
            }),
      })
      .pipe(Effect.mapError((error) => new AutomationRunError({ problem: error.message })));
    if (!resumed) return yield* new WorkflowMovedOnError({});
    return { problems: [] };
  });

  return AutomationFix.of({ stepToFix, item, fixStep });
});

export const layer = Layer.effect(AutomationFix, make);
