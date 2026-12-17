import type {
  LinearIssue,
  LinearWorkspace,
  YunooIssuePriority,
  YunooIssueStatus,
} from "@yunoo/contracts";

import {
  PullRequestActorAvatar,
  PullRequestLabelChip,
} from "../pullRequest/pullRequestPresentation";
import { YunooIssuePriorityIcon, YunooIssueStatusIcon } from "../yunooIssues/YunooIssueIcons";
import { useYunooIssueLabels } from "../yunooIssues/useYunooIssueLabels";

/** Linear's priority number as the icon's level. */
export const LINEAR_PRIORITY_LEVEL: Record<number, YunooIssuePriority> = {
  0: "none",
  1: "urgent",
  2: "high",
  3: "medium",
  4: "low",
};

const STATUS_SHAPE: Record<string, YunooIssueStatus> = {
  triage: "backlog",
  backlog: "backlog",
  unstarted: "todo",
  started: "in_progress",
  completed: "done",
  canceled: "canceled",
};

/** A Linear status drawn like Linear's: the shape of its type, in its own color. */
export function LinearStatusIcon(props: { readonly type: string; readonly color: string }) {
  return <YunooIssueStatusIcon status={STATUS_SHAPE[props.type] ?? "todo"} color={props.color} />;
}

export function LinearPriorityIcon(props: { readonly priority: number }) {
  return <YunooIssuePriorityIcon priority={LINEAR_PRIORITY_LEVEL[props.priority] ?? "none"} />;
}

/** Records of the workspace by id, built once per copy. */
export interface LinearRecords {
  readonly states: ReadonlyMap<string, LinearWorkspace["states"][number]>;
  readonly labels: ReadonlyMap<string, LinearWorkspace["labels"][number]>;
  readonly projects: ReadonlyMap<string, LinearWorkspace["projects"][number]>;
  readonly users: ReadonlyMap<string, LinearWorkspace["users"][number]>;
}

export function linearRecords(workspace: LinearWorkspace): LinearRecords {
  const byId = <Item extends { readonly id: string }>(items: ReadonlyArray<Item>) =>
    new Map(items.map((item) => [item.id, item]));
  return {
    states: byId(workspace.states),
    labels: byId(workspace.labels),
    projects: byId(workspace.projects),
    users: byId(workspace.users),
  };
}

/** One issue as Linear lists it: priority, key, status, title, labels, project, assignee. */
export function LinearIssueRow(props: {
  readonly issue: LinearIssue;
  readonly records: LinearRecords;
  readonly selected: boolean;
  readonly focused: boolean;
  /** Narrow list beside the detail: only what identifies the issue. */
  readonly compact: boolean;
  readonly onOpen: () => void;
  readonly onFocus: () => void;
}) {
  const names = useYunooIssueLabels();
  const { issue, records } = props;
  const state = records.states.get(issue.stateId);
  const project = issue.projectId === null ? undefined : records.projects.get(issue.projectId);
  const assignee = issue.assigneeId === null ? undefined : records.users.get(issue.assigneeId);
  const labels = issue.labelIds.flatMap((id) => records.labels.get(id) ?? []);
  return (
    <div
      role="listitem"
      data-testid="linear-issue-row"
      data-issue-id={issue.id}
      aria-current={props.selected ? "true" : undefined}
      data-focused={props.focused ? "true" : undefined}
      className="relative flex h-10 items-center gap-3 border-b border-border/50 px-4 text-sm hover:bg-accent/40 aria-current:bg-accent data-focused:bg-accent/60 [content-visibility:auto] [contain-intrinsic-block-size:40px]"
    >
      <span className="flex">
        <LinearPriorityIcon priority={issue.priority} />
        <span className="sr-only">
          {names.priority[LINEAR_PRIORITY_LEVEL[issue.priority] ?? "none"]}
        </span>
      </span>
      <span className="w-16 shrink-0 truncate text-xs tabular-nums text-muted-foreground">
        {issue.identifier}
      </span>
      {state === undefined ? null : (
        <span className="flex">
          <LinearStatusIcon type={state.type} color={state.color} />
          <span className="sr-only">{state.name}</span>
        </span>
      )}
      <button
        type="button"
        onClick={props.onOpen}
        onFocus={props.onFocus}
        className="min-w-0 flex-1 truncate text-start font-medium outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring"
      >
        {issue.title}
      </button>
      {props.compact ? null : (
        <>
          {labels.length > 0 ? (
            <span className="hidden min-w-0 shrink items-center gap-1 sm:flex">
              {labels.slice(0, 3).map((label) => (
                <PullRequestLabelChip
                  key={label.id}
                  label={{ name: label.name, color: label.color, description: null }}
                />
              ))}
              {labels.length > 3 ? (
                <span className="text-xs text-muted-foreground">+{labels.length - 3}</span>
              ) : null}
            </span>
          ) : null}
          {project === undefined ? null : (
            <span className="hidden max-w-40 shrink-0 truncate text-xs text-muted-foreground md:block">
              {project.name}
            </span>
          )}
        </>
      )}
      <span className="flex w-5 shrink-0 justify-center">
        {assignee === undefined ? null : (
          <PullRequestActorAvatar
            className="size-5"
            actor={{
              login: assignee.displayName || assignee.name,
              name: assignee.name,
              avatarUrl: assignee.avatarUrl,
            }}
          />
        )}
        {assignee === undefined ? null : <span className="sr-only">{assignee.name}</span>}
      </span>
    </div>
  );
}
