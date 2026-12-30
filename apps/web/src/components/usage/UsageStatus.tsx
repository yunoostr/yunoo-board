import {
  updatingProvidersLabel,
  usageEnvironmentProgress,
} from "@yunoo/client-runtime/state/usage-progress";
import { USAGE_CONTRACT_VERSION, type UsageProviderKind } from "@yunoo/contracts";
import { formatUsageContractMismatch } from "@yunoo/shared/usageFormatCopy";
import { isCompatibleUsageContractVersion, type MergedUsage } from "@yunoo/shared/usageMerge";
import { useGT, useMessages } from "gt-react";

import type { EnvironmentUsageStatus } from "../../state/usage";
import { PROVIDER_PRESENTATION } from "./usageProviders";

const providerLabel = (provider: UsageProviderKind) => PROVIDER_PRESENTATION[provider].label;

/** Says where a machine's usage stands, such as "Scanning…". */
export function useUsageStatusLabel() {
  const gt = useGT();
  const m = useMessages();
  return (environment: EnvironmentUsageStatus, refreshing: boolean) => {
    const progress = usageEnvironmentProgress(environment, refreshing);
    return environment.error !== null
      ? gt`Unavailable`
      : environment.summary !== null &&
          !isCompatibleUsageContractVersion(
            environment.summary.contractVersion,
            USAGE_CONTRACT_VERSION,
          )
        ? gt`Update required`
        : !environment.isConnected
          ? gt`Connecting…`
          : progress.phase === "loading"
            ? gt`Scanning…`
            : progress.phase === "stale"
              ? gt`Refreshing…`
              : progress.phase === "partway"
                ? updatingProvidersLabel(progress.providers, providerLabel, m)
                : gt({ context: "environment usage status" })`Ready`;
  };
}

export function UsageCoverageNotice({
  environments,
  duplicateSources,
  contractMismatches,
}: {
  readonly environments: readonly EnvironmentUsageStatus[];
  readonly duplicateSources: readonly string[];
  readonly contractMismatches: MergedUsage["contractMismatches"];
}) {
  const gt = useGT();
  const m = useMessages();
  const failed = environments.filter((environment) => environment.error !== null);
  const mismatchByEnvironment = new Map(
    contractMismatches.map((mismatch) => [mismatch.environmentId, mismatch]),
  );
  const incompatible = environments.flatMap((environment) => {
    const mismatch = mismatchByEnvironment.get(environment.environmentId);
    return mismatch === undefined ? [] : [{ environment, mismatch }];
  });
  if (failed.length === 0 && incompatible.length === 0 && duplicateSources.length === 0) {
    return null;
  }

  return (
    <div className="flex flex-col gap-1 border-t border-border px-2 py-2 text-xs text-muted-foreground">
      {failed.map((environment) => (
        <span key={environment.label}>
          {gt`${{ environment: environment.label }}: ${{ error: environment.error }}`}
        </span>
      ))}
      {incompatible.map(({ environment, mismatch }) => (
        <span key={environment.environmentId}>
          {formatUsageContractMismatch(environment.label, mismatch, m)}
        </span>
      ))}
      {duplicateSources.length > 0 ? (
        <span>
          {gt`Counted once across environments sharing a transcript directory: ${{ sources: duplicateSources.join(", ") }}`}
        </span>
      ) : null}
    </div>
  );
}
