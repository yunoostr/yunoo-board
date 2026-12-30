import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentProject } from "@yunoo/client-runtime/state/shell";
import { EnvironmentId, ProjectId } from "@yunoo/contracts";
import { AsyncResult } from "effect/reactivity";

import { scopedProjectKey } from "../../lib/scopedEntities";
import { useNewChatScope } from "../../new-design/spaces/new-chat-space";
import { projectsInSpace } from "../../new-design/spaces/space-content.logic";
import { useSpaceProjects } from "../../new-design/spaces/space-projects";
import { useEnvironmentScope } from "../../state/environment-scope";
import { useProjects } from "../../state/entities";
import { mobilePreferencesAtom } from "../../state/preferences";
import { resolveEnvironmentProjectMatch } from "../threads/new-task-project-selection";
import {
  type NewTaskFlowState,
  newChatFlowKey,
  newTaskFlowStateAtom,
  updateNewTaskFlowState,
} from "../threads/new-task-flow-state";
import { canOpenNewChatThread, resolveNewChatProject } from "./new-chat.logic";
import { useNewChatAgent } from "./useNewChatAgent";

function lastProjectRef(saved: {
  readonly lastThreadProject?: { readonly environmentId: string; readonly projectId: string };
}) {
  const last = saved.lastThreadProject;
  return last === undefined
    ? undefined
    : {
        environmentId: EnvironmentId.make(last.environmentId),
        projectId: ProjectId.make(last.projectId),
      };
}

/** The project a new chat starts in: the one whose key is given, else the default one. */
export function useNewChatProject(chosenKey: string | null) {
  const projects = useProjects();
  const { environments } = useEnvironmentScope();
  const scope = useNewChatScope();
  const preferences = useAtomValue(mobilePreferencesAtom);
  const connected = new Set(
    environments
      .filter((environment) => environment.connectionState === "connected")
      .map((environment) => environment.environmentId),
  );
  const chosen = projects.find(
    (project) => scopedProjectKey(project.environmentId, project.id) === chosenKey,
  );
  const inSpace = projectsInSpace(projects, useSpaceProjects());
  const project = resolveNewChatProject({
    // A space that uses no project yet starts from those of its machine.
    projects:
      chosen === undefined && inSpace.some((entry) => entry.archivedAt == null)
        ? inSpace
        : projects,
    chosen: chosen ? { environmentId: chosen.environmentId, projectId: chosen.id } : null,
    last: AsyncResult.isSuccess(preferences) ? lastProjectRef(preferences.value) : undefined,
    scope,
    connected,
  });
  return { project, projects, environments, connected };
}

/** The project and agent of the "without a bot" rows of the "New chat" sheet with this route key. */
export function useNewChatSelection(routeKey: string) {
  const flowKey = newChatFlowKey(routeKey);
  const flow = useAtomValue(newTaskFlowStateAtom(flowKey));
  const { project, projects, environments, connected } = useNewChatProject(flow.projectKey);
  const agent = useNewChatAgent(project, {
    model: flow.modelSelection,
    runtimeMode: flow.runtimeMode,
  });
  const environment =
    environments.find((entry) => entry.environmentId === project?.environmentId) ?? null;

  const choose = (next: EnvironmentProject) =>
    updateNewTaskFlowState(flowKey, {
      environmentId: next.environmentId,
      projectKey: scopedProjectKey(next.environmentId, next.id),
      modelSelection: null,
      runtimeMode: null,
    });
  return {
    project,
    environment,
    /** The chosen project's machine answers; it can drop while the sheet is open. */
    projectAway: project !== null && !connected.has(project.environmentId),
    canOpenThread: canOpenNewChatThread({
      project,
      connected,
      hasAgent: agent.selectedModel !== null,
    }),
    /** One per environment that can start a thread: connected, with a project. */
    environmentChoices: environments.map((entry) => {
      const inEnvironment = projects.filter(
        (candidate) =>
          candidate.environmentId === entry.environmentId && candidate.archivedAt == null,
      );
      return {
        environmentId: entry.environmentId,
        label: entry.label,
        selectable: connected.has(entry.environmentId) && inEnvironment.length > 0,
        projects: inEnvironment,
      };
    }),
    agent,
    picked: { model: flow.modelSelection, runtimeMode: flow.runtimeMode },
    chooseEnvironment: (environmentId: EnvironmentId) => {
      const candidates = projects.filter(
        (candidate) => candidate.environmentId === environmentId && candidate.archivedAt == null,
      );
      const match = resolveEnvironmentProjectMatch(candidates, project);
      if (match !== null) choose(match);
    },
    pickAgent: (patch: Partial<Pick<NewTaskFlowState, "modelSelection" | "runtimeMode">>) =>
      updateNewTaskFlowState(flowKey, patch),
  };
}
