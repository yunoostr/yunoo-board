import type { Bot } from "@yunoo/contracts";
import { Link } from "@tanstack/react-router";
import { useGT } from "gt-react";

import { cn } from "~/lib/utils";
import { RelativeTime } from "../RelativeTime";
import { BotEnvironmentBadge } from "../bots/BotEnvironment";
import { PullRequestGlyph } from "../pullRequest/pullRequestIcons";
import { YunooSourceIcon } from "../issue/issuePresentation";
import { yunooIssueSearch } from "../issue/issuesSearch.logic";
import { YunooIssueAssigneeMenu } from "./YunooIssueAssigneeMenu";
import { YunooIssuePriorityIcon, YunooIssueStatusIcon } from "./YunooIssueIcons";
import { useYunooIssueLabels } from "./useYunooIssueLabels";
import { type EnvironmentYunooIssue, safePullRequestUrl } from "./yunooIssues.logic";

export function YunooIssueRow(props: {
  readonly issue: EnvironmentYunooIssue;
  /** The bots of the issue's environment. */
  readonly bots: ReadonlyArray<Bot>;
  /** Names the issue's environment: set when the issues come from several. */
  readonly showEnvironment: boolean;
  readonly selected: boolean;
  /** Narrow list beside the detail: only what identifies the issue. */
  readonly compact: boolean;
  /** Marks the row with the Yunoo icon, in a list that mixes sources. */
  readonly showSource?: boolean;
}) {
  const gt = useGT();
  const labels = useYunooIssueLabels();
  const { issue } = props;
  const pullRequestUrl = safePullRequestUrl(issue.pullRequestUrl);
  return (
    <li
      data-testid="yunoo-issue-row"
      aria-current={props.selected ? "true" : undefined}
      className={cn(
        "relative flex h-10 items-center gap-3 px-4 text-sm hover:bg-accent/40 aria-current:bg-accent [content-visibility:auto] [contain-intrinsic-block-size:40px]",
        props.showSource ? "rounded-md" : "border-b border-border/50",
      )}
    >
      <span className="flex">
        <YunooIssuePriorityIcon priority={issue.priority} />
        <span className="sr-only">{labels.priority[issue.priority]}</span>
      </span>
      <span className="w-16 shrink-0 truncate text-xs tabular-nums text-muted-foreground">
        {issue.identifier}
      </span>
      <span className="flex">
        <YunooIssueStatusIcon status={issue.status} />
        <span className="sr-only">{labels.status[issue.status]}</span>
      </span>
      <Link
        to="/issues"
        from="/issues"
        search={(search) => yunooIssueSearch(search, issue)}
        className="min-w-0 flex-1 truncate font-medium outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring"
      >
        {issue.title}
      </Link>
      {props.showSource ? (
        <span className="flex shrink-0">
          <YunooSourceIcon aria-hidden className="size-3.5" />
          <span className="sr-only">{gt`Yunoo`}</span>
        </span>
      ) : null}
      {props.showEnvironment ? (
        <span className="relative z-10 shrink-0">
          <BotEnvironmentBadge environmentId={issue.environmentId} />
        </span>
      ) : null}
      {!props.compact && issue.labels.length > 0 ? (
        <span className="hidden shrink-0 items-center gap-1 sm:flex">
          {issue.labels.slice(0, 3).map((label) => (
            <span
              key={label}
              className="max-w-24 truncate rounded-full border px-2 py-0.5 text-xs text-muted-foreground"
            >
              {label}
            </span>
          ))}
          {issue.labels.length > 3 ? (
            <span className="text-xs text-muted-foreground">+{issue.labels.length - 3}</span>
          ) : null}
        </span>
      ) : null}
      {pullRequestUrl === null ? null : (
        <a
          href={pullRequestUrl}
          target="_blank"
          rel="noreferrer"
          aria-label={gt`Open the pull request of ${{ identifier: issue.identifier }}`}
          className="relative z-10 shrink-0 text-muted-foreground hover:text-foreground"
        >
          <PullRequestGlyph.pullRequest aria-hidden className="size-4" />
        </a>
      )}
      {props.compact ? null : (
        <span className="hidden w-16 shrink-0 text-end text-xs text-muted-foreground sm:block">
          <RelativeTime timestamp={issue.createdAt} />
        </span>
      )}
      <span className="relative z-10 flex">
        <YunooIssueAssigneeMenu
          issue={issue}
          environmentId={issue.environmentId}
          bots={props.bots}
        />
      </span>
    </li>
  );
}
