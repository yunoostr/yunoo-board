import type { UsageProviderKind } from "@yunoo/contracts";
import { formatCount, formatPercent, formatTokens, formatUsd } from "@yunoo/shared/usageFormat";
import { T, useGT, useLocale, useMessages, Var, part, plural } from "gt-react";
import { InfoIcon } from "lucide-react";

import { cn } from "~/lib/utils";
import { workspaceAreaProps } from "../../../lib/workspaceFocus";
import { mergeAnsweredUsage } from "../../../state/usage";
import { AppRouteModal, AppRouteModalClose } from "../../AppRouteModal";
import { ChatGptUsageButton } from "../../settings/ChatGptUsageButton";
import { Button, InlineButton } from "../../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../../ui/popover";
import { RefreshIcon } from "../../ui/refresh-icon";
import { SharedTooltipTrigger } from "../../ui/shared-tooltip";
import { Skeleton } from "../../ui/skeleton";
import { UsageAccessQuestion } from "../../usage/UsageAccessDialog";
import { figureClass, UsageDetails } from "../../usage/UsageDetails";
import { selectUsageModel, UsageDialogs } from "../../usage/UsageDialogs";
import { UsageLimitsSection, useLimitPresentations } from "../../usage/UsageLimits";
import {
  PROVIDER_PRESENTATION,
  providersWithUsage,
  rankProvidersByMetric,
} from "../../usage/usageProviders";
import { METRIC_OPTIONS, WINDOW_OPTIONS } from "../../usage/usageShortcuts";
import { usageFigures, type UsagePageState } from "../../usage/useUsagePage";
import { FrameCoverRow } from "../appFrameSlots";
import { PageColumn } from "../Page";
import { Panel } from "../Panel";
import { Segments } from "../Segments";
import { RowTab, TabRow } from "../TabRow";
import { useHeldUsageLayout } from "./heldUsageLayout";
import { PageSection, SectionAction } from "./PageSection";
import { UsageBars } from "./UsageBars";
import { UsageList } from "./UsageList";
import { UsageRemaining, useRemainingLimits } from "./UsageRemaining";

/** The tabs, the period and the refresh, in the top row after the page's name. */
function UsageTopRow({ page }: { readonly page: UsagePageState }) {
  const gt = useGT();
  const m = useMessages();
  const { showingLimits, isRefreshing } = page;
  const shortNames = { 1: gt`24h`, 7: gt`7d`, 30: gt`30d`, 90: gt`90d` };
  return (
    <FrameCoverRow>
      <TabRow label={gt`Usage metric`} value={page.metric} onValueChange={page.selectMetric}>
        {METRIC_OPTIONS.map((option) => (
          <RowTab key={option.value} value={option.value} title={page.shortcutTitle(option)}>
            {m(option.label)}
          </RowTab>
        ))}
      </TabRow>
      <div className="ms-auto flex shrink-0 items-center gap-2">
        {/* Limits are always current, so they have no period. */}
        {showingLimits ? null : (
          <Segments
            bare
            label={gt`Usage period`}
            value={String(page.windowDays)}
            options={WINDOW_OPTIONS.map((option) => ({
              value: String(option.days),
              label: shortNames[option.days],
              title: page.shortcutTitle(option),
            }))}
            onValueChange={(days) => page.selectWindow(Number(days))}
          />
        )}
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={showingLimits ? gt`Refresh limits` : gt`Refresh usage`}
          aria-busy={isRefreshing}
          disabled={isRefreshing || (!showingLimits && !page.canReadDiagnostics)}
          onClick={page.refreshWindow}
        >
          <RefreshIcon size="sm" refreshing={isRefreshing} />
        </Button>
        <div className="md:hidden">
          <AppRouteModalClose />
        </div>
      </div>
    </FrameCoverRow>
  );
}

/** The total of the period, its bars, and what each account weighs in it. */
function UsageChart({
  page,
  metric,
}: {
  readonly page: UsagePageState;
  readonly metric: "tokens" | "cost";
}) {
  const gt = useGT();
  const locale = useLocale();
  const m = useMessages();
  const { merged, shown, shownHourly, shownWindow, windowLabel } = page;
  const { loadingPartial, loadingProviders, activeProviders } = usageFigures({ ...page, m });
  const ranked = rankProvidersByMetric(activeProviders, merged.providers, metric);
  const empty = merged.totalTokens === 0 && merged.costUsd === 0;
  const format = (totals: { readonly costUsd: number; readonly totalTokens: number }) =>
    metric === "tokens"
      ? formatTokens(totals.totalTokens, locale)
      : formatUsd(totals.costUsd, locale);
  const sessions = (count: number) => {
    const formatted = formatCount(count, locale);
    return gt`${plural(
      { count },
      { one: part`${{ formatted }} session`, other: part`${{ formatted }} sessions` },
    )}`;
  };
  const unpricedShare = formatPercent(merged.costQuality.unpricedShare, undefined, locale);

  const legend = (provider: UsageProviderKind) => {
    const totals = merged.providers.find((entry) => entry.provider === provider);
    const share = metric === "cost" ? totals?.costShare : totals?.tokenShare;
    const other =
      metric === "cost"
        ? gt`${{ tokens: formatTokens(totals?.totalTokens ?? 0, locale) }} tokens`
        : formatUsd(totals?.costUsd ?? 0, locale);
    return (
      <li key={provider}>
        <SharedTooltipTrigger
          render={
            <span
              tabIndex={0}
              className={cn(
                "flex cursor-default items-center gap-2 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                figureClass(loadingProviders.has(provider)),
              )}
            />
          }
          label={[
            formatPercent(share ?? 0, undefined, locale),
            sessions(totals?.sessions ?? 0),
            other,
          ].join(" · ")}
        >
          <span
            aria-hidden
            className="size-2 shrink-0 rounded-xs"
            style={{ backgroundColor: PROVIDER_PRESENTATION[provider].color }}
          />
          <span className="tabular-nums">
            {PROVIDER_PRESENTATION[provider].label},{" "}
            {format(totals ?? { costUsd: 0, totalTokens: 0 })}
          </span>
        </SharedTooltipTrigger>
      </li>
    );
  };

  return (
    <PageSection
      title={
        shownHourly
          ? metric === "tokens"
            ? gt`Tokens per hour`
            : gt`Cost per hour`
          : metric === "tokens"
            ? gt`Tokens per day`
            : gt`Cost per day`
      }
      action={
        <SectionAction onClick={() => page.setPriceDialog({})}>
          <T>Model prices</T>
        </SectionAction>
      }
    >
      <div
        aria-busy={shown === null || loadingPartial}
        className="flex flex-col rounded-nd-panel border border-nd-line p-4"
      >
        {shown === null ? (
          <>
            <Skeleton className="my-1 h-5 w-48" />
            <Skeleton className="mt-6 h-39 w-full" />
            <Skeleton className="mt-9 h-4 w-40" />
          </>
        ) : (
          <>
            <p className="flex min-w-0 flex-wrap items-baseline gap-x-2.5">
              <span
                className={cn(
                  "text-xl leading-7 font-semibold tabular-nums",
                  figureClass(loadingPartial),
                )}
              >
                {format(merged)}
              </span>
              <span className="flex items-center gap-1 text-xs text-nd-text-muted">
                <span>
                  {[
                    windowLabel,
                    sessions(merged.sessions),
                    ...(metric === "cost" ? [gt`API estimate`] : []),
                  ].join(" · ")}
                </span>
                {metric === "cost" && merged.costQuality.unpricedShare > 0 ? (
                  <Popover>
                    <PopoverTrigger
                      openOnHover
                      render={<InlineButton tone="muted" />}
                      aria-label={gt`Unpriced usage details`}
                    >
                      <InfoIcon className="size-3" aria-hidden />
                    </PopoverTrigger>
                    <PopoverPopup side="top" tooltipStyle>
                      <T>
                        API estimate excludes <Var>{unpricedShare}</Var> unpriced records.
                      </T>
                    </PopoverPopup>
                  </Popover>
                ) : null}
              </span>
            </p>
            {empty ? (
              // As tall as the bars, their names and the accounts, so another period moves nothing.
              <p className="mt-5 flex h-57 items-center justify-center text-nd-text-muted">
                {loadingPartial ? null : <T>No usage in this period.</T>}
              </p>
            ) : (
              <>
                <div className={cn("mt-5", figureClass(loadingPartial))}>
                  <UsageBars
                    providers={ranked}
                    periods={shownHourly ? page.hours : page.days}
                    totals={shownHourly ? merged.hourly : merged.daily}
                    metric={metric}
                    hourly={shownHourly}
                    timeZone={shownWindow.timeZone}
                    hour12={page.hour12}
                  />
                </div>
                <ul className="mt-4 flex min-h-4 flex-wrap gap-x-4.5 gap-y-1 text-xs text-nd-text-muted">
                  {ranked.map(legend)}
                </ul>
              </>
            )}
          </>
        )}
      </div>
    </PageSection>
  );
}

function UsageContent({
  page,
  metric,
  limits,
  placeholders,
}: {
  readonly page: UsagePageState;
  readonly metric: "tokens" | "cost";
  readonly limits: Parameters<typeof UsageRemaining>[0]["limits"];
  readonly placeholders: number;
}) {
  const m = useMessages();
  const { shown, merged, selectedEnvironments, canReadDiagnostics } = page;
  const gt = useGT();
  const { sourceMessages, loadingPartial, loadingProviders, activeProviders } = usageFigures({
    ...page,
    m,
  });
  return (
    <>
      <UsageRemaining
        limits={limits}
        placeholders={placeholders}
        onManage={() => page.selectMetric("limits")}
      />
      {shown !== null && !canReadDiagnostics ? (
        <div className="space-y-2 py-12 text-center text-nd-text-muted">
          {selectedEnvironments.map((environment) => (
            <p key={environment.environmentId}>
              {selectedEnvironments.length > 1
                ? gt`${{ environment: environment.label }}: ${{ error: environment.error }}`
                : environment.error}
            </p>
          ))}
        </div>
      ) : (
        <UsageChart page={page} metric={metric} />
      )}
      {sourceMessages.map((message) => (
        <p key={message} className="text-xs text-nd-text-muted">
          {message}
        </p>
      ))}
      {page.showChatGptSharing ? (
        <div className="flex items-center justify-between gap-2 text-xs text-nd-text-muted">
          <T>ChatGPT shared usage</T>
          <ChatGptUsageButton size="xs" />
        </div>
      ) : null}
      {shown !== null && canReadDiagnostics ? (
        <UsageDetails
          merged={merged}
          metric={metric}
          shownWindow={page.shownWindow}
          hours={page.hours}
          hour12={page.hour12}
          loadingPartial={loadingPartial}
          loadingProviders={loadingProviders}
          activeProviders={activeProviders}
          onSelectModel={selectUsageModel}
        />
      ) : null}
    </>
  );
}

/** Usage in the new frame: whose usage in one panel, what is left and what was spent in the other. */
export function FramedUsagePage({ page }: { readonly page: UsagePageState }) {
  const gt = useGT();
  const {
    environments,
    selectedEnvironments,
    selectedEnvironmentIds,
    hiddenProviders,
    showingLimits,
    limitsNow,
    accessPrompts,
    shown,
  } = page;
  const presentations = useLimitPresentations(selectedEnvironmentIds, hiddenProviders);
  const remaining = useRemainingLimits(presentations, limitsNow);
  const limitsKnown = [...presentations.values()].some(
    (presentation) => presentation.serverConfig !== null,
  );
  const allUsage = shown === null ? null : mergeAnsweredUsage(shown.environments);
  const everything = selectedEnvironmentIds === null && hiddenProviders.size === 0;
  const layout = useHeldUsageLayout({
    accounts: allUsage === null ? null : providersWithUsage(allUsage.providers),
    // One account's limits say nothing of how the whole page opens.
    limits: limitsKnown && everything ? remaining.length : null,
  });
  const contentArea = workspaceAreaProps("usage", 1, gt`Usage`);

  return (
    <AppRouteModal label={gt`Usage`} actionsRef={page.modalActionsRef} panels>
      <UsageTopRow page={page} />
      <div
        data-nd-usage
        className="flex min-h-0 flex-1 gap-(--nd-gap) max-md:flex-col [&_h2]:text-nd-body"
      >
        <UsageList page={page} accounts={layout.accounts} allUsage={allUsage} />
        <Panel className="flex-1">
          <div {...contentArea} className="min-h-0 flex-1 overflow-y-auto outline-none">
            <PageColumn>
              <div className="flex flex-col gap-7">
                {accessPrompts.length > 0 ? (
                  <UsageAccessQuestion prompts={accessPrompts} />
                ) : selectedEnvironments.length === 0 ? (
                  <p className="text-nd-text-muted">
                    {environments.length === 0
                      ? showingLimits
                        ? gt`Connect an environment to see limits.`
                        : gt`Connect an environment to see usage.`
                      : showingLimits
                        ? gt`Select an environment to see limits.`
                        : gt`Select an environment to see usage.`}
                  </p>
                ) : page.metric === "limits" ? (
                  <UsageLimitsSection
                    selectedEnvironmentIds={selectedEnvironmentIds}
                    hiddenProviders={hiddenProviders}
                    now={limitsNow}
                  />
                ) : (
                  <UsageContent
                    page={page}
                    metric={page.metric}
                    limits={limitsKnown ? remaining : null}
                    placeholders={layout.limits}
                  />
                )}
              </div>
            </PageColumn>
          </div>
        </Panel>
      </div>
      <UsageDialogs page={page} />
    </AppRouteModal>
  );
}
