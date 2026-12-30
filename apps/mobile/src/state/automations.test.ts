import type { EnvironmentPresentation } from "@yunoo/client-runtime/connection";
import {
  AutomationId,
  type AutomationSummary,
  EnvironmentId,
  ScheduledTaskId,
} from "@yunoo/contracts";
import { expect, it, vi } from "vite-plus/test";

vi.mock("../connection/runtime", async () => {
  const { Layer } = await import("effect");
  const { Atom } = await import("effect/reactivity");
  return { connectionAtomRuntime: Atom.runtime(Layer.empty) };
});
vi.mock("./presentation", async () => {
  const { Atom } = await import("effect/reactivity");
  return {
    environmentIdsAtom: Atom.make([]),
    environmentPresentations: { presentationAtom: () => Atom.make(null) },
  };
});
vi.mock("./spaces", async () => {
  const { Atom } = await import("effect/reactivity");
  return { spaceViewAtom: Atom.make(null), useSpaceView: () => null };
});
vi.mock("./server", () => ({ serverEnvironment: { workflowsLive: () => null } }));

import { automationOfTask, automationsWithoutList } from "./automations";

const machine = (over: {
  readonly isOn?: boolean;
  readonly proposals?: boolean;
  readonly phase?: string;
  readonly config?: null;
  readonly mustUpdate?: boolean;
}) =>
  ({
    entry: over.mustUpdate === true ? { serverUpdateRequired: true } : {},
    connection: { phase: over.phase ?? "connected" },
    serverConfig:
      over.config === null
        ? null
        : {
            environment: { capabilities: { automationProposals: over.proposals } },
            settings: { automationsEnabled: over.isOn ?? true },
          },
  }) as unknown as EnvironmentPresentation;

it("tells a server that is too old from one that is off, away or not heard from yet", () => {
  expect(automationsWithoutList(machine({ proposals: true }))).toBeNull();
  expect(automationsWithoutList(machine({ proposals: true, isOn: false }))).toBe("off");
  expect(automationsWithoutList(machine({}))).toBe("outdated");
  // Refused at the door, it never said what it can do.
  expect(automationsWithoutList(machine({ config: null, mustUpdate: true }))).toBe("outdated");
  expect(automationsWithoutList(machine({ config: null, phase: "offline" }))).toBe("unanswered");
  expect(automationsWithoutList(machine({ config: null, phase: "connecting" }))).toBe("loading");
});

it("leads from a scheduled task to its automation only on a machine that says which", () => {
  const about = { environmentId: EnvironmentId.make("mac"), label: "Mac" };
  const summary = (id: string, extra: Partial<AutomationSummary> = {}): AutomationSummary => ({
    id: AutomationId.make(id),
    name: id,
    enabled: true,
    publishedVersion: 1,
    createdAt: "2026-12-20T09:00:00.000Z",
    updatedAt: "2026-12-20T09:00:00.000Z",
    ...extra,
  });
  const listed = (...automations: ReadonlyArray<AutomationSummary>) =>
    ({ ...about, kind: "listed", list: { automations }, isAway: false, isStale: false }) as const;
  const held = summary("a1", { task: ScheduledTaskId.make("one") });
  expect(automationOfTask(listed(summary("a0"), held), "one")).toBe(held);
  expect(automationOfTask(listed(summary("a0")), "one")).toBeUndefined();
  expect(automationOfTask({ ...about, kind: "off" }, "one")).toBeUndefined();
  expect(automationOfTask(null, "one")).toBeUndefined();
});
