import { scopeThreadRef } from "@yunoo/client-runtime/environment";
import { childThreadReport, hasActiveRun } from "@yunoo/client-runtime/state/botStatus";
import { isThreadHeldInQueue } from "@yunoo/client-runtime/state/queued-thread";
import type { EnvironmentThreadShell } from "@yunoo/client-runtime/state/shell";
import {
  type EnvironmentId,
  isThreadQueued,
  type OrchestrationV2Notification,
  type ThreadId,
} from "@yunoo/contracts";
import { T, useGT } from "gt-react";
import { CircleAlertIcon, CircleCheckIcon, MessageCircleQuestionIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { useThreadShell } from "../../state/entities";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { ThreadDot, useThreadDot } from "../ThreadDot";
import { ThreadRowLeadingStatus } from "../ThreadStatusIndicators";
import { Button } from "../ui/button";

/**
 * A thread the bot's main chat started reports back: it finished, waits for you, or failed. Open
 * or Reply takes you to that thread.
 */
export function ChildThreadReportRow(props: {
  readonly environmentId: EnvironmentId;
  readonly parentThreadId: ThreadId;
  readonly childThreadId: ThreadId;
  readonly outcome: OrchestrationV2Notification["outcome"];
  readonly detail: string | undefined;
  readonly onOpenThread: (threadId: ThreadId) => void;
  /** Shown for any other notice about a child thread. */
  readonly fallback: ReactNode;
}) {
  const gt = useGT();
  const shell = useThreadShell(scopeThreadRef(props.environmentId, props.childThreadId));
  if (shell?.source.spawnedBy?.threadId !== props.parentThreadId) return props.fallback;
  const title = shell.title;
  const report = childThreadReport(props.outcome, shell);
  const waiting = report === "waiting";
  const failed = report === "failed";
  const label =
    report === "waiting"
      ? gt`${{ title }} is waiting for you`
      : report === "waited"
        ? gt`${{ title }} was waiting for you`
        : failed
          ? gt`${{ title }} failed`
          : gt`${{ title }} finished`;
  const Icon =
    waiting || report === "waited"
      ? MessageCircleQuestionIcon
      : failed
        ? CircleAlertIcon
        : CircleCheckIcon;
  const detail = props.detail?.trim().split("\n", 1)[0];
  return (
    <div
      data-testid="child-thread-report"
      className="flex min-w-0 items-center gap-3 rounded-lg border border-border/60 p-3"
    >
      <Icon
        aria-hidden
        className={
          failed ? "size-4 shrink-0 text-destructive" : "size-4 shrink-0 text-secondary-label"
        }
      />
      <span className="min-w-0 flex-1 truncate text-sm">
        <span className="font-medium">{label}</span>
        {detail ? <span className="text-muted-foreground"> · {detail}</span> : null}
      </span>
      <Button size="xs" variant="outline" onClick={() => props.onOpenThread(props.childThreadId)}>
        {waiting ? <T>Reply</T> : <T>Open</T>}
      </Button>
    </div>
  );
}

/** A launched thread that has not started: its state in words. */
function QueuedStatus({ thread }: { readonly thread: EnvironmentThreadShell }) {
  const { state, label } = useThreadDot(thread);
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
      <span aria-hidden className="inline-flex">
        <ThreadDot state={state} label="" />
      </span>
      {label}
    </span>
  );
}

/**
 * A launched thread's live status and, while it runs or waits for its turn, its Stop button. Stop
 * takes a waiting one out of the queue; it keeps its message.
 */
export function ChildThreadControls(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}) {
  const gt = useGT();
  const shell = useThreadShell(scopeThreadRef(props.environmentId, props.threadId));
  const interruptTurn = useAtomCommand(threadEnvironment.interruptTurn);
  const [stopping, setStopping] = useState(false);
  if (shell === null) return null;
  const title = shell.title;
  const inLine = isThreadQueued(shell.source) && shell.settledOverride !== "settled";
  return (
    <>
      {isThreadHeldInQueue(shell) ? (
        <QueuedStatus thread={shell} />
      ) : (
        <ThreadRowLeadingStatus thread={shell} />
      )}
      {hasActiveRun(shell) || inLine ? (
        <Button
          size="xs"
          variant="outline"
          disabled={stopping}
          aria-label={gt`Stop ${{ title }}`}
          onClick={() => {
            setStopping(true);
            void interruptTurn({
              environmentId: props.environmentId,
              input: { threadId: props.threadId },
            }).finally(() => setStopping(false));
          }}
        >
          <T>Stop</T>
        </Button>
      ) : null}
    </>
  );
}
