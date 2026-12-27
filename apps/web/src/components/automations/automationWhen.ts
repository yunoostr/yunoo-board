import { useGT, useLocale } from "gt-react";

import { parseTimestampDate } from "~/timestampFormat";
import { useTimeOf } from "./automationHeld";

/** Days since the epoch, in this computer's zone, so two dates compare by calendar day. */
const dayOf = (date: Date) =>
  Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000;

/**
 * When, in words: "this morning at 9:59", "yesterday at 22:59", "Monday at 9:00", "on
 * 20 December"; ahead, "tomorrow at 9 AM", "Monday 28 December at 9 AM". A time on the hour
 * reads as the locale says it ("9 h" in French).
 */
export function useWhen() {
  const gt = useGT();
  const locale = useLocale();
  const time = useTimeOf();
  const say = (date: Date, options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(locale, options).format(date);
  const daysFromNow = (date: Date) => dayOf(date) - dayOf(new Date());
  return {
    /** A moment past, with its time. */
    past: (iso: string) => {
      const date = parseTimestampDate(iso);
      if (date === null) return "";
      const days = -daysFromNow(date);
      if (days <= 0) {
        const hour = date.getHours();
        return hour < 12
          ? gt`this morning at ${{ time: time(date) }}`
          : hour < 18
            ? gt`this afternoon at ${{ time: time(date) }}`
            : gt`this evening at ${{ time: time(date) }}`;
      }
      if (days === 1) return gt`yesterday at ${{ time: time(date) }}`;
      if (days < 7)
        return gt`${{ day: say(date, { weekday: "long" }) }} at ${{ time: time(date) }}`;
      return gt`on ${{ date: say(date, { day: "numeric", month: "long" }) }}`;
    },
    /** A day past, without its time. */
    pastDay: (iso: string) => {
      const date = parseTimestampDate(iso);
      if (date === null) return "";
      const days = -daysFromNow(date);
      if (days <= 0) return gt`today`;
      if (days === 1) return gt`yesterday`;
      if (days < 7) return say(date, { weekday: "long" });
      return gt`on ${{ date: say(date, { day: "numeric", month: "long" }) }}`;
    },
    /** A moment ahead. */
    upcoming: (iso: string) => {
      const date = parseTimestampDate(iso);
      if (date === null) return "";
      const days = daysFromNow(date);
      if (days <= 0) return gt`today at ${{ time: time(date) }}`;
      if (days === 1) return gt`tomorrow at ${{ time: time(date) }}`;
      return gt`${{ day: say(date, { weekday: "long", day: "numeric", month: "long" }) }} at ${{ time: time(date) }}`;
    },
  };
}
