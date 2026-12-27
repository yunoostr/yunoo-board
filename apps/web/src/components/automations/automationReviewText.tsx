import {
  AutomationBotAnswer,
  AutomationDuration,
  type AutomationGraph,
  AutomationRule,
  AutomationValue,
  type Bot,
  isRuntimeModeAbove,
  RuntimeMode,
} from "@yunoo/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useGT, useLocale } from "gt-react";

import { useEnvironments } from "~/state/environments";

import { type StepBots, useAnswerText } from "./AutomationBotStep";
import { type SettingChange, textChange, type TextChange } from "./automationReview.logic";
import { useOperators } from "./AutomationStepPanel";
import { usePriorityName, useStepText, useValueText } from "./automationStepText";
import { useWithheldText } from "./withheldText";

const asValue = Schema.decodeUnknownOption(AutomationValue);
const asDuration = Schema.decodeUnknownOption(AutomationDuration);
const asRules = Schema.decodeUnknownOption(Schema.Array(AutomationRule));
const asAnswers = Schema.decodeUnknownOption(Schema.Array(AutomationBotAnswer));
const asNames = Schema.decodeUnknownOption(Schema.Array(Schema.String));
const asDays = Schema.decodeUnknownOption(Schema.Array(Schema.Number));
const isRuntimeMode = Schema.is(RuntimeMode);

/** The settings a person writes a text in: how it changed shows as words put in or taken out. */
const WRITTEN: ReadonlySet<string> = new Set([
  "brief",
  "message",
  "question",
  "body",
  "issueTitle",
  "payload",
]);
/** Those that name an item with a text or an info. */
const VALUES: ReadonlySet<string> = new Set([...WRITTEN, "issue", "pullRequest", "assignee"]);

/** What a setting that changed is called, and what it was and is. */
export interface SettingText {
  readonly label: string;
  /** Null when the words are the same: only where they come from, or their layout, changed. */
  readonly change:
    | ({ readonly kind: "text" } & TextChange)
    | {
        readonly kind: "value";
        readonly before: string | null;
        readonly after: string | null;
        /** It lets a bot act without asking: not to be read past. */
        readonly warns: boolean;
      }
    | null;
}

/** A setting that changed between two graphs, in words. */
export function useSettingText(before: AutomationGraph, after: AutomationGraph, bots: StepBots) {
  const gt = useGT();
  const locale = useLocale();
  const named = (name: string) => `[${name}]`;
  const textBefore = useValueText(before, named);
  const textAfter = useValueText(after, named);
  const { duration, projectName } = useStepText({}, after, bots);
  const priorityName = usePriorityName();
  const operators = useOperators();
  const answerText = useAnswerText();
  const withheld = useWithheldText();
  const { environments } = useEnvironments();
  // Started by what a stranger may write, a bot asks first unless its step says more.
  const start = after.trigger?.type;
  const asksFirst =
    start === "issueOpened" ||
    start === "issueChanged" ||
    start === "pullRequestOpened" ||
    start === "webhook";

  const labelOf = (type: string, name: string): string => {
    switch (name) {
      case "title":
      case "name":
        return gt`Its name`;
      case "brief":
        return gt`Its brief`;
      case "message":
        return gt`Its message`;
      case "question":
        return gt`Its question`;
      case "body":
        return gt`Its text`;
      case "issueTitle":
        return gt`The title of the issue`;
      case "payload":
        return gt`What it gives the workflow`;
      case "issue":
      case "pullRequest":
        return gt`What it acts on`;
      case "action":
        return gt`What it does`;
      case "project":
        return gt`Its project`;
      case "state":
        return gt`The state`;
      case "to":
        return gt`What it changes to`;
      case "priority":
        return gt`The priority`;
      case "labels":
        return gt`The labels`;
      case "assignee":
        return gt`Who it is assigned to`;
      case "bot":
        return gt`Its bot`;
      case "answers":
        return gt`What it has to answer`;
      case "runtimeMode":
        return gt`Its permissions`;
      case "environment":
        return gt`Its machine`;
      case "duration":
        return gt`How long it waits`;
      case "timeout":
        return type === "approval" ? gt`How long it waits for your answer` : gt`The time it has`;
      case "onTimeout":
        return gt`With no answer from you in that time`;
      case "approveLabel":
        return gt`The button that approves`;
      case "refuseLabel":
        return gt`The button that refuses`;
      case "rules":
        return gt`Its rules`;
      case "match":
        return gt`It takes the yes path when`;
      case "workflow":
        return gt`Its workflow`;
      case "mergeMethod":
        return gt`How it merges`;
      case "time":
        return gt`The time`;
      case "weekdays":
        return gt`The days`;
      case "timeZone":
        return gt`Its time zone`;
      case "ifMissed":
        return gt`After a time missed while this computer was off`;
      case "everyMinutes":
        return gt`Every so many minutes`;
      case "change":
        return gt`What changes on the issue`;
      case "team":
        return gt`Only in the team`;
      case "author":
        return gt`Only when opened by`;
      case "verifySignature":
        return gt`It checks the signature of calls`;
      case "signature":
        return gt`How its calls are signed`;
      case "ignoreDuplicates":
        return gt`It ignores a call that came already`;
      case "whileRunning":
        return gt`When it starts while a run is going on`;
      default:
        return gt`The setting “${{ name }}”`;
    }
  };

  const rulesOf = (json: Schema.Json, valueText: typeof textAfter) =>
    Option.getOrElse(asRules(json), () => [])
      .map((rule) => {
        const operator = operators.find(([key]) => key === (rule.operator ?? "equals"))?.[1];
        return [valueText(rule.left), operator ?? rule.operator ?? "", valueText(rule.right)]
          .filter((part) => part !== "")
          .join(" ");
      })
      .join(" · ");

  const wordFor = (name: string, value: string): string => {
    switch (`${name}.${value}`) {
      case "onTimeout.approve":
        return gt`it goes on as if you had approved`;
      case "onTimeout.refuse":
        return gt`it goes on as if you had refused`;
      case "match.all":
        return gt`All the rules hold`;
      case "match.any":
        return gt`At least one holds`;
      case "ifMissed.run":
        return gt`it starts once`;
      case "ifMissed.skip":
        return gt`it does not start`;
      case "whileRunning.skip":
        return gt`it does not start again`;
      case "whileRunning.queue":
        return gt`it waits its turn`;
      case "whileRunning.parallel":
        return gt`both go on at once`;
      case "change.state":
        return gt`Its state`;
      case "change.label":
        return gt`A label added`;
      case "change.assignee":
        return gt`Who it is assigned to`;
      case "action.read":
        return gt`Reads it`;
      case "action.comment":
        return gt`Comments on it`;
      case "action.setState":
        return gt`Moves it to a state`;
      case "action.setPriority":
        return gt`Sets its priority`;
      case "action.replaceLabels":
        return gt`Sets its labels`;
      case "action.replaceAssignees":
        return gt`Assigns it`;
      case "action.create":
        return gt`Files an issue`;
      case "action.label":
        return gt`Labels it`;
      case "action.merge":
        return gt`Merges it`;
      default:
        return value;
    }
  };

  const modeText = (mode: RuntimeMode): string => {
    switch (mode) {
      case "approval-required":
        return gt`it asks you before it acts`;
      case "auto-accept-edits":
        return gt`it changes files without asking you, and asks for the rest`;
      case "auto":
        return gt`it does routine things without asking you`;
      case "full-access":
        return gt`it does everything without asking you first`;
    }
  };

  /** A value in words; null for none. What this version cannot say shows as it is written. */
  const valueOf = (
    name: string,
    json: Schema.Json | null,
    valueText: typeof textAfter,
  ): string | null => {
    if (json === null) return null;
    const raw = typeof json === "string" ? json : JSON.stringify(json);
    if (json === true) return gt`Yes`;
    if (json === false) return gt`No`;
    if (VALUES.has(name))
      return Option.match(asValue(json), { onNone: () => raw, onSome: valueText });
    switch (name) {
      case "project":
        return projectName(raw);
      case "bot":
        return bots.list.find((bot) => bot.id === raw)?.name ?? raw;
      case "runtimeMode":
        return isRuntimeMode(raw) ? modeText(raw) : raw;
      case "environment":
        return environments.find((each) => each.environmentId === raw)?.label ?? raw;
      case "priority":
        return priorityName(raw);
      case "duration":
      case "timeout":
        return Option.match(asDuration(json), {
          onNone: () => raw,
          onSome: ({ amount, unit }) => duration(amount, unit),
        });
      case "rules":
        return rulesOf(json, valueText);
      case "answers":
        return Option.match(asAnswers(json), {
          onNone: () => raw,
          onSome: (answers) =>
            answers.map((answer) => `${answer.label} (${answerText.kind(answer)})`).join(" · "),
        });
      case "weekdays":
        return Option.match(asDays(json), {
          onNone: () => raw,
          onSome: (days) =>
            days.length === 0
              ? gt`every day`
              : new Intl.ListFormat(locale, { type: "conjunction" }).format(
                  days.map((day) =>
                    new Intl.DateTimeFormat(locale, { weekday: "long" }).format(
                      new Date(2000, 0, 2 + day),
                    ),
                  ),
                ),
        });
      case "labels":
        return Option.match(asNames(json), {
          onNone: () => raw,
          onSome: (labels) => labels.join(", "),
        });
      default:
        return typeof json === "string" ? wordFor(name, json) : raw;
    }
  };

  /** `bot`: the one of the step, when this machine has it. */
  return (type: string, setting: SettingChange, bot?: Bot): SettingText => {
    const { name, before: was } = setting;
    const label = labelOf(type, name);
    // A step gives its bot no more than the bot's own permissions.
    const is =
      name === "runtimeMode" &&
      bot !== undefined &&
      isRuntimeMode(setting.after) &&
      isRuntimeModeAbove(setting.after, bot.permissions)
        ? bot.permissions
        : setting.after;
    const said = (json: Schema.Json | null, valueText: typeof textAfter) => {
      const text = valueOf(name, json, valueText);
      return text === null || text.trim() === "" ? null : withheld(text);
    };
    const then = said(was, textBefore);
    const now =
      name === "runtimeMode" && is === null
        ? asksFirst
          ? modeText("approval-required")
          : gt`those of the bot`
        : said(is, textAfter);
    if (then === now) return { label, change: null };
    return WRITTEN.has(name) && then !== null && now !== null
      ? { label, change: { kind: "text", ...textChange(then, now) } }
      : {
          label,
          change: {
            kind: "value",
            before: then,
            after: now,
            warns: name === "runtimeMode" && is === "full-access",
          },
        };
  };
}
