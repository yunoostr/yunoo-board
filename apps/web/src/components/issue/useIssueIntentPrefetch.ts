import type { EnvironmentIssueEntry } from "@yunoo/client-runtime/issue-list";
import type { IssueRef } from "@yunoo/contracts";

import { useIntentTarget } from "~/hooks/useIntentTarget";
import { issueEnvironment } from "~/state/issues";
import { useEnvironmentQuery } from "~/state/query";

export type IssueRowTarget = Pick<
  EnvironmentIssueEntry,
  "environmentId" | "projectId" | "tracker" | "host" | "scope" | "key" | "url"
>;

export function issuePanelReference(
  target: Omit<IssueRef, "host"> & { readonly host?: string | undefined },
): IssueRef {
  return {
    projectId: target.projectId,
    tracker: target.tracker,
    ...(target.host ? { host: target.host.toLowerCase() } : {}),
    scope: target.scope,
    key: target.key,
  };
}

export function useIssueIntentPrefetch(isListed: (target: IssueRowTarget) => boolean) {
  const [target, setIntent] = useIntentTarget(isListed);
  useEnvironmentQuery(
    target === null
      ? null
      : issueEnvironment.detail({
          environmentId: target.environmentId,
          input: issuePanelReference(target),
        }),
  );
  return setIntent;
}
