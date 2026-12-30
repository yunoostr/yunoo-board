import {
  collectLimitAccounts,
  collectLimitPools,
  displayLimitWindows,
  type LimitPresentations,
} from "@yunoo/shared/usageLimits";
import { cursorUsageWindowDetails } from "@yunoo/shared/usageLimitsCopy";
import { useGT, useMessages } from "gt-react";

import { usePrimarySettings } from "../../../hooks/useSettings";
import { formatUpcomingTimestamp } from "../../../timestampFormat";
import { providerClients } from "../../settings/providerDriverMeta";
import { Skeleton } from "../../ui/skeleton";
import { PageSection, SectionAction } from "./PageSection";

/** Every subscription limit the chosen accounts report, as the Limits tab counts them. */
export function useRemainingLimits(presentations: LimitPresentations, now: number) {
  const gt = useGT();
  const m = useMessages();
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  return collectLimitPools(collectLimitAccounts(presentations), now).flatMap((pool) => {
    const provider = providerClients.get(pool.driver)?.label ?? String(pool.driver);
    return displayLimitWindows(pool).map((window) => {
      const details =
        pool.driver === "cursor" ? cursorUsageWindowDetails(window.id, pool, m) : undefined;
      const label = details?.label === undefined ? window.label : details.label;
      const reset = window.resets.find(({ at }) => at > now);
      return {
        key: `${pool.driver}:${window.kind}:${window.id}`,
        name: label === null ? provider : gt`${{ provider }}, ${{ window: label }}`,
        remaining: window.remainingPercent,
        resets:
          reset === undefined
            ? null
            : gt`Resets ${{ resetsAt: formatUpcomingTimestamp(new Date(reset.at).toISOString(), timestampFormat, now, undefined, m) }}`,
      };
    });
  });
}

const CELL =
  "flex min-w-0 flex-col gap-2 border-nd-line px-4 py-3.5 not-first:border-t @xl/remaining:nth-2:border-t-0 @xl/remaining:even:border-s @xl/remaining:last:odd:col-span-2";

/** What is left of each limit, and when it fills again. */
export function UsageRemaining({
  limits,
  placeholders,
  onManage,
}: {
  /** Null while no machine has said what its accounts allow. */
  readonly limits: ReturnType<typeof useRemainingLimits> | null;
  readonly placeholders: number;
  readonly onManage: () => void;
}) {
  const gt = useGT();
  if ((limits?.length ?? placeholders) === 0) return null;
  return (
    <PageSection
      title={gt`What you have left`}
      action={
        <SectionAction onClick={onManage}>{gt({ context: "usage limits" })`Manage`}</SectionAction>
      }
    >
      <div className="@container/remaining overflow-hidden rounded-nd-panel border border-nd-line">
        <ul aria-busy={limits === null} className="grid @xl/remaining:grid-cols-2">
          {limits === null
            ? Array.from({ length: placeholders }, (_, index) => (
                <li key={index} className={CELL}>
                  <Skeleton className="my-1 h-3 w-32" />
                  <Skeleton className="h-1.5 w-full" />
                  <Skeleton className="my-0.5 h-3 w-24" />
                </li>
              ))
            : limits.map((limit) => (
                <li key={limit.key} className={CELL}>
                  <span className="flex gap-3">
                    <span className="min-w-0 flex-1 truncate">{limit.name}</span>
                    <span className="shrink-0 tabular-nums">{limit.remaining}%</span>
                  </span>
                  <span
                    role="meter"
                    aria-label={gt`${{ name: limit.name }}, what is left`}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={limit.remaining}
                    className="h-1.5 overflow-hidden rounded-full bg-nd-control"
                  >
                    <span
                      className="block h-full rounded-full bg-nd-text"
                      style={{ width: `${limit.remaining}%` }}
                    />
                  </span>
                  <span className="min-h-4 truncate text-xs text-nd-text-muted">
                    {limit.resets}
                  </span>
                </li>
              ))}
        </ul>
      </div>
    </PageSection>
  );
}
