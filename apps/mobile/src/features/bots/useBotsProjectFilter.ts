import { pickableProjectGroups } from "@yunoo/client-runtime/state/project-grouping";
import type { EnvironmentId } from "@yunoo/contracts";
import { useMessages } from "gt-react-native";

import { scopedProjectKey } from "../../lib/scopedEntities";
import { useThreadsWithoutBot } from "../../state/bot-directory";
import { useProjects } from "../../state/entities";
import { useHomeListOptions } from "../home/home-list-options";
import {
  buildHomeProjectScopes,
  resolveHomeProjectFilterScope,
  sortHomeProjectScopes,
} from "../home/homeThreadList";

const NO_ENVIRONMENTS: ReadonlySet<EnvironmentId> = new Set();

/** The project the threads without a bot are narrowed to, kept on the device like the old list's. */
export function useBotsProjectFilter(environmentId: EnvironmentId | null) {
  const m = useMessages();
  const projects = useProjects();
  const threads = useThreadsWithoutBot(environmentId);
  // The environment bar owns the environment; only the project is read from the saved options.
  const { options, setSelectedProjectKey } = useHomeListOptions(NO_ENVIRONMENTS);
  const scopes = buildHomeProjectScopes(
    { projects, environmentId, projectGroupingMode: options.projectGroupingMode },
    m,
  );
  const choices = pickableProjectGroups(
    sortHomeProjectScopes({ scopes, threads, pendingTasks: [], projectSortOrder: "updated_at" }),
  ).map((scope) => ({ key: scope.key, label: scope.title }));
  const scope = resolveHomeProjectFilterScope(scopes, projects, options);
  return {
    choices,
    selectedKey: scope?.key ?? null,
    setProjectKey: setSelectedProjectKey,
    /** What the list is narrowed to, named for an empty list; null for every project. */
    title: scope?.title ?? null,
    projectRefs: scope?.projectRefs ?? null,
    /** The `environment:project` keys the list is narrowed to, or null for every project. */
    projectKeys:
      scope === null
        ? null
        : new Set(
            scope.projectRefs.map((ref) => scopedProjectKey(ref.environmentId, ref.projectId)),
          ),
  };
}

export type BotsProjectFilter = ReturnType<typeof useBotsProjectFilter>;
