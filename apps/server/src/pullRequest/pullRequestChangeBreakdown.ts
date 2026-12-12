import type { PullRequestChangeBreakdown } from "@yunoo/contracts";
import { summarizeChangedFiles } from "@yunoo/shared/changedFileKind";
import type { ProviderFileStats } from "@yunoo/source-control-core/server/PullRequestProvider";

export function toChangeBreakdown(stats: ProviderFileStats): PullRequestChangeBreakdown {
  if (stats.truncated) return null;
  return summarizeChangedFiles(stats.files);
}
