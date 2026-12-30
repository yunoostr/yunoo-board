import type { UsageProviderKind } from "@yunoo/contracts";
import {
  formatDayShort,
  formatHourShort,
  formatTokens,
  formatUsd,
} from "@yunoo/shared/usageFormat";
import type { DailyTotals, HourlyTotals } from "@yunoo/shared/usageMerge";
import { useGT, useLocale } from "gt-react";
import { useRef, useState, type KeyboardEvent } from "react";

import { cn } from "~/lib/utils";
import { SharedTooltipTrigger } from "../../ui/shared-tooltip";
import { PROVIDER_PRESENTATION } from "../../usage/usageProviders";

/** At most this many names under the bars. */
const MOST_LABELS = 15;

export interface UsageBarsProps {
  /** The biggest first: it sits at the foot of the bars. */
  readonly providers: readonly UsageProviderKind[];
  /** Every day or hour of the period, with or without usage. */
  readonly periods: readonly string[];
  readonly totals: readonly (DailyTotals | HourlyTotals)[];
  readonly metric: "tokens" | "cost";
  readonly hourly: boolean;
  readonly timeZone: string;
  readonly hour12: boolean;
}

/** One bar per day or hour, split by provider. The arrow keys read them one by one. */
export function UsageBars({
  providers,
  periods,
  totals,
  metric,
  hourly,
  timeZone,
  hour12,
}: UsageBarsProps) {
  const gt = useGT();
  const locale = useLocale();
  const barsRef = useRef<HTMLDivElement>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const byPeriod = new Map(
    totals.map((entry) => ["hourStart" in entry ? entry.hourStart : entry.day, entry]),
  );
  const format = (value: number) =>
    metric === "tokens" ? formatTokens(value, locale) : formatUsd(value, locale);
  const bars = periods.map((period) => {
    const entry = byPeriod.get(period);
    const parts = providers.flatMap((provider) => {
      const usage = entry?.byProvider.get(provider);
      const value = (metric === "tokens" ? usage?.totalTokens : usage?.costUsd) ?? 0;
      return value > 0 ? [{ provider, value }] : [];
    });
    return {
      period,
      name: hourly
        ? formatHourShort(period, timeZone, hour12, locale)
        : formatDayShort(period, locale),
      parts,
      total: parts.reduce((sum, part) => sum + part.value, 0),
    };
  });
  const peak = bars.reduce((highest, bar) => Math.max(highest, bar.total), 0);
  const labelEvery = Math.ceil(bars.length / MOST_LABELS);
  const current = bars.some((bar) => bar.period === chosen) ? chosen : bars.at(-1)?.period;

  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = bars.findIndex((bar) => bar.period === current);
    const next =
      event.key === "ArrowRight"
        ? index + 1
        : event.key === "ArrowLeft"
          ? index - 1
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? bars.length - 1
              : null;
    const bar = next === null ? undefined : bars[Math.min(Math.max(next, 0), bars.length - 1)];
    if (bar === undefined) return;
    event.preventDefault();
    setChosen(bar.period);
    barsRef.current
      ?.querySelector<HTMLElement>(`[data-usage-bar="${CSS.escape(bar.period)}"]`)
      ?.focus();
  };

  return (
    <div
      ref={barsRef}
      role="group"
      aria-label={
        hourly
          ? gt`Usage by hour. The arrow keys move between hours.`
          : gt`Usage by day. The arrow keys move between days.`
      }
      onKeyDown={move}
      className={cn("flex items-end", bars.length > 31 ? "gap-0.5" : "gap-1.5")}
    >
      {bars.map((bar, index) => (
        <div key={bar.period} className="flex min-w-0 flex-1 flex-col">
          <SharedTooltipTrigger
            render={
              <div
                role="img"
                data-usage-bar={bar.period}
                tabIndex={bar.period === current ? 0 : -1}
                aria-label={[
                  gt`${{ period: bar.name }}: ${{ total: format(bar.total) }}`,
                  ...bar.parts.map(
                    (part) => `${PROVIDER_PRESENTATION[part.provider].label} ${format(part.value)}`,
                  ),
                ].join(", ")}
                onFocus={() => setChosen(bar.period)}
                className="flex h-39 cursor-default flex-col-reverse gap-0.5 rounded-t-sm outline-none hover:bg-nd-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
              />
            }
            label={
              <span className="flex flex-col gap-0.5 tabular-nums">
                <span className="text-foreground">
                  {bar.name} · {format(bar.total)}
                </span>
                {bar.parts.map((part) => (
                  <span key={part.provider} className="text-muted-foreground">
                    {PROVIDER_PRESENTATION[part.provider].label} {format(part.value)}
                  </span>
                ))}
              </span>
            }
          >
            {bar.parts.map((part) => (
              <span
                key={part.provider}
                aria-hidden
                className="min-h-px shrink-0 last:rounded-t-sm"
                style={{
                  // The gaps between the parts come out of the bar, so the tallest one still fits.
                  height: `calc((100% - ${(bar.parts.length - 1) * 2}px) * ${part.value / peak})`,
                  backgroundColor: PROVIDER_PRESENTATION[part.provider].color,
                }}
              />
            ))}
          </SharedTooltipTrigger>
          <span
            aria-hidden
            className="mt-2.5 flex h-4 justify-center text-2xs leading-4 whitespace-nowrap text-nd-text-faint tabular-nums"
          >
            {index % labelEvery === 0
              ? !hourly && bars.length > 7 && bars.length <= 31
                ? Number(bar.period.slice(-2))
                : bar.name
              : null}
          </span>
        </div>
      ))}
    </div>
  );
}
