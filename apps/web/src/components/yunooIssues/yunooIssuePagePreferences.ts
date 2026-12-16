import {
  EnvironmentId,
  YunooIssueDisplay,
  YunooIssueFilters,
  type YunooIssueStatus,
} from "@yunoo/contracts";
import * as Schema from "effect/Schema";

import { useLocalStorage } from "~/hooks/useLocalStorage";
import {
  DEFAULT_YUNOO_ISSUE_VIEWS,
  NO_YUNOO_ISSUE_FILTERS,
  sameYunooIssueFilters,
} from "./yunooIssues.logic";

const PagePreferences = Schema.Struct({
  filters: YunooIssueFilters,
  display: YunooIssueDisplay,
  /** The environment of the saved view in use: the page then shows only its issues. */
  environmentId: Schema.optional(EnvironmentId),
});
const DEFAULT_PREFERENCES: typeof PagePreferences.Type = {
  filters: NO_YUNOO_ISSUE_FILTERS,
  display: "list",
};

/** What to keep of the view in use when the filters or the display change. */
export const scopeOf = (environmentId: EnvironmentId | null) =>
  environmentId === null ? {} : { environmentId };

/** The filters, display and view of the Yunoo source, remembered between visits. */
export const useYunooIssuePagePreferences = () =>
  useLocalStorage("yunoo.issues.page", DEFAULT_PREFERENCES, PagePreferences);

/** The status a new issue starts in: Backlog while the Backlog view is open, else Todo. */
export const defaultNewIssueStatus = (filters: YunooIssueFilters): YunooIssueStatus =>
  sameYunooIssueFilters(filters, DEFAULT_YUNOO_ISSUE_VIEWS[2].filters) ? "backlog" : "todo";
