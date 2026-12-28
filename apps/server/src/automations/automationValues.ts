// What the steps of an automation read and compare: values, rules and the items they are on. A run
// and a try both go by it, so it writes nothing and knows neither.
import {
  type AutomationRule,
  type AutomationStep,
  type AutomationTrigger,
  type AutomationTryItem,
  type AutomationValue,
  isAutomationReferencePart,
  isAutomationTextPart,
} from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { StepFailure } from "../workflows/workflow.ts";
import { stepFailure } from "./stepFailures.ts";

/** What `path` names in `value`. Through a list, the list of what it names in each item. */
export const lookup = (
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

export const textOf = (value: Schema.Json | undefined): string =>
  value === undefined || value === null
    ? ""
    : typeof value === "string"
      ? value
      : Array.isArray(value) && value.every((item) => typeof item !== "object" || item === null)
        ? value.map(textOf).join(", ")
        : typeof value === "object"
          ? JSON.stringify(value)
          : String(value);

/** A setting as text, with what earlier steps produced put in. */
export const resolve = (
  value: AutomationValue | undefined,
  results: ReadonlyMap<string, Schema.Json>,
) =>
  (value ?? [])
    .map((part) =>
      isAutomationReferencePart(part)
        ? textOf(lookup(results.get(part.ref.step), part.ref.path))
        : isAutomationTextPart(part)
          ? part.text
          : "",
    )
    .join("");

const parsed = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Json));

/**
 * What a step gives the workflow it starts: JSON when the owner wrote some, text otherwise, and an
 * empty object for a field left empty or an info alone with no value. The JSON is read as the owner
 * wrote it, before any info is in it: an info then stands there as one value of its own type, or as
 * text inside a text, so what an earlier step produced never changes the shape. An info in the name
 * of a field leaves it all text.
 */
export const payloadOf = (
  value: AutomationValue | undefined,
  results: ReadonlyMap<string, Schema.Json>,
): Schema.Json => {
  const written = (value ?? []).filter(
    (part) => !(isAutomationTextPart(part) && part.text.trim() === ""),
  );
  const [only] = written;
  if (only === undefined) return {};
  if (written.length === 1 && isAutomationReferencePart(only)) {
    // Alone, it is given as it is, an empty list or an empty text too.
    return lookup(results.get(only.ref.step), only.ref.path) ?? {};
  }
  const text = resolve(value, results);
  // The same JSON twice: with a stand-in for each info, to tell whether it is any, and with them.
  let shape = "";
  let filled = "";
  let isInText = false;
  let isEscaped = false;
  /** The text being read, or the one just read, has an info in it. */
  let hasInfo = false;
  for (const part of value ?? []) {
    if (isAutomationReferencePart(part)) {
      const info = lookup(results.get(part.ref.step), part.ref.path);
      if (isInText) {
        hasInfo = true;
        // After half an escape, this letter makes the JSON wrong, whatever the info is.
        shape += "x";
        filled += JSON.stringify(textOf(info)).slice(1, -1);
      } else {
        shape += "null";
        filled += JSON.stringify(info ?? null);
      }
    } else if (isAutomationTextPart(part)) {
      shape += part.text;
      filled += part.text;
      for (const char of part.text) {
        if (isInText) {
          if (isEscaped) isEscaped = false;
          else if (char === "\\") isEscaped = true;
          else if (char === '"') isInText = false;
        } else if (char === '"') {
          isInText = true;
          hasInfo = false;
        } else if (char === ":" && hasInfo) return text;
        else if (char.trim() !== "") hasInfo = false;
      }
    }
  }
  return Option.getOrElse(
    Option.flatMap(parsed(shape), () => parsed(filled)),
    () => text,
  );
};

const numberOf = (text: string, side: string) => {
  const number = Number(text.trim().replace(",", "."));
  return text.trim() !== "" && Number.isFinite(number)
    ? Effect.succeed(number)
    : Effect.fail(
        stepFailure(
          `The rule compares numbers, but its ${side} side is "${text}", which is not one.`,
          { code: "notANumber", name: text },
        ),
      );
};

/** What an info gives when the value is that info alone; undefined for text. */
const infoOf = (value: AutomationValue | undefined, results: ReadonlyMap<string, Schema.Json>) => {
  const parts = (value ?? []).filter(
    (part) => !(isAutomationTextPart(part) && part.text.trim() === ""),
  );
  const [only] = parts;
  if (parts.length !== 1 || only === undefined || !isAutomationReferencePart(only)) {
    return undefined;
  }
  return lookup(results.get(only.ref.step), only.ref.path);
};

const holds = Effect.fnUntraced(function* (
  left: string,
  rule: AutomationRule,
  right: string,
  /** The items, when the left side is a list: "contains" then means one of them is it. */
  items: ReadonlyArray<string> | null = null,
): Effect.fn.Return<boolean, StepFailure> {
  const sameItem = (item: string) => item.trim().toLowerCase() === right.trim().toLowerCase();
  // A list of one item is that item: "is" compares it, not its brackets.
  const one = items !== null && items.length === 1 ? (items[0] ?? "") : null;
  switch (rule.operator) {
    case "equals":
      return (one ?? left).trim() === right.trim();
    case "notEquals":
      return (one ?? left).trim() !== right.trim();
    case "contains":
      return items !== null
        ? items.some(sameItem)
        : left.toLowerCase().includes(right.toLowerCase());
    case "isEmpty":
      return left.trim() === "";
    case "isNotEmpty":
      return left.trim() !== "";
    case "greaterThan":
      return (yield* numberOf(left, "left")) > (yield* numberOf(right, "right"));
    case "lessThan":
      return (yield* numberOf(left, "left")) < (yield* numberOf(right, "right"));
    default:
      return yield* stepFailure("A rule has no comparison.", { code: "failed" });
  }
});

/** `yes` when the rules hold, as many as `match` asks. */
export const decide = Effect.fnUntraced(function* (
  condition: Extract<AutomationStep, { readonly type: "condition" }>,
  results: ReadonlyMap<string, Schema.Json>,
) {
  const held: Array<boolean> = [];
  for (const rule of condition.rules) {
    const info = infoOf(rule.left, results);
    // Left empty, it is neither more nor less than a number.
    if (
      (rule.operator === "greaterThan" || rule.operator === "lessThan") &&
      (info === null || infoOf(rule.right, results) === null)
    ) {
      held.push(false);
      continue;
    }
    held.push(
      yield* holds(
        resolve(rule.left, results),
        rule,
        resolve(rule.right, results),
        // The items of a list, such as an issue's labels.
        Array.isArray(info) ? info.map(textOf) : null,
      ),
    );
  }
  const yes = condition.match === "any" ? held.some(Boolean) : held.every(Boolean);
  return yes ? ("yes" as const) : ("no" as const);
});

export const jsonOf = Schema.decodeUnknownOption(Schema.Json);

export const jsonOfDetail = (detail: unknown) => Option.getOrNull(jsonOf(detail));

export type Fired = Readonly<Record<string, Schema.Json>>;

export const nameOf = (item: Fired) => {
  const key = item["displayKey"];
  if (typeof key === "string") return key;
  const repository = item["repository"];
  const number = item["number"];
  return typeof repository === "string" && typeof number === "number"
    ? `${repository}#${number}`
    : null;
};

/** The issue or pull request a trigger gave, as people name it; null for a trigger with none. */
export const itemOf = (fired: Fired): AutomationTryItem | null => {
  const name = nameOf(fired);
  const url = fired["url"];
  const title = fired["title"];
  return name === null || typeof url !== "string"
    ? null
    : { name, url, title: typeof title === "string" ? title : "" };
};

/** What a trigger asks for and an item is not: the field, and the name it had to have. */
export interface Mismatch {
  readonly reason: string;
  readonly field: "label" | "author" | "team" | "state" | "assignee";
  readonly name: string;
}

/** Why an item the tracker gave is not one the trigger asked for, or null when it is. */
export const filterMismatch = (
  trigger: AutomationTrigger,
  fired: Readonly<Record<string, Schema.Json>>,
): Mismatch | null => {
  if (trigger.type !== "issueOpened" && trigger.type !== "pullRequestOpened") return null;
  const labels = new Set(
    (Array.isArray(fired.labels) ? fired.labels : []).map((label) =>
      textOf(lookup(label, ["name"])),
    ),
  );
  const missing = (trigger.labels ?? []).filter((label) => !labels.has(label));
  if (missing.length > 0) {
    const name = missing.join(", ");
    return { reason: `It does not carry the label ${name}.`, field: "label", name };
  }
  const author = textOf(lookup(fired.author, ["login"]));
  if (trigger.author !== undefined && trigger.author !== author) {
    return {
      reason: `It was opened by ${author === "" ? "someone else" : author}, not ${trigger.author}.`,
      field: "author",
      name: trigger.author,
    };
  }
  if (trigger.type === "pullRequestOpened") return null;
  const team = textOf(fired.scope);
  if (trigger.team !== undefined && trigger.team !== team) {
    return {
      reason: `It belongs to ${team}, not ${trigger.team}.`,
      field: "team",
      name: trigger.team,
    };
  }
  const state = textOf(lookup(fired.state, ["name"]));
  if (trigger.state !== undefined && trigger.state !== state) {
    return {
      reason: `It is in ${state}, not ${trigger.state}.`,
      field: "state",
      name: trigger.state,
    };
  }
  return null;
};

export type IssueStep = Extract<AutomationStep, { readonly type: "issue" }>;
export type PullRequestStep = Extract<AutomationStep, { readonly type: "pullRequest" }>;

export const addressOf = (
  each: IssueStep | PullRequestStep,
  results: ReadonlyMap<string, Schema.Json>,
) => ({
  project: each.project ?? "",
  url: resolve(each.type === "issue" ? each.issue : each.pullRequest, results).trim(),
});

/** Whether infos left empty leave a step nothing to write: it then writes nothing. */
export const writesNothing = (
  each: IssueStep | PullRequestStep,
  results: ReadonlyMap<string, Schema.Json>,
) => {
  const written =
    each.action === "comment"
      ? each.body
      : each.type === "issue" && each.action === "create"
        ? each.issueTitle
        : each.type === "issue" && each.action === "replaceAssignees"
          ? each.assignee
          : undefined;
  return written !== undefined && resolve(written, results).trim() === "";
};
