import { useBotDirectory } from "../../state/bot-directory";
import { useEnvironmentScope } from "../../state/environment-scope";
import { useSpaceView } from "../../state/spaces";
import { directoryOfSpaces } from "../spaces/spaces.logic";

export { useSpaceHeaderItems } from "../spaces/SpaceButton";

/** What the discussions show: the bots of the open space, or of all of them. */
export function useDiscussionsSpace() {
  const { environments } = useEnvironmentScope();
  const view = useSpaceView();
  const selection = view.open?.parts ?? null;
  return {
    /** The machines of the open space; null for all of them. */
    selection,
    environments,
    directory: directoryOfSpaces(view, useBotDirectory(selection)),
  };
}
