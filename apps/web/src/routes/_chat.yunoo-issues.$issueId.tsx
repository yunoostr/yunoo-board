import { createFileRoute } from "@tanstack/react-router";

import { YunooIssuesPage } from "../components/yunooIssues/YunooIssuesPage";

export const Route = createFileRoute("/_chat/yunoo-issues/$issueId")({
  component: function YunooIssueRoute() {
    return <YunooIssuesPage issueId={Route.useParams().issueId} />;
  },
});
