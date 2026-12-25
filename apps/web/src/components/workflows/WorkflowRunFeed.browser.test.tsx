import {
  EnvironmentId,
  WorkflowMovedOnError,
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
  hasMovedOn: false,
  asked: [] as Array<unknown>,
  refresh: vi.fn(),
  confirm: vi.fn(async () => true),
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
    },
  };
});
vi.mock(import("../../state/query"), async (original) => ({
  ...(await original()),
  useEnvironmentQuery: ((asked: string | null) => ({
    data: asked === "run" ? server.detail : null,
    error: null,
    isPending: false,
    refresh: server.refresh,
  })) as never,
}));
vi.mock(import("../../state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: ((command: { readonly name?: string }) =>
    async ({ input }: { readonly input: unknown }) => {
      server.asked.push({ what: command.name, input });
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
const feed = ({
  detail = unsure,
  hasMovedOn = false,
  shown = run,
}: {
  readonly detail?:
    | (Omit<typeof unsure, "steps"> & { readonly steps: ReadonlyArray<WorkflowStep> })
    | null;
  readonly hasMovedOn?: boolean;
  readonly shown?: WorkflowRun;
} = {}) => {
  Object.assign(server, { detail, hasMovedOn, asked: [] });
  server.refresh.mockClear();
  return render(
    <ToastProvider>
      <WorkflowRunFeed
        environmentId={EnvironmentId.make("laptop")}
        node={{ run: shown, children: [], questions: [] } as never}
        parent={null}
        shownTab={null}
        onSelect={() => {}}
        onOpenThread={() => {}}
        onOpenReference={() => {}}
      />
    </ToastProvider>,
  );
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

it("offers to resume only once it knows what to warn about", async () => {
  await using screen = await feed({ detail: null });
  await expect.element(screen.getByRole("button", { name: "Resume" })).toBeDisabled();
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
    { what: "resume", input },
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
  const input = { runId: "run-1", pausedAt: PAUSED_AT };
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
