import {
  LINEAR_COMPLETED_ISSUES,
  LINEAR_DEFAULT_VIEWS,
  LINEAR_FILTER_FIELDS,
  LINEAR_GROUPINGS,
  LINEAR_ORDERINGS,
} from "@yunoo/client-runtime/linear-issues";
import { EnvironmentId, IssueTrackerAccountId } from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { useLocalStorage } from "~/hooks/useLocalStorage";

const Grouping = Schema.Literals(LINEAR_GROUPINGS);
const Ordering = Schema.Literals(LINEAR_ORDERINGS);
const Completed = Schema.Literals(LINEAR_COMPLETED_ISSUES);
const Layout = Schema.Literals(["list", "board"]);

const PagePreferences = Schema.Struct({
  /** The workspace shown; absent, the first one. */
  environmentId: Schema.optional(EnvironmentId),
  accountId: Schema.optional(IssueTrackerAccountId),
  view: Schema.Literals(LINEAR_DEFAULT_VIEWS.map((view) => view.key)),
  /** A saved Linear view shown in place of `view`. */
  customViewId: Schema.optional(Schema.String),
  /** Narrows the view; cleared when another view is picked. */
  conditions: Schema.Array(
    Schema.Struct({
      field: Schema.Literals(LINEAR_FILTER_FIELDS),
      values: Schema.Array(Schema.Union([Schema.String, Schema.Number, Schema.Null])),
    }),
  ),
  grouping: Grouping,
  ordering: Ordering,
  completed: Completed,
  /** The board's rows; none when absent. */
  subGrouping: Schema.optional(Grouping),
  /** Whether groups without issues show; absent, the layout decides. */
  emptyGroups: Schema.optional(Schema.Boolean),
  /** What the Display menu changed on the saved view shown; cleared with the view. */
  viewDisplay: Schema.optional(
    Schema.Struct({
      grouping: Schema.optionalKey(Grouping),
      ordering: Schema.optionalKey(Ordering),
      completed: Schema.optionalKey(Completed),
      subGrouping: Schema.optionalKey(Grouping),
      emptyGroups: Schema.optionalKey(Schema.Boolean),
    }),
  ),
  /** List or board, by built-in view key or saved view id; absent, the view's own layout. */
  layouts: Schema.Record(Schema.String, Layout).pipe(
    Schema.withDecodingDefault(Effect.succeed({})),
  ),
  /** Saved Linear views left out of the Linear source; they stay in Linear. */
  hiddenViews: Schema.Array(Schema.String).pipe(Schema.withDecodingDefault(Effect.succeed([]))),
});
export type LinearIssuePagePreferences = typeof PagePreferences.Type;

const DEFAULT_PREFERENCES: LinearIssuePagePreferences = {
  view: "activeIssues",
  conditions: [],
  grouping: "status",
  ordering: "priority",
  completed: "all",
  hiddenViews: [],
  layouts: {},
};

/** The workspace, view, filters and display of the Linear source, remembered between visits. */
export const useLinearIssuePagePreferences = () =>
  useLocalStorage("yunoo.issues.linear", DEFAULT_PREFERENCES, PagePreferences);
