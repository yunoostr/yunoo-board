import {
  isDraftInOpenSpace,
  isInOpenSpace,
  type ListedSpace,
  sameSpace,
  spaceRefOf,
  spaceRefOfBot,
  spaceRefOfThread,
} from "@yunoo/client-runtime/state/open-space";
import type { EnvironmentThreadShell } from "@yunoo/client-runtime/state/shell";

import { appAtomRegistry } from "../../state/atom-registry";
import { useBotDirectory } from "../../state/bot-directory";
import type { DirectoryBot } from "../../state/bot-directory.logic";
import { useEnvironmentScope } from "../../state/environment-scope";
import type { PendingNewTask } from "../../state/pending-new-tasks-model";
import { spaceRefOfShell, useSpaceView } from "../../state/spaces";
import { useSavedEnvironmentLabels } from "../../state/use-remote-environment-registry";
import { directoryOfSpaces, spaceLabel } from "../spaces/spaces.logic";

export { useSpaceHeaderItems } from "../spaces/SpaceButton";

/** What the discussions show: what is in the open space, or everything under "All". */
export function useDiscussionsSpace(searching = false) {
  const { environments } = useEnvironmentScope();
  const chosen = useSpaceView();
  const machineLabels = useSavedEnvironmentLabels();
  // A search looks everywhere: what it finds elsewhere says where it is.
  const view = searching ? { ...chosen, open: null } : chosen;
  const selection = view.open?.parts ?? null;
  const read = appAtomRegistry.get.bind(appAtomRegistry);
  const refOfThread = (thread: EnvironmentThreadShell) => spaceRefOfShell(view, thread, read);
  return {
    view,
    /** The machines of the open space; null for all of them. */
    selection,
    environments,
    directory: directoryOfSpaces(view, useBotDirectory(selection)),
    /** One title per space above its bots. */
    titled: !searching && view.open === null && view.spaces.length > 1,
    nameOf: (space: ListedSpace) =>
      spaceLabel(view, spaceRefOf(space), machineLabels) ?? space.name,
    isThreadHere: (thread: EnvironmentThreadShell) => isInOpenSpace(view, refOfThread(thread)),
    isPendingHere: ({ environmentId, ...task }: PendingNewTask) => {
      if (task.kind === "draft") {
        return isDraftInOpenSpace(view, environmentId, task.draft.project?.botId);
      }
      const { botId, spaceId } = task.creation;
      const source = {
        ...(botId === undefined ? {} : { botId }),
        ...(spaceId === undefined ? {} : { spaceId }),
      };
      return isInOpenSpace(
        view,
        spaceRefOfThread(view, { environmentId, source }, () => null),
      );
    },
    /** Its space, or its machine in an open space that several hold. */
    placeOfThread: (thread: EnvironmentThreadShell) =>
      view.open === null
        ? spaceLabel(view, refOfThread(thread), machineLabels)
        : view.open.parts.length > 1
          ? (machineLabels.get(thread.environmentId) ?? null)
          : null,
    /** Its space in a search, else its machine in a space that several hold. */
    placeOfBot: ({ bot, environmentId, environmentLabel }: DirectoryBot) => {
      const ref = spaceRefOfBot(view, environmentId, bot.id);
      if (searching) return spaceLabel(view, ref, machineLabels);
      const space = view.spaces.find((entry) => sameSpace(spaceRefOf(entry), ref));
      return space !== undefined && space.parts.length > 1 ? environmentLabel : null;
    },
  };
}
