import {
  isInOpenSpace,
  type ListedSpace,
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
export function useDiscussionsSpace(searching: boolean) {
  const { environments } = useEnvironmentScope();
  const chosen = useSpaceView();
  const machineLabels = useSavedEnvironmentLabels();
  // A search looks everywhere: what it finds elsewhere says where it is.
  const view = searching ? { ...chosen, open: null } : chosen;
  const environmentId = view.open?.environmentId ?? null;
  const read = appAtomRegistry.get.bind(appAtomRegistry);
  const refOfThread = (thread: EnvironmentThreadShell) => spaceRefOfShell(view, thread, read);
  return {
    view,
    environmentId,
    environments,
    directory: directoryOfSpaces(view, useBotDirectory(environmentId)),
    /** One title per space above its bots. */
    titled: !searching && view.open === null && view.spaces.length > 1,
    nameOf: (space: ListedSpace) =>
      spaceLabel(view, spaceRefOf(space), machineLabels) ?? space.name,
    isThreadHere: (thread: EnvironmentThreadShell) => isInOpenSpace(view, refOfThread(thread)),
    /** A draft says of no space that it is its own before it is sent: it shows in each. */
    isPendingHere: ({ environmentId, ...task }: PendingNewTask) => {
      if (task.kind === "draft") return true;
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
    placeOfThread: (thread: EnvironmentThreadShell) =>
      view.open === null ? spaceLabel(view, refOfThread(thread), machineLabels) : null,
    placeOfBot: ({ environmentId, bot }: DirectoryBot) =>
      searching
        ? spaceLabel(view, spaceRefOfBot(view, environmentId, bot.id), machineLabels)
        : null,
  };
}
