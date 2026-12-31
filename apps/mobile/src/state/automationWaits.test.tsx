import { RegistryContext } from "@effect/atom-react";
import {
  type AutomationListResult,
  EnvironmentId,
  type WorkflowRun,
  type WorkflowRunsSnapshot,
} from "@yunoo/contracts";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, expect, it, vi } from "vite-plus/test";

vi.mock("../connection/runtime", async () => {
  const { Layer } = await import("effect");
  const { Atom } = await import("effect/reactivity");
  return { connectionAtomRuntime: Atom.runtime(Layer.empty) };
});
vi.mock("./presentation", async () => {
  const { Atom } = await import("effect/reactivity");
  const presentation = Atom.make({
    entry: { enabled: true, target: { label: "Mac" } },
    connection: { phase: "connected" },
    serverConfig: {
      environment: { capabilities: { automationProposals: true } },
      settings: { automationsEnabled: true },
    },
  });
  return {
    environmentIdsAtom: Atom.make(["mac"]),
    environmentPresentations: { presentationAtom: () => presentation },
  };
});
vi.mock("./automation-inbox", () => ({ useAutomationInbox: () => ({ waiting: [] }) }));
vi.mock("./code-workflows", () => ({ codeWorkflowCountAtom: null }));
vi.mock("./spaces", () => ({
  useSpaceView: () => ({ servers: new Map(), spaces: [], open: null }),
}));
vi.mock("./server", async () => {
  const { AsyncResult, Atom } = await import("effect/reactivity");
  const live = Atom.make(AsyncResult.initial());
  return { serverEnvironment: { workflowsLive: () => live } };
});

import { automationEnvironment, useAutomationWaits } from "./automations";
import { serverEnvironment } from "./server";

const MAC = EnvironmentId.make("mac");
const run = (runId: string, detail: string): WorkflowRun => ({
  runId,
  workflow: "automation:a",
  version: 1,
  title: "a",
  status: "waiting",
  detail,
  result: null,
  pauses: 0,
  retired: false,
  resumesAt: null,
  parentRunId: null,
  parentStep: null,
  startedAt: "2026-12-20T09:00:00.000Z",
  updatedAt: "2026-12-20T09:00:00.000Z",
  endedAt: null,
});
const read = AsyncResult.success<WorkflowRunsSnapshot>({
  workflows: [],
  questions: [],
  runs: [run("queued", "queue automation:a"), run("asks", "asks study")],
});

function Probe() {
  const { runs } = useAutomationWaits();
  return (
    <p>{[...runs].map(([id, held]) => `${id}: ${held.map(({ runId }) => runId).join(", ")}`)}</p>
  );
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

it.each([
  ["read", read, "mac: asks"],
  ["not read yet", AsyncResult.initial<WorkflowRunsSnapshot>(true), ""],
  // The last list it had is frozen: the runs that ask since are not in it.
  [
    "failed after it was read",
    AsyncResult.failureWithPrevious(Cause.die("gone"), { previous: Option.some(read) }),
    "",
  ],
])("knows the runs that wait for their owner from a live list %s", (_name, live, said) => {
  const about = { environmentId: MAC, input: {} };
  const registry = AtomRegistry.make({
    initialValues: [
      Atom.initialValue(
        automationEnvironment.list(about),
        AsyncResult.success<AutomationListResult>({ automations: [] }),
      ),
      Atom.initialValue(serverEnvironment.workflowsLive(about), live),
    ],
  });
  const page = document.createElement("div");
  const root = createRoot(page);
  act(() =>
    root.render(
      <RegistryContext value={registry}>
        <Probe />
      </RegistryContext>,
    ),
  );
  expect(page.textContent).toBe(said);
  act(() => root.unmount());
});
