import { ReadAloudButton, toastReadAloudError } from "./ReadAloudButton";
import {
  clearReadAloudHover,
  hoverReadAloudWord,
  jumpReadAloudOnClick,
  readAloudHighlightRoot,
} from "../../speech/readAloudHighlight";
import { shouldPreserveAssistantLineBreaks } from "@yunoo/shared/assistantInsights";
import { MessageId, type OrchestrationV2TurnItemStatus, type TurnItemId } from "@yunoo/contracts";
import { canForkProjectedAssistantItem } from "@yunoo/client-runtime/state/thread-workflows";
import { agentWorkingDirectories } from "@yunoo/client-runtime/workspace-basename-lookup";
import { T, useGT, useMessages } from "gt-react";
import { use, useState, type ReactNode } from "react";
import { type ChatMessage } from "../../types";
import ChatMarkdown from "../ChatMarkdown";
import { GitForkIcon } from "lucide-react";
import { captureAssistantMessageOpening } from "~/lib/assistantTextSelection";
import { responseContextRecord } from "@yunoo/client-runtime/message-reply";
import { Button } from "../ui/button";
import { ProposedPlanCard } from "./ProposedPlanCard";
import { ReplyDeliverables, useReplyParts } from "./ReplyDeliverables";
import { HtmlRenderFrame } from "./HtmlRenderFrame";
import { McpAppFrame } from "./McpAppFrame";
import { readResponseSubagents, useAssistantMessageText } from "../../state/entities";
import { MessageCopyButton } from "./MessageCopyButton";
import { MESSAGE_STATUS_LABELS } from "./messageStatusLabels";
import { AssistantCitationSource } from "./AssistantCitationSource";
import { resolveAssistantMessageCopyState, type TimelineWorkFold } from "./MessagesTimeline.logic";
import { useDeferredWorkLoading, WorkHistorySkeleton } from "./deferredWorkLoading";
import { cn } from "~/lib/utils";
import { formatChatTimestampTooltip, formatDayAwareTimestamp } from "../../timestampFormat";
import { readThreadTurnItems } from "../../state/entities";
import { useV2ItemSupport } from "../../state/v2ItemSupport";
import { TimelineRowCtx, TimelineRowActivityCtx, type TimelineRow } from "./timelineRowContext";
import { MESSAGE_HEADING_LEVEL, MessageAuthorHeading } from "./TimelineRowParts";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { ReplyReactions } from "./MessageReactions";
import { ReplyButton } from "./MessageReplyButton";

export function AssistantTimelineRow({ row }: { row: Extract<TimelineRow, { kind: "message" }> }) {
  const ctx = use(TimelineRowCtx);
  const gt = useGT();
  // The timeline holds a streaming message's row while only its text grows.
  const liveText = useAssistantMessageText(
    row.message.streaming ? ctx.threadRef : null,
    row.projectedItem?.item.id,
  );
  const text = liveText ?? row.message.text;
  const readAloudId = `${ctx.routeThreadKey}:${row.message.id}`;
  const messageText =
    !row.message.streaming && !row.suppressEmptyResponse && text.trim().length === 0
      ? gt`(empty response)`
      : text;
  const { body, deliverables } = useReplyParts({
    text: messageText,
    streaming: Boolean(row.message.streaming),
    cwd: ctx.markdownCwd,
    threadRef: ctx.threadRef,
  });

  return (
    <>
      <div className="relative min-w-0 px-1 py-0.5">
        <MessageAuthorHeading>Yunoo</MessageAuthorHeading>
        <div
          data-thread-find-text="true"
          ref={readAloudHighlightRoot(readAloudId)}
          onMouseMove={(event) => hoverReadAloudWord(readAloudId, event.nativeEvent)}
          onMouseLeave={() => clearReadAloudHover(readAloudId)}
          onClick={(event) => {
            const reading = jumpReadAloudOnClick(readAloudId, text, event.nativeEvent);
            if (reading)
              void reading.then(() => toastReadAloudError(readAloudId, gt`Could not read aloud`));
          }}
        >
          <AssistantCitationSource
            messageId={row.message.id}
            {...(ctx.threadRef ? { threadRef: ctx.threadRef } : {})}
            itemKey={row.id}
            request={ctx.citationRequest}
            listRef={ctx.listRef}
          >
            {body === "" && deliverables.length > 0 ? null : (
              <ChatMarkdown
                className="chat-reply"
                text={body}
                renderInsights
                previewMarkdownFences
                cwd={ctx.markdownCwd}
                agentDirectories={() =>
                  ctx.threadRef && row.projectedItem
                    ? agentWorkingDirectories(readThreadTurnItems(ctx.threadRef), row.projectedItem)
                    : []
                }
                threadRef={ctx.threadRef ?? undefined}
                isStreaming={Boolean(row.message.streaming)}
                streamingId={row.message.id}
                lineBreaks={shouldPreserveAssistantLineBreaks(messageText)}
                skills={ctx.skills}
                headingLevelOffset={MESSAGE_HEADING_LEVEL}
                onUseArtifactTemplate={ctx.onUseArtifactTemplate}
                onRunShellCommand={ctx.onRunShellCommand}
                onImageExpand={ctx.onImageExpand}
              />
            )}
          </AssistantCitationSource>
        </div>
        <ReplyDeliverables
          className="mt-4"
          threadRef={ctx.threadRef}
          cwd={ctx.markdownCwd}
          deliverables={deliverables}
          reply={
            row.projectedItem
              ? {
                  sourceThreadId: row.projectedItem.sourceThreadId,
                  sourceItemId: row.projectedItem.sourceItemId,
                }
              : null
          }
        />
        {!row.showAssistantMeta && row.projectedItem?.item.status === "interrupted" ? (
          <div className="mt-1.5 flex">
            <AssistantStatusBadge status="interrupted" />
          </div>
        ) : null}
        {row.showAssistantMeta ? (
          <AssistantMessageMeta
            className="mt-1.5"
            projectedItem={row.projectedItem}
            message={row.message}
            showCopyButton={row.showAssistantCopyButton}
            copyStreaming={row.assistantCopyStreaming}
            alwaysVisible={row.latestReply === true}
            rowId={row.id}
            workFold={row.workFold}
          />
        ) : null}
      </div>
    </>
  );
}

/** Text an agent sent with `send_to_user`, shown as its own words. */
export function SentMessageTimelineRow({
  row,
}: {
  row: Extract<TimelineRow, { kind: "sent-message" }>;
}) {
  const ctx = use(TimelineRowCtx);
  const { body, deliverables } = useReplyParts({
    text: row.text,
    streaming: false,
    cwd: ctx.markdownCwd,
    threadRef: ctx.threadRef,
  });

  return (
    <div className="min-w-0 px-1 py-0.5">
      <MessageAuthorHeading>Yunoo</MessageAuthorHeading>
      {/* Sent messages have no message id; citations name their turn item instead. */}
      <AssistantCitationSource
        messageId={MessageId.make(row.id)}
        {...(ctx.threadRef ? { threadRef: ctx.threadRef } : {})}
        itemKey={row.id}
        request={ctx.citationRequest}
        listRef={ctx.listRef}
      >
        {body === "" && deliverables.length > 0 ? null : (
          <ChatMarkdown
            className="chat-reply"
            text={body}
            previewMarkdownFences
            cwd={ctx.markdownCwd}
            threadRef={ctx.threadRef ?? undefined}
            lineBreaks={shouldPreserveAssistantLineBreaks(row.text)}
            skills={ctx.skills}
            headingLevelOffset={MESSAGE_HEADING_LEVEL}
            onUseArtifactTemplate={ctx.onUseArtifactTemplate}
            onRunShellCommand={ctx.onRunShellCommand}
            onImageExpand={ctx.onImageExpand}
          />
        )}
      </AssistantCitationSource>
      <ReplyDeliverables
        className="mt-4"
        threadRef={ctx.threadRef}
        cwd={ctx.markdownCwd}
        deliverables={deliverables}
      />
    </div>
  );
}

function AssistantForkButton({
  projectedItem,
}: {
  readonly projectedItem: NonNullable<Extract<TimelineRow, { kind: "message" }>["projectedItem"]>;
}) {
  const ctx = use(TimelineRowCtx);
  const gt = useGT();
  const [busy, setBusy] = useState(false);
  const support = useV2ItemSupport({
    environmentId: ctx.activeThreadEnvironmentId,
    sourceThreadId: projectedItem.sourceThreadId,
    sourceItemId: projectedItem.sourceItemId,
  });
  const canFork = canForkProjectedAssistantItem({
    projectedItem,
    capabilities: support.providerSession?.capabilities,
  });

  const onForkFromRun = ctx.onForkFromRun;
  if (!canFork || onForkFromRun === undefined || projectedItem.item.runId === null) return null;
  const runId = projectedItem.item.runId;

  return (
    <SharedTooltipTrigger
      render={
        <Button
          type="button"
          size="xs"
          variant="ghost"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            void onForkFromRun({ sourceThreadId: projectedItem.sourceThreadId, runId }).finally(
              () => setBusy(false),
            );
          }}
          aria-label={gt`Fork from this response`}
        />
      }
      label={
        <>
          <T>Fork from this response</T>
        </>
      }
    >
      <GitForkIcon className={cn("size-3", busy && "motion-safe:animate-pulse")} />
    </SharedTooltipTrigger>
  );
}

export function AssistantMetaTimelineRow({
  row,
}: {
  row: Extract<TimelineRow, { kind: "assistant-meta" }>;
}) {
  return (
    <div className="px-1">
      <AssistantMessageMeta
        className="mt-0.5"
        projectedItem={row.projectedItem}
        message={row.message}
        showCopyButton={row.showAssistantCopyButton}
        copyStreaming={row.assistantCopyStreaming}
        alwaysVisible
        rowId={row.id}
        workFold={row.workFold}
      />
    </div>
  );
}

interface AssistantMessageMetaProps {
  className?: string;
  projectedItem?: Extract<TimelineRow, { kind: "message" }>["projectedItem"];
  message: ChatMessage;
  showCopyButton: boolean;
  copyStreaming: boolean;
  alwaysVisible?: boolean;
  /** The row these actions belong to; opening the work keeps it in place. */
  rowId: string;
  workFold: TimelineWorkFold | undefined;
}

function AssistantMessageMeta({ workFold, ...props }: AssistantMessageMetaProps) {
  return workFold ? (
    <AssistantMessageMetaWithWork key={workFold.id} {...props} workFold={workFold} />
  ) : (
    <AssistantMessageMetaLine {...props} />
  );
}

/** The reply's actions, then the button that shows the work behind it. */
function AssistantMessageMetaWithWork({
  workFold,
  ...props
}: Omit<AssistantMessageMetaProps, "workFold"> & { workFold: TimelineWorkFold }) {
  const ctx = use(TimelineRowCtx);
  const gt = useGT();
  const { loading, error, toggle } = useDeferredWorkLoading(workFold, () =>
    ctx.onToggleTurnFold(workFold.runId, props.rowId),
  );
  const labelled = workFold.stopped === true || workFold.expanded;
  return (
    <>
      <AssistantMessageMetaLine
        {...props}
        alwaysVisible={props.alwaysVisible === true || labelled || error !== null}
      >
        <span className="flex min-w-0 items-center gap-1 text-muted-foreground">
          <span aria-hidden>·</span>
          {labelled ? (
            <>
              <span className="truncate">{workFold.label}</span>
              <span aria-hidden>·</span>
            </>
          ) : null}
          <button
            type="button"
            aria-expanded={workFold.expanded}
            aria-description={workFold.label}
            aria-busy={loading}
            data-scroll-anchor-ignore
            onClick={toggle}
            className="shrink-0 cursor-pointer rounded-sm underline-offset-2 hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70"
          >
            {error ?? (workFold.expanded ? gt`Hide the work` : gt`See the work`)}
          </button>
        </span>
      </AssistantMessageMetaLine>
      {loading ? <WorkHistorySkeleton /> : null}
    </>
  );
}

function AssistantMessageMetaLine({
  className,
  projectedItem,
  message,
  showCopyButton,
  copyStreaming,
  alwaysVisible = false,
  children,
}: Omit<AssistantMessageMetaProps, "workFold" | "rowId"> & { children?: ReactNode }) {
  const ctx = use(TimelineRowCtx);
  const m = useMessages();
  // The reactions stay in view on their own, so each side of the line hides by itself.
  const visibility = cn(
    "transition-opacity duration-200",
    !alwaysVisible &&
      "opacity-0 pointer-coarse:opacity-100 group-focus-within/reply-meta:opacity-100 group-hover/assistant:opacity-100 group-has-data-popup-open/reply-meta:opacity-100",
  );

  return (
    <div className={cn("group/reply-meta flex items-center gap-2 text-xs tabular-nums", className)}>
      {message.streaming ? null : (
        <ReplyReactions
          messageId={message.id}
          projectedItem={projectedItem}
          hiddenClassName={visibility}
        />
      )}
      <div className={cn("flex min-w-0 items-center gap-2", visibility)}>
        {projectedItem && projectedItem.item.status !== "completed" ? (
          <AssistantStatusBadge status={projectedItem.item.status} />
        ) : null}
        <AssistantCopyButton
          message={message}
          showCopyButton={showCopyButton}
          streaming={copyStreaming}
        />
        {projectedItem?.item.type === "assistant_message" ? (
          <AssistantForkButton projectedItem={projectedItem} />
        ) : null}
        {!message.streaming && projectedItem ? (
          <AssistantReplyButton message={message} itemId={projectedItem.sourceItemId} />
        ) : null}
        {!copyStreaming && message.text?.trim() && (
          <ReadAloudButton id={`${ctx.routeThreadKey}:${message.id}`} text={message.text} />
        )}
        {!message.streaming && (
          <SharedTooltipTrigger
            render={<p className="text-muted-foreground text-xs tabular-nums" />}
            label={formatChatTimestampTooltip(message.updatedAt, ctx.timestampFormat, m)}
          >
            {formatDayAwareTimestamp(
              message.updatedAt,
              ctx.timestampFormat,
              undefined,
              undefined,
              m,
            )}
          </SharedTooltipTrigger>
        )}
        {children}
      </div>
    </div>
  );
}

function AssistantReplyButton({ message, itemId }: { message: ChatMessage; itemId: TurnItemId }) {
  const ctx = use(TimelineRowCtx);
  const gt = useGT();
  const { threadRef, canOperateThread, onReplyToResponse } = ctx;
  if (!threadRef || !canOperateThread || !onReplyToResponse || !message.text.trim()) return null;

  const reply = () => {
    // The meta row can sit below trailing tool rows, so the message may be virtualized away.
    const source = [
      ...document.querySelectorAll<HTMLElement>("[data-assistant-citation-source]"),
    ].find(
      (element) =>
        element.dataset.assistantCitationSource === message.id &&
        element.dataset.assistantCitationThread === threadRef.threadId &&
        element.dataset.assistantCitationEnvironment === threadRef.environmentId,
    );
    const opening = captureAssistantMessageOpening(source ?? null, message.text);
    if (!opening) return;
    onReplyToResponse(
      responseContextRecord({
        citation: { version: 1, ...threadRef, messageId: message.id, ...opening },
        itemId,
        subagents: readResponseSubagents(threadRef, itemId),
      }),
    );
  };

  return <ReplyButton label={gt`Reply to this response`} onReply={reply} />;
}

function AssistantStatusBadge({ status }: { status: OrchestrationV2TurnItemStatus }) {
  const m = useMessages();
  return (
    <span className="rounded-full border border-border/70 px-1.5 py-0.5 font-mono text-3xs text-muted-foreground">
      {m(MESSAGE_STATUS_LABELS[status])}
    </span>
  );
}

function AssistantCopyButton({
  message,
  showCopyButton,
  streaming,
}: {
  message: ChatMessage;
  showCopyButton: boolean;
  streaming: boolean;
}) {
  const assistantCopyState = resolveAssistantMessageCopyState({
    text: message.text ?? null,
    showCopyButton,
    streaming,
  });

  if (!assistantCopyState.visible) {
    return null;
  }

  return <MessageCopyButton text={assistantCopyState.text ?? ""} variant="ghost" />;
}

export function ProposedPlanTimelineRow({
  row,
}: {
  row: Extract<TimelineRow, { kind: "proposed-plan" }>;
}) {
  const ctx = use(TimelineRowCtx);

  return (
    <div className="min-w-0 px-1 py-0.5">
      <ProposedPlanCard
        planMarkdown={row.proposedPlan.planMarkdown}
        environmentId={ctx.activeThreadEnvironmentId}
        threadRef={ctx.threadRef ?? undefined}
        cwd={ctx.markdownCwd}
        workspaceRoot={ctx.workspaceRoot}
        findActive={ctx.findActive}
        citationSource={{
          messageId: MessageId.make(row.id),
          ...(ctx.threadRef ? { threadRef: ctx.threadRef } : {}),
          itemKey: row.id,
          request: ctx.citationRequest,
          listRef: ctx.listRef,
        }}
      />
    </div>
  );
}

export function HtmlRenderTimelineRow({
  row,
}: {
  row: Extract<TimelineRow, { kind: "html-render" }>;
}) {
  const ctx = use(TimelineRowCtx);
  const { onAppFullscreenChange } = ctx;
  const onFullscreenChange = (fullscreen: boolean) => onAppFullscreenChange(row.id, fullscreen);

  if (ctx.renderHtmlRender) {
    return <div className="min-w-0 px-1">{ctx.renderHtmlRender(row)}</div>;
  }
  return (
    <div className="html-preview-lane min-w-0 px-1">
      <HtmlRenderFrame
        key={row.htmlRender.attachmentId}
        environmentId={ctx.activeThreadEnvironmentId}
        htmlRender={row.htmlRender}
        threadRef={ctx.threadRef ?? undefined}
        onFullscreenChange={onFullscreenChange}
      />
    </div>
  );
}

export function McpAppTimelineRow({ row }: { row: Extract<TimelineRow, { kind: "mcp-app" }> }) {
  const ctx = use(TimelineRowCtx);
  const { awaitingUser } = use(TimelineRowActivityCtx);

  return (
    <div className="min-w-0 px-1">
      <McpAppFrame
        key={row.mcpApp.attachmentId}
        environmentId={ctx.activeThreadEnvironmentId}
        threadId={row.sourceThreadId}
        conversationThreadId={ctx.threadRef?.threadId ?? row.sourceThreadId}
        itemId={row.itemId}
        revision={row.revision}
        app={row.mcpApp}
        onSendMessage={ctx.onSendAppMessage}
        awaitingUser={awaitingUser !== null}
        onFullscreenChange={(fullscreen) => ctx.onAppFullscreenChange(row.id, fullscreen)}
      />
    </div>
  );
}
