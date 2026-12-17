import {
  LINEAR_DEFAULT_VIEWS,
  LINEAR_FILTER_FIELDS,
  LINEAR_GROUPINGS,
  LINEAR_ORDERINGS,
} from "@yunoo/client-runtime/linear-issues";
import { EnvironmentId, IssueTrackerAccountId } from "@yunoo/contracts";
import * as Schema from "effect/Schema";

import { useLocalStorage } from "~/hooks/useLocalStorage";

const PagePreferences = Schema.Struct({
  /** The workspace shown; absent, the first one. */
  environmentId: Schema.optional(EnvironmentId),
  accountId: Schema.optional(IssueTrackerAccountId),
  view: Schema.Literals(LINEAR_DEFAULT_VIEWS.map((view) => view.key)),
  /** Narrows the view; cleared when another view is picked. */
  conditions: Schema.Array(
    Schema.Struct({
      field: Schema.Literals(LINEAR_FILTER_FIELDS),
      values: Schema.Array(Schema.Union([Schema.String, Schema.Number, Schema.Null])),
    }),
  ),
  grouping: Schema.Literals(LINEAR_GROUPINGS),
  ordering: Schema.Literals(LINEAR_ORDERINGS),
  completed: Schema.Literals(["all", "week", "none"]),
});
export type LinearIssuePagePreferences = typeof PagePreferences.Type;

const DEFAULT_PREFERENCES: LinearIssuePagePreferences = {
  view: "activeIssues",
  conditions: [],
  grouping: "status",
  ordering: "priority",
  completed: "all",
};

/** The workspace, view, filters and display of the Linear source, remembered between visits. */
export const useLinearIssuePagePreferences = () =>
  useLocalStorage("yunoo.issues.linear", DEFAULT_PREFERENCES, PagePreferences);
