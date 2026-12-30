import { useAtomValue } from "@effect/atom-react";
import { makeQueuedRunEditStore, makeQueuedRunsAtom } from "@yunoo/client-runtime/queued-run-edit";
import {
  nextResumeStep,
  type ResumeClaim,
  resumeThread,
} from "@yunoo/client-runtime/state/resume-thread";
import { runAtomCommand } from "@yunoo/client-runtime/state/runtime";
import { threadRuntimeIsActive } from "@yunoo/client-runtime/state/shell";
import {
  canResumeThread,
  deriveResumableRunId,
  deriveThreadRuntime,
  threadRuntimeHasInterruptibleRun,
} from "@yunoo/client-runtime/state/thread-execution";
import { runStopRequested } from "@yunoo/client-runtime/state/thread-workflows";
import {
  type ChatAttachment,
  type EnvironmentId,
  MessageId,
  type ModelSelection,
  PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
  type RunId,
  type ServerConfig,
  type ThreadId,
} from "@yunoo/contracts";
import { restoreAttachmentOnlyBootstrapPrompt } from "@yunoo/shared/composerContextReferences";
import { trimMessageText } from "@yunoo/shared/model";
import { Atom } from "effect/reactivity";
import { msg } from "gt-i18n";

import { m as mNow } from "../i18n/messages.ts";
import { randomUUID } from "../platform/native.ts";
import { appAtomRegistry } from "./registry.ts";
import { serverEnvironment } from "./server.ts";
import { environmentThreadDetails, threadEnvironment } from "./threads.ts";

type ThreadRef = { readonly environmentId: EnvironmentId; readonly threadId: ThreadId };

const threadKey = (ref: ThreadRef) => `${ref.environmentId}:${ref.threadId}`;

/** What the composer offers while a thread works or waits: Stop, Steer, Resume and the queue. */
export interface ThreadRunControls {
  readonly busy: boolean;
  readonly interruptibleRunId: RunId | null;
  readonly canSteer: boolean;
  readonly canResume: boolean;
  /** The run Resume goes on from; null when it only releases the held queue. */
  readonly resumableRunId: RunId | null;
  /** A Resume is on its way. */
  readonly resuming: boolean;
  readonly queuedCount: number;
}

const IDLE: ThreadRunControls = {
  busy: false,
  interruptibleRunId: null,
  canSteer: false,
  canResume: false,
  resumableRunId: null,
  resuming: false,
  queuedCount: 0,
};

/** Each thread's last Resume, so a second tap or the same offer elsewhere does not send twice. */
const resumeClaimsAtom = Atom.make<Readonly<Record<string, ResumeClaim>>>({}).pipe(Atom.keepAlive);

/** Whether the server can send again a message the agent never received. */
const retriesUnsentRuns = (config: Pick<ServerConfig, "environment"> | null) =>
  config?.environment.capabilities.unsentRunRetry === true;

export function useThreadRunControls(ref: ThreadRef): ThreadRunControls {
  const thread = useAtomValue(environmentThreadDetails.threadAtom(ref));
  const workflow = useAtomValue(environmentThreadDetails.queueWorkflowAtom(ref));
  const queuedCount = useAtomValue(environmentThreadDetails.queuedCountAtom(ref));
  const canRetryUnsent = useAtomValue(
    serverEnvironment.configValueAtom(ref.environmentId),
    retriesUnsentRuns,
  );
  const claim = useAtomValue(resumeClaimsAtom)[threadKey(ref)] ?? null;
  if (thread === null) return { ...IDLE, queuedCount };
  const { projection } = thread;
  const runtime = deriveThreadRuntime(projection);
  const busy = threadRuntimeIsActive(runtime);
  const activeRunId = busy ? (runtime?.activeRunId ?? null) : null;
  const resumableRunId = deriveResumableRunId(projection, runtime, canRetryUnsent);
  return {
    busy,
    interruptibleRunId: threadRuntimeHasInterruptibleRun(runtime)
      ? (runtime?.activeRunId ?? null)
      : null,
    canSteer: workflow?.canPromoteToSteer === true && !runStopRequested(projection, activeRunId),
    canResume: canResumeThread(projection, resumableRunId, workflow?.isHeld === true),
    resumableRunId,
    resuming: nextResumeStep(projection, resumableRunId, claim).type === "wait",
    queuedCount,
  };
}

export function stopThread(ref: ThreadRef, runId: RunId) {
  return runAtomCommand(appAtomRegistry, threadEnvironment.interruptTurn, {
    environmentId: ref.environmentId,
    input: { threadId: ref.threadId, runId },
  });
}

/**
 * apps/mobile's Resume: continues a stopped, failed or usage-limited run, else releases the held
 * queue. Resolves null when nothing was sent.
 */
export async function resumeThreadRun(ref: ThreadRef, modelSelection: ModelSelection | null) {
  const thread = appAtomRegistry.get(environmentThreadDetails.threadAtom(ref));
  if (thread === null) return null;
  const { projection } = thread;
  const runtime = deriveThreadRuntime(projection);
  const resumableRunId = deriveResumableRunId(
    projection,
    runtime,
    retriesUnsentRuns(appAtomRegistry.get(serverEnvironment.configValueAtom(ref.environmentId))),
  );
  const key = threadKey(ref);
  const step = nextResumeStep(
    projection,
    resumableRunId,
    appAtomRegistry.get(resumeClaimsAtom)[key] ?? null,
  );
  if (step.type === "wait") return null;
  const messageId = MessageId.make(randomUUID());
  const claim = { runId: step.type === "continue" ? step.runId : null, messageId };
  appAtomRegistry.set(resumeClaimsAtom, { ...appAtomRegistry.get(resumeClaimsAtom), [key]: claim });
  const workflow = appAtomRegistry.get(environmentThreadDetails.queueWorkflowAtom(ref));
  const command =
    <W, A, E>(atom: Parameters<typeof runAtomCommand<W, A, E>>[1]) =>
    (request: W) =>
      runAtomCommand(appAtomRegistry, atom, request);
  const result = await resumeThread({
    thread: {
      environmentId: ref.environmentId,
      id: ref.threadId,
      runtimeMode: projection.thread.runtimeMode,
      interactionMode: projection.thread.interactionMode,
    },
    step,
    queueHeld: workflow?.isHeld === true,
    runtimeMode: projection.thread.runtimeMode,
    interactionMode: projection.thread.interactionMode,
    modelSelection,
    messageId,
    createdAt: new Date().toISOString(),
    setRuntimeMode: command(threadEnvironment.setRuntimeMode),
    setInteractionMode: command(threadEnvironment.setInteractionMode),
    cancelQueuedRun: command(threadEnvironment.cancelQueuedRun),
    startTurn: command(threadEnvironment.startTurn),
    resumeQueue: command(threadEnvironment.resumeThreadQueue),
  });
  const { [key]: held, ...rest } = appAtomRegistry.get(resumeClaimsAtom);
  // A queue release has no run of its own to wait for.
  if (held === claim && (result._tag === "Failure" || claim.runId === null)) {
    appAtomRegistry.set(resumeClaimsAtom, rest);
  }
  return result;
}

export function resumeQueue(ref: ThreadRef) {
  return runAtomCommand(appAtomRegistry, threadEnvironment.resumeThreadQueue, {
    environmentId: ref.environmentId,
    input: { threadId: ref.threadId },
  });
}

/** The queue sheet's Send now: starts the run when the thread is idle, else steers it in. */
export function sendQueuedRunNow(ref: ThreadRef, runId: RunId) {
  const workflow = appAtomRegistry.get(environmentThreadDetails.queueWorkflowAtom(ref));
  if (workflow?.canSendNow) {
    return runAtomCommand(appAtomRegistry, threadEnvironment.resumeThreadQueue, {
      environmentId: ref.environmentId,
      input: { threadId: ref.threadId, runId },
    });
  }
  if (workflow?.activeRun && workflow.canPromoteToSteer) {
    return runAtomCommand(appAtomRegistry, threadEnvironment.promoteQueuedRun, {
      environmentId: ref.environmentId,
      input: { threadId: ref.threadId, queuedRunId: runId, targetRunId: workflow.activeRun.id },
    });
  }
  return Promise.resolve(null);
}

export function removeQueuedRun(ref: ThreadRef, runId: RunId) {
  return runAtomCommand(appAtomRegistry, threadEnvironment.cancelQueuedRun, {
    environmentId: ref.environmentId,
    input: { threadId: ref.threadId, runId },
  });
}

export interface QueuedRunEdit {
  readonly runId: RunId;
  readonly messageId: MessageId;
  readonly originalText: string;
  readonly existingAttachments: ReadonlyArray<ChatAttachment>;
  readonly modelSelection: ModelSelection;
  readonly followsThreadSelection: boolean;
}

const queuedRunEdits = makeQueuedRunEditStore<QueuedRunEdit>({
  registry: appAtomRegistry,
  label: "nitro-queued-run-edits",
});

const NO_EDIT = Atom.make<QueuedRunEdit | null>(null);
const editAtomFamily = Atom.family((key: string) =>
  Atom.make((get) => get(queuedRunEdits.atom)[key] ?? null),
);
const savingAtomFamily = Atom.family((key: string) =>
  Atom.make((get) => key in get(queuedRunEdits.savingAtom)),
);

export function useQueuedRunEdit(ref: ThreadRef | null): QueuedRunEdit | null {
  return useAtomValue(ref === null ? NO_EDIT : editAtomFamily(threadKey(ref)));
}

export function useQueuedRunEditSaving(ref: ThreadRef): boolean {
  return useAtomValue(savingAtomFamily(threadKey(ref)));
}

/** Opens a queued message in the composer; the edit ends by itself if the run starts. */
export function beginQueuedRunEdit(ref: ThreadRef, edit: QueuedRunEdit) {
  queuedRunEdits.begin(threadKey(ref), edit, {
    runs: makeQueuedRunsAtom({
      threadId: ref.threadId,
      snapshot: threadEnvironment.snapshotAtom(ref.environmentId),
      detailStatus: environmentThreadDetails.statusAtom(ref),
      runs: Atom.make(
        (get) => get(environmentThreadDetails.quietThreadAtom(ref))?.projection.runs ?? null,
      ),
    }),
    onRunLeftQueue: () => {},
  });
}

export function endQueuedRunEdit(ref: ThreadRef) {
  queuedRunEdits.end(threadKey(ref));
}

/** Drops one of the queued message's attachments from the edit; saving sends the rest. */
export function removeQueuedRunEditAttachment(ref: ThreadRef, attachmentId: string) {
  queuedRunEdits.update(threadKey(ref), (edit) => ({
    ...edit,
    existingAttachments: edit.existingAttachments.filter(
      (attachment) => attachment.id !== attachmentId,
    ),
  }));
}

/**
 * Saves the composer's text over the queued message, its kept attachments followed by `added`;
 * resolves an error to show, or null.
 */
export async function saveQueuedRunEdit(
  ref: ThreadRef,
  text: string,
  added: ReadonlyArray<ChatAttachment> = [],
): Promise<string | null> {
  const key = threadKey(ref);
  const edit = queuedRunEdits.get(key);
  if (edit === null) return null;
  const attachments = [...edit.existingAttachments, ...added];
  if (text.trim().length === 0 && attachments.length === 0) {
    return mNow(msg("A queued message cannot be left empty."));
  }
  if (attachments.length > PROVIDER_SEND_TURN_MAX_ATTACHMENTS) {
    return mNow(
      msg`Remove attachments until there are at most ${{ max: PROVIDER_SEND_TURN_MAX_ATTACHMENTS }}.`,
    );
  }
  const finish = queuedRunEdits.startSave(key);
  if (finish === null) return null;
  const result = await runAtomCommand(appAtomRegistry, threadEnvironment.editQueuedRun, {
    environmentId: ref.environmentId,
    input: {
      threadId: ref.threadId,
      runId: edit.runId,
      text: restoreAttachmentOnlyBootstrapPrompt(trimMessageText(text), attachments.length > 0),
      ...(edit.followsThreadSelection ? {} : { modelSelection: edit.modelSelection }),
      edit: { messageId: edit.messageId, attachments },
    },
  });
  if (result._tag === "Success") {
    finish(true);
    return null;
  }
  return finish(false)
    ? mNow(msg("It may have already started. Your edit is still in the composer."))
    : null;
}
