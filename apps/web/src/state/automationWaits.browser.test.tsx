import { RegistryContext } from "@effect/atom-react";
import {
  EnvironmentId,
  type ServerConfig,
  type WorkflowRun,
  type WorkflowRunsSnapshot,
} from "@yunoo/contracts";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import { AsyncResult, AtomRegistry } from "effect/reactivity";
import { expect, it } from "vite-plus/test";

import { render } from "../../test/render";
import { useAutomationWaits } from "./automations";
import { environmentPresentations, environmentSummaries } from "./presentation";
import { serverEnvironment } from "./server";

const LAPTOP = EnvironmentId.make("laptop");
const run = (runId: string, extra: Partial<WorkflowRun>): WorkflowRun => ({
  runId,
  workflow: "automation:a",
  version: 1,
  title: "a",
  status: "waiting",
  detail: null,
  result: null,
  pauses: 0,
  retired: false,
  resumesAt: null,
  parentRunId: null,
  parentStep: null,
  startedAt: "2026-12-20T09:00:00.000Z",
  updatedAt: "2026-12-20T09:00:00.000Z",
  endedAt: null,
  ...extra,
});
const snapshot: WorkflowRunsSnapshot = {
  workflows: [],
  questions: [],
  runs: [
    run("queued", { detail: "queue automation:a" }),
    run("asks", { detail: "asks study" }),
    run("blocked", { status: "paused" }),
    run("tries-again", { status: "paused", resumesAt: "2026-12-20T10:00:00.000Z" }),
    run("code", { workflow: "deps", detail: "asks study" }),
  ],
};

function Probe() {
  const { runs } = useAutomationWaits();
  return (
    <p>{[...runs].map(([id, held]) => `${id}: ${held.map((run) => run.runId).join(", ")}`)}</p>
  );
}

it.each([
  ["on", true, AsyncResult.success(snapshot), "laptop: asks, blocked"],
  ["on, with no list yet", true, AsyncResult.initial<WorkflowRunsSnapshot>(true), ""],
  // The last list it had is frozen: the runs that ask since are not in it.
  [
    "on, with a list that failed after it was read",
    true,
    AsyncResult.failureWithPrevious(Cause.die("gone"), {
      previous: Option.some(AsyncResult.success(snapshot)),
    }),
    "",
  ],
  ["off", false, AsyncResult.success(snapshot), ""],
])(
  "reads the runs that wait for their owner from the live list: automations %s",
  async (_name, automationsEnabled, live, said) => {
    const config = { settings: { automationsEnabled } } as ServerConfig;
    const registry = AtomRegistry.make({
      initialValues: [
        [environmentSummaries.connectedEnvironmentIdsAtom, [LAPTOP]],
        [environmentPresentations.serverConfigsAtom, new Map([[LAPTOP, config]])],
        [serverEnvironment.workflowsLive({ environmentId: LAPTOP, input: {} }), live],
      ],
    });
    await using screen = await render(
      <RegistryContext value={registry}>
        <Probe />
      </RegistryContext>,
    );
    expect(screen.container.textContent).toBe(said);
  },
);
