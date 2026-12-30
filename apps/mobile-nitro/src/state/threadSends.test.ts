import { approvalTextShown } from "@yunoo/client-runtime/state/approval-text-arrival";
import type {
  ThreadPendingApproval,
  ThreadPendingUserInput,
} from "@yunoo/client-runtime/state/thread-requests";
import { EnvironmentId, RunId, RuntimeRequestId, ThreadId } from "@yunoo/contracts";
import { Atom } from "effect/reactivity";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  alert: vi.fn(),
  runAtomCommand: vi.fn(),
  resumeThread: vi.fn(),
  resumableRunId: vi.fn(),
  uuids: 0,
  approvals: [] as ReadonlyArray<ThreadPendingApproval>,
  runs: [] as Array<{
    readonly id: string;
    readonly userMessageId: string;
    readonly manualContinuationOfRunId: string;
    readonly status: string;
  }>,
  config: null as null | {
    readonly environment: { readonly capabilities: { readonly unsentRunRetry: boolean } };
  },
}));

vi.mock("../i18n/messages.ts", () => ({ m: String }));
vi.mock("../platform/native.ts", () => ({ randomUUID: () => `uuid-${++mocks.uuids}` }));
vi.mock("../ui/uikit.ts", () => ({ alert: mocks.alert }));
vi.mock("./server.ts", () => ({
  serverEnvironment: { configValueAtom: () => Atom.make(() => mocks.config) },
}));
vi.mock("./threads.ts", () => ({
  threadEnvironment: {},
  environmentThreadDetails: {
    pendingRequestsAtom: () => Atom.make(() => ({ approvals: mocks.approvals, userInputs: [] })),
    threadAtom: () => Atom.make({ projection: { thread: {}, runs: mocks.runs, turnItems: [] } }),
    queueWorkflowAtom: () => Atom.make(null),
  },
}));
vi.mock("@yunoo/client-runtime/state/resume-thread", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@yunoo/client-runtime/state/resume-thread")>()),
  resumeThread: mocks.resumeThread,
}));
vi.mock("@yunoo/client-runtime/state/runtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@yunoo/client-runtime/state/runtime")>()),
  runAtomCommand: mocks.runAtomCommand,
  isAtomCommandInterrupted: () => false,
  squashAtomCommandFailure: (result: { readonly error: Error }) => result.error,
}));
vi.mock("@yunoo/client-runtime/errors", () => ({
  thrownErrorMessage: (error: Error) => error.message,
  isClosedQuestionError: (error: Error) => error.name === "Closed",
}));
vi.mock("@yunoo/client-runtime/state/thread-execution", () => ({
  deriveThreadRuntime: () => null,
  deriveResumableRunId: mocks.resumableRunId,
}));

import { appAtomRegistry } from "./registry.ts";
import {
  dismissUserInput,
  respondingRequestsAtom,
  respondToApproval,
  submitUserInput,
} from "./threadRequests.ts";
import { resumeThreadRun } from "./threadRun.ts";

const ref = { environmentId: EnvironmentId.make("env"), threadId: ThreadId.make("thread") };
const success = { _tag: "Success" as const };
const failure = (name: string) => ({
  _tag: "Failure" as const,
  error: Object.assign(new Error("why"), { name }),
});

let nextRequest = 0;
const question = (): ThreadPendingUserInput => ({
  requestId: RuntimeRequestId.make(`request-${++nextRequest}`),
  createdAt: "2026-01-01T00:00:00.000Z",
  responseCapability: "live",
  dismissible: true,
  questions: [
    {
      id: "size",
      header: "Size",
      question: "Which size?",
      options: [{ label: "Small", description: "Small" }],
      multiSelect: false,
      required: false,
    },
  ],
});
const locked = (request: ThreadPendingUserInput) =>
  appAtomRegistry.get(respondingRequestsAtom)[request.requestId] === true;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.config = null;
  mocks.runs = [];
});

describe("a question", () => {
  it("is answered once, even after the answer landed", async () => {
    const request = question();
    mocks.runAtomCommand.mockResolvedValue(success);
    await Promise.all([submitUserInput(ref, request), submitUserInput(ref, request)]);
    await submitUserInput(ref, request);
    await dismissUserInput(ref, request);
    expect(mocks.runAtomCommand).toHaveBeenCalledTimes(1);
    expect(mocks.alert).not.toHaveBeenCalled();
  });

  it("stays closed when another answer came first", async () => {
    const request = question();
    mocks.runAtomCommand.mockResolvedValue(failure("Closed"));
    await submitUserInput(ref, request);
    expect(mocks.alert).toHaveBeenCalledExactlyOnceWith("why", "");
    expect(locked(request)).toBe(true);
  });

  it("can be answered again when the answer did not get through", async () => {
    const request = question();
    mocks.runAtomCommand.mockResolvedValue(failure("Offline"));
    await submitUserInput(ref, request);
    expect(mocks.alert).toHaveBeenCalledExactlyOnceWith("Failed to submit user input.", "why");
    expect(locked(request)).toBe(false);
  });
});

describe("answering an approval", () => {
  it("only refuses it until its text has arrived, and allows it a moment after", async () => {
    using clock = vi.spyOn(performance, "now").mockReturnValue(1000);
    mocks.runAtomCommand.mockResolvedValue(success);
    const requestId = RuntimeRequestId.make("early");
    const written: ThreadPendingApproval = {
      requestId,
      requestKind: "command",
      createdAt: "2026-01-01T00:00:00.000Z",
      responseCapability: "live",
    };
    const early: ThreadPendingApproval = { ...written, detailPending: true };
    const sent = () => mocks.runAtomCommand.mock.calls.map(([, , { input }]) => input.decision);

    mocks.approvals = [early];
    approvalTextShown(early);
    await respondToApproval(ref, requestId, "accept");
    await respondToApproval(ref, requestId, "acceptForSession");
    expect(sent()).toEqual([]);
    await respondToApproval(ref, requestId, "decline");
    expect(sent()).toEqual(["decline"]);

    mocks.approvals = [written];
    approvalTextShown(written);
    await respondToApproval(ref, requestId, "accept");
    expect(sent()).toEqual(["decline"]);
    clock.mockReturnValue(1500);
    await respondToApproval(ref, requestId, "accept");
    expect(sent()).toEqual(["decline", "accept"]);
  });
});

describe("resuming a run", () => {
  it("sends once until another run takes over", async () => {
    mocks.resumeThread.mockResolvedValue(success);
    mocks.resumableRunId.mockReturnValue(RunId.make("first"));
    await Promise.all([resumeThreadRun(ref, null), resumeThreadRun(ref, null)]);
    await resumeThreadRun(ref, null);
    expect(mocks.resumeThread).toHaveBeenCalledTimes(1);

    mocks.resumableRunId.mockReturnValue(RunId.make("second"));
    await resumeThreadRun(ref, null);
    expect(mocks.resumeThread).toHaveBeenCalledTimes(2);
  });

  it("releases a continuation held in the queue, and sends again once it is taken out", async () => {
    mocks.resumeThread.mockResolvedValue(success);
    mocks.resumableRunId.mockReturnValue(RunId.make("held"));
    await resumeThreadRun(ref, null);
    const continuation = {
      id: "continuation",
      userMessageId: `uuid-${mocks.uuids}`,
      manualContinuationOfRunId: "held",
    };
    const steps = () => mocks.resumeThread.mock.calls.map(([input]) => input.step.type);

    mocks.runs = [{ ...continuation, status: "queued" }];
    await resumeThreadRun(ref, null);
    await resumeThreadRun(ref, null);
    expect(steps()).toEqual(["continue", "release", "release"]);

    mocks.runs = [{ ...continuation, status: "cancelled" }];
    await Promise.all([resumeThreadRun(ref, null), resumeThreadRun(ref, null)]);
    expect(steps()).toEqual(["continue", "release", "release", "continue"]);
  });

  it("offers itself again after a failure", async () => {
    mocks.resumeThread.mockResolvedValue(failure("Offline"));
    mocks.resumableRunId.mockReturnValue(RunId.make("third"));
    await resumeThreadRun(ref, null);
    await resumeThreadRun(ref, null);
    expect(mocks.resumeThread).toHaveBeenCalledTimes(2);
  });

  it("retries an unsent message only on a server that can tell", async () => {
    mocks.resumeThread.mockResolvedValue(failure("Offline"));
    mocks.resumableRunId.mockReturnValue(null);
    await resumeThreadRun(ref, null);
    expect(mocks.resumableRunId.mock.lastCall?.[2]).toBe(false);
    mocks.config = { environment: { capabilities: { unsentRunRetry: true } } };
    await resumeThreadRun(ref, null);
    expect(mocks.resumableRunId.mock.lastCall?.[2]).toBe(true);
  });
});
