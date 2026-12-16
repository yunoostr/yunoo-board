import { createFileRoute } from "@tanstack/react-router";

import { LegacyYunooIssueRedirect } from "../components/yunooIssues/LegacyYunooIssueRedirect";

// The address from before issues had an environment: it still opens the issue it named.
export const Route = createFileRoute("/_chat/yunoo-issues/$issueId")({
  component: function LegacyYunooIssueRoute() {
    return <LegacyYunooIssueRedirect issueId={Route.useParams().issueId} />;
  },
});
