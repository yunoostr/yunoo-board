import type { EnvironmentPresentation } from "@yunoo/client-runtime/connection";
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
vi.mock("./server", () => ({ serverEnvironment: { workflowsLive: () => null } }));

import { automationsWithoutList } from "./automations";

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
