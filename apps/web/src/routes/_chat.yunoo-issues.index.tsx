import { createFileRoute } from "@tanstack/react-router";

import { YunooIssuesPage } from "../components/yunooIssues/YunooIssuesPage";

export const Route = createFileRoute("/_chat/yunoo-issues/")({
  component: YunooIssuesPage,
});
