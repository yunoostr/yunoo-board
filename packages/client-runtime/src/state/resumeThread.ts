import type {
  CancelQueuedRunInput,
  ResumeThreadQueueInput,
  SetThreadInteractionModeInput,
  SetThreadRuntimeModeInput,
  StartThreadTurnInput,
} from "../operations/index.ts";
import type { AtomCommandResult } from "./runtime.ts";
import type {
  EnvironmentId,
  MessageId,
  ModelSelection,
  OrchestrationV2ThreadProjection,
  ProviderInteractionMode,
  RunId,
  RuntimeMode,
  ThreadId,
} from "@yunoo/contracts";
import { latestRootProviderFailure } from "@yunoo/shared/orchestrationV2ThreadError";

type Command<Input, E> = (request: {
  readonly environmentId: EnvironmentId;
  readonly input: Input;
}) => Promise<AtomCommandResult<unknown, E>>;

/** A Resume that left. It is dropped once its command failed, or once a queue release is over. */
export interface ResumeClaim {
  /** The run it continues, null when it only releases the held queue. */
  readonly runId: RunId | null;
  /** The message of its continuation. */
  readonly messageId: MessageId;
}

export type ResumeStep =
  /** The last Resume is still on its way: another one would send the message twice. */
  | { readonly type: "wait" }
  /** `replaces` are queued continuations to take out first, so the run never gets a second one. */
  | {
      readonly type: "continue";
      readonly runId: RunId;
      readonly replaces: ReadonlyArray<RunId>;
    }
  | { readonly type: "release" };

/**
 * What a tap on Resume does now. The server can take a continuation and hold it in the queue, as
 * behind a worktree that was never set up. The run stays the one to resume then, so Resume only
 * releases that queue. The server refuses the release while the worktree is missing, and says why.
 */
export function nextResumeStep(
  projection: Pick<OrchestrationV2ThreadProjection, "runs" | "turnItems"> | null,
  resumableRunId: RunId | null,
  claim: ResumeClaim | null,
): ResumeStep {
  if (claim?.runId === null) return { type: "wait" };
  if (resumableRunId === null) return { type: "release" };
  const runs = projection?.runs ?? [];
  const continuations = runs.filter((run) => run.manualContinuationOfRunId === resumableRunId);
  if (
    claim?.runId === resumableRunId &&
    // Told by its message: an older continuation, since cancelled, says nothing of this one.
    !continuations.some((run) => run.userMessageId === claim.messageId)
  ) {
    return { type: "wait" };
  }
  const queued = continuations.filter((run) => run.status === "queued").map((run) => run.id);
  if (queued.length === 0) return { type: "continue", runId: resumableRunId, replaces: [] };
  // A usage limit keeps the queue closed until its run is continued.
  const source = runs.find((run) => run.id === resumableRunId) ?? null;
  return latestRootProviderFailure(source, projection?.turnItems ?? [])?.class === "usage_limit"
    ? { type: "continue", runId: resumableRunId, replaces: queued }
    : { type: "release" };
}

interface ShownAccess<E> {
  readonly thread: {
    readonly environmentId: EnvironmentId;
    readonly id: ThreadId;
    /** The access saved on the thread; null while it is not known. */
    readonly runtimeMode: RuntimeMode | null;
  };
  /** The access on screen, which the person may have changed since; null when it shows none. */
  readonly runtimeMode: RuntimeMode | null;
  readonly createdAt: string;
  readonly setRuntimeMode: Command<SetThreadRuntimeModeInput, E>;
}

/**
 * A run starts with the access saved on the thread, also from the queue, so the access on screen is
 * saved before anything can start one. Resolves to the failure, or null.
 */
async function saveShownAccess<E>(input: ShownAccess<E>) {
  const { thread, runtimeMode, createdAt } = input;
  if (runtimeMode === null || runtimeMode === thread.runtimeMode) return null;
  const saved = await input.setRuntimeMode({
    environmentId: thread.environmentId,
    input: { threadId: thread.id, runtimeMode, createdAt },
  });
  return saved._tag === "Failure" ? saved : null;
}

/** Releases a held queue, or sends its `runId` now, with the access on screen; nothing else is saved. */
export async function releaseThreadQueue<E>(
  input: ShownAccess<E> & {
    readonly runId?: RunId;
    readonly resumeQueue: Command<ResumeThreadQueueInput, E>;
  },
): Promise<AtomCommandResult<unknown, E>> {
  const { thread, runId } = input;
  return (
    (await saveShownAccess(input)) ??
    input.resumeQueue({
      environmentId: thread.environmentId,
      input: { threadId: thread.id, ...(runId === undefined ? {} : { runId }) },
    })
  );
}

/** Resolves to the first failed command's result, or the last successful one. */
export async function resumeThread<E>(input: {
  readonly thread: {
    readonly environmentId: EnvironmentId;
    readonly id: ThreadId;
    readonly runtimeMode: RuntimeMode;
    readonly interactionMode: ProviderInteractionMode;
  };
  readonly step: Exclude<ResumeStep, { readonly type: "wait" }>;
  readonly queueHeld: boolean;
  readonly runtimeMode: RuntimeMode;
  readonly interactionMode: ProviderInteractionMode;
  readonly modelSelection: ModelSelection | null;
  readonly messageId: MessageId;
  readonly createdAt: string;
  readonly setRuntimeMode: Command<SetThreadRuntimeModeInput, E>;
  readonly setInteractionMode: Command<SetThreadInteractionModeInput, E>;
  readonly cancelQueuedRun: Command<CancelQueuedRunInput, E>;
  readonly startTurn: Command<StartThreadTurnInput, E>;
  readonly resumeQueue: Command<ResumeThreadQueueInput, E>;
}): Promise<AtomCommandResult<unknown, E>> {
  const { thread, runtimeMode, interactionMode, createdAt } = input;
  const environmentId = thread.environmentId;
  const unsaved = await saveShownAccess(input);
  if (unsaved !== null) return unsaved;
  // The server holds the queue behind a stopped or usage-limited run until that run is continued.
  if (input.step.type === "continue") {
    // Only here: the phone has no choice of interaction mode, so releasing a queue with its default
    // would take the thread out of plan mode unseen.
    if (interactionMode !== thread.interactionMode) {
      const saved = await input.setInteractionMode({
        environmentId,
        input: { threadId: thread.id, interactionMode, createdAt },
      });
      if (saved._tag === "Failure") return saved;
    }
    for (const runId of input.step.replaces) {
      const cancelled = await input.cancelQueuedRun({
        environmentId,
        input: { threadId: thread.id, runId },
      });
      if (cancelled._tag === "Failure") return cancelled;
    }
    const continued = await input.startTurn({
      environmentId,
      input: {
        creationSource: "mobile",
        threadId: thread.id,
        manualContinuationOfRunId: input.step.runId,
        ...(input.modelSelection ? { modelSelection: input.modelSelection } : {}),
        message: {
          messageId: input.messageId,
          role: "user",
          text: "",
          attachments: [],
        },
        runtimeMode,
        interactionMode,
        dispatchMode: "start",
      },
    });
    if (continued._tag === "Failure" || !input.queueHeld) return continued;
  }
  return input.resumeQueue({ environmentId, input: { threadId: thread.id } });
}
