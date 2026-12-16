import type { IssueInvolvement, IssueListSort, IssueListState } from "@yunoo/contracts";
import { plural, part, T, useGT } from "gt-react";

import { useDisconnectedEnvironments, useEnvironmentBots } from "~/state/bots";
import { useEnvironmentYunooIssues } from "~/state/yunooIssues";
import { IssueGlyph } from "../issue/issuePresentation";
import { YunooIssueRow } from "./YunooIssueRow";
import {
  type EnvironmentYunooIssue,
  botsOfEnvironment,
  environmentKey,
  hasSeveralIssueEnvironments,
  issuesForListFilters,
} from "./yunooIssues.logic";

/**
 * The Yunoo issues as one more source in the issues list, laid out like a tracker's group. Its
 * rows open in the Yunoo source, where the board, the views and the other filters are.
 */
export function YunooIssuesGroup(props: {
  readonly state: IssueListState;
  readonly involvement: IssueInvolvement;
  readonly query: string;
  readonly order: IssueListSort;
  /** Left out, as the list leaves out the issues of the projects it hides. */
  readonly hidden: (issue: EnvironmentYunooIssue) => boolean;
}) {
  const gt = useGT();
  const { issues, loaded } = useEnvironmentYunooIssues();
  const { entries: botEntries } = useEnvironmentBots();
  const disconnected = useDisconnectedEnvironments();
  const shown = issuesForListFilters(issues, props).filter((issue) => !props.hidden(issue));
  const showEnvironment = hasSeveralIssueEnvironments(issues);
  return (
    <section
      aria-label={gt`Yunoo issues`}
      data-testid="yunoo-issues-group"
      className="flex flex-col"
    >
      <h2 className="mb-1 flex min-w-0 items-center gap-1.5 whitespace-nowrap px-3 text-xs font-medium text-muted-foreground">
        <IssueGlyph.issue aria-hidden className="size-3.5 shrink-0" />
        <span className="shrink-0">
          <T>Yunoo</T>
        </span>
        <span className="min-w-0 truncate font-normal">
          ·{" "}
          {gt`${plural(
            { count: shown.length },
            {
              one: part`${{ count: shown.length }} issue`,
              other: part`${{ count: shown.length }} issues`,
            },
          )}`}
        </span>
      </h2>
      {disconnected.map(({ environmentId, label }) => (
        <p
          key={environmentId}
          data-testid={`yunoo-issues-disconnected-${environmentId}`}
          className="px-3 text-xs text-muted-foreground"
        >{gt`${{ label }} is disconnected. Its issues are hidden until it reconnects.`}</p>
      ))}
      {shown.length === 0 && loaded ? (
        <p className="px-3 text-sm text-muted-foreground">
          {props.query ? <T>Nothing matches that.</T> : <T>No issues under these filters.</T>}
        </p>
      ) : null}
      <ul className="overflow-hidden rounded-lg border [&>li:last-child]:border-b-0">
        {shown.map((issue) => (
          <YunooIssueRow
            key={environmentKey(issue.environmentId, issue.id)}
            issue={issue}
            bots={botsOfEnvironment(botEntries, issue.environmentId)}
            showEnvironment={showEnvironment}
            selected={false}
            compact={false}
          />
        ))}
      </ul>
    </section>
  );
}
