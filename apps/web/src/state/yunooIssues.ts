import { useAtomValue } from "@effect/atom-react";
import {
  EMPTY_YUNOO_ISSUES_STATE,
  type YunooIssuesState,
  createYunooIssueEnvironmentAtoms,
} from "@yunoo/client-runtime/state/yunooIssues";
import type { EnvironmentId } from "@yunoo/contracts";

import { connectionAtomRuntime } from "../connection/runtime";
import { primaryEnvironmentIdAtom } from "./primaryEnvironment";
import { useEnvironmentQueryData } from "./query";

export const yunooIssueEnvironment = createYunooIssueEnvironmentAtoms(connectionAtomRuntime);

/** The issues (newest first) and saved views kept by this computer's own server. */
export function usePrimaryYunooIssues(): YunooIssuesState & {
  readonly environmentId: EnvironmentId | null;
  /** False until the server has sent its first list. */
  readonly loaded: boolean;
} {
  const environmentId = useAtomValue(primaryEnvironmentIdAtom);
  const state = useEnvironmentQueryData(
    environmentId === null ? null : yunooIssueEnvironment.list({ environmentId, input: {} }),
  );
  return { environmentId, ...(state ?? EMPTY_YUNOO_ISSUES_STATE), loaded: state !== null };
}
