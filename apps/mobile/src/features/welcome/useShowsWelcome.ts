import { useConnectionsReady, useWorkspaceEnvironments } from "../../state/workspace";
import { showsWelcome } from "./welcome-state";

export function useShowsWelcome() {
  return showsWelcome(useConnectionsReady(), useWorkspaceEnvironments().length);
}
