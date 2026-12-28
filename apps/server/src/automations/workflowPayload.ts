// Whether what a step gives the workflow it starts fits, before it starts, told by field names only:
// what was given may come from outside, and is never repeated.
import type { WorkflowStepFailure } from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SchemaAST from "effect/SchemaAST";
import type * as SchemaIssue from "effect/SchemaIssue";

import type { WorkflowDefinition } from "../workflows/workflow.ts";
import { stepFailure } from "./stepFailures.ts";

type Misfit = NonNullable<WorkflowStepFailure["misfit"]>;
type Path = ReadonlyArray<PropertyKey>;

const FIELDS_TOLD = 10;
/** A workflow may check its payload with code of its own, which may never answer. */
const CHECKED_WITHIN = "30 seconds";

const membersOf = (ast: SchemaAST.AST): ReadonlyArray<SchemaAST.AST> =>
  ast._tag === "Union"
    ? ast.types.flatMap(membersOf)
    : ast._tag === "Suspend"
      ? membersOf(ast.thunk())
      : [ast];

const fieldsOf = (ast: SchemaAST.AST) =>
  membersOf(ast).flatMap((each) => (each._tag === "Objects" ? each.propertySignatures : []));

/** The part of `path` the workflow names itself: past it, a name may be one it was given. */
const declared = (ast: SchemaAST.AST, path: Path): ReadonlyArray<string> => {
  const [key, ...rest] = path;
  const types = fieldsOf(ast).flatMap((field) => (field.name === key ? [field.type] : []));
  if (typeof key !== "string" || types.length === 0) return [];
  const deeper = types.map((type) => declared(type, rest));
  return [key, ...(deeper.find((names) => names.length > 0) ?? [])];
};

/** Where the payload is wrong, and whether nothing at all was given there. */
const faultsOf = (
  issue: SchemaIssue.Issue,
  at: Path = [],
): ReadonlyArray<{ readonly path: Path; readonly isMissing: boolean }> => {
  switch (issue._tag) {
    case "Pointer":
      return faultsOf(issue.issue, [...at, ...issue.path]);
    case "Composite":
      return issue.issues.flatMap((each) => faultsOf(each, at));
    case "Filter":
    case "Encoding":
      return faultsOf(issue.issue, at);
    default:
      return [{ path: at, isMissing: issue._tag === "MissingKey" }];
  }
};

/** What was given has the shape asked for, and breaks a rule on the whole of it. */
const breaksRule = (issue: SchemaIssue.Issue): boolean =>
  issue._tag === "Filter" ||
  (issue._tag === "Encoding" && breaksRule(issue.issue)) ||
  ((issue._tag === "Composite" || issue._tag === "AnyOf") && issue.issues.some(breaksRule));

const isNothing = (payload: Schema.Json, path: Path): boolean => {
  const [key, ...rest] = path;
  if (key === undefined) return payload === null;
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) return false;
  const found = Object.entries(payload).find(([name]) => name === key);
  return found !== undefined && isNothing(found[1], rest);
};

const misfitOf = (ast: SchemaAST.AST, issue: SchemaIssue.Issue, payload: Schema.Json): Misfit => {
  const missing = new Set<string>();
  const wrong = new Set<string>();
  for (const { path, isMissing } of faultsOf(issue)) {
    const names = declared(ast, path);
    if (names.length === 0) continue;
    const isWhole = names.length === path.length;
    const empty = isWhole && (isMissing || isNothing(payload, path));
    (empty ? missing : wrong).add(names.join("."));
  }
  const told = (names: Iterable<string>) => [...names].slice(0, FIELDS_TOLD);
  const isWhole = missing.size + wrong.size === 0;
  return {
    missing: told(missing),
    wrong: told([...wrong].filter((name) => !missing.has(name))),
    takes:
      isWhole && !breaksRule(issue)
        ? told(
            new Set(fieldsOf(ast).flatMap(({ name }) => (typeof name === "string" ? [name] : []))),
          )
        : [],
  };
};

const quoted = (names: ReadonlyArray<string>) => names.map((name) => `"${name}"`).join(", ");
const reasonOf = (name: string, { missing, wrong, takes }: Misfit) =>
  [
    `What this step gives does not fit workflow "${name}", so it was not started.`,
    ...(missing.length === 0 ? [] : [`Nothing for: ${quoted(missing)}.`]),
    ...(wrong.length === 0 ? [] : [`Not of the kind it takes: ${quoted(wrong)}.`]),
    ...(takes.length === 0 ? [] : [`It takes these fields: ${quoted(takes)}.`]),
  ].join(" ");

/**
 * Why `definition` cannot be started on `payload`, null when it can: read as the engine reads it at
 * the start, so both say the same. An error thrown by the workflow's own code may repeat what was
 * given, so nothing of it is kept.
 */
export const payloadFailure = (definition: WorkflowDefinition, payload: Schema.Json) => {
  const { name } = definition;
  // The same payload would not fit any better: it waits for a person.
  const failureOf = (misfit: Misfit) =>
    stepFailure(reasonOf(name, misfit), { code: "badPayload", name, misfit }, { held: true });
  const unchecked = Effect.sync(() => failureOf({ missing: [], wrong: [], takes: [] }));
  return Effect.suspend(() => {
    const payloadCodec = Schema.toCodecJson(definition.payload);
    const encode = Schema.encodeUnknownEffect(payloadCodec);
    return encode(payload, { errors: "all" }).pipe(
      Effect.as(null),
      Effect.catch(({ issue }) =>
        Effect.sync(() => failureOf(misfitOf(definition.payload.ast, issue, payload))),
      ),
    );
  }).pipe(
    Effect.timeoutOrElse({ duration: CHECKED_WITHIN, orElse: () => unchecked }),
    Effect.catchCause(() => unchecked),
  );
};
