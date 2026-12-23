import { type AutomationSummary, type EnvironmentId, WS_METHODS } from "@yunoo/contracts";
import type { Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import { createEnvironmentRpcQueryAtomFamily } from "./runtime.ts";

/** An automation with the environment it runs on: ids are unique within one. */
export interface EnvironmentAutomation {
  readonly environmentId: EnvironmentId;
  readonly automation: AutomationSummary;
}

/** The automations of each environment, read again every half minute for how their runs went. */
export function createAutomationEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  return {
    list: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:automations:list",
      tag: WS_METHODS.automationsList,
      refreshIntervalMs: 30_000,
    }),
  };
}
