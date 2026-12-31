import { workspaceRelativeFilePath } from "@yunoo/shared/path";

import type { PreviewMiniPlayerSource } from "~/previewMiniPlayerStore";
import type { RightPanelSurface } from "~/rightPanelStore";

/** Whether a panel tab has what a floating view shows: the two are never on screen together. */
export function panelSurfaceShows(
  surface: RightPanelSurface | null,
  source: PreviewMiniPlayerSource,
): boolean {
  switch (source.kind) {
    case "design":
      return surface?.kind === "design";
    case "browser":
      return surface?.kind === "preview" && surface.resourceId === source.tabId;
    case "device":
      return (
        surface?.kind === "device" &&
        surface.target?.hostId === source.hostId &&
        surface.target.deviceId === source.deviceId
      );
    case "shown": {
      const { target } = source.item;
      switch (target?.tool) {
        case "file":
          return (
            surface?.kind === "file" &&
            (surface.relativePath === target.path ||
              surface.relativePath === workspaceRelativeFilePath(target.path, source.cwd))
          );
        case "changes":
          return surface?.kind === "diff";
        case "terminal":
          return surface?.kind === "terminal" && surface.terminalIds.includes(target.terminalId);
        case "pull-request":
          return surface?.kind === "pull-request" && surface.url === target.url;
        default:
          return false;
      }
    }
  }
}
