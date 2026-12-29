import type { EnvironmentAutomation } from "@yunoo/client-runtime/state/automations";
import {
  type AutomationHold,
  botThatWaits,
  findBot,
  type FoundBot,
} from "@yunoo/client-runtime/state/automations-by-bot";
import type { AutomationInboxItem, AutomationSummary } from "@yunoo/contracts";
import { useGT } from "gt-react-native";

import { isPausedAutomation } from "../../state/automations";
import { useKnownBots } from "../../state/bot-directory";
import { askedIn } from "../inbox/questionBlocks";
import { serviceName } from "./AutomationIcon";
import { useFailureText, useOpening } from "./automationRunText";
import { useQueueFullText, useReleasingText, useWhen, useWithheldText } from "./automationText";

/** A line about an automation; `warning` when its owner has something to act on. */
export interface AutomationLine {
  readonly tone: "plain" | "warning";
  readonly text: string;
}

const plain = (text: string): AutomationLine => ({ tone: "plain", text });
const warning = (text: string): AutomationLine => ({ tone: "warning", text });

/** What keeps an automation from its work, whatever its last run did; null when nothing does. */
export function useTroubleLine() {
  const gt = useGT();
  const queueFull = useQueueFullText();
  const problemOf = ({ problem, triggerService }: AutomationSummary): string | null => {
    const service = triggerService === undefined ? undefined : serviceName(triggerService);
    switch (problem) {
      case undefined:
        return null;
      case "disconnected":
        return service === undefined
          ? gt`Cannot see what it watches: its account is not connected`
          : gt`${{ service }} is not connected`;
      case "missingTool":
        return service === undefined
          ? gt`Cannot see what it watches: a tool is not installed`
          : gt`The tool for ${{ service }} is not installed`;
      case "unavailable":
        return gt`Cannot see what it watches for now: the service is not answering`;
      case "waiting":
        return gt`Cannot see what it watches for now: the service asks to wait`;
      case "missingState":
        return gt`The state it watches no longer exists`;
      case "missingLabel":
        return gt`The label it watches no longer exists`;
      default:
        return gt`Cannot see what it watches`;
    }
  };
  return (automation: AutomationSummary, inFull = false): AutomationLine | null => {
    const { enabled, problem } = automation;
    if (enabled && automation.cannotStart !== undefined) {
      return warning(
        automation.cannotStart === "publish"
          ? gt`Publish it again to put it back to work`
          : automation.cannotStart === "unreadable"
            ? gt`It can no longer be read`
            : gt`Change its steps, then publish it to put it back to work`,
      );
    }
    // Full, it reads nothing: a service that did not answer before is no longer asked.
    const full =
      enabled && (problem === undefined || problem === "unavailable" || problem === "waiting")
        ? automation.queueFull
        : undefined;
    if (full !== undefined) {
      const said = inFull ? queueFull.full(automation, full) : queueFull.line(full);
      return full.by === "blocked" ? warning(said) : plain(said);
    }
    const said = problemOf(automation);
    if (said !== null) return warning(said);
    return automation.watching === false
      ? warning(gt`Not watching yet: it could not read its project. It tries again every minute.`)
      : null;
  };
}

/** The one line under its name: what is wrong, how its last run went, or when it runs next. */
export function useAutomationLine() {
  const gt = useGT();
  const when = useWhen();
  const releasing = useReleasingText();
  const trouble = useTroubleLine();
  const opening = useOpening();
  const next = (automation: AutomationSummary): AutomationLine => {
    const pausedAt = automation.pausedAt ?? null;
    const nextRunAt = automation.nextRunAt ?? null;
    if (automation.publishedVersion === null) return plain(gt`Not published yet`);
    if (isPausedAutomation(automation)) {
      return plain(
        pausedAt === null ? gt`Paused` : gt`Paused since ${{ when: when.past(pausedAt) }}`,
      );
    }
    return plain(
      nextRunAt === null
        ? gt`Has not run yet`
        : gt`Next time ${{ when: when.upcoming(nextRunAt) }}`,
    );
  };
  return (automation: AutomationSummary): AutomationLine => {
    const wrong = trouble(automation);
    if (wrong !== null) return wrong;
    if (isPausedAutomation(automation)) return next(automation);
    const run = automation.lastRun ?? null;
    const isWrong = run?.status === "stopped" || run?.status === "unfinished";
    if (automation.enabled && (automation.heldStarts ?? 0) > 0 && !isWrong) {
      return plain(releasing.line(automation));
    }
    if (automation.missedWhileOff === true) {
      return warning(gt`The last planned time was missed: Yunoo was off`);
    }
    if (run === null) return next(automation);
    const at = when.past(run.startedAt);
    switch (run.status) {
      case "running":
      case "waiting":
      case "paused":
        return plain(gt`Running since ${{ when: at }}`);
      case "completed":
        return plain(gt`${{ when: opening(at) }}: finished`);
      case "cancelled":
        return plain(gt`${{ when: opening(at) }}: stopped before the end`);
      case "unfinished":
        return warning(gt`Prompt sent ${{ when: at }}, but the agent did not finish`);
      case "stopped": {
        // Never the service's own words: they are in the run, a tap away.
        const stoppedAt = when.past(run.endedAt ?? run.startedAt);
        const step = run.failedStep ?? "";
        return warning(
          step === ""
            ? gt`Stopped ${{ when: stoppedAt }}: a step failed`
            : gt`Stopped ${{ when: stoppedAt }}: the step “${{ step }}” failed`,
        );
      }
      default:
        return (automation.nextRunAt ?? null) === null
          ? plain(opening(gt`in a state this version of Yunoo does not know`))
          : next(automation);
    }
  };
}

/** A bot's name; one not known here is just a bot, and its machine says the rest. */
export function useBotName() {
  const gt = useGT();
  return (found: FoundBot) =>
    found.state === "known"
      ? found.bot.name
      : found.state === "deleted"
        ? gt`Deleted bot`
        : gt`A bot`;
}

/** The line of an automation one of whose runs waits for its owner, but for an approval. */
export function useHoldLine() {
  const gt = useGT();
  const known = useKnownBots();
  const failure = useFailureText();
  return (
    entry: EnvironmentAutomation,
    hold: Exclude<AutomationHold, { readonly by: "approval" }>,
  ): AutomationLine => {
    const waits = botThatWaits(entry);
    const found = waits === null ? null : findBot(known, waits);
    const name = found === null ? null : found.state === "known" ? found.bot.name : gt`A bot`;
    if (hold.by === "thread") {
      return plain(
        name === null ? gt`Waiting for your answer` : gt`${{ name }} is waiting for your answer`,
      );
    }
    if (hold.item?.onTrigger === true) {
      return warning(failure.unreadTrigger(hold.item.about?.name ?? null));
    }
    return warning(name === null ? gt`A step could not finish` : gt`${{ name }} could not finish`);
  };
}

/** The line of an automation that waits for an approval, with who wrote the question. */
export function useApprovalLine() {
  const gt = useGT();
  const withheld = useWithheldText();
  return (approval: Extract<AutomationInboxItem, { readonly kind: "approval" }>) => {
    const { title, titleFrom } = askedIn(approval);
    const question = withheld(title);
    switch (titleFrom) {
      case undefined:
        return plain(gt`Waits for your approval: ${{ question }}`);
      case "bot":
        return plain(gt`Waits for your approval, in a bot's words: ${{ question }}`);
      case "issue":
        return plain(gt`Waits for your approval, in the issue's words: ${{ question }}`);
      case "pullRequest":
        return plain(gt`Waits for your approval, in the pull request's words: ${{ question }}`);
      default:
        return plain(gt`Waits for your approval, in words the automation read: ${{ question }}`);
    }
  };
}
