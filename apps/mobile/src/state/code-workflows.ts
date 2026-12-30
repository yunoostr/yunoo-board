import { useAtomValue } from "@effect/atom-react";
import {
  areWorkflowFilesStopped,
  type EnvironmentCodeWorkflows,
  type EnvironmentWorkflowQuestion,
  isSameWorkflowQuestions,
  readCodeWorkflows,
  readWorkflowQuestions,
  type WorkflowQuestions,
} from "@yunoo/client-runtime/state/codeWorkflows";
import { isEnvironmentAway } from "@yunoo/client-runtime/state/inbox";
import { defaultSpaceRef, isInOpenSpace } from "@yunoo/client-runtime/state/open-space";
import type { EnvironmentId } from "@yunoo/contracts";
import { AsyncResult, Atom } from "effect/reactivity";

import { environmentIdsAtom, environmentPresentations } from "./presentation";
import { serverEnvironment } from "./server";
import { useSpaceView } from "./spaces";

/** What this phone knows of the workflow files of one machine. */
const machineAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get) => {
    const presentation = get(environmentPresentations.presentationAtom(environmentId));
    if (presentation === null || !presentation.entry.enabled) return null;
    const config = presentation.serverConfig;
    const isAway =
      presentation.entry.serverUpdateRequired === true ||
      isEnvironmentAway(presentation.connection.phase);
    if (config?.settings.workflowsEnabled !== true) {
      return { config, isAway, snapshot: null, hasFailed: false };
    }
    // One that dropped keeps the last list it sent.
    const live = get(serverEnvironment.workflowsLive({ environmentId, input: {} }));
    const snapshot = AsyncResult.getOrElse(live, () => null);
    return { config, isAway, snapshot, hasFailed: live._tag === "Failure" };
  }).pipe(Atom.withLabel(`mobile-workflow-files:${environmentId}`)),
);

export type MachineCodeWorkflows =
  /** No file runs there until a person allows them. */
  | { readonly kind: "stopped" }
  | { readonly kind: "allowed"; readonly from: EnvironmentCodeWorkflows };

const codeWorkflowsAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get): MachineCodeWorkflows | null => {
    const machine = get(machineAtom(environmentId));
    if (machine === null || machine.config === null) return null;
    const { config } = machine;
    if (config.settings.workflowsEnabled) {
      return { kind: "allowed", from: readCodeWorkflows(environmentId, config, machine) };
    }
    return areWorkflowFilesStopped(config) ? { kind: "stopped" } : null;
  }).pipe(Atom.withLabel(`mobile-code-workflows:${environmentId}`)),
);

/**
 * The workflows written in code of a machine; null when nothing is known of them, or while another
 * space than its default one is open: a project's files say of no space that they are its own.
 */
export function useMachineCodeWorkflows(environmentId: EnvironmentId) {
  const view = useSpaceView();
  const machine = useAtomValue(codeWorkflowsAtom(environmentId));
  return isInOpenSpace(view, defaultSpaceRef(view, environmentId)) ? machine : null;
}

/** How many a connected machine lists; null while it has yet to send its list. */
export const machineCodeWorkflowCountAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get) => {
    if (get(machineAtom(environmentId))?.isAway !== false) return 0;
    const machine = get(codeWorkflowsAtom(environmentId));
    if (machine?.kind !== "allowed") return 0;
    return machine.from.state === "loading" ? null : machine.from.workflows.length;
  }).pipe(Atom.withLabel(`mobile-code-workflow-count:${environmentId}`)),
);

/** How many every connected machine lists; null while one of them has yet to send its list. */
export const codeWorkflowCountAtom = Atom.make((get) => {
  let total = 0;
  for (const environmentId of get(environmentIdsAtom)) {
    const count = get(machineCodeWorkflowCountAtom(environmentId));
    if (count === null) return null;
    total += count;
  }
  return total;
}).pipe(Atom.withLabel("mobile-code-workflow-count"));

/** What the workflows written in code ask, over every machine that is turned on. */
export const workflowQuestionsAtom = Atom.make((get): WorkflowQuestions => {
  const machines = get(environmentIdsAtom).flatMap((environmentId) => {
    const machine = get(machineAtom(environmentId));
    return machine === null ? [] : [{ environmentId, ...machine }];
  });
  const read = readWorkflowQuestions(
    machines.map(({ config, environmentId, hasFailed, snapshot }) => ({
      environmentId,
      isAllowed: config?.settings.workflowsEnabled,
      snapshot,
      hasFailed,
    })),
  );
  // One that is away sends nothing: the inbox does not wait for it.
  const away = new Set(machines.flatMap((each) => (each.isAway ? [each.environmentId] : [])));
  return { ...read, loading: read.loading.filter((id) => !away.has(id)) };
}).pipe(
  Atom.withEquality<WorkflowQuestions>(isSameWorkflowQuestions),
  Atom.withLabel("mobile-workflow-questions"),
);

export const useWorkflowQuestions = () => useAtomValue(workflowQuestionsAtom);

/** How many wait, for the badges; `loaded` once no machine may still send its list. */
export const workflowQuestionCountAtom = Atom.map(
  workflowQuestionsAtom,
  ({ entries, loading }) => ({ count: entries.length, loaded: loading.length === 0 }),
);

/** One of them by its id in the inbox; null when no list has it. */
export const findWorkflowQuestion = (
  { entries }: WorkflowQuestions,
  environmentId: EnvironmentId,
  id: string,
): EnvironmentWorkflowQuestion | null =>
  entries.find((entry) => entry.environmentId === environmentId && entry.item.id === id) ?? null;
