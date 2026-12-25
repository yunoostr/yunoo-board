import {
  AUTOMATION_TRIGGER_ID,
  type Automation,
  type AutomationGraph,
  type AutomationReference,
  isAutomationReferencePart,
  type AutomationStep,
  type AutomationTrigger,
  type AutomationTryResult,
  type AutomationTryStep,
  type AutomationValue,
  isAutomationTextPart,
} from "@yunoo/contracts";
import { useGT, useLocale } from "gt-react";
import {
  ClockIcon,
  CodeIcon,
  HourglassIcon,
  InboxIcon,
  PlayIcon,
  RepeatIcon,
  SplitIcon,
  UserCheckIcon,
  WebhookIcon,
  WorkflowIcon,
} from "lucide-react";
import type { ElementType } from "react";

import { useProjects } from "~/state/entities";
import { AnyBot, botIcon, botOf, isBotGone, type StepBots } from "./AutomationBotStep";
import { triedSteps } from "./automationCanvas.logic";
import { useInfoNames } from "./automationInfos";
import { LinearIcon } from "../Icons";
import { issueTrackerPresentation, IssueGlyph } from "../issue/issuePresentation";
import { PullRequestGlyph } from "../pullRequest/pullRequestIcons";

/** Linear's mark in its own violet, as the automations show the apps they use. */
const LinearColorIcon = (props: { className?: string }) => (
  <LinearIcon {...props} style={{ color: "#5e6ad2" }} />
);

/** A service's name and its logo, Linear's in colour like the other apps' marks. */
export const servicePresentation = (kind: string) => {
  const presentation = issueTrackerPresentation(kind);
  return kind === "linear" ? { ...presentation, Icon: LinearColorIcon } : presentation;
};

/** What did not answer, as its name reads: a repository's own, such as "acme/api", or its service's. */
export const sourceName = (name: string) =>
  name.includes("/") ? name : servicePresentation(name).providerName;

/** What a card shows: its name, one line of what it does, and its logo or icon. */
export interface StepText {
  readonly name: string;
  readonly line: string;
  readonly Icon: ElementType<{ className?: string }>;
  /** A service's logo, drawn in the text's colour; a plain icon is muted. */
  readonly logo: boolean;
  /** What a bot has to do, on its card. */
  readonly brief?: string;
}

/**
 * A setting as one line: its text, with the name of each info an earlier step gives, as `named`
 * writes it among the owner's words.
 */
function useValueText(graph: AutomationGraph | undefined, named?: (name: string) => string) {
  const infoName = useInfoNames();
  const nameOf = ({ step: from, path }: AutomationReference) => {
    const name = infoName(
      path,
      from === AUTOMATION_TRIGGER_ID
        ? graph?.trigger
        : graph?.steps.find((step) => step.id === from),
    );
    return named === undefined ? name : named(name);
  };
  return (value: AutomationValue | undefined) =>
    (value ?? [])
      .map((part) => (isAutomationTextPart(part) ? part.text : nameOf(part.ref)))
      .join("")
      .replace(/\s+/g, " ")
      .trim();
}

/** The hour as people say it: "9 h", "9:30" in French; "9 AM" in English. */
function useClockTime() {
  const locale = useLocale();
  return (time: string) => {
    const [hours = "0", minutes = "0"] = time.split(":");
    const at = new Date(2000, 0, 3, Number(hours), Number(minutes));
    return new Intl.DateTimeFormat(locale, {
      hour: "numeric",
      ...(at.getMinutes() === 0 ? {} : { minute: "2-digit" }),
    })
      .formatToParts(at)
      .map((part) => (part.type === "hour" ? String(Number(part.value)) : part.value))
      .join("");
  };
}

/** The names, the lines and the logos of an automation's trigger and steps. */
export function useStepText(
  automation: Pick<Automation, "services">,
  graph?: AutomationGraph,
  bots?: StepBots,
) {
  const gt = useGT();
  const locale = useLocale();
  const clock = useClockTime();
  const projects = useProjects();
  const valueText = useValueText(graph);
  const projectName = (project: string | undefined) =>
    projects.find((each) => each.id === project)?.title ?? project ?? "";
  const service = (project: string | undefined, kind: "issues" | "pullRequests") => {
    const found = project === undefined ? undefined : automation.services?.[project]?.[kind];
    return found === undefined || found === null ? null : servicePresentation(found);
  };
  const where = (project: string | undefined, kind: "issues" | "pullRequests") => {
    const presentation = service(project, kind);
    const name = projectName(project);
    return presentation === null
      ? name
      : name === ""
        ? presentation.providerName
        : `${presentation.providerName}, ${name}`;
  };
  const weekday = (day: number) =>
    new Intl.DateTimeFormat(locale, { weekday: "long" }).format(new Date(2000, 0, 2 + day));
  const list = (names: ReadonlyArray<string>) =>
    new Intl.ListFormat(locale, { type: "conjunction" }).format(names);
  const plain = (Icon: StepText["Icon"]) => ({ Icon, logo: false });
  // "1 heure", "2 heures": the locale's own words and plural for a length of time.
  const duration = (amount: number, unit: string) =>
    new Intl.NumberFormat(locale, {
      style: "unit",
      unit: unit === "minutes" ? "minute" : unit === "days" ? "day" : "hour",
      unitDisplay: "long",
    }).format(amount);
  const logoOf = (
    project: string | undefined,
    kind: "issues" | "pullRequests",
    fallback: StepText["Icon"],
  ) => {
    const presentation = service(project, kind);
    return presentation === null ? plain(fallback) : { Icon: presentation.Icon, logo: true };
  };

  const trigger = (value: AutomationTrigger | null): StepText => {
    if (value === null) {
      return {
        name: gt`Start`,
        line: gt`Not chosen yet`,
        ...plain(PlayIcon),
      };
    }
    switch (value.type) {
      case "manual":
        return { name: gt`When I start it`, line: gt`By hand`, ...plain(PlayIcon) };
      case "time": {
        const days = value.weekdays ?? [];
        const at = clock(value.time ?? "09:00");
        const zone = (value.timeZone ?? "").split("/").at(-1)?.replaceAll("_", " ") ?? "";
        return {
          name:
            days.length === 0 || days.length === 7
              ? gt`Every day at ${{ time: at }}`
              : gt`Every ${{ days: list(days.map(weekday)) }} at ${{ time: at }}`,
          line: zone === "" ? gt`This computer's time` : gt`${{ zone }} time`,
          ...plain(ClockIcon),
        };
      }
      case "interval":
        return {
          name: gt`Every ${{ duration: duration(value.everyMinutes ?? 60, "minutes") }}`,
          line: gt`Over and over`,
          ...plain(RepeatIcon),
        };
      case "issueOpened":
        return {
          name: gt`A new issue`,
          line: where(value.project, "issues"),
          ...logoOf(value.project, "issues", IssueGlyph.issue),
        };
      case "issueChanged": {
        const to = value.to ?? "…";
        return {
          name:
            value.change === "label"
              ? gt`An issue gets the label ${{ to }}`
              : value.change === "assignee"
                ? gt`An issue is assigned to ${{ to }}`
                : gt`An issue moves to ${{ to }}`,
          line: where(value.project, "issues"),
          ...logoOf(value.project, "issues", IssueGlyph.issue),
        };
      }
      case "pullRequestOpened":
        return {
          name: gt`A new pull request`,
          line: where(value.project, "pullRequests"),
          ...logoOf(value.project, "pullRequests", PullRequestGlyph.pullRequest),
        };
      case "webhook":
        return {
          name: gt`When a service calls it`,
          line: gt`An address to call`,
          ...plain(WebhookIcon),
        };
      default:
        return {
          name: gt`A trigger of a newer version`,
          line: gt`Update Yunoo to change it`,
          ...plain(WorkflowIcon),
        };
    }
  };

  const named = (step: AutomationStep, fallback: string) =>
    step.title.trim() === "" ? fallback : step.title;

  const step = (value: AutomationStep): StepText => {
    switch (value.type) {
      // Named, a card still says what it does and where, whatever its name says.
      case "notify":
        return {
          name: named(value, gt`Notify me`),
          line:
            value.title.trim() === ""
              ? valueText(value.message) || gt`Message in your inbox`
              : gt`Message in your inbox`,
          ...plain(InboxIcon),
        };
      case "approval":
        return {
          name: named(value, gt`Ask for my approval`),
          line:
            value.title.trim() === ""
              ? valueText(value.question) || gt`Question in your inbox`
              : gt`Question in your inbox`,
          ...plain(UserCheckIcon),
        };
      case "condition": {
        const [rule] = value.rules;
        const looksAt = rule?.left.find(isAutomationReferencePart)?.ref.step;
        const asked = graph?.steps.find((each) => each.id === looksAt);
        const bot = asked?.type === "bot" && bots !== undefined ? botOf(bots, asked) : undefined;
        return {
          name: named(value, gt`Two paths`),
          line:
            value.rules.length > 1
              ? gt`By ${{ count: value.rules.length }} rules`
              : bot === undefined
                ? gt`By a rule`
                : gt`By the answer of ${{ name: bot.name }}`,
          ...plain(SplitIcon),
        };
      }
      case "bot": {
        const bot = bots === undefined ? undefined : botOf(bots, value);
        const brief = valueText(value.brief);
        if (bot === undefined || bots === undefined) {
          return {
            name: named(value, gt`A bot`),
            line:
              bots !== undefined && isBotGone(bots, value)
                ? gt`This bot was deleted`
                : value.bot === undefined
                  ? gt`Choose a bot`
                  : "",
            brief,
            Icon: AnyBot,
            logo: true,
          };
        }
        // Named without it, the card still says which bot works.
        const said = value.title.trim() === "" || value.title.includes(bot.name);
        return {
          name: named(value, bot.name),
          line: said ? bot.role : [bot.name, bot.role].filter((part) => part !== "").join(", "),
          brief,
          Icon: botIcon(bots.environmentId, bot),
          logo: true,
        };
      }
      case "wait": {
        const amount = value.duration?.amount ?? 1;
        const unit = value.duration?.unit ?? "hours";
        const waits = gt`Wait ${{ duration: duration(amount, unit) }}`;
        return {
          name: named(value, waits),
          line: value.title.trim() === "" ? gt`Then goes on` : waits,
          ...plain(HourglassIcon),
        };
      }
      case "workflow":
        return {
          name: named(value, gt`Run a workflow`),
          line:
            value.title.trim() === ""
              ? (value.workflow ?? "")
              : gt`Runs the workflow ${{ workflow: value.workflow ?? "…" }}`,
          ...plain(CodeIcon),
        };
      case "issue": {
        const fallback = {
          read: gt`Read the issue`,
          comment: gt`Comment on the issue`,
          setState: gt`Move the issue to ${{ state: value.state ?? "…" }}`,
          setPriority: gt`Set the issue's priority`,
          replaceLabels: gt`Set the issue's labels`,
          replaceAssignees: gt`Assign the issue`,
          create: gt`File an issue`,
        }[value.action ?? "read"];
        // Named, its line says what it does there: "Linear, comments on the issue".
        const does = {
          read: gt`reads the issue`,
          comment: gt`comments on the issue`,
          setState: gt`moves it to ${{ state: value.state ?? "…" }}`,
          setPriority: gt`sets its priority`,
          replaceLabels: gt`sets its labels`,
          replaceAssignees: gt`assigns it`,
          create: gt`files an issue`,
        }[value.action ?? "read"];
        const at = service(value.project, "issues")?.providerName;
        return {
          name: named(value, fallback ?? gt`Act on an issue`),
          line:
            value.title.trim() === "" || does === undefined
              ? where(value.project, "issues")
              : at === undefined
                ? does
                : `${at}, ${does}`,
          ...logoOf(value.project, "issues", IssueGlyph.issue),
        };
      }
      case "pullRequest": {
        const fallback = {
          read: gt`Read the pull request`,
          comment: gt`Comment on the pull request`,
          label: gt`Label the pull request`,
          merge: gt`Merge the pull request`,
        }[value.action ?? "read"];
        const does = {
          read: gt`reads the pull request`,
          comment: gt`comments on the pull request`,
          label: gt`labels it`,
          merge: gt`merges it`,
        }[value.action ?? "read"];
        const at = service(value.project, "pullRequests")?.providerName;
        return {
          name: named(value, fallback ?? gt`Act on a pull request`),
          line:
            value.title.trim() === "" || does === undefined
              ? where(value.project, "pullRequests")
              : at === undefined
                ? does
                : `${at}, ${does}`,
          ...logoOf(value.project, "pullRequests", PullRequestGlyph.pullRequest),
        };
      }
      default:
        return {
          name: named(value, gt`A step of a newer version`),
          line: gt`Update Yunoo to change it`,
          ...plain(WorkflowIcon),
        };
    }
  };

  return { trigger, step, projectName, duration };
}

/**
 * What a step does, as an action on its item: "Comments on YB-498", "Message in your inbox".
 * Said in the confirmation of a run for real and in what a run did; null for a step that only
 * decides or waits.
 */
export function useStepAction(bots: StepBots) {
  const gt = useGT();
  return (step: AutomationStep, item: string | null): string | null => {
    const issue = item ?? gt`the issue`;
    const pullRequest = item ?? gt`the pull request`;
    switch (step.type) {
      case "notify":
        return gt`Message in your inbox`;
      case "approval":
        return gt`Question in your inbox`;
      case "workflow":
        return gt`Runs the workflow ${{ workflow: step.workflow ?? "…" }}`;
      case "bot": {
        const name = botOf(bots, step)?.name ?? gt`A bot`;
        return item === null ? gt`${{ name }} works` : gt`${{ name }} works on ${{ item }}`;
      }
      case "issue":
        switch (step.action) {
          case "read":
            return gt`Reads ${{ item: issue }}`;
          case "comment":
            return gt`Comments on ${{ item: issue }}`;
          case "setState":
            return gt`Moves ${{ item: issue }} to ${{ state: step.state ?? "…" }}`;
          case "setPriority":
            return gt`Sets the priority of ${{ item: issue }}`;
          case "replaceLabels":
            return gt`Sets the labels of ${{ item: issue }}`;
          case "replaceAssignees":
            return gt`Assigns ${{ item: issue }}`;
          case "create":
            return gt`Files an issue`;
          default:
            return null;
        }
      case "pullRequest":
        switch (step.action) {
          case "read":
            return gt`Reads ${{ item: pullRequest }}`;
          case "comment":
            return gt`Comments on ${{ item: pullRequest }}`;
          case "label":
            return gt`Labels ${{ item: pullRequest }}`;
          case "merge":
            return gt`Merges ${{ item: pullRequest }}`;
          default:
            return null;
        }
      default:
        return null;
    }
  };
}

/** What a step that finished did, on the item it was on: "Commented on YB-498". */
export function useStepDone() {
  const gt = useGT();
  return (step: AutomationStep, item: string | null): string | null => {
    const issue = item ?? gt`the issue`;
    const pullRequest = item ?? gt`the pull request`;
    switch (step.type) {
      case "notify":
        return gt`Wrote a message in your inbox`;
      case "approval":
        return gt`Asked you in your inbox`;
      case "workflow":
        return gt`Ran the workflow ${{ workflow: step.workflow ?? "…" }}`;
      case "issue":
        switch (step.action) {
          case "read":
            return gt`Read ${{ item: issue }}`;
          case "comment":
            return gt`Commented on ${{ item: issue }}`;
          case "setState":
            return gt`Moved ${{ item: issue }} to ${{ state: step.state ?? "…" }}`;
          case "setPriority":
            return gt`Set the priority of ${{ item: issue }}`;
          case "replaceLabels":
            return gt`Set the labels of ${{ item: issue }}`;
          case "replaceAssignees":
            return gt`Assigned ${{ item: issue }}`;
          case "create":
            return gt`Filed an issue`;
          default:
            return null;
        }
      case "pullRequest":
        switch (step.action) {
          case "read":
            return gt`Read ${{ item: pullRequest }}`;
          case "comment":
            return gt`Commented on ${{ item: pullRequest }}`;
          case "label":
            return gt`Labeled ${{ item: pullRequest }}`;
          case "merge":
            return gt`Merged ${{ item: pullRequest }}`;
          default:
            return null;
        }
      default:
        return null;
    }
  };
}

/** A step of a confirmation, before the run: what the try showed of it, or its settings alone. */
interface ToWrite {
  readonly step: AutomationStep;
  /** Null for a step the try did not show for sure. */
  readonly tried: AutomationTryStep | null;
  /** The step that gives its text at that moment. */
  readonly textBy?: string | undefined;
}

/** The setting that says which issue or pull request a step acts on; none for one it files. */
const targetOf = (step: AutomationStep) =>
  step.type === "issue" && step.action !== "create"
    ? step.issue
    : step.type === "pullRequest"
      ? step.pullRequest
      : undefined;

/** Whether a step acts on the issue or pull request that started the run. */
const isOnTrigger = (step: AutomationStep) => {
  const [only, ...more] = targetOf(step) ?? [];
  return (
    only !== undefined &&
    more.length === 0 &&
    isAutomationReferencePart(only) &&
    only.ref.step === AUTOMATION_TRIGGER_ID &&
    only.ref.path.join(".") === "url"
  );
};

/** Whether a step writes in an app, on another item than the one that starts the run. */
export const writesElsewhere = (
  { step, tried }: ToWrite,
  trial: Pick<AutomationTryResult, "url">,
) => {
  if (step.type === "bot" || step.type === "workflow") return true;
  if (step.type !== "issue" && step.type !== "pullRequest") return false;
  if (step.action === "read") return false;
  return tried?.on === undefined ? !isOnTrigger(step) : tried.on.url !== trial.url;
};

/** What the settings of a step say it writes and on what, its infos by their names. */
function useStepSettings(graph: AutomationGraph, nameOf: (id: string) => string) {
  const gt = useGT();
  const valueText = useValueText(graph, (name) => `[${name}]`);
  const priorities: Readonly<Record<string, string>> = {
    urgent: gt`Urgent`,
    high: gt`High`,
    medium: gt`Medium`,
    low: gt`Low`,
    none: gt`None`,
  };
  /** The item a step the try did not show acts on, as its settings name it. */
  const itemOf = (step: AutomationStep, trial: AutomationTryResult) => {
    if (isOnTrigger(step)) return trial.on;
    const target = targetOf(step);
    const from = target?.find(isAutomationReferencePart)?.ref.step;
    if (from === undefined) {
      const seen = triedSteps(trial).find((each) => each.step === step.id && each.on !== undefined);
      return (seen?.on?.name ?? valueText(target)) || null;
    }
    return step.type === "issue"
      ? gt`the issue “${{ name: nameOf(from) }}” gives`
      : gt`the pull request “${{ name: nameOf(from) }}” gives`;
  };
  /** What it writes, as the try showed it or by its settings; empty when its action says it all. */
  const writtenBy = (step: AutomationStep, tried: AutomationTryStep | null): string => {
    switch (step.type) {
      case "notify":
        return tried?.text ?? valueText(step.message);
      case "approval":
        return tried?.text ?? valueText(step.question);
      case "pullRequest":
        if (step.action === "merge") return step.mergeMethod ?? "";
        if (step.action === "label") return tried?.text ?? (step.labels ?? []).join(", ");
        return tried?.text ?? valueText(step.body);
      case "issue":
        switch (step.action) {
          // Its action already names the state.
          case "setState":
            return "";
          case "setPriority":
            return priorities[step.priority ?? ""] ?? step.priority ?? "";
          case "replaceLabels":
            return (tried?.text ?? (step.labels ?? []).join(", ")) || gt`None`;
          case "comment":
            return tried?.text ?? valueText(step.body);
          case "create":
            return tried?.text ?? valueText(step.issueTitle);
          default:
            return tried?.text ?? valueText(step.assignee);
        }
      default:
        return "";
    }
  };
  return { valueText, itemOf, writtenBy };
}

const said = (...lines: ReadonlyArray<string>) => ({ lines, writes: true });
const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

/**
 * What a step will write when the automation runs for real, whole: "Comments on YB-498: …". Null
 * for one that writes nothing by itself; `writes` is false for one left with nothing to write.
 */
export function useToWrite(
  { projectName, duration, step: textOfStep }: ReturnType<typeof useStepText>,
  graph: AutomationGraph,
  bots: StepBots,
  nameOf: (id: string) => string,
) {
  const gt = useGT();
  const stepAction = useStepAction(bots);
  const { valueText, itemOf, writtenBy } = useStepSettings(graph, nameOf);
  return ({ step, tried, textBy }: ToWrite, trial: AutomationTryResult) => {
    switch (step.type) {
      case "workflow":
        return said(`${textOfStep(step).name}: ${gt`a try does not start it, and it can write`}`);
      case "bot":
        return said(
          `${textOfStep(step).name}: ${gt`works for real, and can write with its tools`}`,
        );
      case "notify":
      case "approval":
      case "issue":
      case "pullRequest":
        break;
      default:
        return null;
    }
    const files = step.type === "issue" && step.action === "create";
    const action = files
      ? gt`Files an issue in ${{ project: projectName(step.project) }}`
      : (stepAction(step, tried?.on?.name ?? itemOf(step, trial)) ?? textOfStep(step).name);
    // Left empty by its infos, a run skips it.
    const mayBeEmpty =
      (step.type === "issue" || step.type === "pullRequest") &&
      ["comment", "create", "replaceAssignees"].includes(step.action ?? "");
    const unasked =
      step.type === "approval" && step.onTimeout === "approve" && step.timeout !== undefined
        ? [
            gt`No answer within ${{ duration: duration(step.timeout.amount ?? 1, step.timeout.unit ?? "hours") }} counts as a yes`,
          ]
        : [];
    if (textBy !== undefined) {
      return said(
        gt`${{ action }}: with what “${{ name: nameOf(textBy) }}” gives at that moment, so its text can differ from the try`,
        ...unasked,
      );
    }
    const text = oneLine(writtenBy(step, tried));
    if (text === "") {
      return mayBeEmpty
        ? { lines: [gt`${{ action }}: nothing to write, so nothing is written`], writes: false }
        : said(action, ...unasked);
    }
    const body = files ? oneLine(tried?.body ?? valueText(step.body)) : "";
    return said(
      gt`${{ action }}: ${{ text }}`,
      ...(body === "" ? [] : [gt`Description: ${{ text: body }}`]),
      ...unasked,
    );
  };
}

/**
 * What a step did in a try, in one line; null where its usual line says it. `nameOf` names a step
 * by its id.
 */
export function useTryText(nameOf: (id: string) => string) {
  const gt = useGT();
  return (step: AutomationStep | null, tried: AutomationTryStep, on: string | null) => {
    switch (tried.outcome) {
      case "failed":
        return tried.text ?? gt`It stopped here.`;
      case "decided":
        return tried.branch === "yes" ? gt`Yes` : gt`No`;
      case "skipped":
        if (tried.needs === tried.step) {
          return gt`Too many ways lead here: this try did not go further`;
        }
        if (tried.needs !== undefined) {
          return gt`Not known in advance: it goes by what “${{ name: nameOf(tried.needs) }}” gives`;
        }
        return step?.type === "wait"
          ? gt`A try does not wait`
          : step?.type === "bot"
            ? gt`Brief ready, bot not launched`
            : gt`A try does not start it`;
      case "read": {
        const title = tried.text;
        if (step !== null) return title ?? null;
        if (on === null) return title ?? null;
        return title === undefined ? on : gt`${{ item: on }}: ${{ title }}`;
      }
      case "held":
        if (step?.type === "notify") return gt`Message ready, not sent`;
        if (step?.type === "approval") return gt`Question ready, not asked; goes on as if approved`;
        if (
          step?.type === "issue" &&
          (step.action === "create" || step.action === "replaceAssignees") &&
          (tried.text ?? "").trim() === ""
        ) {
          return gt`Nothing to write, so nothing is written`;
        }
        if (step?.type === "issue" && step.action === "create") return gt`Issue ready, not filed`;
        if (step?.type === "issue" && step.action === "setState") {
          return gt`Would move to ${{ state: tried.text ?? "" }}`;
        }
        if (step?.type === "pullRequest" && step.action === "merge") {
          return gt`Merge ready, not done`;
        }
        if ((step?.type === "issue" || step?.type === "pullRequest") && step.action === "comment") {
          if ((tried.text ?? "").trim() === "") return gt`Nothing to post: the comment is empty`;
          return gt`Comment ready, not posted`;
        }
        return gt`Change ready, not made`;
    }
  };
}
