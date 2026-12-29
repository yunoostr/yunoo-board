import { T, Var, msg, useGT, useMessages, type Msg } from "gt-react";
import { runStopReasonLabel } from "@yunoo/client-runtime/contract-labels";
import { ThreadHoverCardPopup } from "../ThreadHoverCard";
import { AgentElapsed } from "./AgentElapsed";
import { projectedSubagentsToRuntime } from "@yunoo/client-runtime/state/subagentRuntime";
import { use, type ReactNode } from "react";
import { useThreadShell, useProject } from "../../state/entities";
import type { SideThreadOpenIntent } from "@yunoo/client-runtime/side-thread";
import { SideThreadsOpenContext, useSideThreadTrigger } from "../../hooks/useSideThreadTrigger";
import { useLinkedThreadOpener } from "../../state/linkedThreadView";
import { SubagentTooltipContent } from "./SubagentTooltipContent";
import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef, scopeProjectRef } from "@yunoo/client-runtime/environment";
import { environmentThreadDetails } from "../../state/threads";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../../state/server";
import { useBotsOf } from "../../state/bots";
import { liveThoughtLine } from "@yunoo/client-runtime/work-log/presentation";
import type { ThreadDotState } from "@yunoo/client-runtime/state/thread-dot";
import { ThreadDot } from "../ThreadDot";
import { MiddleTruncate } from "../ui/middle-truncate";
import * as DateTime from "effect/DateTime";
import { WorkLogRow } from "./WorkLog";
import {
  resolveHandoffEndpoints,
  type HandoffEndpoints,
  type HandoffTimelineRun,
  resolveModelSwitchChange,
} from "@yunoo/client-runtime/handoff";
import {
  formatSubagentDisplayTitle,
  subagentCardDetail,
} from "@yunoo/client-runtime/state/subagent-display";
import {
  ProviderDriverKind,
  type BotId,
  type ModelSelection,
  type OrchestrationV2BotSwitch,
  type OrchestrationV2ModelSwitch,
  type OrchestrationV2Notification,
  type OrchestrationV2TurnItem,
  type OrchestrationV2RemoteTaskChild,
  type OrchestrationV2Subagent,
  type ProviderInstanceId,
  type ServerProvider,
  type ThreadId,
  type EnvironmentId,
  type NodeId,
  type ScopedThreadRef,
} from "@yunoo/contracts";
import type { TimestampFormat } from "@yunoo/contracts/settings";
import {
  BotIcon,
  CircleStopIcon,
  ArrowRightLeftIcon,
  ArrowRightIcon,
  EraserIcon,
  GitForkIcon,
  MessageSquareIcon,
} from "lucide-react";

import { Tooltip, TooltipTrigger } from "../ui/tooltip";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import {
  applyProviderInstanceSettings,
  brandProviderInstanceEntries,
  deriveProviderInstanceEntries,
  hasInstanceBadge,
  shouldShowInstanceBadge,
  type ProviderInstanceEntry,
} from "../../providerInstances";
import { formatShortTimestamp } from "../../timestampFormat";
import { getTriggerDisplayModelName } from "./providerIconUtils";
import { ProviderInstanceIcon, providerTextColor } from "./ProviderInstanceIcon";
import { cn } from "~/lib/utils";
import { TimelineSystemDivider } from "./TimelineSystemDivider";
import { subagentResumedSince } from "./V2LifecycleRow.logic";
import { Button, InlineButton } from "../ui/button";
import { YunooMark } from "../YunooMark";
import { ChildThreadControls } from "./ChildThreadReport";
import type { ResourceSummaryPlace } from "./MessagesTimeline.logic";

export type { HandoffTimelineRun } from "@yunoo/client-runtime/handoff";

export function V2LifecycleRow(props: {
  readonly item: OrchestrationV2TurnItem;
  readonly environmentId: EnvironmentId;
  readonly resourceSummary?: boolean | undefined;
  readonly resourceSummaryPlace?: ResourceSummaryPlace | undefined;
  readonly runs: ReadonlyArray<HandoffTimelineRun>;
  readonly onRetryWorkspacePreparation?: (() => void) | undefined;
  readonly onOpenThread: (
    threadId: ThreadId,
    environmentId?: EnvironmentId,
    intent?: SideThreadOpenIntent,
  ) => void;
}) {
  const { item } = props;
  const gt = useGT();
  const m = useMessages();
  if (item.type === "run_interrupt_result") {
    return (
      <>
        <TimelineSystemDivider
          label={gt`Run interrupted`}
          detail={runStopReasonLabel(item.message, m)}
          icon={CircleStopIcon}
          wrapDetail
        />
        {props.onRetryWorkspacePreparation ? (
          <div className="flex justify-center pb-2">
            <Button size="xs" variant="outline" onClick={props.onRetryWorkspacePreparation}>
              <T>Retry</T>
            </Button>
          </div>
        ) : null}
      </>
    );
  }
  if (item.type === "handoff") {
    return (
      <EnvironmentHandoffRow
        environmentId={props.environmentId}
        endpoints={resolveHandoffEndpoints(item, props.runs)}
        failed={item.status === "failed"}
      />
    );
  }
  if (item.type === "fork") {
    const relatedThreadId = item.source.type === "run" ? item.source.threadId : item.targetThreadId;
    return (
      <TimelineSystemDivider
        label={item.source.type === "run" ? gt`Forked from conversation` : gt`Conversation fork`}
        icon={GitForkIcon}
        actionLabel={item.source.type === "run" ? gt`Open source conversation` : gt`Open fork`}
        onAction={() => props.onOpenThread(relatedThreadId)}
      />
    );
  }
  if (item.type === "thread_created") {
    if (props.resourceSummary) {
      const place = props.resourceSummaryPlace ?? "only";
      // Threads one run launched read as one list; the timeline drops the gap between its rows.
      const joinsPrevious = place === "middle" || place === "last";
      const joinsNext = place === "first" || place === "middle";
      return (
        <div
          data-v2-item-type={item.type}
          data-resource-summary-place={place}
          className={cn(
            "relative flex min-w-0 items-center gap-3 border border-border/60 bg-card p-3",
            joinsPrevious
              ? "rounded-t-none border-t-transparent before:absolute before:-top-px before:start-15 before:end-3 before:h-px before:bg-border/60"
              : "rounded-t-xl",
            joinsNext ? "rounded-b-none border-b-transparent" : "rounded-b-xl",
          )}
        >
          <span className="flex size-9 shrink-0 items-center justify-center rounded-lg">
            <MessageSquareIcon className="size-4 text-secondary-label" aria-hidden />
          </span>
          <span className="min-w-0 flex-1 truncate text-sm font-medium">
            {item.title ?? gt`Created thread`}
          </span>
          <ChildThreadControls environmentId={props.environmentId} threadId={item.targetThreadId} />
          <Button
            size="xs"
            variant="outline"
            aria-label={
              item.title != null ? gt`Open ${{ title: item.title }}` : gt`Open created thread`
            }
            onClick={() => props.onOpenThread(item.targetThreadId)}
          >
            <T>Open chat</T>
          </Button>
        </div>
      );
    }
    return (
      <WorkLogRow
        data-v2-item-type={item.type}
        icon={<YunooMark className="size-4" aria-hidden />}
        label={
          item.title ? (
            <T>
              Created thread · <Var>{item.title}</Var>
            </T>
          ) : (
            <T>Created thread</T>
          )
        }
        trailing={
          <span className="flex items-center gap-2">
            <ChildThreadControls
              environmentId={props.environmentId}
              threadId={item.targetThreadId}
            />
            <InlineButton
              aria-label={
                item.title != null ? gt`Open ${{ title: item.title }}` : gt`Open created thread`
              }
              onClick={() => props.onOpenThread(item.targetThreadId)}
            >
              <T>Open chat</T>
            </InlineButton>
          </span>
        }
      />
    );
  }
  if (item.type === "subagent") {
    return (
      <SubagentTimelineLink
        parentRef={scopeThreadRef(props.environmentId, item.threadId)}
        subagentId={item.subagentId}
        providerInstanceId={item.providerInstanceId}
        origin={item.origin}
        status={item.status}
        driver={item.driver}
        title={formatSubagentDisplayTitle(item.title ?? gt`Subagent`)}
        result={item.result}
        progress={item.progress}
        startedAt={item.startedAt}
        completedAt={item.completedAt}
        threadId={item.childThreadId}
        remote={item.remoteChild}
        onOpenThread={props.onOpenThread}
      />
    );
  }
  return null;
}

const STATUS_VISUALS: Record<
  OrchestrationV2TurnItem["status"],
  { dotClass: string; label: string | Msg }
> = {
  pending: { dotClass: "bg-info", label: msg({ context: "subagent status" })`Queued` },
  running: { dotClass: "bg-info", label: msg({ context: "subagent status" })`Running` },
  waiting: { dotClass: "bg-info", label: msg({ context: "subagent status" })`Waiting` },
  idle: {
    dotClass: "bg-muted-foreground/50",
    label: msg({ context: "subagent status" })`Idle · resumable`,
  },
  completed: { dotClass: "bg-success", label: msg({ context: "subagent status" })`Completed` },
  failed: { dotClass: "bg-destructive", label: msg({ context: "subagent status" })`Failed` },
  cancelled: {
    dotClass: "bg-muted-foreground/60",
    label: msg({ context: "subagent status" })`Stopped`,
  },
  interrupted: {
    dotClass: "bg-muted-foreground/60",
    label: msg({ context: "subagent status" })`Stopped`,
  },
};

function subagentStatusVisual(status: OrchestrationV2TurnItem["status"]) {
  return STATUS_VISUALS[status];
}

function subagentDot(status: OrchestrationV2TurnItem["status"] | null): ThreadDotState["dot"] {
  switch (status) {
    case "pending":
    case "running":
    case "waiting":
      return "working";
    case "completed":
      return "done";
    case "failed":
      return "failed";
    case "cancelled":
    case "interrupted":
      return "stopped";
    // Idle, or an outcome that says neither success nor failure.
    case "idle":
    case null:
      return "replied";
  }
}

const MAX_FOUND_SOURCE = 2_000;

/** What a subagent found, or does now, as its first sentence. */
function subagentLineDetail(detail: string | undefined): string | null {
  const source = subagentCardDetail(detail?.slice(0, MAX_FOUND_SOURCE));
  if (source === null) return null;
  return liveThoughtLine(detail!.slice(0, MAX_FOUND_SOURCE)) || source;
}

const SETTLED_SUBAGENT_STATUSES = new Set<OrchestrationV2TurnItem["status"]>([
  "completed",
  "failed",
  "cancelled",
  "interrupted",
]);

function SubagentAvatar({
  driver,
  displayName,
  iconUrl,
  accentColor,
  showBadge,
  anyInstanceBadge,
  status,
  className,
}: {
  driver?: ProviderDriverKind | undefined;
  displayName?: string | undefined;
  iconUrl?: string | undefined;
  accentColor?: string | undefined;
  showBadge: boolean;
  anyInstanceBadge: boolean;
  status?: OrchestrationV2TurnItem["status"] | undefined;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "relative inline-flex size-6 shrink-0 items-center justify-center rounded-full border border-border/70 bg-muted ring-2 ring-background",
        className,
      )}
    >
      {driver ? (
        <ProviderInstanceIcon
          driverKind={driver}
          displayName={displayName ?? driver}
          accentColor={accentColor}
          acpRegistryIconUrl={iconUrl}
          showBadge={showBadge}
          size="compact"
          className="z-auto"
          iconClassName="size-3.5"
        />
      ) : (
        <BotIcon className="size-3.5 text-muted-foreground" />
      )}
      {status ? (
        <span
          className={cn(
            "absolute -right-px size-2 rounded-full ring-2 ring-background",
            anyInstanceBadge ? "-top-px" : "-bottom-px",
            subagentStatusVisual(status).dotClass,
          )}
        />
      ) : null}
    </span>
  );
}

// Select strings; status pushes replace providers even when avatar fields are unchanged.
export function EnvironmentSubagentAvatar({
  environmentId,
  providerInstanceId,
  driver,
  remote,
  ...props
}: {
  environmentId: EnvironmentId;
  providerInstanceId: ProviderInstanceId;
  driver?: ProviderDriverKind | undefined;
  /** A task in a linked environment runs a provider instance there; its driver here is only a label. */
  remote?: OrchestrationV2RemoteTaskChild | undefined;
  status?: OrchestrationV2TurnItem["status"] | undefined;
}) {
  const providerEnvironmentId = remote?.environmentId ?? environmentId;
  const providersAtom = serverEnvironment.providersValueAtom(providerEnvironmentId);
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(providerEnvironmentId));
  const entries = (providers: ReadonlyArray<ServerProvider> | null | undefined) => {
    const derived = deriveProviderInstanceEntries(providers ?? []);
    return settings ? brandProviderInstanceEntries(derived, settings) : derived;
  };
  const providerDriver = useAtomValue(
    providersAtom,
    (providers) =>
      providers?.find((provider) => provider.instanceId === providerInstanceId)?.driver,
  );
  const displayName = useAtomValue(
    providersAtom,
    (providers) =>
      entries(providers).find((entry) => entry.instanceId === providerInstanceId)?.displayName,
  );
  const accentColor = useAtomValue(
    providersAtom,
    (providers) =>
      entries(providers).find((entry) => entry.instanceId === providerInstanceId)?.accentColor,
  );
  const showBadge = useAtomValue(providersAtom, (providers) => {
    const all = entries(providers);
    const entry = all.find((candidate) => candidate.instanceId === providerInstanceId);
    return entry !== undefined && shouldShowInstanceBadge(entry, all);
  });
  const anyInstanceBadge = useAtomValue(providersAtom, (providers) =>
    hasInstanceBadge(entries(providers)),
  );
  const iconUrl = useAtomValue(
    providersAtom,
    (providers) =>
      providers?.find((provider) => provider.instanceId === providerInstanceId)?.iconUrl,
  );
  return (
    <SubagentAvatar
      {...props}
      driver={providerDriver ?? (remote === undefined ? driver : undefined)}
      displayName={displayName}
      iconUrl={iconUrl}
      accentColor={accentColor}
      showBadge={showBadge}
      anyInstanceBadge={anyInstanceBadge}
    />
  );
}

const NOTIFICATION_OUTCOME_STATUS: Record<
  OrchestrationV2Notification["outcome"],
  OrchestrationV2TurnItem["status"] | null
> = {
  completed: "completed",
  failed: "failed",
  cancelled: "cancelled",
  updated: null,
  unknown: null,
};

const NOTIFICATION_OUTCOME_LABEL: Record<OrchestrationV2Notification["outcome"], string | Msg> = {
  completed: msg({ context: "subagent task outcome" })`Finished`,
  failed: msg({ context: "subagent task outcome" })`Failed`,
  cancelled: msg({ context: "subagent task outcome" })`Stopped`,
  updated: msg({ context: "subagent task outcome" })`Updated`,
  unknown: msg({ context: "subagent task outcome" })`Finished`,
};

export function SubagentNotificationLink(props: {
  readonly parentRef: ScopedThreadRef;
  readonly childThreadId: ThreadId;
  readonly taskIds?: ReadonlyArray<NodeId> | undefined;
  readonly outcome: OrchestrationV2Notification["outcome"];
  readonly createdAt: string;
  readonly timestampFormat: TimestampFormat;
  readonly onOpenThread: (
    threadId: ThreadId,
    environmentId?: EnvironmentId,
    intent?: SideThreadOpenIntent,
  ) => void;
  readonly fallback: ReactNode;
}) {
  const gt = useGT();
  const m = useMessages();
  // Follow-up tasks share a child conversation; this notice reports a particular task result.
  const agent = useAtomValue(
    environmentThreadDetails.threadAtom(props.parentRef),
    (thread) =>
      thread?.projection.subagents.find((agent) =>
        props.taskIds === undefined
          ? agent.childThreadId === props.childThreadId
          : props.taskIds.includes(agent.id),
      ) ?? null,
  );
  if (agent === null) return props.fallback;
  const resumed =
    NOTIFICATION_OUTCOME_STATUS[props.outcome] !== null &&
    subagentResumedSince(agent, props.createdAt);
  return (
    <SubagentTimelineLink
      parentRef={props.parentRef}
      subagentId={agent.id}
      providerInstanceId={agent.providerInstanceId}
      origin={agent.origin}
      status={agent.status}
      driver={agent.driver}
      title={formatSubagentDisplayTitle(agent.title ?? gt`Subagent`)}
      result={agent.result}
      progress={agent.progress}
      startedAt={agent.startedAt}
      completedAt={agent.completedAt}
      threadId={props.childThreadId}
      onOpenThread={props.onOpenThread}
      {...(resumed
        ? {}
        : {
            event: {
              status: NOTIFICATION_OUTCOME_STATUS[props.outcome],
              label: m(NOTIFICATION_OUTCOME_LABEL[props.outcome]),
              timestamp: formatShortTimestamp(props.createdAt, props.timestampFormat),
            },
          })}
    />
  );
}

function SubagentTimelineLink(props: {
  readonly parentRef: ScopedThreadRef;
  readonly subagentId: NodeId;
  readonly providerInstanceId: ProviderInstanceId;
  readonly origin: OrchestrationV2Subagent["origin"];
  readonly driver: ProviderDriverKind;
  readonly title: string;
  readonly result: string | null;
  readonly progress: string | undefined;
  readonly status: OrchestrationV2TurnItem["status"];
  readonly startedAt: DateTime.Utc | null;
  readonly completedAt: DateTime.Utc | null;
  readonly threadId: ThreadId | null;
  /** The thread in a linked environment that runs this task, when it runs there. */
  readonly remote?: OrchestrationV2RemoteTaskChild | undefined;
  readonly onOpenThread: (
    threadId: ThreadId,
    environmentId?: EnvironmentId,
    intent?: SideThreadOpenIntent,
  ) => void;
  readonly event?: {
    readonly status: OrchestrationV2TurnItem["status"] | null;
    readonly label: string;
    readonly timestamp: string;
  };
}) {
  const agent = useAtomValue(
    environmentThreadDetails.threadAtom(props.parentRef),
    (thread) => thread?.projection.subagents.find((agent) => agent.id === props.subagentId) ?? null,
  );
  const remote = props.remote ?? agent?.remoteChild;
  const gt = useGT();
  const m = useMessages();
  const threadId = props.threadId;
  // A task in a linked environment opens there, or read-only through this one.
  const remoteOpener = useLinkedThreadOpener(props.parentRef, remote, props.title);
  const trigger = useSideThreadTrigger();
  const canOpen = use(SideThreadsOpenContext);
  const open = !canOpen
    ? null
    : threadId !== null
      ? (intent: SideThreadOpenIntent) => props.onOpenThread(threadId, undefined, intent)
      : (remoteOpener?.open ?? null);
  // A task on a connected linked environment opens there, on the main screen only.
  const panel = threadId !== null || remoteOpener?.mode === "linked";
  const liveStatus = agent?.status ?? props.status;
  const status = props.event ? props.event.status : liveStatus;
  const statusLabel = props.event?.label ?? m(subagentStatusVisual(liveStatus).label);
  const result = (agent?.result ?? props.result)?.trim();
  const progress = (agent?.progress ?? props.progress)?.trim();
  const settled = SETTLED_SUBAGENT_STATUSES.has(status ?? liveStatus);
  const rawDetail = settled ? result || progress : progress || result;
  const detail = subagentLineDetail(rawDetail);
  const failed = status === "failed";
  // The dot already says that it runs or that it is done.
  const showsStatus =
    detail === null ||
    props.event !== undefined ||
    (status !== "completed" && status !== "running");
  const content = (
    <>
      <span className="flex h-[1lh] shrink-0 items-center">
        <ThreadDot
          state={{ dot: subagentDot(status), detail: null, connection: null }}
          label={statusLabel}
        />
      </span>
      <span className="max-w-[60%] shrink-0 truncate text-muted-foreground">{props.title}</span>
      {remote !== undefined ? (
        <span className="shrink-0 text-xs text-muted-foreground">
          {gt`on ${{ environment: remote.label }}`}
        </span>
      ) : null}
      <span
        className={cn(
          "min-w-0 flex-1",
          failed
            ? "text-destructive"
            : settled
              ? "text-foreground"
              : "text-muted-foreground opacity-80",
        )}
      >
        {detail === null ? null : detail.includes("/") && !detail.includes(" ") ? (
          <MiddleTruncate value={detail} showTitle={false} className="flex" />
        ) : (
          <span className="block truncate">{detail}</span>
        )}
      </span>
      {showsStatus ? (
        <span
          className={cn("shrink-0 text-xs", failed ? "text-destructive" : "text-muted-foreground")}
        >
          {statusLabel}
        </span>
      ) : null}
      {props.event ? (
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
          {props.event.timestamp}
        </span>
      ) : null}
    </>
  );
  const className =
    "group/subagent flex min-h-7 w-full min-w-0 items-center gap-2.5 rounded-md px-1 text-left text-sm leading-relaxed";
  return (
    <Tooltip>
      <TooltipTrigger
        delay={200}
        render={
          open === null ? (
            <div data-v2-item-type="subagent" aria-description={statusLabel} className={className}>
              {content}
            </div>
          ) : (
            <button
              type="button"
              data-v2-item-type="subagent"
              aria-label={gt`Open ${{ title: props.title }}`}
              aria-description={statusLabel}
              {...trigger(open, { panel })}
              className={cn(
                className,
                "cursor-pointer transition-colors hover:bg-accent/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70",
              )}
            >
              {content}
            </button>
          )
        }
      />
      <ThreadHoverCardPopup>
        <SubagentTimelineTooltip
          {...props}
          remote={remote}
          elapsed={agent ? <AgentElapsed agent={projectedSubagentsToRuntime([agent])[0]!} /> : null}
          model={agent?.model ?? null}
          modelSelection={agent?.modelSelection}
          status={liveStatus}
          result={agent?.result ?? props.result}
          progress={agent?.progress ?? props.progress}
        />
      </ThreadHoverCardPopup>
    </Tooltip>
  );
}

function SubagentTimelineTooltip(
  props: Parameters<typeof SubagentTimelineLink>[0] & {
    model: string | null;
    modelSelection: OrchestrationV2Subagent["modelSelection"];
    elapsed: ReactNode;
  },
) {
  const environmentId = props.parentRef.environmentId;
  // Read providers only in the open popup to avoid per-row subscriptions.
  const providers =
    useAtomValue(
      serverEnvironment.providersValueAtom(props.remote?.environmentId ?? environmentId),
    ) ?? EMPTY_SERVER_PROVIDERS;
  const parent = useThreadShell(props.parentRef)?.source;
  const childRef = props.threadId
    ? scopeThreadRef(environmentId, props.threadId)
    : props.remote
      ? scopeThreadRef(props.remote.environmentId, props.remote.threadId)
      : null;
  const child = useThreadShell(childRef)?.source;
  const parentProject = useProject(
    parent ? scopeProjectRef(environmentId, parent.projectId) : null,
  );
  const childProject = useProject(
    child && childRef ? scopeProjectRef(childRef.environmentId, child.projectId) : null,
  );
  return (
    <SubagentTooltipContent
      title={formatSubagentDisplayTitle(child?.title ?? props.title)}
      model={props.model}
      providerInstanceId={props.providerInstanceId}
      origin={props.origin}
      modelSelection={props.modelSelection}
      provider={providers.find((provider) => provider.instanceId === props.providerInstanceId)}
      providers={providers}
      driver={props.remote === undefined ? props.driver : undefined}
      elapsed={props.elapsed}
      status={props.status}
      result={props.result}
      progress={props.progress}
      parentThread={parent}
      childThread={child}
      parentProject={parentProject ?? undefined}
      childProject={childProject ?? undefined}
    />
  );
}

function EnvironmentHandoffRow({
  environmentId,
  ...props
}: {
  readonly environmentId: EnvironmentId;
  readonly endpoints: HandoffEndpoints;
  readonly failed: boolean;
}) {
  const providers =
    useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? EMPTY_SERVER_PROVIDERS;
  return <HandoffRow {...props} environmentId={environmentId} providers={providers} />;
}

/** Marks where `/clear` or an automation started a new provider session in this thread. */
export function FreshSessionRow() {
  const gt = useGT();
  return <TimelineSystemDivider label={gt`New session`} icon={EraserIcon} />;
}

/** Where the thread went from one bot to another. A deleted bot shows by its id. */
export function BotSwitchRow(props: {
  readonly environmentId: EnvironmentId;
  readonly botSwitch: OrchestrationV2BotSwitch;
}) {
  const gt = useGT();
  const { bots } = useBotsOf(props.environmentId);
  const name = (id: BotId) => bots.find((bot) => bot.id === id)?.name ?? id;
  const { from, to } = props.botSwitch;
  // The server records only a change, so at least one side is a bot.
  const label =
    from !== null && to !== null
      ? gt`Thread moved from ${{ from: name(from) }} to ${{ to: name(to) }}`
      : to !== null
        ? gt`Thread moved to ${{ to: name(to) }}`
        : from !== null
          ? gt`Thread moved from ${{ from: name(from) }} to no bot`
          : null;
  return label === null ? null : <TimelineSystemDivider label={label} icon={BotIcon} />;
}

/** A same-harness model or effort change. Shows only what changed. */
export function ModelSwitchRow(props: {
  readonly environmentId: EnvironmentId;
  readonly modelSwitch: OrchestrationV2ModelSwitch;
}) {
  const providers =
    useAtomValue(serverEnvironment.providersValueAtom(props.environmentId)) ??
    EMPTY_SERVER_PROVIDERS;
  const change = resolveModelSwitchChange(props.modelSwitch, providers);
  if (change === null) return null;
  const describe = (selection: ModelSelection, effort: string | undefined) => {
    const provider = providers.find((candidate) => candidate.instanceId === selection.instanceId);
    const model = provider?.models.find((candidate) => candidate.slug === selection.model);
    const modelName = model ? getTriggerDisplayModelName(model, provider?.driver) : selection.model;
    return [change.modelChanged ? modelName : null, effort].filter(Boolean).join(" ");
  };
  const { from, to } = props.modelSwitch;
  return (
    <TimelineSystemDivider
      label={`${describe(from, change.effort?.from)} → ${describe(to, change.effort?.to)}`}
    />
  );
}

export function HandoffRow(props: {
  readonly environmentId: EnvironmentId;
  readonly endpoints: HandoffEndpoints;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly pending?: boolean;
  readonly failed?: boolean;
}) {
  const gt = useGT();
  const { from: fromEndpoints, to } = props.endpoints;
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(props.environmentId));
  const derived = deriveProviderInstanceEntries(props.providers);
  const entries = settings ? applyProviderInstanceSettings(derived, settings, null) : derived;
  return (
    <TimelineSystemDivider
      label={props.pending ? gt`Context handoff pending` : gt`Context handoff`}
      icon={ArrowRightLeftIcon}
      showDetailSeparator={false}
      tone={props.failed ? "danger" : "neutral"}
      detail={
        <span className="inline-flex min-w-0 flex-wrap items-center justify-center gap-1.5">
          {fromEndpoints.map((endpoint, index) => (
            <span
              key={`${endpoint.instanceId}:${endpoint.model ?? ""}`}
              className="inline-flex min-w-0 items-center"
            >
              <HandoffEndpoint
                entries={entries}
                instanceId={endpoint.instanceId}
                model={endpoint.model}
              />
              {index < fromEndpoints.length - 1 ? (
                <span aria-hidden="true" className="ml-0.5">
                  ,
                </span>
              ) : null}
            </span>
          ))}
          {fromEndpoints.length > 0 ? (
            <ArrowRightIcon aria-hidden="true" className="size-3 shrink-0" />
          ) : null}
          <HandoffEndpoint entries={entries} instanceId={to.instanceId} model={to.model} />
        </span>
      }
    />
  );
}

function HandoffEndpoint(props: {
  readonly entries: ReadonlyArray<ProviderInstanceEntry>;
  readonly instanceId: ProviderInstanceId;
  readonly model?: string | undefined;
}) {
  const entry = props.entries.find((candidate) => candidate.instanceId === props.instanceId);
  const showBadge = entry !== undefined && shouldShowInstanceBadge(entry, props.entries);
  const model = props.model?.trim();
  const providerModel =
    model === undefined || model.length === 0
      ? undefined
      : entry?.models.find((candidate) => candidate.slug === model);
  const label =
    providerModel !== undefined
      ? getTriggerDisplayModelName(providerModel, entry?.driverKind)
      : model !== undefined && model.length > 0
        ? model
        : (entry?.displayName ?? props.instanceId);
  const labelColor = providerTextColor(
    entry?.driverKind ?? ProviderDriverKind.make(props.instanceId),
  );
  return (
    <SharedTooltipTrigger
      render={
        <span
          tabIndex={0}
          className="inline-flex min-w-0 items-center gap-1.5 rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <ProviderInstanceIcon
            driverKind={entry?.driverKind ?? ProviderDriverKind.make(props.instanceId)}
            displayName={entry?.displayName ?? props.instanceId}
            accentColor={entry?.accentColor}
            acpRegistryAgentId={entry?.acpRegistryAgentId}
            acpRegistryIconUrl={entry?.acpRegistryIconUrl}
            showBadge={showBadge}
            size="compact"
            iconClassName={cn(showBadge && "opacity-60")}
            indicatorBackground="var(--background)"
          />
          <span
            className={cn("truncate font-medium", labelColor.className)}
            style={labelColor.style}
          >
            {label}
          </span>
        </span>
      }
      label={
        <>
          {entry?.displayName ?? props.instanceId} · {label}
        </>
      }
    />
  );
}
