import type { Bot, EnvironmentId, YunooIssue } from "@yunoo/contracts";
import { useGT } from "gt-react";
import { UserIcon } from "lucide-react";

import { RelativeTime } from "../RelativeTime";
import { BotAvatar } from "../bots/BotAvatar";
import { PullRequestGlyph } from "../pullRequest/pullRequestIcons";
import { YunooIssuePriorityIcon, YunooIssueStatusIcon } from "./YunooIssueIcons";
import { useYunooIssueLabels } from "./useYunooIssueLabels";

export function Assignee(props: {
  readonly environmentId: EnvironmentId | null;
  readonly assignee: YunooIssue["assignee"];
  readonly bots: ReadonlyArray<Bot>;
}) {
  const gt = useGT();
  const { assignee } = props;
  if (assignee === null) {
    return (
      <span
        role="img"
        aria-label={gt`Unassigned`}
        className="flex size-5 items-center justify-center rounded-full border border-dashed text-muted-foreground"
      >
        <UserIcon aria-hidden className="size-3" />
      </span>
    );
  }
  if (assignee.type === "owner") {
    return (
      <span
        role="img"
        aria-label={gt`Assigned to me`}
        className="flex size-5 items-center justify-center rounded-full bg-primary text-3xs font-semibold text-primary-foreground"
      >
        {gt`Me`.slice(0, 2)}
      </span>
    );
  }
  const bot = props.bots.find((candidate) => candidate.id === assignee.botId);
  return bot === undefined ? (
    <span role="img" aria-label={assignee.botId} className="size-5 rounded-full bg-muted" />
  ) : (
    <span role="img" aria-label={bot.name} className="flex">
      <BotAvatar environmentId={props.environmentId} bot={bot} className="size-5 bg-muted" />
    </span>
  );
}

export function YunooIssueRow(props: {
  readonly issue: YunooIssue;
  readonly environmentId: EnvironmentId | null;
  readonly bots: ReadonlyArray<Bot>;
}) {
  const gt = useGT();
  const labels = useYunooIssueLabels();
  const { issue } = props;
  return (
    <li
      data-testid="yunoo-issue-row"
      className="flex h-10 items-center gap-3 border-b border-border/50 px-4 text-sm hover:bg-accent/40 [content-visibility:auto] [contain-intrinsic-block-size:40px]"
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
      <span className="min-w-0 flex-1 truncate font-medium">{issue.title}</span>
      {issue.labels.length > 0 ? (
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
      {issue.pullRequestUrl === null ? null : (
        <a
          href={issue.pullRequestUrl}
          target="_blank"
          rel="noreferrer"
          aria-label={gt`Open the pull request of ${{ identifier: issue.identifier }}`}
          className="shrink-0 text-muted-foreground hover:text-foreground"
        >
          <PullRequestGlyph.pullRequest aria-hidden className="size-4" />
        </a>
      )}
      <span className="hidden w-16 shrink-0 text-end text-xs text-muted-foreground sm:block">
        <RelativeTime timestamp={issue.createdAt} />
      </span>
      <Assignee environmentId={props.environmentId} assignee={issue.assignee} bots={props.bots} />
    </li>
  );
}
