import { useAtomValue } from "@effect/atom-react";
import {
  resolveEnvironmentMachineKind,
  type EnvironmentId,
  type UsageProviderKind,
} from "@yunoo/contracts";
import { formatTokens, formatUsd } from "@yunoo/shared/usageFormat";
import type { MergedUsage } from "@yunoo/shared/usageMerge";
import { T, useGT, useLocale } from "gt-react";
import { ChartNoAxesColumnIcon, PinIcon, PinOffIcon } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "~/lib/utils";
import { useSetEnvironmentPinned } from "../../../hooks/useEnvironmentPin";
import { workspaceAreaProps } from "../../../lib/workspaceFocus";
import { environmentPresentations } from "../../../state/presentation";
import { mergeAnsweredUsage } from "../../../state/usage";
import { EnvironmentMachineIcon } from "../../EnvironmentMachineIcon";
import { Button } from "../../ui/button";
import { Skeleton } from "../../ui/skeleton";
import { ProviderMark } from "../../usage/UsageDetails";
import { UsageCoverageNotice, useUsageStatusLabel } from "../../usage/UsageStatus";
import { PROVIDER_ORDER, PROVIDER_PRESENTATION } from "../../usage/usageProviders";
import type { UsagePageState } from "../../usage/useUsagePage";
import { PageListHeading } from "../PageList";
import { Panel } from "../Panel";
import { pressSelection } from "./usageSelection";

function UsageRow({
  mark,
  amount,
  pressed,
  onPress,
  action,
  children,
}: {
  readonly mark: ReactNode;
  readonly amount?: ReactNode;
  readonly pressed: boolean;
  readonly onPress: () => void;
  readonly action?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <div className="group/usage-row relative mb-0.5">
      <button
        type="button"
        aria-pressed={pressed}
        onClick={onPress}
        className={cn(
          "flex h-8.5 w-full cursor-pointer items-center gap-2.5 rounded-nd-row border border-transparent ps-2.25 pe-2.5 text-start text-nd-body text-nd-text outline-none hover:bg-nd-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
          pressed &&
            "border-nd-line-selected bg-nd-selected-in-panel hover:bg-nd-selected-in-panel",
        )}
      >
        <span className="flex size-4.5 shrink-0 items-center justify-center text-nd-text-muted">
          {mark}
        </span>
        <span className="min-w-0 flex-1 truncate">{children}</span>
        {amount === undefined ? null : (
          <span
            className={cn(
              "shrink-0 text-xs text-nd-text-muted tabular-nums",
              action &&
                "group-hover/usage-row:invisible group-has-[[data-usage-row-action]:focus-within]/usage-row:invisible",
            )}
          >
            {amount}
          </span>
        )}
      </button>
      {action}
    </div>
  );
}

function PinButton({
  name,
  pinned,
  onToggle,
}: {
  readonly name: string;
  readonly pinned: boolean;
  readonly onToggle: () => void;
}) {
  const gt = useGT();
  const Icon = pinned ? PinOffIcon : PinIcon;
  const label = pinned ? gt`Unpin ${{ name }}` : gt`Pin ${{ name }}`;
  return (
    <span
      data-usage-row-action
      className="absolute inset-y-0 end-1.25 flex items-center opacity-0 group-hover/usage-row:opacity-100 focus-within:opacity-100 pointer-coarse:hidden"
    >
      <Button size="icon-xs" variant="ghost" aria-label={label} title={label} onClick={onToggle}>
        <Icon />
      </Button>
    </span>
  );
}

/** Whose usage the page shows: everything, or some accounts and machines, each with its amount. */
export function UsageList({
  page,
  accounts,
  allUsage,
}: {
  readonly page: UsagePageState;
  /** The providers with usage in the period, chosen or not. */
  readonly accounts: readonly UsageProviderKind[];
  /** The usage of the chosen machines, whichever accounts are chosen. */
  readonly allUsage: MergedUsage | null;
}) {
  const gt = useGT();
  const locale = useLocale();
  const statusLabel = useUsageStatusLabel();
  const setEnvironmentPinned = useSetEnvironmentPinned();
  const presentations = useAtomValue(environmentPresentations.presentationsAtom);
  const {
    environments,
    selectedEnvironments,
    selectedEnvironmentIds,
    setSelectedEnvironmentIds,
    hiddenProviders,
    setHiddenProviders,
    showingLimits,
    metric,
    merged,
    shown,
    isPartial,
    refreshingUsage,
  } = page;
  const amount = (totals: { readonly costUsd: number; readonly totalTokens: number }) =>
    metric === "tokens"
      ? formatTokens(totals.totalTokens, locale)
      : formatUsd(totals.costUsd, locale);
  // A chosen account stays listed in a period without usage, or it could not be left again.
  const listed = PROVIDER_ORDER.filter(
    (provider) =>
      accounts.includes(provider) || (hiddenProviders.size > 0 && !hiddenProviders.has(provider)),
  );
  const chosenAccounts =
    hiddenProviders.size === 0
      ? null
      : new Set(listed.filter((provider) => !hiddenProviders.has(provider)));
  const pressAccount = (provider: UsageProviderKind) => {
    const next = pressSelection(chosenAccounts, provider, listed);
    setHiddenProviders(next === null ? [] : PROVIDER_ORDER.filter((entry) => !next.has(entry)));
  };
  const pressMachine = (environmentId: EnvironmentId) =>
    setSelectedEnvironmentIds(
      pressSelection(
        selectedEnvironmentIds,
        environmentId,
        environments.map((environment) => environment.environmentId),
      ),
    );
  // While another period loads, the amounts of the last one stay, as the chart does.
  const answered = new Map(
    [...environments, ...(shown?.environments ?? [])]
      .filter((environment) => environment.summary !== null)
      .map((environment) => [environment.environmentId, environment]),
  );
  const listArea = workspaceAreaProps("usage-list", 0, gt`Accounts and machines`);

  return (
    <Panel className="w-[calc(var(--sidebar-width)-var(--nd-gap))] shrink-0 max-md:max-h-56 max-md:w-full">
      <nav
        {...listArea}
        role="navigation"
        className="flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto p-2 outline-none"
      >
        <UsageRow
          mark={<ChartNoAxesColumnIcon className="size-4" />}
          pressed={selectedEnvironmentIds === null && hiddenProviders.size === 0}
          onPress={() => {
            setSelectedEnvironmentIds(null);
            setHiddenProviders([]);
          }}
        >
          <T context="usage of every account and machine">All</T>
        </UsageRow>
        {listed.length === 0 ? null : (
          <>
            <PageListHeading>
              <T>Accounts</T>
            </PageListHeading>
            {listed.map((provider) => (
              <UsageRow
                key={provider}
                mark={<ProviderMark provider={provider} className="size-4" />}
                pressed={chosenAccounts?.has(provider) ?? false}
                onPress={() => pressAccount(provider)}
                amount={
                  showingLimits ? undefined : allUsage === null ? (
                    <Skeleton className="h-3 w-10" />
                  ) : (
                    amount(
                      allUsage.providers.find((entry) => entry.provider === provider) ?? {
                        costUsd: 0,
                        totalTokens: 0,
                      },
                    )
                  )
                }
              >
                {PROVIDER_PRESENTATION[provider].label}
              </UsageRow>
            ))}
          </>
        )}
        <PageListHeading>
          <T>Machines</T>
        </PageListHeading>
        {environments.map((environment) => {
          const { environmentId, label, pinned } = environment;
          const known = answered.get(environmentId);
          return (
            <UsageRow
              key={environmentId}
              mark={
                <EnvironmentMachineIcon
                  aria-hidden
                  kind={resolveEnvironmentMachineKind(
                    presentations.get(environmentId)?.serverConfig ?? null,
                  )}
                  className="size-4"
                />
              }
              pressed={selectedEnvironmentIds?.has(environmentId) ?? false}
              onPress={() => pressMachine(environmentId)}
              amount={
                showingLimits
                  ? undefined
                  : known === undefined || environment.error !== null
                    ? statusLabel(environment, refreshingUsage)
                    : amount(
                        mergeAnsweredUsage(
                          [known],
                          (bucket) => !hiddenProviders.has(bucket.provider),
                        ),
                      )
              }
              action={
                environments.length < 2 ? undefined : (
                  <PinButton
                    name={label}
                    pinned={pinned}
                    onToggle={() => setEnvironmentPinned(environmentId, !pinned)}
                  />
                )
              }
            >
              {label}
            </UsageRow>
          );
        })}
        {environments.length === 0 ? (
          <p className="px-2.5 py-1 text-xs text-nd-text-muted">
            <T>No environments connected.</T>
          </p>
        ) : null}
        {showingLimits ? null : (
          <div className="mt-auto">
            {isPartial ? (
              <p className="px-2 py-2 text-xs text-nd-text-muted">
                <T>Totals are partial while selected environments scan.</T>
              </p>
            ) : null}
            <UsageCoverageNotice
              environments={selectedEnvironments}
              duplicateSources={merged.duplicateSources}
              contractMismatches={merged.contractMismatches}
            />
          </div>
        )}
      </nav>
    </Panel>
  );
}
