import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { WorkflowMovedOnError, type WorkflowRun, type WorkflowStep } from "@yunoo/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { beforeEach, expect, it, vi } from "vite-plus/test";

const { Children, server } = vi.hoisted(() => ({
  Children: ({ children }: { children?: ReactNode }) => <>{children}</>,
  server: {
    status: "cancelled" as WorkflowRun["status"],
    canClose: true,
    hasMovedOn: false,
    asked: [] as Array<unknown>,
    refresh: vi.fn(),
    alert: vi.fn(),
  },
}));

vi.mock("react-native", () => ({ View: Children, ScrollView: Children }));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock("@react-navigation/native", () => ({
  StackActions: { replace: vi.fn() },
  useNavigation: () => ({ goBack: vi.fn(), dispatch: vi.fn() }),
}));
vi.mock("@effect/atom-react", () => ({ useAtomValue: () => true }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children?: ReactNode }) => <p>{children}</p>,
}));
vi.mock("../../components/ui/Button", () => ({
  Button: (props: { label: string; disabled?: boolean; onPress: () => void }) => (
    <button disabled={props.disabled} onClick={props.onPress}>
      {props.label}
    </button>
  ),
}));
vi.mock("../../components/ui/Dialog", () => ({ alert: server.alert }));
vi.mock("../../components/ui/ScreenContent", () => ({ ScreenContent: Children }));
vi.mock("../../components/ui/SheetHeader", () => ({ SheetHeader: () => null }));
vi.mock("../../state/session", () => ({ useEnvironmentSessionId: () => null }));
vi.mock("../../state/entities", () => ({
  useEnvironmentServerConfig: () => ({
    environment: { capabilities: { workflowStepStopped: server.canClose } },
  }),
}));
vi.mock("../../state/server", () => ({
  serverEnvironment: {
    workflowsLive: () => "live",
    workflowRun: () => "run",
    sayWorkflowStepStopped: { permissionAtom: () => null },
  },
}));
vi.mock("../../state/query", () => ({
  useEnvironmentQuery: (asked: string) => {
    const shown = { ...run, status: server.status };
    const data =
      asked === "live"
        ? { workflows: [], runs: [shown], questions: [] }
        : { run: shown, steps: [study], children: [], references: [] };
    return { data, error: null, refresh: server.refresh };
  },
}));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand:
    () =>
    async ({ input }: { input: unknown }) => {
      server.asked.push(input);
      return server.hasMovedOn
        ? AsyncResult.failure(Cause.fail(new WorkflowMovedOnError({})))
        : AsyncResult.success(undefined);
    },
}));
vi.mock("./WorkflowStepCard", async () => {
  const { buildWorkflowFeed, buildWorkflowTimeline } =
    await import("@yunoo/client-runtime/workflows");
  return {
    BeatCard: (props: { close: ReactNode }) => props.close,
    Card: Children,
    Facts: () => null,
    reportFailure: vi.fn(),
    useWorkflowThreadOpener: () => () => null,
    workflowRunFeedOf: (node: { run: WorkflowRun }, detail: { steps: WorkflowStep[] }) =>
      buildWorkflowFeed(
        buildWorkflowTimeline({
          run: node.run,
          steps: detail.steps,
          children: [],
          questions: [],
          nowMs: 0,
        }),
      ),
  };
});

import { WorkflowStepSheet } from "./WorkflowStepSheet";

const AT = "2026-12-24T09:00:00.000Z";
const run: WorkflowRun = {
  runId: "run-1",
  workflow: "study",
  version: 1,
  title: "Study",
  status: "cancelled",
  detail: null,
  result: null,
  pauses: 0,
  retired: false,
  resumesAt: null,
  parentRunId: null,
  parentStep: null,
  startedAt: AT,
  updatedAt: AT,
  endedAt: AT,
};
const study: WorkflowStep = {
  name: "study",
  kind: "agent",
  status: "failed",
  attempts: 1,
  detail: null,
  failure: { code: "mayStillWork", name: "Studio", unsure: true },
  threadId: null,
  environmentId: null,
  result: null,
  said: null,
  startedAt: AT,
  endedAt: AT,
};

const shown = () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const page = document.createElement("div");
  const root = createRoot(page);
  const params = { environmentId: "env-1", runId: "run-1", step: "study" };
  act(() => root.render(<WorkflowStepSheet route={{ params }} />));
  const close = () => page.querySelector("button");
  return { close, [Symbol.dispose]: () => act(() => root.unmount()) };
};

beforeEach(() => {
  Object.assign(server, { status: "cancelled", canClose: true, hasMovedOn: false });
  server.asked.length = 0;
  server.refresh.mockClear();
  server.alert.mockClear();
});

it("closes a step in doubt once, on its owner's word", async () => {
  using screen = shown();
  expect(screen.close()?.textContent).toBe("The work has stopped, close the step");
  await act(async () => {
    screen.close()!.click();
    screen.close()!.click();
  });
  expect(server.asked).toEqual([{ runId: "run-1", step: "study" }]);
  expect(server.refresh).toHaveBeenCalledOnce();
  expect(server.alert).not.toHaveBeenCalled();
});

it("says that the step was closed meanwhile", async () => {
  server.hasMovedOn = true;
  using screen = shown();
  await act(async () => screen.close()!.click());
  expect(server.alert).toHaveBeenCalledWith(
    "Could not close the step",
    expect.stringMatching(/^This step was closed already/),
  );
  expect(server.refresh).toHaveBeenCalled();
});

it("offers no close to a server that knows none, nor of a run under way", () => {
  server.canClose = false;
  {
    using screen = shown();
    expect(screen.close()).toBeNull();
  }
  Object.assign(server, { canClose: true, status: "running" });
  using screen = shown();
  expect(screen.close()).toBeNull();
});
