import { createFileRoute, redirect } from "@tanstack/react-router";
import { EnvironmentId } from "@yunoo/contracts";
import * as Schema from "effect/Schema";

import { YUNOO_SOURCE, readIssueListPreferences } from "../components/issue/issueListPreferences";

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);

// The address of an issue from before the issues pages became one: it opens the same issue there.
// An environment id that is not one still lands on the Yunoo list.
export const Route = createFileRoute("/_chat/yunoo-issues/$environmentId/$issueId")({
  beforeLoad: ({ params }) => {
    const environmentId = decodeEnvironmentId(params.environmentId);
    throw redirect({
      to: "/issues",
      search: {
        ...readIssueListPreferences(),
        host: YUNOO_SOURCE,
        ...(environmentId._tag === "Some"
          ? { yunooEnvironmentId: environmentId.value, yunooIssueId: params.issueId }
          : {}),
      },
      replace: true,
    });
  },
});
