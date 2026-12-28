import {
  EnvironmentId,
  WORKFLOW_RUN_CUT_OFF,
  WorkflowMovedOnError,
  type WorkflowQuestion,
  WorkflowRequestError,
  type WorkflowRun,
  type WorkflowStep,
  type WorkflowStepFailure,
} from "@yunoo/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult, Atom } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { ToastProvider } from "../ui/toast";
import { WorkflowRunFeed } from "./WorkflowRunFeed";

const server = vi.hoisted(() => ({
  detail: null as unknown,
  error: null as string | null,
  isPending: false,
  hasMovedOn: false,
  isHeld: false,
  asked: [] as Array<unknown>,
  refresh: vi.fn(),
  confirm: vi.fn(async () => true),
  /** Whether it takes its owner's word that a step has stopped. */
  canClose: true,
}));
const allowed = Atom.make(true);

vi.mock(import("../../confirmDialog"), async (original) => ({
  ...(await original()),
  requestConfirmDialog: server.confirm,
}));
vi.mock(import("../../state/server"), async (original) => {
  const actual = await original();
  const command = (name: string) => ({ name, permissionAtom: () => allowed }) as never;
  return {
    ...actual,
    serverEnvironment: {
      ...actual.serverEnvironment,
      workflowRun: (() => "run") as never,
      resumeWorkflowRun: command("resume"),
      cancelWorkflowRun: command("cancel"),
      sayWorkflowStepStopped: command("close"),
      answerWorkflowQuestion: command("answer"),
    },
  };
});
vi.mock(import("../../state/entities"), async (original) => ({
  ...(await original()),
  useServerConfigs: () =>
    new Map([
      ["laptop", { environment: { capabilities: { workflowStepStopped: server.canClose } } }],
    ]) as never,
}));
vi.mock(import("../../state/query"), async (original) => ({
  ...(await original()),
  useEnvironmentQuery: ((asked: string | null) => ({
    data: asked === "run" ? server.detail : null,
    error: asked === "run" ? server.error : null,
    isPending: server.isPending,
    refresh: server.refresh,
  })) as never,
}));
vi.mock(import("../../state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: ((command: { readonly name?: string }) =>
    async ({ input }: { readonly input: unknown }) => {
      server.asked.push({ what: command.name, input });
      if (server.isHeld) {
        return AsyncResult.failure(
          Cause.fail(new WorkflowRequestError({ message: "No.", isStuck: true })),
        );
      }
      return server.hasMovedOn
        ? AsyncResult.failure(Cause.fail(new WorkflowMovedOnError({})))
        : AsyncResult.success(undefined);
    }) as never,
}));

const PAUSED_AT = "2026-12-24T09:01:00.000Z";
const run: WorkflowRun = {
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
const failedOn = (failure: WorkflowStepFailure) => {
  const step: WorkflowStep = {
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
  };
  return { run, steps: [step], children: [], references: [], questions: [] };
};
const unsure = failedOn({ code: "unavailable", service: "linear", unsure: true });
const view = (shown: WorkflowRun, questions: ReadonlyArray<WorkflowQuestion> = []) => (
  <ToastProvider>
    <WorkflowRunFeed
      environmentId={EnvironmentId.make("laptop")}
      node={{ run: shown, children: [], questions } as never}
      parent={null}
      shownTab={null}
      onSelect={() => {}}
      onOpenThread={() => {}}
      onOpenReference={() => {}}
    />
  </ToastProvider>
);
const feed = ({
  detail = unsure,
  hasMovedOn = false,
  shown = run,
  questions = [],
  error = null,
  isPending = false,
}: {
  readonly detail?:
    | (Omit<typeof unsure, "steps"> & { readonly steps: ReadonlyArray<WorkflowStep> })
    | null;
  readonly hasMovedOn?: boolean;
  readonly shown?: WorkflowRun;
  readonly questions?: ReadonlyArray<WorkflowQuestion>;
  readonly error?: string | null;
  readonly isPending?: boolean;
} = {}) => {
  Object.assign(server, { detail, hasMovedOn, error, isPending, asked: [] });
  server.refresh.mockClear();
  return render(view(shown, questions));
};

it("warns beside its button that a step may have written already", async () => {
  await using screen = await feed();
  await expect.element(screen.getByText(/Look in Linear before you resume/)).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Resume" })).toBeEnabled();
});

it("says what a service refused, in its words", async () => {
  await using screen = await feed({
    detail: failedOn({ code: "refused", service: "github", said: "Body is too long" }),
  });
  await expect
    .element(screen.getByText(/^GitHub refused this step, .* asks for the same thing again/))
    .toBeVisible();
  await expect.element(screen.getByText("GitHub says: “Body is too long”")).toBeVisible();
});

it("says what became of a write in place of the error, which it keeps folded", async () => {
  await using screen = await feed();
  const error = screen.getByText("Could not comment on the issue");
  await expect
    .element(screen.getByText("Linear did not say whether this went through.", { exact: true }))
    .toBeVisible();
  await expect.element(error).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Technical details" }));
  await expect.element(error).toBeVisible();
});

it("says the error of a step nothing more is known of", async () => {
  await using screen = await feed({ detail: failedOn({ code: "failed" }) });
  await expect.element(screen.getByText("Could not comment on the issue").first()).toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: "Technical details" }))
    .not.toBeInTheDocument();
});

const beforePause = {
  ...unsure,
  run: { ...run, status: "running" as const, updatedAt: "2026-12-24T09:00:30.000Z" },
  steps: unsure.steps.map((step) => ({ ...step, status: "running" as const, endedAt: null })),
};
const pausedBefore = {
  ...unsure,
  run: { ...run, updatedAt: "2026-12-24T09:00:30.000Z" },
};
it.each([
  { read: "while its steps are read", detail: null, error: null, isPending: true },
  { read: "when its steps were never read", detail: null, error: "No answer.", isPending: false },
  { read: "on steps from before the pause", detail: beforePause, error: null, isPending: false },
  { read: "on the steps of an earlier pause", detail: pausedBefore, error: null, isPending: false },
  { read: "when reading them again failed", detail: beforePause, error: "Gone.", isPending: false },
])("does not offer to resume $read", async ({ read: _read, ...state }) => {
  await using screen = await feed(state);
  await expect.element(screen.getByRole("button", { name: "Resume" })).toBeDisabled();
  const unread = screen.getByText(/^What stopped this run could not be read yet/);
  if (state.isPending) return expect.element(unread).not.toBeInTheDocument();
  await expect.element(unread).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(server.refresh).toHaveBeenCalledTimes(1);
  // Stopped, it is the pause on screen, and not whatever the older steps were at.
  await userEvent.click(screen.getByRole("button", { name: "Stop" }));
  await expect
    .poll(() => server.asked)
    .toEqual([{ what: "cancel", input: { runId: "run-1", pausedAt: PAUSED_AT } }]);
});

it("says of a run cut off that resuming does the cut step again, and of no step that failed", async () => {
  const cut = { ...run, detail: WORKFLOW_RUN_CUT_OFF };
  const [step] = unsure.steps;
  const steps: ReadonlyArray<WorkflowStep> = [
    { ...step!, name: "read", status: "completed", detail: null, failure: undefined },
    { ...step!, status: "running", detail: null, failure: undefined, endedAt: null },
  ];
  await using screen = await feed({ detail: { ...unsure, run: cut, steps }, shown: cut });
  await expect
    .element(screen.getByText(/a step that was cut off is done again from its beginning/).last())
    .toBeVisible();
  await expect.element(screen.getByText(WORKFLOW_RUN_CUT_OFF)).not.toBeInTheDocument();
  await expect.element(screen.getByText(/^Only the failed step runs again/)).toHaveLength(0);
  // The step itself says so too, and no longer counts its time.
  await expect.element(screen.getByText("cut off", { exact: true }).first()).toBeVisible();
  await expect.element(screen.getByText(/^running/)).toHaveLength(0);
  await expect.element(screen.getByRole("button", { name: "Resume" })).toBeEnabled();
  await expect.element(screen.getByRole("button", { name: "Stop" })).toBeEnabled();
});

it("resumes on the steps of its pause, though reading them again failed", async () => {
  await using screen = await feed({ error: "No answer." });
  await expect.element(screen.getByText(/Look in Linear before you resume/)).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Resume" }));
  await expect
    .poll(() => server.asked)
    .toEqual([
      { what: "resume", input: { runId: "run-1", pausedAt: PAUSED_AT, isDoubtShown: true } },
    ]);
});

it("resumes and stops the pause on screen, and says when the run had left it", async () => {
  await using screen = await feed({ hasMovedOn: true });
  await userEvent.click(screen.getByRole("button", { name: "Resume" }));
  await expect
    .element(page.getByText(/^The run had already moved on, so it was not resumed/))
    .toBeVisible();
  expect(server.refresh).toHaveBeenCalledTimes(1);
  await userEvent.click(screen.getByRole("button", { name: "Stop" }));
  await expect
    .element(page.getByText(/^The run had already moved on, so it was not stopped/))
    .toBeVisible();
  const input = { runId: "run-1", pausedAt: PAUSED_AT };
  expect(server.asked).toEqual([
    { what: "resume", input: { ...input, isDoubtShown: true } },
    { what: "cancel", input },
  ]);
});

it("asks whether the step is done where nothing else can tell", async () => {
  await using screen = await feed({
    detail: failedOn({ code: "unavailable", service: "linear", unsure: true, skippable: true }),
  });
  await expect.element(screen.getByText(/if it is already done, go on without/)).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Resume" })).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "It is already done, go on" }));
  await userEvent.click(screen.getByRole("button", { name: "Do the step again" }));
  const input = { runId: "run-1", pausedAt: PAUSED_AT, isDoubtShown: true };
  await expect
    .poll(() => server.asked)
    .toEqual([
      { what: "resume", input: { ...input, isStepDone: true } },
      { what: "resume", input },
    ]);
});

it("stops a run at work as it is", async () => {
  const working = { ...run, status: "running" as const, updatedAt: "2026-12-24T09:02:00.000Z" };
  await using screen = await feed({
    detail: { run: working, steps: [], children: [], references: [], questions: [] },
    shown: working,
  });
  await userEvent.click(screen.getByRole("button", { name: "Stop" }));
  await expect.poll(() => server.asked).toEqual([{ what: "cancel", input: { runId: "run-1" } }]);
});

it.each([
  ["completed", 1],
  ["cancelled", 0],
] as const)(
  "tells a run that had ended by itself from one it stopped: %s",
  async (status, says) => {
    const working = { ...run, status: "running" as const };
    await using screen = await feed({
      detail: { run: working, steps: [], children: [], references: [], questions: [] },
      shown: working,
    });
    // Asked about no pause, the server answers as if it had stopped the run.
    await userEvent.click(screen.getByRole("button", { name: "Stop" }));
    await expect.poll(() => server.asked).toEqual([{ what: "cancel", input: { runId: "run-1" } }]);
    await screen.rerender(view({ ...working, status, endedAt: "2026-12-24T09:02:00.000Z" }));
    await expect.element(screen.getByRole("button", { name: "Stop" })).not.toBeInTheDocument();
    await expect.element(screen.getByText(/^The run had already ended/)).toHaveLength(says);
  },
);

it("shows the pause a run came to while its stop was being confirmed", async () => {
  const working = { ...run, status: "running" as const };
  const answer = Promise.withResolvers<boolean>();
  server.confirm.mockReturnValueOnce(answer.promise);
  await using screen = await feed({
    detail: { run: working, steps: [], children: [], references: [], questions: [] },
    shown: working,
  });
  await userEvent.click(screen.getByRole("button", { name: "Stop" }));
  server.detail = unsure;
  await screen.rerender(view(run));
  await expect.element(screen.getByRole("button", { name: "Resume" })).toBeVisible();
  answer.resolve(true);
  await expect
    .element(page.getByText(/^The run had already moved on, so it was not stopped/))
    .toBeVisible();
  expect(server.asked).toEqual([]);
});

it("says that a run ended while its stop was being confirmed", async () => {
  const working = { ...run, status: "running" as const };
  const answer = Promise.withResolvers<boolean>();
  server.confirm.mockReturnValueOnce(answer.promise);
  await using screen = await feed({
    detail: { run: working, steps: [], children: [], references: [], questions: [] },
    shown: working,
  });
  await userEvent.click(screen.getByRole("button", { name: "Stop" }));
  await screen.rerender(view({ ...working, status: "completed", endedAt: PAUSED_AT }));
  await expect.element(screen.getByRole("button", { name: "Stop" })).not.toBeInTheDocument();
  answer.resolve(true);
  await expect.element(screen.getByText(/^The run had already ended/)).toBeVisible();
});

const doubtful = (status: WorkflowRun["status"] = "cancelled") => {
  const {
    run: paused,
    steps,
    ...rest
  } = failedOn({
    code: "mayStillWork",
    name: "Studio",
    unsure: true,
  });
  const cancelled = { ...paused, status, detail: null, endedAt: PAUSED_AT };
  const other = { ...steps[0]!, name: "other", failure: undefined };
  return {
    detail: { ...rest, run: cancelled, steps: [{ ...steps[0]!, kind: "agent" as const }, other] },
    shown: cancelled,
  };
};
const CLOSE = { name: "The work has stopped, close the step" };

it("opens on the step in doubt of a cancelled run, and closes that one", async () => {
  await using screen = await feed(doubtful());
  await expect
    .element(screen.getByText(/^Studio has not confirmed that this step stopped/).last())
    .toBeVisible();
  await userEvent.click(screen.getByRole("button", CLOSE));
  await expect
    .poll(() => server.asked)
    .toEqual([{ what: "close", input: { runId: "run-1", step: "ask" } }]);
});

it("says that the step was closed meanwhile", async () => {
  await using screen = await feed({ ...doubtful(), hasMovedOn: true });
  await userEvent.click(screen.getByRole("button", CLOSE));
  await expect.element(page.getByText(/^This step was closed already/)).toBeVisible();
  expect(server.refresh).toHaveBeenCalledTimes(1);
});

it("offers no close to a server that knows none", async () => {
  server.canClose = false;
  try {
    await using screen = await feed(doubtful());
    await expect.element(screen.getByText(/^Studio has not confirmed/).last()).toBeVisible();
    await expect.element(screen.getByRole("button", CLOSE)).not.toBeInTheDocument();
  } finally {
    server.canClose = true;
  }
});

const waiting = { ...run, status: "waiting" as const };
const question = {
  runId: run.runId,
  name: "publish",
  request: { title: "Publish 1.2?", choices: ["Publish", "Wait"] },
  askedAt: PAUSED_AT,
  thread: null,
};
const asking = {
  detail: { run: waiting, steps: [], children: [], references: [], questions: [question] },
  shown: waiting,
  questions: [question],
} as never;

it.each(["with its steps", "before they are read"])(
  "a paused run that asks shows how to resume it once, beside its question, %s",
  async (when) => {
    const paused = { ...run, detail: WORKFLOW_RUN_CUT_OFF };
    const [step] = unsure.steps;
    const steps: ReadonlyArray<WorkflowStep> = [
      { ...step!, name: "read", status: "completed", detail: null, failure: undefined },
      {
        ...step!,
        name: question.name,
        kind: "ask",
        status: "running",
        detail: null,
        failure: undefined,
        endedAt: null,
      },
    ];
    const detail = when === "with its steps" ? { ...unsure, run: paused, steps } : null;
    await using screen = await feed({ detail, shown: paused, questions: [question] });
    await expect.element(screen.getByRole("button", { name: "Publish" })).toBeVisible();
    await expect.element(screen.getByText(/goes on once it is resumed too/)).toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Resume" })).toHaveLength(1);
    await expect.element(screen.getByRole("button", { name: "Resume" })).toBeVisible();
    await screen.rerender(view({ ...paused, status: "waiting", detail: "asks ok" }, [question]));
    await expect.element(screen.getByText(/goes on once it is resumed too/)).toHaveLength(0);
    await expect.element(screen.getByRole("button", { name: "Publish" })).toBeVisible();
  },
);

it("says in the question, whole, why its run cannot take the answer now", async () => {
  server.isHeld = true;
  try {
    await using screen = await feed(asking);
    const publish = screen.getByRole("button", { name: "Publish", exact: true });
    await publish.click();
    await expect
      .element(screen.getByRole("alert"))
      .toHaveTextContent(
        "Your answer was not taken: this run cannot go on, because the version of the workflow it follows is not loaded. Its file may be broken or gone, or workflow files may be turned off. The question stays open: answer it once the workflow is back, or stop the run.",
      );
    await expect.element(publish).toBeEnabled();
  } finally {
    server.isHeld = false;
  }
});

it("keeps a reason typed and not sent when its run is left, and drops it once sent", async () => {
  const reason = { name: "Reason for Publish 1.2?" };
  {
    await using screen = await feed(asking);
    await screen.getByRole("button", { name: "Add a reason" }).click();
    await screen.getByRole("textbox", reason).fill("Not on a Friday");
  }
  {
    await using screen = await feed(asking);
    await expect.element(screen.getByRole("textbox", reason)).toHaveValue("Not on a Friday");
    await screen.getByRole("button", { name: "Wait" }).click();
    await expect.element(screen.getByRole("textbox", reason)).not.toBeInTheDocument();
  }
});
