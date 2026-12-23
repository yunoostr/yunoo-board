import { type AutomationInboxItem, type EnvironmentId, WS_METHODS } from "@yunoo/contracts";
import type { Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

/** A request of an automation with the environment it runs on: ids are unique within one. */
export interface EnvironmentAutomationItem {
  readonly environmentId: EnvironmentId;
  readonly item: AutomationInboxItem;
}

/** Still for the owner: an approval nobody answered, or a message not put away. */
export const isAutomationItemWaiting = (item: AutomationInboxItem) =>
  item.kind === "approval" ? item.outcome === null : item.doneAt === null;

/** An approval waits on the owner's decision; a message only tells them something. */
export const isAutomationDecision = (item: AutomationInboxItem) =>
  item.kind === "approval" && item.outcome === null;

/** What automations tell the owner or wait on them for, on each environment that runs them. */
export function createAutomationInboxEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  return {
    list: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:automations:inbox",
      tag: WS_METHODS.automationsInboxSubscribe,
    }),
    answer: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:automations:answer",
      tag: WS_METHODS.automationsAnswer,
    }),
    done: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:automations:inbox-done",
      tag: WS_METHODS.automationsInboxDone,
    }),
  };
}
