import type { OrchestrationV2TurnItem } from "@yunoo/contracts";
import { T, useGT, useMessages } from "gt-react";
import { CircleAlertIcon, CircleStopIcon, ExternalLinkIcon, RotateCcwIcon } from "lucide-react";
import { use, useId } from "react";
import { cn } from "~/lib/utils";
import { formatUpcomingTimestamp } from "../../timestampFormat";
import { useBotsOf } from "../../state/bots";
import { BotFace } from "../bots/BotFace";
import type { BouilleState } from "../bots/Bouille";
import { Button } from "../ui/button";
import { useThreadWaitsOnBots } from "./BotMailWaiting";
import { errorCardDetail, errorCardText, stopLineText } from "./TimelineOutcome.logic";
import { TimelineRowActivityCtx, TimelineRowCtx } from "./timelineRowContext";

const FACE_SIZE = 30;

/** The bot's face on the conversation's last line, an icon on the older ones. */
function OutcomeMark({
  itemId,
  state,
  className,
  icon: Icon,
}: {
  itemId: string;
  state: BouilleState;
  className?: string;
  icon: typeof CircleAlertIcon;
}) {
  const ctx = use(TimelineRowCtx);
  const closing = use(TimelineRowActivityCtx).closingItemId === itemId;
  const { bots } = useBotsOf(ctx.botId === null ? null : ctx.activeThreadEnvironmentId);
  const bot = bots.find((candidate) => candidate.id === ctx.botId);
  // The bots it waits for have their own lines above the composer.
  const waitsOnBots = useThreadWaitsOnBots(ctx.threadRef);
  return closing && bot !== undefined && !waitsOnBots ? (
    <BotFace
      environmentId={ctx.activeThreadEnvironmentId}
      bot={bot}
      size={FACE_SIZE}
      state={state}
    />
  ) : (
    <span aria-hidden className="flex size-7.5 shrink-0 items-center justify-center">
      <Icon className={cn("size-4", className)} />
    </span>
  );
}

/** Sends the message again, or goes on with the stopped work, from the run that ended. */
function ContinueRunButton({
  item,
  local,
  kind,
}: {
  item: OrchestrationV2TurnItem;
  /** False in history another thread wrote, whose runs cannot start again from here. */
  local: boolean;
  kind: "retry" | "resume";
}) {
  const {
    retryableWorkspacePreparationRunIds,
    onRetryWorkspacePreparation,
    resumableRunId,
    isResumingRun,
    onResumeRun,
  } = use(TimelineRowCtx);
  const { runId } = item;
  if (!local || runId === null) return null;
  if (retryableWorkspacePreparationRunIds.has(runId) && onRetryWorkspacePreparation !== null) {
    return (
      <Button size="sm" variant="outline" onClick={() => onRetryWorkspacePreparation(runId)}>
        <RotateCcwIcon aria-hidden />
        <T>Retry</T>
      </Button>
    );
  }
  if (runId !== resumableRunId || onResumeRun === null) return null;
  return (
    <Button size="sm" variant="outline" disabled={isResumingRun} onClick={onResumeRun}>
      {kind === "retry" ? (
        <>
          <RotateCcwIcon aria-hidden />
          <T>Retry</T>
        </>
      ) : (
        <T>Resume</T>
      )}
    </Button>
  );
}

/** What failed, what is not lost and what to do about it. The technical message is one click away. */
export function TimelineErrorCard({
  item,
  label,
  nothingAbove,
  local,
  expanded,
  onToggle,
}: {
  item: Extract<OrchestrationV2TurnItem, { type: "error" }>;
  /** The error's one-line name, with the number of retries. */
  label: string;
  nothingAbove: boolean;
  local: boolean;
  expanded: boolean;
  onToggle: () => void;
}) {
  const ctx = use(TimelineRowCtx);
  const gt = useGT();
  const m = useMessages();
  const detailId = useId();
  const usageLimit = item.failure.class === "usage_limit";
  const { resetAt, verificationUrl } = item.failure;
  // The reset time is the viewer's local time; naming the zone keeps it
  // unambiguous. Both read the zone now, since the device's can change.
  const timeZone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
  const resetTime = resetAt
    ? `${formatUpcomingTimestamp(resetAt, ctx.timestampFormat, undefined, timeZone, m)} (${timeZone})`
    : null;
  const runFailure = local ? ctx.runs.find((run) => run.id === item.runId)?.failure : undefined;
  const text = errorCardText(
    item,
    runFailure,
    resetTime ? gt`Usage limit reached. Retry after ${{ resetTime }}.` : gt`Usage limit reached.`,
    m,
    nothingAbove,
  );
  return (
    <div
      role="group"
      aria-label={text.title}
      data-v2-item-type="error"
      data-timeline-error-card
      className="flex min-w-0 gap-2.5 px-1 pt-1"
    >
      <OutcomeMark
        itemId={item.id}
        state="error"
        icon={CircleAlertIcon}
        className={usageLimit ? "text-warning" : "text-destructive"}
      />
      <div className="min-w-0 flex-1 pt-1">
        <p className="text-base/relaxed wrap-anywhere" data-thread-find-text="true">
          <strong className="font-semibold">{text.title}</strong>
          {text.note === null ? null : ` ${text.note}`}
        </p>
        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          {usageLimit ? null : <ContinueRunButton item={item} local={local} kind="retry" />}
          {verificationUrl === undefined ? null : (
            <Button
              size="sm"
              variant="outline"
              render={<a href={verificationUrl} target="_blank" rel="noopener noreferrer" />}
            >
              <T>Verify Google account</T>
              <ExternalLinkIcon aria-hidden />
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost-muted"
            // Alone, its text lines up with the card's.
            className="first:-ms-2.5"
            aria-expanded={expanded}
            aria-controls={expanded ? detailId : undefined}
            onClick={onToggle}
          >
            {expanded ? <T>Hide the detail</T> : <T>See the detail</T>}
          </Button>
        </div>
        {expanded ? (
          <pre
            id={detailId}
            // Agents write these in English, whatever the interface's direction.
            dir="ltr"
            data-thread-find-text="true"
            className="mt-2.5 max-h-96 overflow-auto whitespace-pre-wrap rounded-lg bg-muted/60 p-3 text-start font-mono text-xs/5 text-muted-foreground wrap-anywhere"
          >
            {errorCardDetail(item, label)}
          </pre>
        ) : null}
      </div>
    </div>
  );
}

/** A stop, said calmly: nothing failed. */
export function TimelineStopLine({
  item,
  local,
}: {
  item: Extract<OrchestrationV2TurnItem, { type: "run_interrupt_result" }>;
  local: boolean;
}) {
  const m = useMessages();
  const { label, detail } = stopLineText(item.message, m);
  return (
    <div
      data-v2-item-type="run_interrupt_result"
      className="flex min-h-9 min-w-0 items-center gap-2.5 px-1 pt-1 text-sm text-muted-foreground"
    >
      <OutcomeMark itemId={item.id} state="idle" icon={CircleStopIcon} />
      <p className="min-w-0 flex-1 whitespace-pre-wrap wrap-anywhere">
        {label}
        {detail === null ? null : <span className="opacity-80">{` · ${detail}`}</span>}
      </p>
      <ContinueRunButton item={item} local={local} kind="resume" />
    </div>
  );
}
