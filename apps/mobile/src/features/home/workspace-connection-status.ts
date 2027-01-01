import * as Workspace from "@yunoo/client-runtime/state/workspace";

import { m } from "../../i18n/messages";
import type { WorkspaceState } from "../../state/workspaceModel";

export type { WorkspaceConnectionStatusPresentation } from "@yunoo/client-runtime/state/workspace";

export function workspaceConnectionStatusPresentation(
  state: WorkspaceState,
  resolve = m,
  syncingRows = false,
  quietSync = false,
) {
  return Workspace.workspaceConnectionStatusPresentation(state, resolve, syncingRows, quietSync);
}
