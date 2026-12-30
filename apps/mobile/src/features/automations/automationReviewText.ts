import { useAtomValue } from "@effect/atom-react";
import {
  ITS_OWN,
  type SettingChange,
  textChange,
  type TextChange,
} from "@yunoo/client-runtime/automation-review";
import {
  AUTOMATION_TRIGGER_ID,
  AutomationBotAnswer,
  AutomationDuration,
  type AutomationGraph,
  type AutomationReference,
  AutomationRule,
  AutomationValue,
  isAutomationReferencePart,
  isAutomationTextPart,
  RuntimeMode,
} from "@yunoo/contracts";
import { isWindowsDrivePath } from "@yunoo/shared/path";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react-native";

import { useFormattingLocale } from "../../i18n/formattingLocale";
import { botEnvironmentsAtom } from "../../state/bot-directory";
import {
  isBotGone,
  type StepBots,
  useDuration,
  usePriorityName,
  useProjectAt,
  useStepName,
  useValueText,
} from "./automationStepText";
import { useConjunction, useWithheldText } from "./automationText";
import { useTriggerText } from "./automationTriggerText";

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

/** What a bot has to answer that a reference reads, when it reads one still asked for. */
const answerAt = (graph: AutomationGraph, reference: AutomationReference) => {
  const step = graph.steps.find((each) => each.id === reference.step);
  return step?.type === "bot" && reference.path[0] === "answers" && reference.path.length === 2
    ? step.answers?.find((answer) => answer.key === reference.path[1])
    : undefined;
};

/** What kind of answer a bot has to give. */
function useAnswerKind() {
  const gt = useGT();
  const kindOf = (answer: AutomationBotAnswer) => {
    const choices = answer.choices ?? [];
    switch (answer.kind) {
      case "number":
        return gt`Number`;
      case "yesNo":
        return gt`Yes or no`;
      case "choice":
        return choices.length === 0 ? gt`Choice` : choices.join(", ");
      case undefined:
      case "text":
        return gt`Text`;
      default:
        return answer.kind;
    }
  };
  return (answer: AutomationBotAnswer) =>
    answer.mayBeEmpty === true ? gt`${{ kind: kindOf(answer) }}, may stay empty` : kindOf(answer);
}

function useOperators(): Readonly<Record<string, string>> {
  const gt = useGT();
  return {
    equals: gt`is`,
    notEquals: gt`is not`,
    contains: gt`contains`,
    isEmpty: gt`is empty`,
    isNotEmpty: gt`is not empty`,
    greaterThan: gt`is more than`,
    lessThan: gt`is less than`,
  };
}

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
  const locale = useFormattingLocale();
  const named = (name: string) => `[${name}]`;
  const textBefore = useValueText(before, named);
  const textAfter = useValueText(after, named);
  const duration = useDuration();
  const projectAt = useProjectAt(bots.environmentId);
  const triggerText = useTriggerText(bots.environmentId, undefined);
  const stepName = useStepName(bots);
  const conjunction = useConjunction();
  /** What decides of a run says which step an info is from: two of them may have the same name. */
  const sourced =
    (graph: AutomationGraph) =>
    (info: string, { step: from }: AutomationReference) => {
      const step = graph.steps.find((each) => each.id === from);
      return from === AUTOMATION_TRIGGER_ID || step === undefined
        ? `[${info}]`
        : gt`[${{ info }}, from “${{ step: stepName(step) }}”]`;
    };
  const was = {
    graph: before,
    text: textBefore,
    exact: useValueText(before, sourced(before)),
  };
  const is = {
    graph: after,
    text: textAfter,
    exact: useValueText(after, sourced(after)),
  };
  const priorityName = usePriorityName();
  const operators = useOperators();
  const answerKind = useAnswerKind();
  const withheld = useWithheldText();
  const environments = useAtomValue(botEnvironmentsAtom);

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
      case "schedule":
        return gt`When it starts`;
      case "prompt":
        return gt`Its prompt`;
      case "threadTitle":
        return gt`The title of its thread`;
      case "threadMode":
        return gt`Where it writes`;
      case "workspaceStrategy":
        return gt`Its workspace`;
      case "modelSelection":
        return gt`Its model`;
      case "interactionMode":
        return gt`How it works`;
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

  /** Each rule as a run takes it; one that cannot be read shows as it is written. */
  const rulesOf = (json: Schema.Json, raw: string, { exact, graph }: typeof is) =>
    Option.match(asRules(json), {
      onNone: () => raw,
      onSome: (rules) =>
        rules
          .map((rule) => {
            const operator = operators[rule.operator ?? "equals"];
            const [info] = rule.left;
            const isYesNo =
              rule.left.length === 1 &&
              info !== undefined &&
              isAutomationReferencePart(info) &&
              answerAt(graph, info.ref)?.kind === "yesNo";
            // An info alone is in its brackets; a text is told from the words around it.
            const quoted = (value: AutomationValue) =>
              value.some(isAutomationTextPart) ? gt`“${{ text: exact(value) }}”` : exact(value);
            const right = exact(rule.right);
            const comparedTo =
              rule.operator === "isEmpty" || rule.operator === "isNotEmpty"
                ? ""
                : isYesNo && right === "true"
                  ? gt`Yes`
                  : isYesNo && right === "false"
                    ? gt`No`
                    : quoted(rule.right);
            return [quoted(rule.left), operator ?? rule.operator ?? "", comparedTo]
              .filter((part) => part !== "")
              .join(" ");
          })
          .join(" · "),
    });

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
      case "threadMode.new_thread":
        return gt`New thread each run`;
      case "threadMode.continue":
        return gt`One thread, continuing the conversation`;
      case "threadMode.fresh_session":
        return gt`One thread, fresh session each run`;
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
    type: string,
    { name }: SettingChange,
    json: Schema.Json | null,
    side: typeof is,
  ): string | null => {
    if (json === null) return null;
    const raw = typeof json === "string" ? json : JSON.stringify(json);
    if (json === true) return gt`Yes`;
    if (json === false) return gt`No`;
    if (VALUES.has(name)) {
      const inWords = name === "issue" || name === "pullRequest" ? side.exact : side.text;
      return Option.match(asValue(json), { onNone: () => raw, onSome: inWords });
    }
    switch (name) {
      case "project":
        // A bot's own machine may have another project in that folder.
        return type === "bot" && (raw.startsWith("/") || isWindowsDrivePath(raw))
          ? raw
          : (projectAt(raw)?.title ?? raw);
      case "bot":
        return (
          bots.machines
            .find((each) => each.environmentId === bots.environmentId)
            ?.bots?.find((bot) => bot.id === raw)?.name ??
          // On another machine, only its id is known here.
          (side.graph.steps.some(
            (step) =>
              step.type === "bot" &&
              step.bot === raw &&
              step.environment === undefined &&
              isBotGone(bots, step),
          )
            ? gt`Deleted bot`
            : raw)
        );
      case "runtimeMode":
        return raw === ITS_OWN ? gt`those of the bot` : isRuntimeMode(raw) ? modeText(raw) : raw;
      case "schedule":
        return triggerText({ type: "scheduledTask", schedule: json }).name;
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
        return rulesOf(json, raw, side);
      case "answers":
        return Option.match(asAnswers(json), {
          onNone: () => raw,
          onSome: (answers) =>
            answers.map((answer) => `${answer.label} (${answerKind(answer)})`).join(" · "),
        });
      case "weekdays":
        return Option.match(asDays(json), {
          onNone: () => raw,
          onSome: (days) =>
            days.length === 0
              ? gt`every day`
              : conjunction(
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

  return (type: string, setting: SettingChange): SettingText => {
    const { name } = setting;
    const label = labelOf(type, name);
    const said = (json: Schema.Json | null, side: typeof is) => {
      const text = valueOf(type, setting, json, side);
      return text === null || text.trim() === "" ? null : withheld(text);
    };
    const then = said(setting.before, was);
    const now = said(setting.after, is);
    if (then === now && now !== null) return { label, change: null };
    return WRITTEN.has(name) && then !== null && now !== null
      ? { label, change: { kind: "text", ...textChange(then, now) } }
      : {
          label,
          change: {
            kind: "value",
            before: then,
            after: now,
            warns: name === "runtimeMode" && setting.after === "full-access",
          },
        };
  };
}
