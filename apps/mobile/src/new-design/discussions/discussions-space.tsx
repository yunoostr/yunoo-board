import { useBotDirectory } from "../../state/bot-directory";
import { useEnvironmentScope } from "../../state/environment-scope";
import { useSpaceView } from "../../state/spaces";
import { directoryOfSpaces } from "../spaces/spaces.logic";

export { useSpaceHeaderItems } from "../spaces/SpaceButton";

/** What the discussions show: the bots of the open space, or of all of them. */
export function useDiscussionsSpace() {
  const { environments } = useEnvironmentScope();
  const view = useSpaceView();
  const environmentId = view.open?.environmentId ?? null;
  return {
    environmentId,
    environments,
    directory: directoryOfSpaces(view, useBotDirectory(environmentId)),
  };
}
