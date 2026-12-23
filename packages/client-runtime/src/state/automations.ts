import { type AutomationSummary, type EnvironmentId, WS_METHODS } from "@yunoo/contracts";
import type { Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import { createEnvironmentRpcCommand, createEnvironmentRpcQueryAtomFamily } from "./runtime.ts";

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
    get: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:automations:get",
      tag: WS_METHODS.automationsGet,
    }),
    create: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:automations:create",
      tag: WS_METHODS.automationsCreate,
    }),
    updateDraft: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:automations:update-draft",
      tag: WS_METHODS.automationsUpdateDraft,
    }),
    publish: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:automations:publish",
      tag: WS_METHODS.automationsPublish,
    }),
    setEnabled: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:automations:set-enabled",
      tag: WS_METHODS.automationsSetEnabled,
    }),
    runNow: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:automations:run-now",
      tag: WS_METHODS.automationsRunNow,
    }),
  };
}
