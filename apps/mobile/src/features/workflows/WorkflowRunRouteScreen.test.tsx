import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { WorkflowRun, WorkflowStep, WorkflowStepFailure } from "@yunoo/contracts";
import { WORKFLOW_RUN_CUT_OFF, WorkflowMovedOnError } from "@yunoo/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { beforeEach, expect, it, vi } from "vite-plus/test";

const { Children, server } = vi.hoisted(() => ({
  Children: ({ children }: { children?: ReactNode }) => <>{children}</>,
  server: {
    run: null as WorkflowRun | null,
    steps: null as ReadonlyArray<WorkflowStep> | null,
    /** The run as its steps were read with, when that is not how it is listed. */
    readWith: null as WorkflowRun | null,
    error: null as string | null,
    isPending: false,
    hasMovedOn: false,
    asked: [] as Array<unknown>,
    pausedBelow: [] as Array<{ step: string; workflow: string; runId: string }>,
    refresh: vi.fn(),
    alert: vi.fn(),
  },
}));

vi.mock("react-native", () => ({ View: Children, Pressable: Children }));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock("@react-navigation/native", () => ({
  StackActions: { push: vi.fn() },
  useNavigation: () => ({ canGoBack: () => true, goBack: vi.fn(), dispatch: vi.fn() }),
}));
vi.mock("@effect/atom-react", () => ({ useAtomValue: () => true }));
vi.mock("../../components/RelativeTime", () => ({ RelativeTime: () => null }));
vi.mock("../../components/ui/AppBar", () => ({ AppBar: () => null }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children?: ReactNode }) => <p>{children}</p>,
  AppTextInput: () => null,
}));
vi.mock("../../components/ui/Button", () => ({
  Button: (props: { label: string; disabled?: boolean; onPress: () => void }) => (
    <button disabled={props.disabled} onClick={props.onPress}>
      {props.label}
    </button>
  ),
}));
vi.mock("../../components/ui/Dialog", () => ({ alert: server.alert }));
vi.mock("../../components/ui/EmptyState", () => ({ EmptyState: () => null }));
vi.mock("../../components/ui/ScreenScrollView", () => ({ ScreenScrollView: Children }));
vi.mock("../../lib/openExternalUrl", () => ({ tryOpenExternalUrl: vi.fn() }));
vi.mock("../../state/session", () => ({ useEnvironmentSessionId: () => null }));
vi.mock("../../state/server", () => ({
  serverEnvironment: {
    workflowsLive: () => "live",
    workflowRun: () => "run",
    resumeWorkflowRun: { name: "resume", permissionAtom: () => null },
    cancelWorkflowRun: { name: "cancel", permissionAtom: () => null },
    answerWorkflowQuestion: { name: "answer", permissionAtom: () => null },
  },
}));
vi.mock("../../state/query", () => ({
  useEnvironmentQuery: (asked: string | null) => ({
    data:
      asked === "live"
        ? { workflows: [], runs: [server.run], questions: [] }
        : asked === "run" && server.steps !== null
          ? {
              run: server.readWith ?? server.run,
              steps: server.steps,
              children: [],
              references: [],
              pausedBelow: server.pausedBelow,
            }
          : null,
    error: asked === "run" ? server.error : null,
    isPending: server.isPending,
    refresh: server.refresh,
  }),
}));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand:
    ({ name }: { name: string }) =>
    async ({ input }: { input: unknown }) => {
      server.asked.push({ what: name, input });
      return server.hasMovedOn
        ? AsyncResult.failure(Cause.fail(new WorkflowMovedOnError({})))
        : AsyncResult.success(undefined);
    },
}));
vi.mock("./WorkflowStepCard", async () => {
  const { buildWorkflowFeed, buildWorkflowTimeline } =
    await import("@yunoo/client-runtime/workflows");
  return {
    Card: Children,
    Facts: () => null,
    plain: (text: string) => text,
    reportFailure: (title: string, result: { _tag: string }) => {
      if (result._tag === "Failure") server.alert(title, "failed");
    },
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
vi.mock("./WorkflowChip", () => ({ WORKFLOW_TONE_CLASS: {}, WorkflowChip: () => null }));
vi.mock("./WorkflowSubject", () => ({
  useWorkflowSubjectOpener: () => () => null,
  workflowSubjectLine: () => "",
}));
vi.mock("./WorkflowTimeline", () => ({
  WorkflowTimeline: (props: { pause: ReactNode; pausedText: (step: string) => string | null }) => (
    <>
      {props.pause}
      {props.pausedText("ask")}
    </>
  ),
}));

import { WorkflowRunRouteScreen } from "./WorkflowRunRouteScreen";

const PAUSED_AT = "2026-12-24T09:01:00.000Z";
const pausedRun: WorkflowRun = {
  runId: "run-1",
  workflow: "automation:1",
  version: 1,
  title: "Triage",
  status: "paused",
  detail: "Could not comment on the issue",
  result: null,
  pauses: 1,
  retired: false,
  resumesAt: null,
  parentRunId: null,
  parentStep: null,
  startedAt: "2026-12-24T09:00:00.000Z",
  updatedAt: PAUSED_AT,
  endedAt: null,
};
const failedStep = (failure: WorkflowStepFailure): WorkflowStep => ({
  name: "ask",
  kind: "step",
  status: "failed",
  attempts: 1,
  detail: "Could not comment on the issue",
  failure,
  threadId: null,
  environmentId: null,
  result: null,
  said: null,
  startedAt: "2026-12-24T09:00:00.000Z",
  endedAt: PAUSED_AT,
});

const shown = () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const page = document.createElement("div");
  const root = createRoot(page);
  const render = () =>
    act(() =>
      root.render(
        <WorkflowRunRouteScreen route={{ params: { environmentId: "env-1", runId: "run-1" } }} />,
      ),
    );
  render();
  const button = (label: string) =>
    [...page.querySelectorAll("button")].find((each) => each.textContent === label)!;
  return { page, button, render, [Symbol.dispose]: () => act(() => root.unmount()) };
};

beforeEach(() => {
  server.run = pausedRun;
  server.steps = [failedStep({ code: "unavailable", service: "linear", unsure: true })];
  Object.assign(server, { readWith: null, error: null, isPending: false });
  server.hasMovedOn = false;
  server.asked.length = 0;
  server.pausedBelow = [];
  server.refresh.mockClear();
  server.alert.mockClear();
});

it("warns beside its button that a step may have written already", () => {
  using screen = shown();
  expect(screen.page.textContent).toContain("Look in Linear before you resume");
  expect(screen.page.textContent).not.toContain("Could not comment on the issue");
  expect(screen.button("Resume now").disabled).toBe(false);
});

it("says what a service refused, in its words", () => {
  server.steps = [failedStep({ code: "refused", service: "linear", said: "Body is too long" })];
  using screen = shown();
  expect(screen.page.textContent).toContain("Linear refused this step, and nothing was written.");
  expect(screen.page.textContent).toContain("Linear says: “Body is too long”");
});

it("says under a step that the workflow it started is paused", () => {
  server.pausedBelow = [{ step: "ask", workflow: "build", runId: "run-2" }];
  using screen = shown();
  expect(screen.page.textContent).toContain(
    "The workflow “build”, started by this step, is paused. The automation goes on once it is resumed.",
  );
});

it("says one under the other the workflows a step waits for", () => {
  server.pausedBelow = [
    { step: "ask", workflow: "build", runId: "run-2" },
    { step: "ask", workflow: "notes", runId: "run-3" },
  ];
  using screen = shown();
  expect(screen.page.textContent).toContain(
    [
      "The workflow “build”, started by this step, is paused.",
      "The workflow “notes”, started by this step, is paused.",
      "The automation goes on once they are resumed.",
    ].join("\n"),
  );
});

it("says why a step stopped and where it can be corrected", () => {
  server.steps = [failedStep({ code: "missingItem", service: "linear", fixable: true })];
  using screen = shown();
  expect(screen.page.textContent).toContain("Could not comment on the issue");
  expect(screen.page.textContent).toContain("open this run from its automation, on a computer.");
  expect(screen.button("Resume now").disabled).toBe(false);
});

it("says of a run cut off that resuming it does the cut step again", () => {
  server.run = { ...pausedRun, detail: WORKFLOW_RUN_CUT_OFF };
  const { failure: _failure, ...step } = failedStep({ code: "failed" });
  server.steps = [{ ...step, status: "running", detail: null, endedAt: null }];
  using screen = shown();
  expect(screen.page.textContent).toContain("a step that was cut off is done again");
  expect(screen.page.textContent).not.toContain(WORKFLOW_RUN_CUT_OFF);
  expect(screen.button("Resume now").disabled).toBe(false);
});

it("says the error of a step nothing more is known of", () => {
  server.steps = [failedStep({ code: "failed" })];
  using screen = shown();
  expect(screen.page.textContent).toContain("Could not comment on the issue");
});

const beforePause = {
  ...pausedRun,
  status: "running" as const,
  updatedAt: "2026-12-24T09:00:30.000Z",
};
const unread = "What stopped this run could not be read yet";
it.each([
  { read: "when its steps were never read", steps: null, error: "No answer." },
  { read: "on steps from before the pause", readWith: beforePause },
  { read: "on an earlier pause", readWith: { ...beforePause, status: "paused" as const } },
  { read: "when reading them again failed", readWith: beforePause, error: "Gone." },
])("does not offer to resume $read", async ({ read: _read, ...state }) => {
  Object.assign(server, state);
  using screen = shown();
  expect(screen.button("Resume now").disabled).toBe(true);
  expect(screen.page.textContent).toContain(unread);
  expect(screen.page.textContent).not.toContain("Look in Linear before you resume");
  await act(async () => screen.button("Try again").click());
  expect(server.refresh).toHaveBeenCalledTimes(1);
});

it("says nothing yet while its steps are read", () => {
  Object.assign(server, { steps: null, isPending: true });
  using screen = shown();
  expect(screen.button("Resume now").disabled).toBe(true);
  expect(screen.page.textContent).not.toContain(unread);
});

it("resumes on the steps of its pause, though reading them again failed", () => {
  server.error = "No answer.";
  using screen = shown();
  expect(screen.page.textContent).toContain("Look in Linear before you resume");
  expect(screen.button("Resume now").disabled).toBe(false);
});

it("resumes the pause on screen, and says when the run had left it", async () => {
  using screen = shown();
  await act(async () => screen.button("Resume now").click());
  expect(server.asked).toEqual([
    { what: "resume", input: { runId: "run-1", pausedAt: PAUSED_AT, isDoubtShown: true } },
  ]);
  expect(server.alert).not.toHaveBeenCalled();

  server.hasMovedOn = true;
  await act(async () => screen.button("Resume now").click());
  expect(server.alert).toHaveBeenCalledWith(
    "Could not resume the run",
    expect.stringMatching(/^The run had already moved on, so it was not resumed/),
  );
  expect(server.refresh).toHaveBeenCalled();
});

it("asks whether the step is done where nothing else can tell", async () => {
  server.steps = [
    failedStep({ code: "unavailable", service: "linear", unsure: true, skippable: true }),
  ];
  using screen = shown();
  expect(screen.page.textContent).toContain("if it is already done, go on without");
  expect(screen.button("Resume now")).toBeUndefined();
  await act(async () => screen.button("It is already done, go on").click());
  await act(async () => screen.button("Do the step again").click());
  const input = { runId: "run-1", pausedAt: PAUSED_AT, isDoubtShown: true };
  expect(server.asked).toEqual([
    { what: "resume", input: { ...input, isStepDone: true } },
    { what: "resume", input },
  ]);
});

it.each([
  ["completed", true],
  ["cancelled", false],
] as const)(
  "tells a run that had ended by itself from one it stopped: %s",
  async (status, says) => {
    server.run = { ...pausedRun, status: "running" };
    using screen = shown();
    await act(async () => screen.button("Cancel run").click());
    server.run = { ...pausedRun, status, endedAt: "2026-12-24T09:02:00.000Z" };
    screen.render();
    // Asked about no pause, the server answers as if it had stopped the run.
    const buttons = server.alert.mock.calls[0]![2] as Array<{ text: string; onPress: () => void }>;
    await act(async () => buttons[1]!.onPress());
    expect(server.asked).toEqual([{ what: "cancel", input: { runId: "run-1" } }]);
    expect(screen.page.textContent.includes("The run had already ended")).toBe(says);
  },
);

it("shows the pause a run came to while its stop was being confirmed", async () => {
  server.run = { ...pausedRun, status: "running" };
  using screen = shown();
  await act(async () => screen.button("Cancel run").click());
  server.run = pausedRun;
  screen.render();
  const buttons = server.alert.mock.calls[0]![2] as Array<{ text: string; onPress: () => void }>;
  await act(async () => buttons[1]!.onPress());
  expect(server.asked).toEqual([]);
  expect(server.alert).toHaveBeenLastCalledWith(
    "Could not cancel the run",
    expect.stringMatching(/^The run had already moved on, so it was not stopped/),
  );
});

it("stops the pause the question was asked about, and a run at work as it is", async () => {
  server.hasMovedOn = true;
  const confirm = async () => {
    const buttons = server.alert.mock.calls[0]![2] as Array<{ text: string; onPress: () => void }>;
    await act(async () => buttons[1]!.onPress());
  };
  {
    using screen = shown();
    await act(async () => screen.button("Cancel run").click());
    await confirm();
    expect(server.alert).toHaveBeenLastCalledWith(
      "Could not cancel the run",
      expect.stringMatching(/^The run had already moved on, so it was not stopped/),
    );
  }
  server.hasMovedOn = false;
  server.alert.mockClear();
  server.run = { ...pausedRun, status: "running" };
  using screen = shown();
  await act(async () => screen.button("Cancel run").click());
  await confirm();
  expect(server.asked).toEqual([
    { what: "cancel", input: { runId: "run-1", pausedAt: PAUSED_AT } },
    { what: "cancel", input: { runId: "run-1" } },
  ]);
});
