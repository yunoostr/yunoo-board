import {
  CommandId,
  EnvironmentId,
  NodeId,
  OrchestrationV2DispatchCommandError,
  ProviderSessionId,
  QUESTION_ALREADY_ANSWERED_MESSAGE,
  RuntimeRequestId,
  TurnItemId,
} from "@yunoo/contracts";
import { withClosedQuestionText } from "@yunoo/client-runtime/errors";
import { Cause } from "effect";
import { useLayoutEffect, useRef } from "react";
import { expect, it, vi } from "vite-plus/test";

const respond = vi.hoisted(() => vi.fn());
vi.mock(import("~/state/use-orchestration-command"), async (original) => ({
  ...(await original()),
  useOrchestrationCommand: () => respond,
}));
vi.mock(import("~/state/session"), async (original) => ({
  ...(await original()),
  readEnvironmentScope: () => true,
}));

import { act, render } from "../../../test/render";
import { makeThreadProjectionFixture } from "../../test-fixtures";
import { useAnswerSends } from "../../questionAnswers";
import { toastManager } from "../ui/toast";
import { usePendingThreadRequests } from "./usePendingThreadRequests";

const environmentId = EnvironmentId.make("env");
const requestId = RuntimeRequestId.make("request");
const setThreadError = vi.fn();

function questionProjection() {
  const projection = makeThreadProjectionFixture();
  const at = projection.updatedAt;
  return {
    ...projection,
    runtimeRequests: [
      {
        id: requestId,
        nodeId: NodeId.make("node"),
        providerTurnId: null,
        nativeRequestRef: null,
        kind: "user_input" as const,
        status: "pending" as const,
        responseCapability: { type: "message" as const },
        createdAt: at,
        resolvedAt: null,
      },
    ],
    turnItems: [
      {
        id: TurnItemId.make("item"),
        threadId: projection.thread.id,
        runId: null,
        nodeId: NodeId.make("node"),
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: 0,
        status: "waiting" as const,
        title: null,
        startedAt: at,
        completedAt: null,
        updatedAt: at,
        type: "user_input_request" as const,
        requestId,
        questions: [
          {
            id: "evening",
            header: "Evening",
            question: "Which evening?",
            options: [{ label: "Thursday", description: "Free" }],
          },
        ],
      },
    ],
  };
}

type ThreadProjection = Parameters<typeof usePendingThreadRequests>[0]["serverProjection"];

const projection = questionProjection();
let requests: ReturnType<typeof usePendingThreadRequests>;

function Probe({ serverProjection }: { serverProjection: ThreadProjection }) {
  const promptRef = useRef("");
  const composerRef = useRef(null);
  const state = usePendingThreadRequests({
    environmentId,
    activeThreadId: projection.thread.id,
    serverProjection,
    supportsQuestionAttachments: false,
    composerDraftTarget: { environmentId, threadId: projection.thread.id },
    setComposerDraftPrompt: () => {},
    promptRef,
    composerRef,
    setThreadError,
  });
  useLayoutEffect(() => {
    requests = state;
  });
  return null;
}

/** A question that was answered stays closed in the whole window: each test starts without any. */
function open(serverProjection: ThreadProjection = projection) {
  useAnswerSends.setState({}, true);
  return render(<Probe serverProjection={serverProjection} />);
}

const answer = () =>
  act(async () => {
    requests.onSelectActivePendingUserInputOption("evening", "Thursday");
    requests.onAdvanceActivePendingUserInput();
  });
const refusal = (message: string) =>
  Cause.fail(
    withClosedQuestionText(
      new OrchestrationV2DispatchCommandError({
        commandId: CommandId.make("respond"),
        commandType: "runtime-request.respond",
        message,
      }),
    ),
  );

it("sends one answer, even while the answered card is still on screen", async () => {
  respond.mockReset().mockResolvedValue({ _tag: "Success" });
  await using _screen = await open();
  await answer();
  await vi.waitFor(() => expect(respond).toHaveBeenCalledTimes(1));
  await answer();
  expect(respond).toHaveBeenCalledTimes(1);
  expect(requests.activePendingIsResponding).toBe(true);
});

it("says that another window answered first, without an error", async () => {
  setThreadError.mockReset();
  respond
    .mockReset()
    .mockResolvedValue({ _tag: "Failure", cause: refusal(QUESTION_ALREADY_ANSWERED_MESSAGE) });
  const toast = vi.spyOn(toastManager, "add");
  await using _screen = await open();
  await answer();
  expect(toast.mock.calls).toEqual([[{ type: "info", title: QUESTION_ALREADY_ANSWERED_MESSAGE }]]);
  expect(setThreadError).not.toHaveBeenCalled();
  expect(requests.activePendingIsResponding).toBe(true);
  toast.mockRestore();
});

it("lets the user try again after an answer that did not go", async () => {
  setThreadError.mockReset();
  respond
    .mockReset()
    .mockResolvedValue({ _tag: "Failure", cause: refusal("The provider is disabled.") });
  await using _screen = await open();
  await answer();
  expect(setThreadError).toHaveBeenLastCalledWith(
    projection.thread.id,
    "The provider is disabled.",
  );
  expect(requests.activePendingIsResponding).toBe(false);
  await answer();
  expect(respond).toHaveBeenCalledTimes(2);
});

it("sends only a refusal while the text of an approval has not arrived", async () => {
  respond.mockReset().mockResolvedValue({ _tag: "Success" });
  const early = {
    ...projection,
    runtimeRequests: projection.runtimeRequests.map((request) => ({
      ...request,
      kind: "command" as const,
      responseCapability: {
        type: "live" as const,
        providerSessionId: ProviderSessionId.make("session"),
      },
    })),
    turnItems: [],
  };
  await using _screen = await open(early);
  await act(async () => {
    await requests.onRespondToApproval(requestId, "accept");
    await requests.onRespondToApproval(requestId, "acceptForSession");
  });
  expect(respond).not.toHaveBeenCalled();
  await act(async () => {
    await requests.onRespondToApproval(requestId, "decline");
  });
  expect(respond).toHaveBeenCalledExactlyOnceWith({
    environmentId,
    input: { threadId: projection.thread.id, requestId, decision: "decline" },
  });
});
