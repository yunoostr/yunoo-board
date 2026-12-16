import { useAtomValue } from "@effect/atom-react";
import { Navigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { primaryEnvironmentIdAtom } from "~/state/primaryEnvironment";
import { useEnvironmentYunooIssues } from "~/state/yunooIssues";
import { legacyYunooIssueTarget } from "./yunooIssues.logic";

/** How long an address from before environments waits for the primary environment's issues. */
const PRIMARY_WAIT_MS = 5000;

/** Sends `/yunoo-issues/<issueId>` to the issue with its environment in the address. */
export function LegacyYunooIssueRedirect(props: { readonly issueId: string }) {
  const { issues, loaded, answered } = useEnvironmentYunooIssues();
  const primaryEnvironmentId = useAtomValue(primaryEnvironmentIdAtom);
  const [gaveUp, setGaveUp] = useState(false);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- a timer that ends the wait for an environment that never answers
  useEffect(() => {
    const timer = setTimeout(() => setGaveUp(true), PRIMARY_WAIT_MS);
    return () => clearTimeout(timer);
  }, []);
  const target = legacyYunooIssueTarget({
    issues,
    loaded,
    answered,
    primaryEnvironmentId,
    issueId: props.issueId,
    gaveUp,
  });
  if (target.kind === "waiting") return null;
  if (target.kind === "none") return <Navigate to="/yunoo-issues" replace />;
  return (
    <Navigate
      to="/yunoo-issues/$environmentId/$issueId"
      params={{ environmentId: target.issue.environmentId, issueId: target.issue.id }}
      replace
    />
  );
}
