import { NativeStackScreenOptions } from "../../../native/StackHeader";
import { WorkflowsScreen } from "../../workflows/WorkflowsScreen";

export function WorkspaceExtraTab() {
  return (
    <>
      <NativeStackScreenOptions options={{ headerSearchBarOptions: undefined }} />
      <WorkflowsScreen />
    </>
  );
}
