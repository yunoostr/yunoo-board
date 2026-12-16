import { createFileRoute } from "@tanstack/react-router";

import { YunooIssuesPage } from "../components/yunooIssues/YunooIssuesPage";

export const Route = createFileRoute("/_chat/yunoo-issues/$environmentId/$issueId")({
  component: function YunooIssueRoute() {
    const { environmentId, issueId } = Route.useParams();
    return <YunooIssuesPage selected={{ environmentId, issueId }} />;
  },
});
