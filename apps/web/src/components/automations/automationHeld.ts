import type { AutomationSummary } from "@yunoo/contracts";
import { part, plural, useGT, useLocale } from "gt-react";

import { useClientSettings } from "~/hooks/useSettings";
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
  return {
    waiting,
    /** In a few words, under its name in the list. */
    line: (automation: AutomationSummary) => {
      const count = automation.heldStarts ?? 0;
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
        waiting(count),
        ...(perHour === undefined || count === 1
          ? []
          : [gt`They go a few at a time, ${{ count: perHour }} an hour at most.`]),
        ...(machineFull === undefined
          ? []
          : [
              gt`Your automations with a bot started ${{ count: machineFull }} times in the last hour, the most allowed: this one waits for room.`,
            ]),
        ...(when === null ? [] : [gt`Expected to finish ${{ when }}.`]),
      ].join(" ");
    },
  };
}
