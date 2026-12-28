import { NO_LOSS } from "@yunoo/client-runtime/automation-loss";
import {
  type AutomationGraph,
  type AutomationPublishLoss,
  type AutomationPublishLossInput,
  type AutomationSummary,
  automationWatches,
  type EnvironmentId,
} from "@yunoo/contracts";
import { part, plural, useGT, useLocale } from "gt-react";

import { ANSWER_WITHIN_MS, answeredWithin } from "./automationDraftSaves";
import { scheduleOf } from "./automationTask.logic";
import { useClientSettings } from "~/hooks/useSettings";
import { automationEnvironment } from "~/state/automations";
import { useEnvironment } from "~/state/environments";
import { useAtomCommand } from "~/state/use-atom-command";
import { parseTimestampDate, resolveHour12 } from "~/timestampFormat";

const QUARTER_MS = 15 * 60_000;

/** The time of a date as the locale says it: "9 h" on the hour in French, "9:59" otherwise. */
export function useTimeOf() {
  const locale = useLocale();
  const hour12 = resolveHour12(useClientSettings((settings) => settings.timestampFormat));
  // The hour without a leading zero: "9 h", not the "09 h" some engines give for an hour alone.
  return (date: Date) =>
    new Intl.DateTimeFormat(locale, {
      hour: "numeric",
      ...(date.getMinutes() === 0 ? {} : { minute: "2-digit" }),
      hour12,
    })
      .formatToParts(date)
      .map((each) => (each.type === "hour" ? String(Number(each.value)) : each.value))
      .join("");
}

/** Whether what comes while it has no room is read again later: a call or a time is not. */
export const readsLater = (trigger: string | null | undefined) =>
  ["issueOpened", "issueChanged", "pullRequestOpened"].includes(trigger ?? "");

/** What a list from before `publishedAt` says of what waits is over: only the next one knows. */
export const asPublished = (
  listed: AutomationSummary | undefined,
  publishedAt: string,
): AutomationSummary | undefined => {
  if (listed === undefined || listed.updatedAt >= publishedAt) return listed;
  const { cannotStart: _why, heldStarts: _starts, waitingCalls: _calls, ...others } = listed;
  return others;
};

/** What a list tells of the starts an automation has waiting. */
export type Waiting = Partial<
  Pick<
    AutomationSummary,
    | "cannotStart"
    | "heldStarts"
    | "publishGivesUp"
    | "publishKeepsHeld"
    | "updatedAt"
    | "waitingCalls"
  >
>;

/**
 * Reads what publishing gives up, as the server counts it at that moment. Null for a machine that
 * does not tell: `useLostText` then says what its list knows.
 */
export function useReadPublishLoss(environmentId: EnvironmentId) {
  const read = useAtomCommand(automationEnvironment.readPublishLoss, { reportFailure: false });
  const isTold =
    useEnvironment(environmentId)?.serverConfig?.environment.capabilities.automationPublishLoss;
  if (isTold !== true) return null;
  return async (input: AutomationPublishLossInput): Promise<AutomationPublishLoss> => {
    const answer = await answeredWithin(read({ environmentId, input }), ANSWER_WITHIN_MS, null);
    // Not read, it is taken for nothing: publishing is then refused with what it would be.
    return answer?._tag === "Success" ? answer.value : NO_LOSS;
  };
}

/**
 * For a machine that does not count it: what is given up of what waits to start once `next` runs,
 * in a sentence; null for nothing. What waits was for what started it: a version that looks at
 * something else drops it.
 */
export function useLostText() {
  const gt = useGT();
  return (props: {
    readonly summary: Waiting | undefined;
    /** The version that runs; null when there is none, or when nobody can read it. */
    readonly published: AutomationGraph | null;
    /** What started the draft `summary` tells of. */
    readonly listed: AutomationGraph["trigger"];
    readonly next: AutomationGraph;
  }) => {
    const { listed, next, published, summary } = props;
    const watches = automationWatches(next.trigger);
    const givesUp = summary?.publishGivesUp === true;
    // Nobody can read the one that runs: the server told what that draft would give up.
    if (summary?.cannotStart !== undefined && (published === null || givesUp)) {
      const isAsListed = automationWatches(listed) === watches;
      if (isAsListed && !givesUp) return null;
      return isAsListed && summary.publishKeepsHeld === true
        ? gt`Of what came in meanwhile, only the starts already waiting can still go.`
        : gt`What came in meanwhile will start nothing.`;
    }
    const isCalled = (graph: AutomationGraph) => scheduleOf(graph.trigger)?.type === "webhook";
    const stopsCalls = published !== null && isCalled(published) && !isCalled(next);
    const count = stopsCalls ? (summary?.waitingCalls ?? 0) : (summary?.heldStarts ?? 0);
    const isSame = published === null || automationWatches(published.trigger) === watches;
    const dropped =
      count === 0 || (isSame && !stopsCalls)
        ? null
        : gt`${plural(
            { count },
            {
              one: part`What starts it changes: the ${{ count }} start that is waiting will be dropped.`,
              other: part`What starts it changes: the ${{ count }} starts that are waiting will be dropped.`,
            },
          )}`;
    return stopsCalls
      ? [gt`Its address will be deleted: calls to it will no longer start this task.`, dropped]
          .filter(Boolean)
          .join(" ")
      : dropped;
  };
}

/** What fills an automation that is on, whose queue takes no more run. */
export function useQueueFullText() {
  const gt = useGT();
  type Full = NonNullable<AutomationSummary["queueFull"]>;
  /** In a few words, under its name in the list. */
  const line = ({ count, by }: Full) => {
    switch (by) {
      case "turn":
        return gt`${{ count }} runs are waiting their turn, which is the most it keeps.`;
      case "blocked":
        return gt`${{ count }} runs are blocked by an error, which is the most it keeps.`;
      default:
        return gt`${{ count }} runs are waiting, which is the most it keeps.`;
    }
  };
  return {
    line,
    /** At the top of its editor, with what makes room. */
    full: (automation: AutomationSummary, full: Full) =>
      [
        line(full),
        ...(!readsLater(automation.trigger)
          ? []
          : full.by === "blocked"
            ? [gt`The rest will be read once one of them finishes, or once you stop one.`]
            : [gt`The rest will be read once there is room.`]),
      ].join(" "),
  };
}

/** The starts an automation that is on still has to make, and when they are done. */
export function useReleasingText() {
  const gt = useGT();
  const timeOf = useTimeOf();
  /** "around 6 PM", "tomorrow around 3 AM"; null when nothing tells. */
  const doneAt = (automation: AutomationSummary) => {
    const last = parseTimestampDate(automation.releasing?.lastAt ?? "");
    if (last === null) return null;
    const about = new Date(Math.ceil(last.getTime() / QUARTER_MS) * QUARTER_MS);
    return about.toDateString() === new Date().toDateString()
      ? gt`around ${{ time: timeOf(about) }}`
      : gt`tomorrow around ${{ time: timeOf(about) }}`;
  };
  const waiting = (count: number) =>
    gt`${plural(
      { count },
      {
        one: part`${{ count }} start is waiting.`,
        other: part`${{ count }} starts are waiting.`,
      },
    )}`;
  const mostWaiting = (count: number) =>
    gt`${{ count }} starts are waiting, which is the most it keeps.`;
  /** What is read next goes after those it keeps: when they are done is then not the end. */
  const readsMore = (automation: AutomationSummary) =>
    automation.heldFull === true && readsLater(automation.trigger);
  return {
    waiting,
    /** In a few words, under its name in the list. */
    line: (automation: AutomationSummary) => {
      const count = automation.heldStarts ?? 0;
      if (readsMore(automation)) return mostWaiting(count);
      const when = doneAt(automation);
      return when === null
        ? waiting(count)
        : gt`${plural(
            { count },
            {
              one: part`${{ count }} start is waiting, done ${{ when }}`,
              other: part`${{ count }} starts are waiting, all done ${{ when }}`,
            },
          )}`;
    },
    /** In full, at the top of its editor. */
    full: (automation: AutomationSummary) => {
      const when = doneAt(automation);
      const count = automation.heldStarts ?? 0;
      const perHour = automation.releasing?.perHour;
      const machineFull = automation.releasing?.machineFull;
      return [
        automation.heldFull === true ? mostWaiting(count) : waiting(count),
        ...(perHour === undefined || count === 1
          ? []
          : [gt`They go a few at a time, ${{ count: perHour }} an hour at most.`]),
        ...(machineFull === undefined
          ? []
          : [
              gt`Your automations with a bot started ${{ count: machineFull }} times in the last hour, the most allowed: this one waits for room.`,
            ]),
        ...(readsMore(automation)
          ? [gt`The rest will be read once there is room.`]
          : when === null
            ? []
            : [gt`Expected to finish ${{ when }}.`]),
      ].join(" ");
    },
  };
}
