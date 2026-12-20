import { rootNavigationRef } from "../../lib/rootNavigation";

/** Opens the "New chat" sheet over whatever is showing. */
export function startNewChat() {
  if (rootNavigationRef.isReady()) rootNavigationRef.navigate("NewChat");
}
