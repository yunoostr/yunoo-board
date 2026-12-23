import { useAtomValue } from "@effect/atom-react";
import {
  type EnvironmentAutomation,
  createAutomationEnvironmentAtoms,
} from "@yunoo/client-runtime/state/automations";
import type { EnvironmentId } from "@yunoo/contracts";
import { Atom } from "effect/reactivity";

import { connectionAtomRuntime } from "../connection/runtime";
import { automationEntriesAtom } from "./inbox";
import { environmentPresentations, environmentSummaries } from "./presentation";
import { environmentQueryDataAtom } from "./query";

export const automationEnvironment = createAutomationEnvironmentAtoms(connectionAtomRuntime);

/** Every automation of each connected server that has them on in Labs. */
const automationsAtom = Atom.make((get) => {
  const connected = get(environmentSummaries.connectedEnvironmentIdsAtom);
  const configs = get(environmentPresentations.serverConfigsAtom);
  const entries: Array<EnvironmentAutomation> = [];
  const environments: Array<EnvironmentId> = [];
  let loaded = true;
  for (const environmentId of connected) {
    if (configs.get(environmentId)?.settings.automationsEnabled !== true) continue;
    environments.push(environmentId);
    const list = automationEnvironment.list({ environmentId, input: {} });
    const state = get(environmentQueryDataAtom(list));
    if (state === null && get(list)._tag === "Initial") loaded = false;
    entries.push(
      ...(state?.automations ?? []).map((automation) => ({ environmentId, automation })),
    );
  }
  return { entries, environments, loaded };
}).pipe(Atom.withLabel("web-automations"));

/** The approval each automation waits on, by environment and automation. */
const waitingApprovalsAtom = Atom.make((get) => {
  const waiting = new Map<string, string>();
  for (const { environmentId, item } of get(automationEntriesAtom).entries) {
    if (item.kind === "approval" && item.outcome === null) {
      waiting.set(`${environmentId}/${item.automationId}`, item.question);
    }
  }
  return waiting;
}).pipe(Atom.withLabel("web-automations-waiting"));

/**
 * Whether an automation needs its owner: an approval waits, its last run stopped on a failure, or
 * it cannot read what it watches.
 */
export const needsOwner = (
  waiting: ReadonlyMap<string, string>,
  { environmentId, automation }: EnvironmentAutomation,
) =>
  waiting.has(`${environmentId}/${automation.id}`) ||
  automation.lastRun?.status === "stopped" ||
  automation.problem !== undefined ||
  automation.watching === false;

const needingOwnerAtom = Atom.make((get) => {
  const waiting = get(waitingApprovalsAtom);
  return get(automationsAtom).entries.filter((entry) => needsOwner(waiting, entry)).length;
}).pipe(Atom.withLabel("web-automations-needing-owner"));

/**
 * The automations of every server that has them on, the approval each one waits on, and the
 * servers they come from: none while no connected server has them on.
 */
export function useAutomations() {
  return { ...useAtomValue(automationsAtom), waiting: useAtomValue(waitingApprovalsAtom) };
}

/** How many automations need their owner, which the sidebar's dot says. */
export function useAutomationsNeedingOwner(): number {
  return useAtomValue(needingOwnerAtom);
}
