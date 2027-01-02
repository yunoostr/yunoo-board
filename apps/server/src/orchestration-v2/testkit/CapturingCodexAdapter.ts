import {
  MessageId,
  type ModelSelection,
  type OrchestrationV2ProviderFailure,
  type OrchestrationV2ProviderSession,
  type OrchestrationV2ProviderThread,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderThreadId,
  ProviderTurnId,
  type ThreadId,
  TurnItemId,
} from "@yunoo/contracts";
import * as EffectAcpErrors from "@yunoo/effect-acp/errors";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";

import * as CodexAdapterV2 from "../Adapters/CodexAdapterV2.ts";
import * as ProviderAdapter from "@yunoo/provider-core/server/ProviderAdapter";

/** A turn the adapter was asked to run: its thread and the text the provider got. */
export interface CapturedTurn {
  readonly threadId: ThreadId;
  readonly providerThreadId: ProviderThreadId;
  readonly text: string;
}

const driver = ProviderDriverKind.make("codex");
const instanceId = ProviderInstanceId.make("codex");
/** In the id of a native session opened to replace another. */
const REPLACED = ":replaced:";

const unimplemented = (detail: string) =>
  Effect.fail(new ProviderAdapter.ProviderAdapterProtocolError({ driver, detail }));

/**
 * A Codex-shaped adapter that records every turn's input text and completes
 * each turn at once with `response`. For tests of what a provider is sent.
 */
export const makeCapturingCodexAdapter = (
  capturedTurns: Ref.Ref<ReadonlyArray<CapturedTurn>>,
  options: {
    readonly response: string;
    readonly modelSelection: ModelSelection;
    /**
     * Holds each turn open until this completes or it is interrupted, so a test can act mid-turn.
     * The turn fails with what this returns.
     */
    readonly holdTurn?: Effect.Effect<void | OrchestrationV2ProviderFailure>;
    /** What the provider does with a message that joins a held turn; it takes it by default. */
    readonly steerTurn?: ProviderAdapter.ProviderAdapterV2SessionRuntime["steerTurn"];
    /** Runs once the provider has the prompt, before it reports the turn. */
    readonly beforeTurnReported?: (threadId: ThreadId) => Effect.Effect<void>;
    /** Every native session but one opened to replace it is gone when its turn starts. */
    readonly loseNativeSessions?: boolean;
    /** No session opens: the agent is signed out. */
    readonly refuseSessions?: boolean;
  },
) =>
  ({
    instanceId,
    driver,
    getCapabilities: () => Effect.succeed(CodexAdapterV2.CodexProviderCapabilitiesV2),
    planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" }),
    openSession: (sessionInput) =>
      Effect.gen(function* () {
        if (options.refuseSessions === true) {
          return yield* new ProviderAdapter.ProviderAdapterOpenSessionError({
            driver,
            providerSessionId: sessionInput.providerSessionId,
            requiresSignIn: true,
          });
        }
        const events = yield* PubSub.unbounded<ProviderAdapter.ProviderAdapterV2Event>();
        const now = yield* DateTime.now;
        const providerSession: OrchestrationV2ProviderSession = {
          id: sessionInput.providerSessionId,
          driver,
          providerInstanceId: instanceId,
          status: "ready",
          cwd: sessionInput.runtimePolicy.cwd ?? process.cwd(),
          model: options.modelSelection.model,
          capabilities: CodexAdapterV2.CodexProviderCapabilitiesV2,
          createdAt: now,
          updatedAt: now,
          lastError: null,
        };
        const providerTurnUpdate = (
          turnInput: ProviderAdapter.ProviderAdapterV2TurnInput,
          status: "running" | "completed" | "interrupted" | "failed",
          startedAt: DateTime.Utc,
          completedAt: DateTime.Utc | null,
        ): ProviderAdapter.ProviderAdapterV2Event => ({
          type: "provider_turn.updated",
          driver,
          providerTurn: {
            id: ProviderTurnId.make(`provider-turn:${turnInput.threadId}:${turnInput.runOrdinal}`),
            providerThreadId: turnInput.providerThread.id,
            nodeId: turnInput.rootNodeId,
            runAttemptId: turnInput.attemptId,
            nativeTurnRef: {
              driver,
              nativeId: `native-turn:${turnInput.threadId}:${turnInput.runOrdinal}`,
              strength: "strong",
            },
            ordinal: turnInput.runOrdinal,
            status,
            startedAt,
            completedAt,
          },
        });
        const held = new Map<ProviderTurnId, ProviderAdapter.ProviderAdapterV2TurnInput>();
        const finishTurn = (
          turnInput: ProviderAdapter.ProviderAdapterV2TurnInput,
          status: "completed" | "interrupted" = "completed",
          failure: OrchestrationV2ProviderFailure | null = null,
        ) =>
          Effect.gen(function* () {
            const eventTime = yield* DateTime.now;
            const providerTurnId = ProviderTurnId.make(
              `provider-turn:${turnInput.threadId}:${turnInput.runOrdinal}`,
            );
            const messageId = MessageId.make(
              `message:${turnInput.threadId}:${turnInput.runOrdinal}:assistant`,
            );
            yield* PubSub.publishAll(events, [
              providerTurnUpdate(
                turnInput,
                failure === null ? status : "failed",
                eventTime,
                eventTime,
              ),
              {
                type: "message.updated",
                driver,
                message: {
                  id: messageId,
                  threadId: turnInput.threadId,
                  runId: turnInput.runId,
                  nodeId: turnInput.rootNodeId,
                  role: "assistant",
                  text: options.response,
                  attachments: [],
                  streaming: false,
                  createdBy: "agent",
                  creationSource: "provider",
                  createdAt: eventTime,
                  updatedAt: eventTime,
                },
              },
              {
                type: "turn_item.updated",
                driver,
                turnItem: {
                  id: TurnItemId.make(
                    `turn-item:${turnInput.threadId}:${turnInput.runOrdinal}:assistant`,
                  ),
                  threadId: turnInput.threadId,
                  runId: turnInput.runId,
                  nodeId: turnInput.rootNodeId,
                  providerThreadId: turnInput.providerThread.id,
                  providerTurnId,
                  nativeItemRef: null,
                  parentItemId: null,
                  ordinal: turnInput.runOrdinal * 100 + 1,
                  status: "completed",
                  title: null,
                  startedAt: eventTime,
                  completedAt: eventTime,
                  updatedAt: eventTime,
                  type: "assistant_message",
                  messageId,
                  text: options.response,
                  streaming: false,
                },
              },
              {
                type: "turn.terminal",
                driver,
                providerThreadId: turnInput.providerThread.id,
                providerTurnId,
                runOrdinal: turnInput.runOrdinal,
                ...(failure === null
                  ? { status, failure: null }
                  : {
                      status: "failed" as const,
                      failure,
                      failureItemOrdinal: turnInput.runOrdinal * 100 + 2,
                    }),
                threadDisposition: "reusable",
              },
            ] satisfies ReadonlyArray<ProviderAdapter.ProviderAdapterV2Event>);
          });
        return {
          instanceId,
          driver,
          providerSessionId: sessionInput.providerSessionId,
          providerSession,
          events: Stream.fromPubSub(events),
          ensureThread: (threadInput) =>
            Effect.gen(function* () {
              const createdAt = yield* DateTime.now;
              // Never the id of the session it replaces, not even one a killed server opened.
              const replaced =
                threadInput.forceNewNativeThread === true
                  ? `${REPLACED}${(yield* Ref.get(capturedTurns)).length}`
                  : "";
              const nativeThreadId = `${driver}:${threadInput.threadId}${replaced}`;
              return {
                id: ProviderThreadId.make(`provider-thread:${nativeThreadId}`),
                driver,
                providerInstanceId: instanceId,
                providerSessionId: sessionInput.providerSessionId,
                appThreadId: threadInput.threadId,
                ownerNodeId: null,
                nativeThreadRef: {
                  driver,
                  nativeId: nativeThreadId,
                  strength: "strong",
                },
                nativeConversationHeadRef: null,
                status: "idle",
                firstRunOrdinal: null,
                lastRunOrdinal: null,
                handoffIds: [],
                forkedFrom: null,
                createdAt,
                updatedAt: createdAt,
              } satisfies OrchestrationV2ProviderThread;
            }),
          resumeThread: ({ providerThread }) => Effect.succeed(providerThread),
          startTurn: (turnInput) =>
            Effect.gen(function* () {
              if (
                options.loseNativeSessions === true &&
                turnInput.providerThread.nativeThreadRef?.nativeId?.includes(REPLACED) !== true
              ) {
                return yield* new ProviderAdapter.ProviderAdapterTurnStartError({
                  driver,
                  threadId: turnInput.threadId,
                  providerThreadId: turnInput.providerThread.id,
                  runId: turnInput.runId,
                  cause: new EffectAcpErrors.AcpInputStreamEndedError(),
                });
              }
              yield* Ref.update(capturedTurns, (turns) => [
                ...turns,
                {
                  threadId: turnInput.threadId,
                  providerThreadId: turnInput.providerThread.id,
                  text: turnInput.message.text,
                },
              ]);
              yield* options.beforeTurnReported?.(turnInput.threadId) ?? Effect.void;
              if (options.holdTurn !== undefined) {
                // Ends the turn later, as a live provider does; startTurn returns now.
                // Until then the turn is running, so Stop and steering can target it.
                yield* PubSub.publish(
                  events,
                  providerTurnUpdate(turnInput, "running", yield* DateTime.now, null),
                );
                const id = ProviderTurnId.make(
                  `provider-turn:${turnInput.threadId}:${turnInput.runOrdinal}`,
                );
                held.set(id, turnInput);
                yield* Effect.forkDetach(
                  options.holdTurn.pipe(
                    Effect.flatMap((failure) =>
                      held.delete(id)
                        ? finishTurn(turnInput, "completed", failure ?? null)
                        : Effect.void,
                    ),
                  ),
                );
                return;
              }
              yield* finishTurn(turnInput);
            }),
          steerTurn: options.steerTurn ?? (() => Effect.void),
          interruptTurn: ({ providerTurnId }) =>
            Effect.suspend(() => {
              const turnInput = held.get(providerTurnId);
              held.delete(providerTurnId);
              return turnInput === undefined ? Effect.void : finishTurn(turnInput, "interrupted");
            }),
          respondToRuntimeRequest: () => Effect.void,
          readThreadSnapshot: () => unimplemented("readThreadSnapshot unused in this test"),
          rollbackThread: () => unimplemented("rollbackThread unused in this test"),
          forkThread: () => unimplemented("forkThread unused in this test"),
        };
      }),
  }) satisfies ProviderAdapter.ProviderAdapterV2["Service"];
