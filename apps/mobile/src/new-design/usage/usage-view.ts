import { usageAxisDayLabel, usageAxisHourLabel } from "../../features/usage/usageAxisLabels";
import type { UsageChartDay } from "../../features/usage/usageChartData";

/** The bar under a finger, from its distance to the start of the chart. */
export function barAt(x: number, width: number, count: number): number | null {
  if (width <= 0 || count === 0) return null;
  return Math.max(0, Math.min(count - 1, Math.floor((x / width) * count)));
}

/** The next bar for a screen reader, which starts at the end it moves away from. */
export function stepBar(selected: number | null, step: 1 | -1, count: number): number | null {
  if (count === 0) return null;
  if (selected === null) return step === 1 ? 0 : count - 1;
  return Math.max(0, Math.min(count - 1, selected + step));
}

/** Every bar of a week, and four of a longer period, at even distances. */
export function axisTicks(count: number): readonly number[] {
  if (count <= 7) return Array.from({ length: count }, (_, index) => index);
  return [0, 1, 2, 3].map((tick) => Math.round((tick * (count - 1)) / 3));
}

/** A day by its number alone while the period is too short for a number to come twice. */
export function axisLabel(
  day: string,
  options: { readonly count: number; readonly hourly: boolean },
  locale: string,
  timeZone: string,
): string {
  if (options.hourly) return usageAxisHourLabel(day, locale, timeZone);
  if (options.count > 31) return usageAxisDayLabel(day, locale);
  return String(Number(day.slice(8)));
}

/** "26 December", in the language of the app; French writes the first of a month its own way. */
export function dayAndMonth(day: string, locale: string): string {
  const at = Date.parse(`${day}T00:00:00Z`);
  if (Number.isNaN(at)) return day;
  const label = new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  }).format(at);
  return locale.startsWith("fr") ? label.replace(/^1 /, "1er ") : label;
}

export function highestBar(days: readonly UsageChartDay[]): UsageChartDay | null {
  return days.reduce<UsageChartDay | null>(
    (highest, day) => (day.total > (highest?.total ?? 0) ? day : highest),
    null,
  );
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** When a limit starts again, as people say it: a time today, a weekday this week, then a date. */
export function restartMoment(
  resetsAt: number,
  now: number,
  locale: string,
  timeZone?: string,
): { readonly kind: "time" | "weekday" | "date"; readonly label: string } {
  const zone = timeZone === undefined ? {} : { timeZone };
  const format = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(locale, { ...options, ...zone }).format(resetsAt);
  const away = resetsAt - now;
  if (away < DAY_MS) {
    // In the person's own zone, where a whole hour can be half past elsewhere.
    const minute = new Intl.DateTimeFormat("en-US", { minute: "numeric", ...zone }).format(
      resetsAt,
    );
    return {
      kind: "time",
      label: format(
        Number(minute) === 0 ? { hour: "numeric" } : { hour: "numeric", minute: "2-digit" },
      ),
    };
  }
  // A week from now has today's name, so the last day of the week takes its date.
  if (away < 6 * DAY_MS) return { kind: "weekday", label: format({ weekday: "long" }) };
  return { kind: "date", label: format({ day: "numeric", month: "long" }) };
}
