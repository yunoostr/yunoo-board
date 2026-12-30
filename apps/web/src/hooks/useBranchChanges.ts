import {
  branchChangesStatusRevision,
  revisionedQuery,
} from "@yunoo/client-runtime/state/revisionedQuery";
import type { EnvironmentId, ReviewDiffPreviewSource, VcsStatusResult } from "@yunoo/contracts";
import { useMessages } from "gt-react";

import { useDiffPanelSessionStore } from "../diffPanelStore";
import { useFilesystemReadAccess } from "../state/filesystem";
import { useEnvironmentQuery } from "../state/query";
import { reviewEnvironment } from "../state/review";
import { useClientSettings } from "./useSettings";

/**
 * The files a checkout's branch changes, without their patches. Null while unknown.
 * Same input and workspace revision as the Diff panel's branch query, so both read one
 * cached result, under the same status detail.
 */
export function useBranchChanges({
  environmentId,
  cwd,
  baseRef,
  status,
  workspaceMutationId,
}: {
  readonly environmentId: EnvironmentId | null;
  /** Null reads nothing. */
  readonly cwd: string | null;
  readonly baseRef: string | null;
  readonly status: VcsStatusResult | null;
  readonly workspaceMutationId: string | null;
}): ReviewDiffPreviewSource | null {
  const messages = useMessages();
  const ignoreWhitespaceSetting = useClientSettings((settings) => settings.diffIgnoreWhitespace);
  const ignoreWhitespace =
    useDiffPanelSessionStore((state) => state.ignoreWhitespace) ?? ignoreWhitespaceSetting;
  const { canReadFiles } = useFilesystemReadAccess(environmentId, messages);
  const statusRevision = branchChangesStatusRevision(status) ?? null;
  const preview = useEnvironmentQuery(
    canReadFiles && statusRevision !== null && environmentId !== null && cwd !== null
      ? revisionedQuery(
          reviewEnvironment.diffPreview({
            environmentId,
            input: {
              cwd,
              ...(baseRef ? { baseRef } : {}),
              ignoreWhitespace,
              metadataOnly: true,
              sourceKind: "branch-range",
            },
          }),
          workspaceMutationId,
          { detail: statusRevision },
        )
      : null,
  );
  return preview.data?.sources.find((source) => source.kind === "branch-range") ?? null;
}
