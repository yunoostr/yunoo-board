import type { EnvironmentThreadShell } from "@yunoo/client-runtime/state/shell";
import {
  EnvironmentId,
  type OrchestrationV2Notification,
  type OrchestrationV2ThreadQueueHold,
  ThreadId,
} from "@yunoo/contracts";
import * as DateTime from "effect/DateTime";
import { AsyncResult } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import { makeThreadFixture } from "../../test-fixtures";

const state = vi.hoisted(() => ({
  shell: null as EnvironmentThreadShell | null,
  interrupt: vi.fn(),
}));

vi.mock("../../state/entities", () => ({ useThreadShell: () => state.shell }));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => state.interrupt }));
vi.mock("../../state/threads", () => ({ threadEnvironment: { interruptTurn: {} } }));
vi.mock("../ThreadStatusIndicators", () => ({ ThreadRowLeadingStatus: () => null }));

import { ChildThreadControls, ChildThreadReportRow } from "./ChildThreadReport";

const environmentId = EnvironmentId.make("env");
const main = ThreadId.make("bot-main:hugo:1");
const child = ThreadId.make("thread:keyboard");

function launched(fields: Partial<EnvironmentThreadShell> = {}, spawnedBy = main) {
  const thread = makeThreadFixture({ environmentId, id: child, title: "Keyboard" });
  state.shell = {
    ...thread,
    source: { ...thread.source, spawnedBy: { threadId: spawnedBy } },
    ...fields,
  };
}

const row = (outcome: OrchestrationV2Notification["outcome"], onOpenThread = vi.fn()) => (
  <ChildThreadReportRow
    environmentId={environmentId}
    parentThreadId={main}
    childThreadId={child}
    outcome={outcome}
    detail={"Page Up and Page Down: 10 years or 1?\nMore context"}
    onOpenThread={onOpenThread}
    fallback={<p>fallback</p>}
  />
);

it("says a launched thread waits for you, and Reply opens it", async () => {
  launched({ hasPendingUserInput: true });
  const onOpenThread = vi.fn();
  await using screen = await render(row("updated", onOpenThread));
  await expect.element(screen.getByText("Keyboard is waiting for you")).toBeVisible();
  // The first line of the question, after its title.
  await expect.element(screen.getByText("· Page Up and Page Down: 10 years or 1?")).toBeVisible();
  await screen.getByRole("button", { name: "Reply" }).click();
  expect(onOpenThread).toHaveBeenCalledWith(child);
});

it("no longer says it waits once nothing waits in the thread", async () => {
  launched();
  await using screen = await render(row("updated"));
  await expect.element(screen.getByText("Keyboard was waiting for you")).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Open" })).toBeVisible();
});

it.each([
  ["completed", "Keyboard finished"],
  ["failed", "Keyboard failed"],
] as const)("reports a %s thread", async (outcome, label) => {
  launched();
  await using screen = await render(row(outcome));
  await expect.element(screen.getByText(label)).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Open" })).toBeVisible();
});

it("leaves a notice about another thread's child to the work log", async () => {
  launched({}, ThreadId.make("thread:other"));
  await using screen = await render(row("completed"));
  await expect.element(screen.getByText("fallback")).toBeVisible();
});

it("stops a launched thread while it runs, and offers no Stop once it ended", async () => {
  state.interrupt.mockReset().mockResolvedValue(AsyncResult.success(undefined));
  const running = {
    status: "running",
    activeRunId: null,
    providerInstanceId: makeThreadFixture().providerInstanceId,
    providerName: null,
    lastError: null,
    updatedAt: "2026-12-21T10:00:00.000Z",
  } as const;
  launched({ runtime: running });
  {
    await using screen = await render(
      <ChildThreadControls environmentId={environmentId} threadId={child} />,
    );
    await screen.getByRole("button", { name: "Stop Keyboard" }).click();
    expect(state.interrupt).toHaveBeenCalledWith({ environmentId, input: { threadId: child } });
  }
  launched({ runtime: { ...running, status: "completed" } });
  await using screen = await render(
    <ChildThreadControls environmentId={environmentId} threadId={child} />,
  );
  await expect
    .element(screen.getByRole("button", { name: "Stop Keyboard" }))
    .not.toBeInTheDocument();
});

it("says a launched thread is queued and stops it before it starts", async () => {
  state.interrupt.mockReset().mockResolvedValue(AsyncResult.success(undefined));
  const queued = (hold: OrchestrationV2ThreadQueueHold) => {
    launched();
    state.shell = {
      ...state.shell!,
      source: {
        ...state.shell!.source,
        queue: { queuedAt: DateTime.makeUnsafe("2026-12-28T10:00:00.000Z"), waitsFor: [], hold },
      },
    };
  };
  queued({ type: "place" });
  {
    await using screen = await render(
      <ChildThreadControls environmentId={environmentId} threadId={child} />,
    );
    await expect.element(screen.getByText("Queued")).toBeVisible();
    await screen.getByRole("button", { name: "Stop Keyboard" }).click();
    expect(state.interrupt).toHaveBeenCalledWith({ environmentId, input: { threadId: child } });
  }
  // Out of the queue: nothing left to stop.
  queued({ type: "removed" });
  await using screen = await render(
    <ChildThreadControls environmentId={environmentId} threadId={child} />,
  );
  await expect
    .element(screen.getByRole("button", { name: "Stop Keyboard" }))
    .not.toBeInTheDocument();
});
