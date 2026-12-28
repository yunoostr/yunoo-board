import {
  type AutomationReference,
  type AutomationStep,
  type AutomationTrigger,
  type AutomationValue,
  isAutomationTextPart,
} from "@yunoo/contracts";
import type * as Schema from "effect/Schema";
import { useGT } from "gt-react-native";

/** A field as its service calls it, made readable: `customer.first_name` is "Customer › First name". */
const callInfoName = (path: ReadonlyArray<string>) =>
  path
    .map((key) => {
      const words = key
        .replace(/([\p{Ll}\d])(\p{Lu})/gu, "$1 $2")
        .replace(/[_-]+/g, " ")
        .trim();
      return words === "" ? key : words.charAt(0).toLocaleUpperCase() + words.slice(1);
    })
    .join(" › ");

/**
 * The names of what steps give, by path: a path means the same whichever step gives it, except
 * what a bot answers, which its own step names.
 */
export function useInfoNames() {
  const gt = useGT();
  const names = new Map<string, string>([
    ["title", gt`Title`],
    ["body", gt`Description`],
    ["description", gt`Description`],
    ["displayKey", gt`Identifier`],
    ["url", gt`Link`],
    ["author.login", gt`Author`],
    ["labels.name", gt`Labels`],
    ["state.name", gt`State`],
    ["assignees.login", gt`Assignees`],
    ["headBranch", gt`Branch`],
    ["value", gt`What it returned`],
    ["scheduledAt", gt`Planned time`],
    ["late", gt({ context: "an automation's run" })`Started late`],
    ["startedBy", gt({ context: "an automation's run, before a name" })`Started by`],
    ["startedAt", gt({ context: "an automation's run" })`Start time`],
  ]);
  return (path: ReadonlyArray<string>, of?: AutomationTrigger | AutomationStep | null) => {
    if (path[0] === "answers") {
      const [, key = "", ...deeper] = path;
      const asked =
        of?.type === "bot" ? of.answers?.find((answer) => answer.key === key) : undefined;
      // Of an answer no longer asked for, the key the app made says nothing.
      if (deeper.length === 0 && (asked !== undefined || /^answer_[0-9a-f]{12}$/.test(key))) {
        return asked?.label || gt`An answer`;
      }
      return path.join(".");
    }
    // Only a call has a query, or something in its body: still so once another start is chosen.
    const isOfCall =
      path[0] === "query" || (path[0] === "body" && (of?.type === "webhook" || path.length > 1));
    if (isOfCall) {
      return path.length > 1 ? callInfoName(path.slice(1)) : gt`What it sent`;
    }
    // One it does not know is told whole: its last word alone would name another.
    return names.get(path.join(".")) ?? path.join(".");
  };
}

/** What `path` names in `value`; through a list, what it names in each item. As a run reads it. */
const lookup = (
  value: Schema.Json | undefined,
  path: ReadonlyArray<string>,
): Schema.Json | undefined => {
  const [key, ...rest] = path;
  if (key === undefined) return value;
  if (Array.isArray(value)) {
    return value.flatMap((item) => {
      const found = lookup(item, path);
      return found === undefined ? [] : [found];
    });
  }
  if (typeof value !== "object" || value === null) return undefined;
  return lookup(Object.entries(value).find(([name]) => name === key)?.[1], rest);
};

export type Results = Readonly<Record<string, Schema.Json>>;

/** What an info was on the last run, as the run would have written it; null when unknown. */
export const exampleOf = (
  results: Results | undefined,
  reference: AutomationReference,
): string | null => {
  const found = lookup(results?.[reference.step], reference.path);
  if (found === undefined || found === null) return null;
  if (typeof found === "string") return found;
  if (Array.isArray(found) && found.every((item) => typeof item !== "object" || item === null)) {
    return found.map(String).join(", ");
  }
  return typeof found === "object" ? JSON.stringify(found) : String(found);
};

/** A setting as the run wrote it, with what the steps before it gave. */
export const written = (value: AutomationValue | undefined, results: Results) =>
  (value ?? [])
    .map((each) => (isAutomationTextPart(each) ? each.text : (exampleOf(results, each.ref) ?? "")))
    .join("");

/** The address of what a step acts on, as the run read it. */
export const addressOf = (step: AutomationStep, results: Results): string | undefined =>
  step.type === "issue"
    ? written(step.issue, results).trim()
    : step.type === "pullRequest"
      ? written(step.pullRequest, results).trim()
      : undefined;
