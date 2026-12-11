import { useAtomValue } from "@effect/atom-react";
import { createYunooIssueEnvironmentAtoms } from "@yunoo/client-runtime/state/yunooIssues";
import type { EnvironmentId, YunooIssue } from "@yunoo/contracts";

import { connectionAtomRuntime } from "../connection/runtime";
import { primaryEnvironmentIdAtom } from "./primaryEnvironment";
import { useEnvironmentQueryData } from "./query";

export const yunooIssueEnvironment = createYunooIssueEnvironmentAtoms(connectionAtomRuntime);

const NO_ISSUES: ReadonlyArray<YunooIssue> = [];

/** The issues kept by this computer's own server, newest first. */
export function usePrimaryYunooIssues(): {
  readonly environmentId: EnvironmentId | null;
  readonly issues: ReadonlyArray<YunooIssue>;
  /** False until the server has sent its first list. */
  readonly loaded: boolean;
} {
  const environmentId = useAtomValue(primaryEnvironmentIdAtom);
  const issues = useEnvironmentQueryData(
    environmentId === null ? null : yunooIssueEnvironment.list({ environmentId, input: {} }),
  );
  return { environmentId, issues: issues ?? NO_ISSUES, loaded: issues !== null };
}
