import { scheduleTimeZoneLabel } from "@yunoo/client-runtime/scheduled-task-time-zone";
import type { ScheduledTask } from "@yunoo/contracts";
import { useGT, useLocale, useMessages } from "gt-react";

import { useNowMinute } from "~/hooks/useNowMinute";
import { useRelativeTimeState } from "~/hooks/useRelativeTimeState";
import { useClientSettings } from "~/hooks/useSettings";
import { formatShortTimestamp } from "~/timestampFormat";
import { daysAgo } from "../../atelier/apps/appHistory.logic";
import { useTimeOf } from "../../automations/automationHeld";
import { scheduleLabel } from "../../settings/scheduledTasksSettings.logic";

/** "12 December": the day alone, and its year once it is another one. */
export function useDayText() {
  const locale = useLocale();
  return (iso: string) => {
    // A plain day is read as midnight UTC, which is the day before in the Americas.
    const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso}T00:00` : iso);
    if (Number.isNaN(date.getTime())) return "";
    return date.toLocaleDateString(locale, {
      day: "numeric",
      month: "long",
      ...(date.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }),
    });
  };
}

/** "Today", "Yesterday", then the day itself, above what happened that day. */
export function useDayHeading() {
  const gt = useGT();
  const dayText = useDayText();
  const now = Date.parse(`${useNowMinute()}:00Z`);
  return (day: number) => {
    const ago = daysAgo(day, now);
    return ago <= 0
      ? gt({ context: "a day, above a list" })`Today`
      : ago === 1
        ? gt({ context: "the day before today, in a list" })`Yesterday`
        : dayText(new Date(day).toISOString());
  };
}

/** "10:42", as this device writes the hour. */
export function useClockText() {
  const locale = useLocale();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  return (iso: string) => formatShortTimestamp(iso, timestampFormat, locale);
}

/** "2 min", kept right as time goes. */
export function ShortTime({ at }: { readonly at: string }) {
  const time = useRelativeTimeState(at);
  return time.status === "relative" ? time.value : null;
}

/** When a scheduled task runs, in words. Its zone is named only where it is not this device's. */
export function useScheduleText(timeZone: string | undefined) {
  const timeOf = useTimeOf();
  const messages = useMessages();
  const locale = useLocale();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const deviceZone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
  return ({ nextRunAt, schedule }: ScheduledTask) => {
    const isDeviceZone =
      scheduleTimeZoneLabel(timeZone, nextRunAt) === scheduleTimeZoneLabel(deviceZone, nextRunAt);
    return scheduleLabel(
      schedule,
      timestampFormat,
      isDeviceZone ? undefined : timeZone,
      nextRunAt,
      messages,
      locale,
      (timeOfDay) => timeOf(new Date(`2000-01-01T${timeOfDay.padStart(5, "0")}`)),
    );
  };
}
