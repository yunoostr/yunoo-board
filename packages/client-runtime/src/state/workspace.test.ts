import { EnvironmentId } from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import { projectWorkspaceState, workspaceConnectionStatusPresentation } from "./workspace.ts";

describe("workspaceConnectionStatusPresentation", () => {
  it("reports a connected machine's sync only while the list waits for it", () => {
    const state = projectWorkspaceState({
      isReady: true,
      networkStatus: "online",
      environments: [
        {
          environmentId: EnvironmentId.make("server"),
          environmentLabel: "server",
          displayUrl: "server",
          isEnabled: true,
          isPinned: false,
          connectionState: "connected",
          connectionError: null,
          connectionErrorTraceId: null,
        },
      ],
      shellSummary: { hasSnapshot: true, hasSynchronizingShell: true, firstError: null },
      hasSyncingConnectedEnvironment: true,
    });
    const status = (quietSync: boolean) =>
      workspaceConnectionStatusPresentation(state, undefined, false, quietSync);
    expect(status(false)?.label).toBe("Syncing threads...");
    expect(status(true)).toBeNull();
  });
});
