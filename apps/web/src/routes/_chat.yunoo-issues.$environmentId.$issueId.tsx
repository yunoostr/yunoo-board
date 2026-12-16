import { createFileRoute, redirect } from "@tanstack/react-router";
import { EnvironmentId } from "@yunoo/contracts";
import * as Schema from "effect/Schema";

import { readIssueListPreferences } from "../components/issue/issueListPreferences";
import { YUNOO_SOURCE } from "../components/issue/issuesSearch.logic";

const decodeEnvironmentId = Schema.decodeSync(EnvironmentId);

// The address of an issue from before the issues pages became one: it opens the same issue there.
export const Route = createFileRoute("/_chat/yunoo-issues/$environmentId/$issueId")({
  beforeLoad: ({ params }) => {
    throw redirect({
      to: "/issues",
      search: {
        ...readIssueListPreferences(),
        host: YUNOO_SOURCE,
        yunooEnvironmentId: decodeEnvironmentId(params.environmentId),
        yunooIssueId: params.issueId,
      },
      replace: true,
    });
  },
});
