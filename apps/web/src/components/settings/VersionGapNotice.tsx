import {
  appUpdateInstruction,
  SERVER_UPDATE_COMMAND,
  serverUpdateInstruction,
  versionGapText,
  type VersionGap,
} from "@yunoo/client-runtime/connection";
import type { EnvironmentId } from "@yunoo/contracts";
import { useNavigate } from "@tanstack/react-router";
import { msg, T, useGT, useMessages } from "gt-react";

import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { Button } from "../ui/button";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { ServerUpdateButton } from "./ServerUpdateButton";

export function VersionGapNotice({
  gap,
  serverUpdateText,
  server,
}: {
  readonly gap: VersionGap;
  /** The blocked connection's own sentence, shown instead of the versions when the server did not report any. */
  readonly serverUpdateText?: string | null;
  /** The saved server behind, which a device allowed to maintain it can update from here. */
  readonly server?: { readonly environmentId: EnvironmentId; readonly host: string };
}) {
  const gt = useGT();
  const m = useMessages();
  const updates = window.desktopBridge?.updates;
  const navigate = useNavigate();
  const { copyToClipboard } = useCopyToClipboard({
    target: {
      target: "update command",
      unavailableMessage: msg("Clipboard API is unavailable while copying the update command."),
      failureMessage: msg("Failed to copy the update command to the clipboard."),
    },
    onError: (error) =>
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Could not copy the command`,
          description: error.message,
        }),
      ),
  });
  return (
    <div className="grid gap-1 text-xs text-muted-foreground">
      <p>{serverUpdateText ?? versionGapText(gap, m)}</p>
      {gap.side === "server" ? (
        <p className="flex flex-wrap items-center gap-2">
          <span>
            {serverUpdateInstruction(m)}{" "}
            <code className="text-foreground">{SERVER_UPDATE_COMMAND}</code>
          </span>
          <Button
            type="button"
            size="xs"
            variant="outline"
            onClick={() => copyToClipboard(SERVER_UPDATE_COMMAND, undefined)}
          >
            <T>Copy command</T>
          </Button>
          {server ? (
            <ServerUpdateButton
              environmentId={server.environmentId}
              host={server.host}
              targetVersion={gap.appVersion}
            />
          ) : null}
        </p>
      ) : updates ? (
        <p>
          <Button
            type="button"
            size="xs"
            variant="outline"
            onClick={() => {
              updates
                .check()
                .catch((error) => console.error("Could not check for app updates", error));
              void navigate({
                to: "/settings/about",
                hash: "updates",
                hashScrollIntoView: false,
                state: { settingsTargetHighlight: true },
              });
            }}
          >
            <T>Update the app</T>
          </Button>
        </p>
      ) : (
        <p>{appUpdateInstruction(m)}</p>
      )}
    </div>
  );
}
