import {
  DndContext,
  DragOverlay,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { Link } from "@tanstack/react-router";
import type { Bot, EnvironmentId, YunooIssueStatus } from "@yunoo/contracts";
import { useState } from "react";

import { cn } from "~/lib/utils";
import { BotEnvironmentBadge } from "../bots/BotEnvironment";
import { YunooSourceIcon } from "../issue/issuePresentation";
import { yunooIssueSearch } from "../issue/issuesSearch.logic";
import { Assignee } from "./YunooIssueAssigneeMenu";
import { YunooIssuePriorityIcon, YunooIssueStatusIcon } from "./YunooIssueIcons";
import { useYunooIssueLabels } from "./useYunooIssueLabels";
import {
  type EnvironmentYunooIssue,
  YUNOO_ISSUE_STATUSES,
} from "@yunoo/client-runtime/yunoo-issues";
import { environmentKey, groupIssuesByStatus } from "./yunooIssues.logic";

/** The bots of each issue's environment, and whether to name that environment. */
interface BoardEnvironments {
  readonly botsOf: (environmentId: EnvironmentId) => ReadonlyArray<Bot>;
  readonly showEnvironment: boolean;
}

function Card(props: {
  readonly issue: EnvironmentYunooIssue;
  readonly environments: BoardEnvironments;
  readonly dragging?: boolean;
}) {
  const { issue } = props;
  return (
    <div
      data-testid="yunoo-issue-card"
      className={cn(
        "flex flex-col gap-2 rounded-lg border bg-card p-3 text-sm shadow-xs/5 [content-visibility:auto] [contain-intrinsic-block-size:84px]",
        props.dragging && "shadow-lg",
      )}
    >
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <YunooIssuePriorityIcon priority={issue.priority} />
        <span className="tabular-nums">{issue.identifier}</span>
        <YunooSourceIcon aria-hidden className="size-3.5" />
        {props.environments.showEnvironment ? (
          <BotEnvironmentBadge environmentId={issue.environmentId} />
        ) : null}
        <span className="ms-auto">
          <Assignee
            environmentId={issue.environmentId}
            assignee={issue.assignee}
            bots={props.environments.botsOf(issue.environmentId)}
          />
        </span>
      </div>
      <Link
        to="/issues"
        from="/issues"
        search={(search) => yunooIssueSearch(search, issue)}
        className="line-clamp-2 font-medium hover:underline"
      >
        {issue.title}
      </Link>
      {issue.labels.length > 0 ? (
        <span className="flex flex-wrap gap-1">
          {issue.labels.slice(0, 3).map((label) => (
            <span
              key={label}
              className="max-w-24 truncate rounded-full border px-2 py-0.5 text-xs text-muted-foreground"
            >
              {label}
            </span>
          ))}
        </span>
      ) : null}
    </div>
  );
}

function DraggableCard(props: Parameters<typeof Card>[0]) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: environmentKey(props.issue.environmentId, props.issue.id),
  });
  return (
    <div
      ref={setNodeRef}
      {...attributes}
      {...listeners}
      className={cn("cursor-grab touch-none", isDragging && "opacity-40")}
    >
      <Card {...props} />
    </div>
  );
}

function Column(props: {
  readonly status: YunooIssueStatus;
  readonly issues: ReadonlyArray<EnvironmentYunooIssue>;
  readonly environments: BoardEnvironments;
}) {
  const labels = useYunooIssueLabels();
  const { setNodeRef, isOver } = useDroppable({ id: props.status });
  return (
    <section
      ref={setNodeRef}
      aria-label={labels.status[props.status]}
      className={cn(
        "flex h-full w-72 shrink-0 flex-col rounded-lg bg-muted/40",
        isOver && "bg-accent/60",
      )}
    >
      <h2 className="flex h-9 shrink-0 items-center gap-2 px-3 text-sm font-medium">
        <YunooIssueStatusIcon status={props.status} />
        {labels.status[props.status]}
        <span className="tabular-nums text-muted-foreground">{props.issues.length}</span>
      </h2>
      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-2 pt-0">
        {props.issues.map((issue) => (
          <DraggableCard
            key={environmentKey(issue.environmentId, issue.id)}
            issue={issue}
            environments={props.environments}
          />
        ))}
      </div>
    </section>
  );
}

/** One column per status; dropping a card on another column changes its status. */
export function YunooIssueBoard(props: {
  readonly issues: ReadonlyArray<EnvironmentYunooIssue>;
  readonly environments: BoardEnvironments;
  readonly onMove: (issue: EnvironmentYunooIssue, status: YunooIssueStatus) => void;
}) {
  const [dragged, setDragged] = useState<EnvironmentYunooIssue | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
  const columns = groupIssuesByStatus(props.issues);
  return (
    <DndContext
      sensors={sensors}
      onDragStart={({ active }) =>
        setDragged(
          props.issues.find(
            (issue) => environmentKey(issue.environmentId, issue.id) === active.id,
          ) ?? null,
        )
      }
      onDragCancel={() => setDragged(null)}
      onDragEnd={({ over }) => {
        const status = YUNOO_ISSUE_STATUSES.find((entry) => entry === over?.id);
        if (dragged !== null && status !== undefined && status !== dragged.status) {
          props.onMove(dragged, status);
        }
        setDragged(null);
      }}
    >
      <div className="flex min-h-0 flex-1 gap-3 overflow-x-auto p-4">
        {YUNOO_ISSUE_STATUSES.map((status) => (
          <Column
            key={status}
            status={status}
            issues={columns.find((column) => column.status === status)?.issues ?? []}
            environments={props.environments}
          />
        ))}
      </div>
      <DragOverlay>
        {dragged === null ? null : (
          <Card issue={dragged} environments={props.environments} dragging />
        )}
      </DragOverlay>
    </DndContext>
  );
}
