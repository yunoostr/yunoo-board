import { WorkLogBlock } from "./WorkLog";
import { scopeThreadRef } from "@yunoo/client-runtime/environment";
import { useAtomValue } from "@effect/atom-react";
import { environmentThreadDetails } from "../../state/threads";
import type { OrchestrationV2TurnItem } from "@yunoo/contracts";
import { useGT, plural, part } from "gt-react";
import { memo, use, useState } from "react";
import { ChevronRightIcon } from "lucide-react";
import { cn } from "~/lib/utils";
import { V2LifecycleRow } from "./V2LifecycleRow";
import { HandoffRequestCard } from "./HandoffRequestCard";
import { LinkRequestCard } from "./LinkRequestCard";
import { SecretRequestCard } from "./SecretRequestCard";
import { TimelineRowCtx, type TimelineRow } from "./timelineRowContext";

const isActiveSubagentStatus = (status: OrchestrationV2TurnItem["status"]) =>
  status === "pending" || status === "running" || status === "waiting";

export function V2EventTimelineRow({ row }: { row: Extract<TimelineRow, { kind: "event" }> }) {
  const ctx = use(TimelineRowCtx);
  const { item, visibility } = row.projectedItem;
  const retryRunId =
    visibility === "local" &&
    item.type === "run_interrupt_result" &&
    item.runId !== null &&
    ctx.retryableWorkspacePreparationRunIds.has(item.runId)
      ? item.runId
      : null;
  if (item.type === "subagent" && (row.subagents?.length ?? 1) > 1) {
    return <V2SubagentGroup key={row.id} row={row} />;
  }
  if (item.type === "secret_request") {
    return (
      <SecretRequestCard
        environmentId={ctx.activeThreadEnvironmentId}
        item={item}
        visibility={visibility}
      />
    );
  }
  if (item.type === "handoff_request") {
    return (
      <HandoffRequestCard
        environmentId={ctx.activeThreadEnvironmentId}
        item={item}
        visibility={visibility}
      />
    );
  }
  if (item.type === "link_request") {
    return (
      <LinkRequestCard
        environmentId={ctx.activeThreadEnvironmentId}
        item={item}
        visibility={visibility}
      />
    );
  }
  return (
    <V2LifecycleRow
      environmentId={ctx.activeThreadEnvironmentId}
      item={item}
      resourceSummary={row.resourceSummary}
      resourceSummaryPlace={row.resourceSummaryPlace}
      runs={ctx.runs}
      onOpenThread={ctx.onOpenThread}
      onRetryWorkspacePreparation={
        retryRunId === null ? undefined : () => ctx.onRetryWorkspacePreparation?.(retryRunId)
      }
    />
  );
}

const SHOWN_SUBAGENTS = 6;

/** Which lines stay when a list is cut short: what went wrong, then what still runs. */
function subagentRank(status: OrchestrationV2TurnItem["status"]): number {
  if (status === "failed") return 0;
  return isActiveSubagentStatus(status) ? 1 : 2;
}

/** One line per subagent. Once they are all done, the list folds into one line. */
const V2SubagentGroup = memo(function V2SubagentGroup({
  row,
}: {
  row: Extract<TimelineRow, { kind: "event" }>;
}) {
  const ctx = use(TimelineRowCtx);
  const gt = useGT();
  const groupId = `subagent-group:${row.id}`;
  const [expanded, setExpanded] = useState(() =>
    ctx.workGroupViewState.expandedEntries.has(groupId),
  );
  const members = (row.subagents ?? [row.projectedItem]).flatMap(({ item }) =>
    item.type === "subagent" ? [item] : [],
  );
  const liveAgents = useAtomValue(
    environmentThreadDetails.threadAtom(
      scopeThreadRef(ctx.activeThreadEnvironmentId, row.projectedItem.item.threadId),
    ),
    (thread) => thread?.projection.subagents,
  );
  const agents = members.map((item) => ({
    item,
    status: liveAgents?.find((agent) => agent.id === item.subagentId)?.status ?? item.status,
  }));
  // A failed or stopped subagent stays in sight, and so do the ones beside it.
  const allDone = agents.every(({ status }) => status === "completed" || status === "idle");
  const cut = !allDone && !expanded && agents.length > SHOWN_SUBAGENTS;
  const kept = cut
    ? new Set(
        agents
          .toSorted((left, right) => subagentRank(left.status) - subagentRank(right.status))
          .slice(0, SHOWN_SUBAGENTS)
          .map(({ item }) => item.id),
      )
    : null;
  const toggleExpanded = () => {
    ctx.onToggleWorkEntry(row.id);
    if (expanded) ctx.workGroupViewState.expandedEntries.delete(groupId);
    else ctx.workGroupViewState.expandedEntries.add(groupId);
    setExpanded(!expanded);
  };
  const toggleClassName =
    "flex min-h-7 max-w-full cursor-pointer items-center gap-2 rounded-md px-1 text-start text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70";
  const list = (
    <div className="flex flex-col">
      {members
        .filter((item) => kept === null || kept.has(item.id))
        .map((item) => (
          <V2LifecycleRow
            environmentId={ctx.activeThreadEnvironmentId}
            key={item.id}
            item={item}
            runs={ctx.runs}
            onOpenThread={ctx.onOpenThread}
          />
        ))}
    </div>
  );
  return (
    <WorkLogBlock continues={row.continuesWorkLog}>
      <div data-subagent-group>
        {allDone ? (
          <button
            type="button"
            aria-expanded={expanded}
            onClick={toggleExpanded}
            className={toggleClassName}
          >
            <span className="min-w-0 truncate">
              {gt`${plural(
                { count: members.length },
                {
                  one: part`${{ count: members.length }} check done`,
                  other: part`${{ count: members.length }} checks done`,
                },
              )}`}
            </span>
            <ChevronRightIcon
              aria-hidden
              className={cn("size-3.5 shrink-0", expanded && "rotate-90")}
            />
          </button>
        ) : null}
        {allDone && !expanded ? null : list}
        {cut ? (
          <button
            type="button"
            aria-expanded={false}
            onClick={toggleExpanded}
            className={toggleClassName}
          >
            {gt`Show ${{ count: agents.length - SHOWN_SUBAGENTS }} more`}
          </button>
        ) : null}
      </div>
    </WorkLogBlock>
  );
});
