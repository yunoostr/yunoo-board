import { createFileRoute, redirect } from "@tanstack/react-router";

import { readIssueListPreferences } from "../components/issue/issueListPreferences";
import { YUNOO_SOURCE } from "../components/issue/issuesSearch.logic";

// The address from before the issues pages became one: it lists Yunoo's own issues there.
export const Route = createFileRoute("/_chat/yunoo-issues/")({
  beforeLoad: () => {
    throw redirect({
      to: "/issues",
      search: { ...readIssueListPreferences(), host: YUNOO_SOURCE },
      replace: true,
    });
  },
});
