import { useBotDirectory } from "../../state/bot-directory";
import type { BotDirectory, EnvironmentSelection } from "../../state/bot-directory.logic";
import { useEnvironmentScope } from "../../state/environment-scope";
import { useSpaceView } from "../../state/spaces";
import { useNewFrame } from "../frame/new-frame-context";
import { directoryOfSpaces } from "./spaces.logic";

/**
 * The machines a new chat can start on, or null for any. The new navigation has spaces and nowhere to
 * change the machine saved by the current one: that choice no longer counts there.
 */
export function useNewChatScope(): EnvironmentSelection {
  const { environmentId } = useEnvironmentScope();
  const { open } = useSpaceView();
  return useNewFrame() ? (open?.parts ?? null) : environmentId;
}

/** The bots a new chat can go to: the open space's in the new navigation. */
export function useNewChatDirectory(): BotDirectory {
  const view = useSpaceView();
  const directory = useBotDirectory(useNewChatScope());
  return useNewFrame() ? directoryOfSpaces(view, directory) : directory;
}
