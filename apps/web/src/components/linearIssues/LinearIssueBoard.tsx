import {
  DndContext,
  DragOverlay,
  PointerSensor,
  pointerWithin,
  rectIntersection,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
} from "@dnd-kit/core";
import type { LinearIssueGroup, LinearIssueGrouping } from "@yunoo/client-runtime/linear-issues";
import type { LinearIssue, LinearWorkspace } from "@yunoo/contracts";
import { useGT } from "gt-react";
import { EllipsisIcon } from "lucide-react";
import {
  useId,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type Ref,
} from "react";

import { cn } from "~/lib/utils";
import {
  PullRequestActorAvatar,
  PullRequestLabelChip,
} from "../pullRequest/pullRequestPresentation";
import { Checkbox } from "../ui/checkbox";
import { useYunooIssueLabels } from "../yunooIssues/useYunooIssueLabels";
import {
  GroupHeading,
  LINEAR_PRIORITY_LEVEL,
  LinearPriorityIcon,
  type LinearRecords,
} from "./LinearIssueRow";

/** One row of the board; a board without sub-grouping has one, of no group. */
export interface LinearBoardLane {
  readonly group: LinearIssueGroup | null;
  /** Every column, each holding only this row's issues. */
  readonly columns: ReadonlyArray<LinearIssueGroup>;
}

/** One cell of the board: a column in a row, and its issues top to bottom. */
export interface LinearBoardSpot {
  readonly column: LinearIssueGroup;
  readonly lane: LinearIssueGroup | null;
  readonly issues: ReadonlyArray<LinearIssue>;
}

interface CardHandlers {
  readonly onOpen: (issue: LinearIssue) => void;
  readonly onFocus: (issue: LinearIssue) => void;
  /** `range` from the last issue checked, on Shift+click. */
  readonly onCheck: (issue: LinearIssue, range: boolean) => void;
  /** Opens the issue's actions at a right click's point, or under the "…" button. */
  readonly onMenu: (
    issue: LinearIssue,
    anchor: Element | { readonly x: number; readonly y: number },
  ) => void;
  readonly onHover: (issue: LinearIssue, hovered: boolean) => void;
}

/** The card or cell under the pointer, the card first; else whatever the card overlaps. */
const underPointer: CollisionDetection = (args) => {
  const within = pointerWithin(args);
  return within.length > 0 ? within : rectIntersection(args);
};

const cellId = (lane: LinearIssueGroup | null, column: LinearIssueGroup) =>
  JSON.stringify([lane?.key ?? null, column.key]);
const cardId = (cell: string, issueId: string) => JSON.stringify([cell, issueId]);

/**
 * The issues as Linear's board lays them out: a column per group, a row per sub-group. A card
 * dragged to another cell, or the checked cards with it, takes that cell's values; dropped on a
 * card, it goes before or after it.
 */
export function LinearIssueBoard({
  boxRef,
  ...props
}: CardHandlers & {
  readonly lanes: ReadonlyArray<LinearBoardLane>;
  /** The columns with every row's issues, for their headings. */
  readonly columns: ReadonlyArray<LinearIssueGroup>;
  readonly grouping: LinearIssueGrouping;
  readonly subGrouping: LinearIssueGrouping;
  readonly workspace: LinearWorkspace;
  readonly records: LinearRecords;
  readonly focusedId: string | null;
  readonly checkedIds: ReadonlySet<string>;
  /** Writes allowed: checkboxes, menus and dragging. */
  readonly actions: boolean;
  /** How many issues move with this one: the checked ones when it is among them. */
  readonly moving: (issueId: string) => number;
  readonly onMove: (
    issue: LinearIssue,
    from: LinearBoardSpot,
    to: LinearBoardSpot,
    /** The card it goes before in `to`; null for last. */
    beforeId: string | null,
  ) => void;
  readonly boxRef?: Ref<HTMLDivElement>;
}) {
  const gt = useGT();
  const headingId = useId();
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
  const [dragged, setDragged] = useState<LinearIssue | null>(null);
  // Every cell and card the pointer may end on, by the id dnd-kit knows it by.
  const spots = new Map<
    string,
    { readonly spot: LinearBoardSpot; readonly issueId: string | null }
  >();
  for (const lane of props.lanes) {
    for (const column of lane.columns) {
      const spot = { column, lane: lane.group, issues: column.issues };
      const cell = cellId(lane.group, column);
      spots.set(cell, { spot, issueId: null });
      for (const issue of column.issues)
        spots.set(cardId(cell, issue.id), { spot, issueId: issue.id });
    }
  }

  const onDragEnd = ({ active, over, activatorEvent, delta }: DragEndEvent) => {
    setDragged(null);
    const from = spots.get(String(active.id));
    const to = over === null ? undefined : spots.get(String(over.id));
    const issue = from?.spot.issues.find((entry) => entry.id === from.issueId);
    if (from === undefined || to === undefined || issue === undefined || over === null) return;
    let beforeId: string | null = null;
    if (to.issueId !== null) {
      // Over the upper half of a card, before it; over the lower half, before the next one.
      const pointerY =
        activatorEvent instanceof MouseEvent ? activatorEvent.clientY + delta.y : null;
      const above = pointerY === null || pointerY < over.rect.top + over.rect.height / 2;
      const at = to.spot.issues.findIndex((entry) => entry.id === to.issueId);
      beforeId = above ? to.issueId : (to.spot.issues[at + 1]?.id ?? null);
    }
    props.onMove(issue, from.spot, to.spot, beforeId);
  };

  const handlers: CardHandlers = props;
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={underPointer}
      onDragStart={({ active }) => {
        const found = spots.get(String(active.id));
        setDragged(found?.spot.issues.find((entry) => entry.id === found.issueId) ?? null);
      }}
      onDragCancel={() => setDragged(null)}
      onDragEnd={onDragEnd}
    >
      <div
        ref={boxRef}
        role="region"
        aria-label={gt`Linear board`}
        className="min-h-0 flex-1 overflow-auto"
      >
        <div className="flex min-h-full w-max min-w-full flex-col gap-3 px-4 pb-4">
          <div className="sticky top-0 z-20 flex gap-3 bg-background pt-3 pb-1">
            {props.columns.map((column, index) => (
              <h2
                key={column.key}
                id={`${headingId}-${index}`}
                className="flex h-8 w-72 shrink-0 items-center gap-2 px-2 text-sm font-medium"
              >
                <GroupHeading
                  group={column}
                  grouping={props.grouping}
                  workspace={props.workspace}
                  records={props.records}
                />
                <span className="tabular-nums text-muted-foreground">{column.issues.length}</span>
              </h2>
            ))}
          </div>
          {props.lanes.map((lane, laneIndex) => (
            <section
              key={lane.group?.key ?? "all"}
              aria-labelledby={lane.group === null ? undefined : `${headingId}-lane-${laneIndex}`}
              className={cn("flex flex-col gap-2", lane.group === null && "flex-1")}
            >
              {lane.group === null ? null : (
                <h3
                  id={`${headingId}-lane-${laneIndex}`}
                  className="sticky left-4 flex h-8 w-fit items-center gap-2 text-sm font-medium"
                >
                  <GroupHeading
                    group={lane.group}
                    grouping={props.subGrouping}
                    workspace={props.workspace}
                    records={props.records}
                  />
                  <span className="tabular-nums text-muted-foreground">
                    {lane.columns.reduce((sum, column) => sum + column.issues.length, 0)}
                  </span>
                </h3>
              )}
              <div className={cn("flex gap-3", lane.group === null && "flex-1")}>
                {lane.columns.map((column, index) => (
                  <Cell
                    key={column.key}
                    id={cellId(lane.group, column)}
                    labelledBy={`${headingId}-${index}`}
                  >
                    {column.issues.map((issue) => (
                      <DraggableCard
                        key={issue.id}
                        id={cardId(cellId(lane.group, column), issue.id)}
                        issue={issue}
                        records={props.records}
                        focused={props.focusedId === issue.id}
                        checked={props.checkedIds.has(issue.id)}
                        checking={props.checkedIds.size > 0}
                        actions={props.actions}
                        handlers={handlers}
                      />
                    ))}
                  </Cell>
                ))}
              </div>
            </section>
          ))}
        </div>
      </div>
      <DragOverlay dropAnimation={null}>
        {dragged === null ? null : (
          <div className="relative w-72 rotate-1 cursor-grabbing">
            <CardBody issue={dragged} records={props.records} dragging />
            {props.moving(dragged.id) > 1 ? (
              <span className="absolute -top-2 -right-2 flex size-6 items-center justify-center rounded-full bg-primary text-xs font-medium text-primary-foreground tabular-nums">
                {props.moving(dragged.id)}
              </span>
            ) : null}
          </div>
        )}
      </DragOverlay>
    </DndContext>
  );
}

function Cell(props: {
  readonly id: string;
  readonly labelledBy: string;
  readonly children: ReactNode;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: props.id });
  return (
    <div
      ref={setNodeRef}
      role="list"
      aria-labelledby={props.labelledBy}
      data-testid="linear-board-cell"
      data-over={isOver ? "true" : undefined}
      className="flex min-h-24 w-72 shrink-0 flex-col gap-2 rounded-lg bg-muted/40 p-2 transition-colors data-over:bg-accent/70"
    >
      {props.children}
    </div>
  );
}

function DraggableCard(props: {
  readonly id: string;
  readonly issue: LinearIssue;
  readonly records: LinearRecords;
  readonly focused: boolean;
  readonly checked: boolean;
  readonly checking: boolean;
  readonly actions: boolean;
  readonly handlers: CardHandlers;
}) {
  const gt = useGT();
  const { issue, handlers } = props;
  const drag = useDraggable({ id: props.id, disabled: !props.actions });
  const drop = useDroppable({ id: props.id });
  return (
    <div
      ref={(node) => {
        drag.setNodeRef(node);
        drop.setNodeRef(node);
      }}
      // The pointer only: keys open, check and change the issue as in the list.
      {...drag.listeners}
      role="listitem"
      data-testid="linear-issue-card"
      data-issue-id={issue.id}
      data-focused={props.focused ? "true" : undefined}
      data-checked={props.checked ? "true" : undefined}
      data-dragging={drag.isDragging ? "true" : undefined}
      data-over={drop.isOver && !drag.isDragging ? "true" : undefined}
      onMouseEnter={() => handlers.onHover(issue, true)}
      onMouseLeave={() => handlers.onHover(issue, false)}
      onContextMenu={(event) => {
        if (!props.actions) return;
        event.preventDefault();
        handlers.onMenu(issue, { x: event.clientX, y: event.clientY });
      }}
      className={cn(
        "group relative rounded-lg",
        props.actions && "cursor-grab touch-none",
        "data-dragging:opacity-40 data-over:ring-2 data-over:ring-inset data-over:ring-primary/50",
      )}
    >
      <CardBody
        issue={issue}
        records={props.records}
        focused={props.focused}
        checked={props.checked}
        leading={
          props.actions ? (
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
                  handlers.onCheck(
                    issue,
                    details.event instanceof MouseEvent && details.event.shiftKey,
                  )
                }
              />
            </span>
          ) : null
        }
        trailing={
          props.actions ? (
            <button
              type="button"
              aria-label={gt`Actions for ${{ identifier: issue.identifier }}`}
              onClick={(event) => handlers.onMenu(issue, event.currentTarget)}
              className="relative z-10 -me-1 flex size-5 shrink-0 items-center justify-center rounded-sm text-muted-foreground opacity-0 outline-none hover:bg-accent group-hover:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            >
              <EllipsisIcon aria-hidden className="size-4" />
            </button>
          ) : null
        }
        onTitle={(event) => {
          if (event.shiftKey && props.actions) handlers.onCheck(issue, true);
          else handlers.onOpen(issue);
        }}
        onFocus={() => handlers.onFocus(issue)}
      />
    </div>
  );
}

/** A card's face: key, assignee, title, then priority, labels and project. */
function CardBody(props: {
  readonly issue: LinearIssue;
  readonly records: LinearRecords;
  readonly focused?: boolean;
  readonly checked?: boolean;
  readonly dragging?: boolean;
  readonly leading?: ReactNode;
  readonly trailing?: ReactNode;
  readonly onTitle?: (event: ReactMouseEvent) => void;
  readonly onFocus?: () => void;
}) {
  const names = useYunooIssueLabels();
  const { issue, records } = props;
  const project = issue.projectId === null ? undefined : records.projects.get(issue.projectId);
  const assignee = issue.assigneeId === null ? undefined : records.users.get(issue.assigneeId);
  const labels = issue.labelIds.flatMap((id) => records.labels.get(id) ?? []);
  return (
    <div
      className={cn(
        "flex flex-col gap-2 rounded-lg border bg-card p-3 text-sm shadow-xs/5 hover:border-ring/40 [content-visibility:auto] [contain-intrinsic-block-size:96px]",
        props.focused === true && "border-ring ring-1 ring-ring",
        props.checked === true && "bg-accent/50",
        props.dragging === true && "shadow-lg",
      )}
    >
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        {props.leading}
        <span className="tabular-nums">{issue.identifier}</span>
        <span className="ms-auto flex items-center gap-1">
          {assignee === undefined ? null : (
            <>
              <PullRequestActorAvatar
                className="size-5"
                actor={{
                  login: assignee.displayName || assignee.name,
                  name: assignee.name,
                  avatarUrl: assignee.avatarUrl,
                }}
              />
              <span className="sr-only">{assignee.name}</span>
            </>
          )}
          {props.trailing}
        </span>
      </div>
      <button
        type="button"
        data-card-title
        tabIndex={props.onTitle === undefined ? -1 : undefined}
        onClick={props.onTitle}
        onFocus={props.onFocus}
        className="line-clamp-2 text-start font-medium outline-none after:absolute after:inset-0 after:rounded-lg focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring"
      >
        {issue.title}
      </button>
      <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
        <span className="flex items-center rounded-sm border px-1 py-0.5">
          <LinearPriorityIcon priority={issue.priority} />
          <span className="sr-only">
            {names.priority[LINEAR_PRIORITY_LEVEL[issue.priority] ?? "none"]}
          </span>
        </span>
        {labels.slice(0, 3).map((label) => (
          <PullRequestLabelChip
            key={label.id}
            label={{ name: label.name, color: label.color, description: null }}
          />
        ))}
        {labels.length > 3 ? <span>+{labels.length - 3}</span> : null}
        {project === undefined ? null : (
          <span className="max-w-40 truncate rounded-sm border px-1.5 py-0.5">{project.name}</span>
        )}
      </div>
    </div>
  );
}
