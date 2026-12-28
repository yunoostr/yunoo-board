import { useAtomValue } from "@effect/atom-react";
import {
  areWorkflowFilesStopped,
  type EnvironmentCodeWorkflows,
  isSameWorkflowQuestions,
  readCodeWorkflows,
  readWorkflowQuestions,
  type StartableWorkflows,
  startableWorkflows,
  type WorkflowQuestions,
} from "@yunoo/client-runtime/state/codeWorkflows";
import type { EnvironmentId } from "@yunoo/contracts";
import { AsyncResult, Atom } from "effect/reactivity";

import { environmentPresentations, environmentSummaries } from "./presentation";
import { serverEnvironment } from "./server";

/** The workflows written in code of each connected server where a person allowed its files. */
const codeWorkflowsAtom = Atom.make((get) => {
  const configs = get(environmentPresentations.serverConfigsAtom);
  return get(environmentSummaries.connectedEnvironmentIdsAtom).flatMap(
    (environmentId): ReadonlyArray<EnvironmentCodeWorkflows> => {
      const config = configs.get(environmentId);
      if (config?.settings.workflowsEnabled !== true) return [];
      const live = get(serverEnvironment.workflowsLive({ environmentId, input: {} }));
      const snapshot = AsyncResult.getOrElse(live, () => null);
      const hasFailed = live._tag === "Failure";
      return [readCodeWorkflows(environmentId, config, { snapshot, hasFailed })];
    },
  );
}).pipe(Atom.withLabel("web-code-workflows"));

export function useCodeWorkflows(): ReadonlyArray<EnvironmentCodeWorkflows> {
  return useAtomValue(codeWorkflowsAtom);
}

/** The workflows written in code that a step of an automation can start on its server. */
export function useStartableWorkflows(environmentId: EnvironmentId): StartableWorkflows {
  return startableWorkflows(
    useCodeWorkflows().find((each) => each.environmentId === environmentId),
  );
}

/** What the workflows written in code ask, on every connected server that runs them. */
export const workflowQuestionsAtom = Atom.make((get): WorkflowQuestions => {
  const configs = get(environmentPresentations.serverConfigsAtom);
  return readWorkflowQuestions(
    get(environmentSummaries.connectedEnvironmentIdsAtom).map((environmentId) => {
      const isAllowed = configs.get(environmentId)?.settings.workflowsEnabled;
      if (isAllowed !== true) {
        return { environmentId, isAllowed, snapshot: null, hasFailed: false };
      }
      const live = get(serverEnvironment.workflowsLive({ environmentId, input: {} }));
      const snapshot = AsyncResult.getOrElse(live, () => null);
      return { environmentId, isAllowed, snapshot, hasFailed: live._tag === "Failure" };
    }),
  );
}).pipe(
  Atom.withEquality<WorkflowQuestions>(isSameWorkflowQuestions),
  Atom.withLabel("web-workflow-questions"),
);

export function useWorkflowQuestions(): WorkflowQuestions {
  return useAtomValue(workflowQuestionsAtom);
}

/** The connected servers that run no workflow file until a person allows them. */
const stoppedAtom = Atom.make((get) => {
  const configs = get(environmentPresentations.serverConfigsAtom);
  return get(environmentSummaries.connectedEnvironmentIdsAtom).filter((environmentId) => {
    const config = configs.get(environmentId);
    return config !== undefined && areWorkflowFilesStopped(config);
  });
}).pipe(Atom.withLabel("web-code-workflows-stopped"));

export function useStoppedWorkflowEnvironmentIds(): ReadonlyArray<EnvironmentId> {
  return useAtomValue(stoppedAtom);
}
