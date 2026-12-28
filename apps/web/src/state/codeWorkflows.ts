import { useAtomValue } from "@effect/atom-react";
import {
  type CodeWorkflow,
  type CodeWorkflowQuestion,
  codeWorkflowQuestions,
  codeWorkflows,
} from "@yunoo/client-runtime/workflows";
import { type EnvironmentId, workflowQuestionKey } from "@yunoo/contracts";
import { AsyncResult, Atom } from "effect/reactivity";

import { environmentPresentations, environmentSummaries } from "./presentation";
import { serverEnvironment } from "./server";

/** What one server that runs workflow files says of them. */
export interface EnvironmentCodeWorkflows {
  readonly environmentId: EnvironmentId;
  /** Those its files define, and those they no longer do while a run waits for a person. */
  readonly workflows: ReadonlyArray<CodeWorkflow>;
  readonly state: "loading" | "unread" | "read";
  /** Something is wrong with its files, whether one of them defines a workflow or not. */
  readonly hasFileProblem: boolean;
  /** Its list has the latest run of each workflow. One from an older server stops at a number. */
  readonly hasLatestRuns: boolean;
  /** A person allowed its files, on a server that says what is in them. */
  readonly hasFilesReview: boolean;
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
          workflows:
            snapshot === null
              ? []
              : codeWorkflows(snapshot).filter(
                  ({ isLoaded, needsYou }) => isLoaded || needsYou !== null,
                ),
          state: snapshot !== null ? "read" : live._tag === "Failure" ? "unread" : "loading",
          hasFileProblem: snapshot?.definition?.problem != null,
          hasLatestRuns: config.environment.capabilities.workflowHistory === true,
          hasFilesReview: config.environment.capabilities.workflowFilesConsent === true,
        },
      ];
    },
  );
}).pipe(Atom.withLabel("web-code-workflows"));

export function useCodeWorkflows(): ReadonlyArray<EnvironmentCodeWorkflows> {
  return useAtomValue(codeWorkflowsAtom);
}

/** A question a workflow written in code asks, as an item of the inbox: listed while it is open. */
export interface EnvironmentWorkflowQuestion {
  readonly environmentId: EnvironmentId;
  readonly item: CodeWorkflowQuestion & {
    readonly id: string;
    readonly createdAt: string;
    readonly doneAt: null;
  };
}

interface WorkflowQuestions {
  readonly entries: ReadonlyArray<EnvironmentWorkflowQuestion>;
  /** False while a server that runs workflow files has not sent its list. */
  readonly loaded: boolean;
  /** The servers whose list could not be read: it is not empty, it is unknown. */
  readonly unread: ReadonlyArray<EnvironmentId>;
  /** The servers whose files are stopped: what they ask waits, and takes no answer. */
  readonly stopped: ReadonlyArray<EnvironmentId>;
}

const sameIds = (left: ReadonlyArray<EnvironmentId>, right: ReadonlyArray<EnvironmentId>) =>
  left.length === right.length && left.every((id, index) => id === right[index]);

/** What the workflows written in code ask, on every connected server that runs them. */
export const workflowQuestionsAtom = Atom.make((get): WorkflowQuestions => {
  const configs = get(environmentPresentations.serverConfigsAtom);
  const entries: Array<EnvironmentWorkflowQuestion> = [];
  const unread: Array<EnvironmentId> = [];
  const stopped: Array<EnvironmentId> = [];
  let loaded = true;
  for (const environmentId of get(environmentSummaries.connectedEnvironmentIdsAtom)) {
    const settings = configs.get(environmentId)?.settings;
    if (settings?.workflowsEnabled === false) stopped.push(environmentId);
    if (settings?.workflowsEnabled !== true) continue;
    const live = get(serverEnvironment.workflowsLive({ environmentId, input: {} }));
    const snapshot = AsyncResult.getOrElse(live, () => null);
    if (snapshot === null) {
      if (live._tag === "Failure") unread.push(environmentId);
      else loaded = false;
      continue;
    }
    for (const asked of codeWorkflowQuestions(snapshot)) {
      const id = `workflow:${workflowQuestionKey(asked.question)}`;
      const createdAt = asked.question.askedAt;
      entries.push({ environmentId, item: { ...asked, id, createdAt, doneAt: null } });
    }
  }
  return { entries, loaded, unread, stopped };
}).pipe(
  // The list moves with every step of every run: an item keeps its identity until its own changes.
  Atom.withEquality<WorkflowQuestions>(
    (left, right) =>
      left.loaded === right.loaded &&
      sameIds(left.unread, right.unread) &&
      sameIds(left.stopped, right.stopped) &&
      left.entries.length === right.entries.length &&
      left.entries.every((entry, index) => {
        const other = right.entries[index];
        return (
          entry.environmentId === other?.environmentId &&
          entry.item.question === other.item.question &&
          entry.item.run.workflow === other.item.run.workflow
        );
      }),
  ),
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
