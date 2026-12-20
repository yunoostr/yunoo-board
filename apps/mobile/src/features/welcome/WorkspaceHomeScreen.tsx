import { WorkspaceRootScreen } from "../layout/workspace/WorkspaceRootScreen";
import { WelcomeScreen } from "./WelcomeScreen";
import { useShowsWelcome } from "./useShowsWelcome";

export function WorkspaceHomeScreen() {
  return useShowsWelcome() ? <WelcomeScreen /> : <WorkspaceRootScreen />;
}
