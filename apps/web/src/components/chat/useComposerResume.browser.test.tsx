import { EnvironmentId, ProviderInstanceId, RunId, ThreadId } from "@yunoo/contracts";
import type { AtomCommandResult } from "@yunoo/client-runtime/state/runtime";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";

const state = vi.hoisted(() => ({
  startedTurn: null as ReturnType<typeof deferred<unknown>> | null,
  sent: [] as Array<object>,
  failing: false,
}));

vi.mock(import("../../state/use-orchestration-command"), async (importOriginal) => ({
  ...(await importOriginal()),
  useOrchestrationCommand: (() => async (value: { readonly input: object }) => {
    state.sent.push(value.input);
    state.startedTurn?.resolve(value.input);
    return state.failing
      ? AsyncResult.failure(Cause.fail(new Error("not connected")))
      : AsyncResult.success(undefined);
  }) as never,
}));

import { render } from "../../../test/render";
import type { ComposerHandleRef } from "../../composerHandleContext";
import { useComposerResume } from "./useComposerResume";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
}

function setup() {
  const startedTurn = deferred<unknown>();
  state.startedTurn = startedTurn;
  state.sent = [];
  state.failing = false;
  return { startedTurn };
}

const threadA = ThreadId.make("thread:a");
const threadAModel = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.5" };
const threadBModel = { instanceId: ProviderInstanceId.make("claudeAgent"), model: "claude-opus" };

function composerShowing(selectedModelSelection: typeof threadAModel) {
  return { getSendContext: () => ({ selectedModelSelection }) } as never;
}

function ResumeButton(props: {
  readonly composerRef: ComposerHandleRef;
  readonly persistSettings: () => Promise<AtomCommandResult<void, unknown>>;
  readonly queueOnly?: boolean;
  readonly onError?: (error: string | null) => void;
}) {
  const { onResume } = useComposerResume({
    environmentId: EnvironmentId.make("environment:test"),
    routeThreadKey: "environment:test:thread:a",
    currentRouteThreadKeyRef: { current: "environment:test:thread:a" },
    activeThread: { id: threadA, runtimeMode: "approval-required" } as never,
    resumableRunId: props.queueOnly ? null : RunId.make("run:interrupted"),
    hasHeldQueuedRuns: props.queueOnly === true,
    canResume: true,
    isSendBusy: false,
    isRevertingCheckpoint: false,
    threadDetailLoading: false,
    activeEnvironmentUnavailable: false,
    runtimeMode: "full-access",
    localCheckoutBranchMismatch: null,
    composerRef: props.composerRef,
    persistThreadSettingsForNextTurn: props.persistSettings,
    clearUsageLimitsFor: () => undefined,
    scrollToEnd: () => undefined,
    setThreadError: (_threadId, error) => props.onError?.(error),
  });
  return (
    <button type="button" onClick={() => void onResume()}>
      Resume
    </button>
  );
}

it("continues on the resumed thread's model after the composer moves to another thread", async () => {
  const { startedTurn } = setup();
  const settingsPersisted = deferred<AtomCommandResult<void, unknown>>();
  // ChatView keeps one composer across thread routes, so its ref follows navigation.
  const composerRef: ComposerHandleRef = { current: composerShowing(threadAModel) };
  await using screen = await render(
    <ResumeButton composerRef={composerRef} persistSettings={() => settingsPersisted.promise} />,
  );

  await screen.getByRole("button", { name: "Resume" }).click();
  composerRef.current = composerShowing(threadBModel);
  settingsPersisted.resolve(AsyncResult.success(undefined));

  expect(await startedTurn.promise).toMatchObject({
    threadId: threadA,
    manualContinuationOfRunId: "run:interrupted",
    modelSelection: threadAModel,
  });
});

it("saves the access on screen before it releases a held queue", async () => {
  setup();
  await using screen = await render(
    <ResumeButton
      queueOnly
      composerRef={{ current: composerShowing(threadAModel) }}
      persistSettings={async () => AsyncResult.success(undefined)}
    />,
  );

  await screen.getByRole("button", { name: "Resume" }).click();

  await expect
    .poll(() => state.sent)
    .toMatchObject([{ threadId: threadA, runtimeMode: "full-access" }, { threadId: threadA }]);
});

it("keeps the queue held when the access on screen cannot be saved", async () => {
  setup();
  state.failing = true;
  const errors: Array<string | null> = [];
  await using screen = await render(
    <ResumeButton
      queueOnly
      composerRef={{ current: composerShowing(threadAModel) }}
      persistSettings={async () => AsyncResult.success(undefined)}
      onError={(error) => errors.push(error)}
    />,
  );

  await screen.getByRole("button", { name: "Resume" }).click();

  await expect.poll(() => errors).toEqual([null, "not connected"]);
  expect(state.sent).toMatchObject([{ runtimeMode: "full-access" }]);
});
