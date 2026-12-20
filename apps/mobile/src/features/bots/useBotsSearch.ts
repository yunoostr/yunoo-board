import { useAtomValue } from "@effect/atom-react";
import { botThreads } from "@yunoo/client-runtime/state/botStatus";
import {
  filterSearchableThreads,
  threadSearchMatchKey,
} from "@yunoo/client-runtime/state/thread-search";
import { searchThreadList } from "@yunoo/client-runtime/state/thread-list";
import type { EnvironmentId } from "@yunoo/contracts";

import { scopedProjectKey } from "../../lib/scopedEntities";
import { type BotDirectory, directoryBots, listedThreads } from "../../state/bot-directory.logic";
import { useProjects } from "../../state/entities";
import { environmentThreadShells } from "../../state/threads";
import { useSavedEnvironmentLabels } from "../../state/use-remote-environment-registry";
import { useLaunchingThreads } from "../../state/use-pending-new-tasks";
import { useThreadListSearchMatches } from "../threads/useThreadListSearchMatches";
import { type BotsSearch, inProjects, searchTerms } from "./bots-list.logic";
import type { BotsProjectFilter } from "./useBotsProjectFilter";

/**
 * What the header's search finds among all the threads, a bot's included: the titles and
 * projects here, the messages on the servers. Null while nothing is typed.
 */
export function useBotsSearch(input: {
  readonly query: string;
  readonly selection: EnvironmentId | null;
  readonly filter: BotsProjectFilter;
  readonly directory: BotDirectory;
}): BotsSearch | null {
  const { query, selection, filter, directory } = input;
  const shells = useLaunchingThreads(useAtomValue(environmentThreadShells.visibleThreadShellsAtom));
  const projects = useProjects();
  const labels = useSavedEnvironmentLabels();
  const listed = inProjects(listedThreads(shells, selection), filter.projectKeys);
  const environmentIds = directory.blocks.flatMap((block) =>
    block.offline ? [] : [block.environmentId],
  );
  const { search, searchMatches, projectTitleByKey, environmentLabelById } =
    useThreadListSearchMatches({
      threads: listed,
      projects,
      environmentLabelsById: labels,
      environmentIds,
      projectRefs: filter.projectRefs,
      query,
    });
  if (searchTerms(query).length === 0) return null;
  const { titleMatches, contentMatches } = searchThreadList(
    filterSearchableThreads(listed),
    query,
    new Set(searchMatches.keys()),
    undefined,
    {
      projectTitleOf: (thread) =>
        projectTitleByKey.get(scopedProjectKey(thread.environmentId, thread.projectId)),
      environmentLabelOf: (thread) => environmentLabelById?.get(thread.environmentId),
    },
  );
  const owners = new Map(
    directoryBots(directory).flatMap((entry) =>
      botThreads(shells, entry.environmentId, entry.bot.id).map(
        (thread) => [thread, entry] as const,
      ),
    ),
  );
  return {
    query,
    status: search.isPending ? "searching" : search.failed ? "failed" : "done",
    // Only a thread listed for its messages shows its excerpt and opens at it.
    results: [
      ...titleMatches.map((thread) => ({ thread, match: null })),
      ...contentMatches.map((thread) => ({
        thread,
        match:
          searchMatches.get(
            threadSearchMatchKey({ environmentId: thread.environmentId, threadId: thread.id }),
          ) ?? null,
      })),
    ],
    botOf: (thread) => owners.get(thread) ?? null,
  };
}
