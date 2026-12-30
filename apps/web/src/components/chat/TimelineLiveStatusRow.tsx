import type { Bot, WorktreeSetupSnapshot } from "@yunoo/contracts";
import { waitingOnSubagentsLabel } from "@yunoo/client-runtime/state/subagentRuntime";
import { liveStepLabel } from "@yunoo/client-runtime/work-log/live-status";
import { ChevronRightIcon, Minimize2Icon } from "lucide-react";
import { T, useGT, useMessages } from "gt-react";
import { use, useEffect, useRef, useState } from "react";
import { useNewDesign } from "~/hooks/useNewDesign";
import { cn } from "~/lib/utils";
import { tickTextContent } from "~/lib/tickTextContent";
import { observeVisibleAnimation } from "../../lib/visibleAnimation";
import { useBotsOf } from "../../state/bots";
import { BotFace } from "../bots/BotFace";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { Spinner } from "../ui/spinner";
import { LIVE_WORK_KEY } from "./arrangeTimelineRows";
import { useThreadWaitsOnBots } from "./BotMailWaiting";
import { ProviderStartingIcon } from "./ProviderStartingIcon";
import { ActivityShimmerOverlay } from "./TimelineRowParts";
import { TimelineRowActivityCtx, TimelineRowCtx, type TimelineRow } from "./timelineRowContext";
import { ToolActivityIconView } from "./TimelineToolActivityIcon";
import { workEntryIconName } from "./TimelineWorkEntryRow.logic";
import { formatWorkingTimerNow } from "./TimelineWorkGroupRows.logic";
import { WorktreeSetupCard } from "./WorktreeSetupCard";

type LiveStatusRow = Extract<TimelineRow, { kind: "live-status" }>;

const FACE_SIZE = 30;
/** Long enough to read a phrase before the next one takes its place. */
const PHRASE_HOLD_MS = 1_500;

/**
 * The conversation's last line. While the agent works it says what happens now, and opens the work
 * behind it; between turns only the bot's face stays. A thread without a bot gets no face, and the
 * new design keeps nothing between turns.
 */
export function LiveStatusTimelineRow({ row }: { row: LiveStatusRow }) {
  const ctx = use(TimelineRowCtx);
  const { bots, loaded } = useBotsOf(ctx.botId === null ? null : ctx.activeThreadEnvironmentId);
  const bot = bots.find((candidate) => candidate.id === ctx.botId);
  const newDesign = useNewDesign();
  if (row.activity === null) {
    return newDesign ? null : <RestingFace bot={bot} loaded={loaded} />;
  }
  // Keyed so one thread's phrase is not held over the next thread's.
  return <LiveLine key={ctx.routeThreadKey} row={row} activity={row.activity} bot={bot} />;
}

function RestingFace({ bot, loaded }: { bot: Bot | undefined; loaded: boolean }) {
  const ctx = use(TimelineRowCtx);
  const { awaitingUser, latestRunFailed } = use(TimelineRowActivityCtx);
  // The bots it waits for have their own lines above the composer.
  const waitsOnBots = useThreadWaitsOnBots(ctx.threadRef);
  if (waitsOnBots || (bot === undefined && loaded)) return null;
  return (
    <div className="flex min-h-9 items-center px-1 pt-2">
      {bot === undefined ? null : (
        <BotFace
          environmentId={ctx.activeThreadEnvironmentId}
          bot={bot}
          size={FACE_SIZE}
          state={awaitingUser !== null ? "waiting" : latestRunFailed ? "error" : "idle"}
        />
      )}
    </div>
  );
}

function LiveLine({
  row,
  activity,
  bot,
}: {
  row: LiveStatusRow;
  activity: NonNullable<LiveStatusRow["activity"]>;
  bot: Bot | undefined;
}) {
  const ctx = use(TimelineRowCtx);
  const gt = useGT();
  const m = useMessages();
  const {
    awaitingUser,
    backgroundWorktreeSetup,
    isCompacting,
    isPreparingWorktree,
    providerStarting,
    providerStartingLabel,
  } = use(TimelineRowActivityCtx);
  const compacting = row.compacting || isCompacting;
  // Said at once: these are states, where a thought or a step is only the latest news.
  const stateLabel = isPreparingWorktree
    ? gt`Setting up worktree…`
    : compacting
      ? gt`Compacting…`
      : awaitingUser === "approval"
        ? gt`Waiting for your approval`
        : awaitingUser === "input"
          ? gt`Waiting for your answer`
          : providerStartingLabel !== null
            ? m(providerStartingLabel)
            : activity.label !== undefined
              ? activity.label
              : null;
  const news =
    activity.thought ??
    (activity.step
      ? liveStepLabel(activity.step, m)
      : activity.replying
        ? bot
          ? null
          : gt({ context: "the agent is writing its reply" })`Writing`
        : activity.ended
          ? activity.waitingOn
            ? waitingOnSubagentsLabel(activity.waitingOn, m)
            : gt`Working...`
          : gt`Thinking`);
  const steadyNews = useSteadyPhrase(news);
  const phrase = stateLabel ?? steadyNews;
  const moving = awaitingUser === null;
  const icon = compacting ? (
    <Minimize2Icon className="size-3.5" />
  ) : providerStarting !== null ? (
    <ProviderStartingIcon
      environmentId={ctx.activeThreadEnvironmentId}
      instanceId={providerStarting.instanceId}
      driver={providerStarting.driver}
    />
  ) : (
    <ToolActivityIconView
      icon={activity.step?.toolIcon ?? activity.step?.toolSource?.icon}
      fallbackName={activity.step ? workEntryIconName(activity.step) : "brain"}
      className="block size-4 shrink-0 stroke-2"
      muted
    />
  );
  const content = (
    <>
      {bot ? (
        <BotFace
          environmentId={ctx.activeThreadEnvironmentId}
          bot={bot}
          size={FACE_SIZE}
          state={awaitingUser === null ? "working" : "waiting"}
        />
      ) : (
        <span aria-hidden className="flex size-6 shrink-0 items-center justify-center">
          {icon}
        </span>
      )}
      <span className="flex min-w-0 flex-1 items-center">
        {phrase === null ? (
          <span className="sr-only">
            <T>Writing the reply</T>
          </span>
        ) : (
          <LivePhrase moving={moving}>{phrase}</LivePhrase>
        )}
      </span>
      {row.createdAt === null || isPreparingWorktree ? null : (
        <span className="shrink-0 text-xs">
          <WorkingTimer createdAt={row.createdAt} />
        </span>
      )}
    </>
  );
  const lineClassName = "flex min-h-9 min-w-0 flex-1 items-center gap-2.5 px-1 text-start text-sm";
  return (
    <div className="flex min-w-0 items-center gap-2 text-muted-foreground" data-live-status>
      {row.workExpanded === null ? (
        <div className={lineClassName}>{content}</div>
      ) : (
        <button
          type="button"
          aria-expanded={row.workExpanded}
          aria-description={row.workExpanded ? gt`Hide the work` : gt`See the work`}
          data-scroll-anchor-ignore
          onClick={() => ctx.onToggleTurnFold(LIVE_WORK_KEY, row.id)}
          className={cn(
            lineClassName,
            "cursor-pointer select-none rounded-md transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70",
          )}
        >
          {content}
          <ChevronRightIcon
            aria-hidden
            className={cn("size-3.5 shrink-0", row.workExpanded && "rotate-90")}
          />
        </button>
      )}
      {backgroundWorktreeSetup ? (
        <BackgroundWorktreeSetupChip snapshot={backgroundWorktreeSetup} />
      ) : null}
    </div>
  );
}

/** `phrase`, except that each one stays long enough to be read. */
function useSteadyPhrase(phrase: string | null): string | null {
  const [shown, setShown] = useState(phrase);
  const shownAt = useRef(0);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- a timeout is an external clock; it lets the phrase on screen be read before the next one
  useEffect(() => {
    if (phrase === shown) return;
    const wait = Math.max(0, shownAt.current + PHRASE_HOLD_MS - performance.now());
    const timer = setTimeout(() => {
      shownAt.current = performance.now();
      setShown(phrase);
    }, wait);
    return () => clearTimeout(timer);
  }, [phrase, shown]);
  return shown;
}

function LivePhrase({ moving, children }: { moving: boolean; children: string }) {
  return (
    <span
      ref={moving ? observeVisibleAnimation : undefined}
      className="relative min-w-0 max-w-full overflow-hidden"
    >
      <span className="block truncate">{children}</span>
      {moving ? (
        <ActivityShimmerOverlay>
          <span className="block truncate">{children}</span>
        </ActivityShimmerOverlay>
      ) : null}
    </span>
  );
}

function WorkingTimer({ createdAt }: { createdAt: string }) {
  const { activeThreadEnvironmentId } = use(TimelineRowCtx);
  return (
    <span
      ref={tickTextContent(() => formatWorkingTimerNow(createdAt, activeThreadEnvironmentId), true)}
      className="tabular-nums"
    />
  );
}

function BackgroundWorktreeSetupChip({ snapshot }: { snapshot: WorktreeSetupSnapshot }) {
  const ctx = use(TimelineRowCtx);
  const gt = useGT();
  const terminalId = snapshot.setupScript?.terminalId ?? null;
  const openTerminal = ctx.onOpenWorktreeSetupTerminal;
  const onOpenTerminal = openTerminal && terminalId ? () => openTerminal(terminalId) : null;
  const scriptName = snapshot.setupScript?.name ?? gt`Setup script`;
  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            variant="ghost-muted"
            size="micro"
            className="ml-auto min-w-0 shrink-0"
            aria-label={gt`Background setup is still running: ${{ scriptName }}. Show setup progress.`}
          />
        }
      >
        <Spinner className="size-3 shrink-0" />
        <span className="truncate">
          <T>Background setup</T>
        </span>
      </PopoverTrigger>
      <PopoverPopup side="bottom" align="end" width="lg" padding="compact">
        <WorktreeSetupCard
          snapshot={snapshot}
          embedded
          onCancel={null}
          onWorkLocally={null}
          onOpenTerminal={onOpenTerminal}
        />
      </PopoverPopup>
    </Popover>
  );
}
