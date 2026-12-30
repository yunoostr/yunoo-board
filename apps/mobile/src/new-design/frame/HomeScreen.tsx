import { WorkspaceHomeScreen } from "../../features/welcome/WorkspaceHomeScreen";
import { FrameRootScreen } from "./FrameRootScreen";
import { useNewFrame } from "./new-frame-context";

/** The root of the app, in the navigation the setting asks for. */
export function HomeScreen() {
  return <WorkspaceHomeScreen root={useNewFrame() ? <FrameRootScreen /> : undefined} />;
}
