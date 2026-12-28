import { thrownErrorMessage } from "@yunoo/client-runtime/errors";
import {
  type QueuedThreadLink,
  type QueuedThreadReason,
  queuedThreadLinkLabel,
  queuedThreadSentence,
  queuedThreadTitle,
  queuedThreadView,
} from "@yunoo/client-runtime/state/queued-thread";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@yunoo/client-runtime/state/runtime";
import type { EnvironmentThreadShell } from "@yunoo/client-runtime/state/shell";
import { AuthOrchestrationOperateScope, type ThreadId } from "@yunoo/contracts";
import { msg, T, useGT, useMessages } from "gt-react";
import { ChevronRightIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { useBotsOf } from "~/state/bots";
import { useQuietThreadShellsWhile } from "~/state/entities";
import { useEnvironmentScope } from "~/state/session";
import { threadEnvironment } from "~/state/threads";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { ThreadDot, useThreadDot } from "../ThreadDot";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import { ComposerBanner } from "./ComposerBanner";
import type { ComposerBannerStackItem } from "./ComposerBannerStack";
import { QueuedThreadDialog } from "./QueuedThreadDialog";

type OpenThread = (threadId: ThreadId) => void;

/** The thread to go to so that this one can start, and what the button to it says. */
function wayOut(
  reason: QueuedThreadReason,
): { readonly threadId: ThreadId; readonly label: ReactNode } | null {
  switch (reason.type) {
    case "question":
      return { threadId: reason.openThreadId, label: <T context="verb, a question">Answer</T> };
    case "failed":
      return { threadId: reason.openThreadId, label: <T>See the failure</T> };
    case "pull_request_closed":
    case "awaited_removed":
      return { threadId: reason.openThreadId, label: <T>Open the thread</T> };
    default:
      return null;
  }
}

function OwnDot({ thread }: { readonly thread: EnvironmentThreadShell }) {
  return <ThreadDot {...useThreadDot(thread)} />;
}

/** Start now, Change, and the way to the thread that holds this one back. */
function QueuedThreadActions(props: {
  readonly thread: EnvironmentThreadShell;
  readonly reason: QueuedThreadReason;
  readonly onOpenThread: OpenThread;
}) {
  const { thread, reason } = props;
  const canOperate = useEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope);
  const gt = useGT();
  const messages = useMessages();
  const startQueued = useOrchestrationCommand(threadEnvironment.startQueued, {
    reportFailure: false,
  });
  const [starting, setStarting] = useState(false);
  const [changing, setChanging] = useState(false);
  const target = wayOut(reason);
  const start = async () => {
    setStarting(true);
    const result = await startQueued({
      environmentId: thread.environmentId,
      input: { threadId: thread.id },
    });
    setStarting(false);
    if (result._tag === "Success" || isAtomCommandInterrupted(result)) return;
    toastManager.add({
      type: "error",
      title: gt`Could not start the thread`,
      description:
        thrownErrorMessage(squashAtomCommandFailure(result), messages) ??
        gt`Check the connection and try again.`,
    });
  };
  return (
    <>
      {target === null ? null : (
        <Button size="xs" onClick={() => props.onOpenThread(target.threadId)}>
          {target.label}
        </Button>
      )}
      {canOperate ? (
        <>
          <Button size="xs" variant="ghost" disabled={starting} onClick={() => void start()}>
            {starting ? <T>Starting…</T> : <T>Start now</T>}
          </Button>
          <Button size="xs" variant="ghost" onClick={() => setChanging(true)}>
            {reason.type === "removed" ? (
              <T>Put back in the queue</T>
            ) : (
              <T context="verb, changes which threads this one waits for">Change</T>
            )}
          </Button>
        </>
      ) : null}
      {changing ? <QueuedThreadDialog thread={thread} onClose={() => setChanging(false)} /> : null}
    </>
  );
}

function LinkedThreads(props: {
  readonly title: ReactNode;
  readonly links: ReadonlyArray<QueuedThreadLink>;
  readonly groupId: string | undefined;
  readonly onOpenThread: OpenThread;
}) {
  const messages = useMessages();
  if (props.links.length === 0) return null;
  return (
    <div className="grid grid-cols-[4.5rem_minmax(0,1fr)] ps-2 pe-1 pb-1.5">
      <span className="pt-1 text-muted-foreground">{props.title}</span>
      <ul className="flex min-w-0 flex-col">
        {props.links.map((link) => {
          const label = queuedThreadLinkLabel(link, messages);
          const group = link.thread?.group;
          const content = (
            <>
              <span aria-hidden className="inline-flex size-3.5 shrink-0">
                {link.state === null ? null : <ThreadDot state={link.state} label="" />}
              </span>
              <span className="truncate text-foreground">{link.title}</span>
              {group == null || group.id === props.groupId ? null : (
                <span className="min-w-0 shrink-[4] truncate text-muted-foreground">
                  {group.name}
                </span>
              )}
              <span className="ms-auto shrink-0 ps-2 text-muted-foreground">{label}</span>
            </>
          );
          return (
            <li key={link.threadId}>
              {link.blocker === "deleted" ? (
                <div className="flex min-h-6 items-center gap-2 px-1 pe-5.5">{content}</div>
              ) : (
                <button
                  type="button"
                  className="flex min-h-6 w-full min-w-0 cursor-pointer items-center gap-2 rounded-sm px-1 text-start hover:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring pointer-coarse:min-h-11"
                  onClick={() => props.onOpenThread(link.threadId)}
                >
                  {content}
                  <ChevronRightIcon
                    aria-hidden
                    className="-ms-1 size-3.5 shrink-0 text-muted-foreground rtl:rotate-180"
                  />
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Why the composer of a thread that has not started is closed, or null when it is open. */
export const QUEUED_THREAD_COMPOSER_REASON = msg("Start this thread first to write in it");

/**
 * What stands above the composer of a thread that has not started: why it waits, the threads it
 * waits for, those that wait for it, and how to start it. Null once it started.
 */
export function useQueuedThreadBannerItem(
  thread: EnvironmentThreadShell | null | undefined,
  onOpenThread: OpenThread,
): ComposerBannerStackItem | null {
  const gt = useGT();
  const messages = useMessages();
  const queued = thread?.source.queue != null;
  const threads = useQuietThreadShellsWhile(queued);
  const botId = thread?.source.botId;
  const { bots } = useBotsOf(queued && botId !== undefined ? thread.environmentId : null);
  const view = thread == null ? null : queuedThreadView(thread, threads);
  if (thread == null || view === null) return null;
  const { reason, waitsFor, next } = view;
  const key = `${thread.environmentId}:${thread.id}`;
  return {
    id: `queued-thread:${key}`,
    variant: "default",
    icon: <OwnDot thread={thread} />,
    title: queuedThreadTitle(reason, messages),
    description: queuedThreadSentence(
      reason,
      bots.find((bot) => bot.id === botId) ?? null,
      messages,
    ),
    actions: (
      <QueuedThreadActions key={key} thread={thread} reason={reason} onOpenThread={onOpenThread} />
    ),
    ...(waitsFor.length === 0 && next.length === 0
      ? {}
      : {
          children: (
            <ComposerBanner.Scroll>
              <div className="pt-1" data-testid="queued-thread">
                <LinkedThreads
                  title={gt({ context: "label before the threads this one waits for" })`Waits for`}
                  links={waitsFor}
                  groupId={thread.group?.id}
                  onOpenThread={onOpenThread}
                />
                <LinkedThreads
                  title={gt({
                    context: "label before the threads that start after this one",
                  })`Next`}
                  links={next}
                  groupId={thread.group?.id}
                  onOpenThread={onOpenThread}
                />
              </div>
            </ComposerBanner.Scroll>
          ),
        }),
  };
}
