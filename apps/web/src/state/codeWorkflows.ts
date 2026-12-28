import { useAtomValue } from "@effect/atom-react";
import { type CodeWorkflow, codeWorkflows } from "@yunoo/client-runtime/workflows";
import type { EnvironmentId } from "@yunoo/contracts";
import { AsyncResult, Atom } from "effect/reactivity";

import { environmentPresentations, environmentSummaries } from "./presentation";
import { serverEnvironment } from "./server";

/** What one server that runs workflow files says of them. */
export interface EnvironmentCodeWorkflows {
  readonly environmentId: EnvironmentId;
  readonly workflows: ReadonlyArray<CodeWorkflow>;
  readonly state: "loading" | "unread" | "read";
  /** Something is wrong with its files, whether one of them defines a workflow or not. */
  readonly hasFileProblem: boolean;
  /** Its list has the latest run of each workflow. One from an older server stops at a number. */
  readonly hasLatestRuns: boolean;
}

/** The workflows written in code of each connected server where a person allowed its files. */
const codeWorkflowsAtom = Atom.make((get) => {
  const configs = get(environmentPresentations.serverConfigsAtom);
  return get(environmentSummaries.connectedEnvironmentIdsAtom).flatMap(
    (environmentId): ReadonlyArray<EnvironmentCodeWorkflows> => {
      const config = configs.get(environmentId);
      if (config?.settings.workflowsEnabled !== true) return [];
      const live = get(serverEnvironment.workflowsLive({ environmentId, input: {} }));
      const snapshot = AsyncResult.getOrElse(live, () => null);
      return [
        {
          environmentId,
          workflows: snapshot === null ? [] : codeWorkflows(snapshot),
          state: snapshot !== null ? "read" : live._tag === "Failure" ? "unread" : "loading",
          hasFileProblem: snapshot?.definition?.problem != null,
          hasLatestRuns: config.environment.capabilities.workflowHistory === true,
        },
      ];
    },
  );
}).pipe(Atom.withLabel("web-code-workflows"));

export function useCodeWorkflows(): ReadonlyArray<EnvironmentCodeWorkflows> {
  return useAtomValue(codeWorkflowsAtom);
}

/** The connected servers that run no workflow file until a person allows them. */
const stoppedAtom = Atom.make((get) => {
  const configs = get(environmentPresentations.serverConfigsAtom);
  return get(environmentSummaries.connectedEnvironmentIdsAtom).filter((environmentId) => {
    const config = configs.get(environmentId);
    return (
      config !== undefined &&
      !config.settings.workflowsEnabled &&
      config.environment.capabilities.workflowFilesConsent === true
    );
  });
}).pipe(Atom.withLabel("web-code-workflows-stopped"));

export function useStoppedWorkflowEnvironmentIds(): ReadonlyArray<EnvironmentId> {
  return useAtomValue(stoppedAtom);
}
