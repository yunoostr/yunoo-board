import type { LinearIssueGroup } from "@yunoo/client-runtime/linear-issues";
import type {
  LinearIssue,
  LinearWorkspace,
  YunooIssuePriority,
  YunooIssueStatus,
} from "@yunoo/contracts";

import { useGT } from "gt-react";
import { EllipsisIcon } from "lucide-react";

import { cn } from "~/lib/utils";
import {
  PullRequestActorAvatar,
  PullRequestLabelChip,
} from "../pullRequest/pullRequestPresentation";
import { Checkbox } from "../ui/checkbox";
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
  /** Writes allowed: a checkbox, a menu and Shift+click on the row. */
  readonly actions: boolean;
  readonly checked: boolean;
  /** Some issue of the list is checked, so every checkbox shows. */
  readonly checking: boolean;
  /** `range` from the last issue checked, on Shift+click. */
  readonly onCheck: (range: boolean) => void;
  /** Opens the issue's actions at a right click's point, or under the "…" button. */
  readonly onMenu: (anchor: Element | { readonly x: number; readonly y: number }) => void;
  readonly onHover: (hovered: boolean) => void;
}) {
  const gt = useGT();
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
      data-checked={props.checked ? "true" : undefined}
      onMouseEnter={() => props.onHover(true)}
      onMouseLeave={() => props.onHover(false)}
      onContextMenu={(event) => {
        if (!props.actions) return;
        event.preventDefault();
        props.onMenu({ x: event.clientX, y: event.clientY });
      }}
      className="group relative flex h-10 items-center gap-3 border-b border-border/50 px-4 text-sm hover:bg-accent/40 aria-current:bg-accent data-focused:bg-accent/60 data-checked:bg-accent/50 [content-visibility:auto] [contain-intrinsic-block-size:40px]"
    >
      {props.actions ? (
        <span
          className={cn(
            "relative z-10 flex",
            !props.checking &&
              !props.checked &&
              "opacity-0 group-hover:opacity-100 focus-within:opacity-100",
          )}
        >
          <Checkbox
            checked={props.checked}
            aria-label={gt`Select ${{ identifier: issue.identifier }}`}
            onCheckedChange={(_checked, details) =>
              props.onCheck(details.event instanceof MouseEvent && details.event.shiftKey)
            }
          />
        </span>
      ) : null}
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
        onClick={(event) => {
          if (event.shiftKey && props.actions) props.onCheck(true);
          else props.onOpen();
        }}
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
      {props.actions ? (
        <button
          type="button"
          aria-label={gt`Actions for ${{ identifier: issue.identifier }}`}
          onClick={(event) => props.onMenu(event.currentTarget)}
          className="relative z-10 -me-2 flex size-6 shrink-0 items-center justify-center rounded-sm text-muted-foreground opacity-0 outline-none hover:bg-accent group-hover:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <EllipsisIcon aria-hidden className="size-4" />
        </button>
      ) : null}
    </div>
  );
}

/** What a group of issues stands for, as its heading or its column shows it. */
export function GroupHeading(props: {
  readonly group: LinearIssueGroup;
  readonly grouping: string;
  readonly workspace: LinearWorkspace;
  readonly records: LinearRecords;
}) {
  const gt = useGT();
  const names = useYunooIssueLabels();
  const { value } = props.group;
  const id = String(value);
  switch (props.grouping) {
    case "status": {
      const state = props.records.states.get(id);
      return state === undefined ? (
        <span>{id}</span>
      ) : (
        <>
          <LinearStatusIcon type={state.type} color={state.color} />
          {state.name}
        </>
      );
    }
    case "priority":
      return (
        <>
          <LinearPriorityIcon priority={Number(value)} />
          {names.priority[LINEAR_PRIORITY_LEVEL[Number(value)] ?? "none"]}
        </>
      );
    case "assignee":
      return (
        <span>{value === null ? gt`No assignee` : (props.records.users.get(id)?.name ?? id)}</span>
      );
    case "project":
      return (
        <span>
          {value === null ? gt`No project` : (props.records.projects.get(id)?.name ?? id)}
        </span>
      );
    case "label":
      return (
        <span>{value === null ? gt`No label` : (props.records.labels.get(id)?.name ?? id)}</span>
      );
    case "milestone": {
      const milestone = props.workspace.milestones.find((entry) => entry.id === id);
      return (
        <span>
          {value === null
            ? gt`No milestone`
            : milestone === undefined
              ? id
              : `${props.records.projects.get(milestone.projectId)?.name ?? ""} › ${milestone.name}`}
        </span>
      );
    }
    case "cycle": {
      const cycle = props.workspace.cycles.find((entry) => entry.id === id);
      return (
        <span>
          {value === null
            ? gt`No cycle`
            : (cycle?.name ?? (cycle === undefined ? id : gt`Cycle ${{ number: cycle.number }}`))}
        </span>
      );
    }
    default:
      return null;
  }
}
