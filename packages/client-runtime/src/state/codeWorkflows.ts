import {
  type EnvironmentId,
  type ServerConfig,
  type WorkflowFilesReview,
  workflowQuestionKey,
  type WorkflowRunsSnapshot,
} from "@yunoo/contracts";

import {
  type CodeWorkflow,
  type CodeWorkflowQuestion,
  codeWorkflowQuestions,
  codeWorkflows,
} from "../workflows.ts";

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

/** What a server where a person allowed the files says of them, from the last list it sent. */
export function readCodeWorkflows(
  environmentId: EnvironmentId,
  { environment }: Pick<ServerConfig, "environment">,
  live: { readonly snapshot: WorkflowRunsSnapshot | null; readonly hasFailed: boolean },
): EnvironmentCodeWorkflows {
  const { hasFailed, snapshot } = live;
  return {
    environmentId,
    workflows:
      snapshot === null
        ? []
        : codeWorkflows(snapshot).filter(({ isLoaded, needsYou }) => isLoaded || needsYou !== null),
    state: snapshot !== null ? "read" : hasFailed ? "unread" : "loading",
    hasFileProblem: snapshot?.definition?.problem != null,
    hasLatestRuns: environment.capabilities.workflowHistory === true,
    hasFilesReview: environment.capabilities.workflowFilesConsent === true,
  };
}

/** The workflows written in code that a step of an automation can start, by name. */
export interface StartableWorkflows {
  readonly names: ReadonlyArray<string>;
  /** `none` for a server that runs no workflow file. */
  readonly state: "none" | EnvironmentCodeWorkflows["state"];
}

export const startableWorkflows = (
  from: Pick<EnvironmentCodeWorkflows, "state" | "workflows"> | undefined,
): StartableWorkflows => ({
  // One whose file was deleted only ends the runs it has.
  names: (from?.workflows ?? []).flatMap(({ isLoaded, workflow }) =>
    isLoaded && workflow.isFileGone !== true ? [workflow.name] : [],
  ),
  state: from?.state ?? "none",
});

/** Whether a server runs no workflow file until a person allows them. */
export const areWorkflowFilesStopped = (config: Pick<ServerConfig, "environment" | "settings">) =>
  !config.settings.workflowsEnabled &&
  config.environment.capabilities.workflowFilesConsent === true;

/** Whether stopped files wait for a person to allow them: there are some, or runs of theirs. */
export const areWorkflowFilesToAllow = (review: WorkflowFilesReview) =>
  !review.isAllowed &&
  review.offBy === null &&
  // Neither a folder nor a count that could not be read says that there is nothing.
  (review.digest === null || review.files.length > 0 || review.unfinishedRuns !== 0);

/** A question a workflow written in code asks, as an item of the inbox: listed while it is open. */
export interface EnvironmentWorkflowQuestion {
  readonly environmentId: EnvironmentId;
  readonly item: CodeWorkflowQuestion & {
    readonly id: string;
    readonly createdAt: string;
    readonly doneAt: null;
  };
}

export interface WorkflowQuestions {
  readonly entries: ReadonlyArray<EnvironmentWorkflowQuestion>;
  /** The servers that run workflow files and have yet to send the list of what they ask. */
  readonly loading: ReadonlyArray<EnvironmentId>;
  /** The servers whose list could not be read: it is not empty, it is unknown. */
  readonly unread: ReadonlyArray<EnvironmentId>;
  /** The servers whose files are stopped: what they ask waits, and takes no answer. */
  readonly stopped: ReadonlyArray<EnvironmentId>;
  /** The servers where more runs wait than a list holds: it may leave older questions out. */
  readonly cut: ReadonlyArray<EnvironmentId>;
}

const sameIds = (left: ReadonlyArray<EnvironmentId>, right: ReadonlyArray<EnvironmentId>) =>
  left.length === right.length && left.every((id, index) => id === right[index]);

/** What the workflows written in code ask, from what each connected server says of them. */
export function readWorkflowQuestions(
  servers: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    /** Whether its files are allowed. Undefined until it says. */
    readonly isAllowed: boolean | undefined;
    readonly snapshot: WorkflowRunsSnapshot | null;
    readonly hasFailed: boolean;
  }>,
): WorkflowQuestions {
  const entries: Array<EnvironmentWorkflowQuestion> = [];
  const loading: Array<EnvironmentId> = [];
  const unread: Array<EnvironmentId> = [];
  const stopped: Array<EnvironmentId> = [];
  const cut: Array<EnvironmentId> = [];
  for (const { environmentId, hasFailed, isAllowed, snapshot } of servers) {
    if (isAllowed === false) stopped.push(environmentId);
    if (isAllowed !== true) continue;
    // While no engine runs a server sends an empty list, without the state of the files: once they
    // are allowed again, and between two engines, that list does not say that nothing is asked.
    if (snapshot?.definition === undefined) {
      (snapshot === null && hasFailed ? unread : loading).push(environmentId);
      continue;
    }
    if ((snapshot.unlisted?.questions ?? 0) > 0) cut.push(environmentId);
    for (const asked of codeWorkflowQuestions(snapshot)) {
      const id = `workflow:${workflowQuestionKey(asked.question)}`;
      const createdAt = asked.question.askedAt;
      entries.push({ environmentId, item: { ...asked, id, createdAt, doneAt: null } });
    }
  }
  return { entries, loading, unread, stopped, cut };
}

/**
 * Whether two readings say the same. The list moves with every step of every run: an item keeps its
 * identity until its own changes.
 */
export const isSameWorkflowQuestions = (left: WorkflowQuestions, right: WorkflowQuestions) =>
  sameIds(left.loading, right.loading) &&
  sameIds(left.unread, right.unread) &&
  sameIds(left.stopped, right.stopped) &&
  sameIds(left.cut, right.cut) &&
  left.entries.length === right.entries.length &&
  left.entries.every((entry, index) => {
    const other = right.entries[index];
    return (
      entry.environmentId === other?.environmentId &&
      entry.item.question === other.item.question &&
      entry.item.run.workflow === other.item.run.workflow &&
      (entry.item.run.status === "paused") === (other.item.run.status === "paused")
    );
  });
