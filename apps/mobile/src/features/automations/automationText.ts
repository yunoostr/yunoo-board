import { useAtomValue } from "@effect/atom-react";
import type { ShownBot } from "@yunoo/client-runtime/state/shown-bots";
import { type AutomationSummary, type EnvironmentId, WITHHELD } from "@yunoo/contracts";
import { part, plural, useGT } from "gt-react-native";

import { useFormattingLocale } from "../../i18n/formattingLocale";
import { useNowMinuteMs } from "../../lib/clock";
import { botEnvironmentsAtom } from "../../state/bot-directory";
import { daysAgo } from "./automationRun.logic";

const QUARTER_MS = 15 * 60_000;

/** A text the server took a secret out of, with the mark it left said in the app's language. */
export function useWithheldText() {
  const gt = useGT();
  return (text: string) => text.replaceAll(WITHHELD, () => gt`[hidden]`);
}

/**
 * The same for a text a person edits. `typed` puts the server's own mark back, which it knows from
 * a word of the text, where `known`, the text it gave, has one.
 */
export function useWithheldField() {
  const gt = useGT();
  const shown = useWithheldText();
  return {
    shown,
    typed: (text: string, known: string | undefined) =>
      known?.includes(WITHHELD) === true ? text.replaceAll(gt`[hidden]`, () => WITHHELD) : text,
  };
}

/** The time of a date: "09:00", "9:00 AM". */
export function useTimeOf() {
  const locale = useFormattingLocale();
  return (date: Date) => date.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });
}

/** Names in a sentence: "GitHub, Linear, and Jira". Hermes has no `Intl.ListFormat`. */
export function useConjunction() {
  const gt = useGT();
  return (names: ReadonlyArray<string>) => {
    const [first = "", second = ""] = names;
    if (names.length < 2) return first;
    return names.length === 2
      ? gt`${{ first }} and ${{ second }}`
      : gt`${{ first: names.slice(0, -1).join(", ") }}, and ${{ last: names.at(-1) ?? "" }}`;
  };
}

/** The bots of a machine, as last heard from it. */
export function useAutomationBots(environmentId: EnvironmentId): ReadonlyArray<ShownBot> {
  const environments = useAtomValue(botEnvironmentsAtom);
  return environments.find((each) => each.environmentId === environmentId)?.bots ?? NO_BOTS;
}
const NO_BOTS: ReadonlyArray<ShownBot> = [];

/** When, in words: "this morning at 9:59", "yesterday at 22:59", "tomorrow at 9:00". */
export function useWhen() {
  const gt = useGT();
  const locale = useFormattingLocale();
  const timeOf = useTimeOf();
  const now = useNowMinuteMs();
  const say = (date: Date, options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(locale, options).format(date);
  return {
    /** A moment past, with its time. */
    past: (iso: string) => {
      const date = new Date(iso);
      const days = daysAgo(iso, now);
      const time = timeOf(date);
      if (days <= 0) {
        const hour = date.getHours();
        return hour < 12
          ? gt`this morning at ${{ time }}`
          : hour < 18
            ? gt`this afternoon at ${{ time }}`
            : gt`this evening at ${{ time }}`;
      }
      if (days === 1) return gt`yesterday at ${{ time }}`;
      if (days < 7) return gt`${{ day: say(date, { weekday: "long" }) }} at ${{ time }}`;
      return gt`on ${{ date: say(date, { day: "numeric", month: "long" }) }}`;
    },
    /** A moment ahead. */
    upcoming: (iso: string) => {
      const date = new Date(iso);
      const days = -daysAgo(iso, now);
      const time = timeOf(date);
      if (days <= 0) return gt`today at ${{ time }}`;
      if (days === 1) return gt`tomorrow at ${{ time }}`;
      return gt`${{ day: say(date, { weekday: "long", day: "numeric", month: "long" }) }} at ${{ time }}`;
    },
  };
}

/** Whether what comes while it has no room is read again later: a call or a time is not. */
export const readsLater = (trigger: string | null | undefined) =>
  ["issueOpened", "issueChanged", "pullRequestOpened"].includes(trigger ?? "");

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
    /** On its page, with what makes room. */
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
  const now = useNowMinuteMs();
  /** "around 6 PM", "tomorrow around 3 AM"; null when nothing tells. */
  const doneAt = (automation: AutomationSummary) => {
    const lastAt = automation.releasing?.lastAt;
    if (lastAt === undefined) return null;
    const about = new Date(Math.ceil(Date.parse(lastAt) / QUARTER_MS) * QUARTER_MS);
    return about.toDateString() === new Date(now).toDateString()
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
    /** In full, on its page. */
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

/** Why it was paused with starts kept, said where the owner chooses what becomes of them. */
export function useHeldText() {
  const gt = useGT();
  const { waiting } = useReleasingText();
  return (automation: AutomationSummary) => {
    const count = automation.heldStarts ?? 0;
    return automation.pausedByPerson === true
      ? `${gt`It is paused.`} ${waiting(count)}`
      : automation.heldFull === true && readsLater(automation.trigger)
        ? gt`Too many starts in an hour: it was paused. ${{ count }} starts are waiting, which is the most it keeps. The rest will be read once there is room.`
        : gt`${plural(
            { count },
            {
              one: part`Too many starts in an hour: it was paused. ${{ count }} start is waiting.`,
              other: part`Too many starts in an hour: it was paused. ${{ count }} starts are waiting.`,
            },
          )}`;
  };
}
