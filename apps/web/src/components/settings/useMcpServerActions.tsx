import type { EnvironmentId, McpServerConfig } from "@yunoo/contracts";
import { T, useGT, useMessages } from "gt-react";
import { useState } from "react";

import { formatEnvironmentQueryError } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { useMcpSignInDialog } from "../chat/McpSignInDialog";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import { toastManager } from "../ui/toast";

/** Signing in to a server, out of it, and removing it, with the windows they need. */
export function useMcpServerActions(options: {
  readonly environmentId: EnvironmentId;
  /** The key it is saved under. */
  readonly server: string;
  /** The name it shows. */
  readonly name: string;
  readonly transport: McpServerConfig["transport"]["type"] | undefined;
  readonly signedIn: boolean;
  readonly onRemoved?: () => void;
}) {
  const { environmentId, name, server } = options;
  const gt = useGT();
  const m = useMessages();
  const start = useAtomCommand(serverEnvironment.mcpGatewaySignInStart, { reportFailure: false });
  const complete = useAtomCommand(serverEnvironment.mcpGatewaySignInComplete, {
    reportFailure: false,
  });
  const signOut = useAtomCommand(serverEnvironment.mcpGatewaySignOut, { reportFailure: false });
  const save = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: false });
  const [signingOut, setSigningOut] = useState(false);
  const [removing, setRemoving] = useState<"confirm" | "busy" | null>(null);
  const input = { server };
  const { begin, dialog } = useMcpSignInDialog({
    server: name,
    start: async () => {
      const result = await start({ environmentId, input });
      return result._tag === "Failure"
        ? { ok: false, message: formatEnvironmentQueryError(result.cause, m) }
        : { ok: true, value: result.value.authorizationUrl };
    },
    complete: async (callbackUrl) => {
      const result = await complete({ environmentId, input: { ...input, callbackUrl } });
      return result._tag === "Failure"
        ? { ok: false, message: formatEnvironmentQueryError(result.cause, m) }
        : { ok: true, value: result.value };
    },
  });
  const leave = async () => {
    setSigningOut(true);
    const result = await signOut({ environmentId, input });
    setSigningOut(false);
    toastManager.add(
      result._tag === "Failure"
        ? {
            type: "error",
            title: gt`Couldn't sign out of ${{ server: name }}`,
            description: formatEnvironmentQueryError(result.cause, m),
          }
        : { type: "success", title: gt`Signed out of ${{ server: name }}` },
    );
  };
  const remove = async () => {
    setRemoving("busy");
    // The sign-in goes first: a removed server's grant would outlive it, unreachable. Any HTTP
    // server, since another client may have signed it in after this list was read.
    const signedOut =
      options.transport === "http" ? await signOut({ environmentId, input }) : undefined;
    const result =
      signedOut?._tag === "Failure"
        ? signedOut
        : await save({ environmentId, input: { patch: { mcpServers: { [server]: null } } } });
    setRemoving(null);
    toastManager.add(
      result._tag === "Failure"
        ? {
            type: "error",
            title: gt`Couldn't remove ${{ server: name }}`,
            description: formatEnvironmentQueryError(result.cause, m),
          }
        : { type: "success", title: gt`Removed ${{ server: name }}` },
    );
    if (result._tag !== "Failure") options.onRemoved?.();
  };
  return {
    signIn: begin,
    signingOut,
    signOut: () => void leave(),
    remove: () => setRemoving("confirm"),
    dialogs: (
      <>
        {dialog}
        <AlertDialog
          open={removing !== null}
          onOpenChange={(open) => {
            if (!open && removing !== "busy") setRemoving(null);
          }}
        >
          <AlertDialogPopup>
            <AlertDialogHeader>
              <AlertDialogTitle>{gt`Remove ${{ server: name }}?`}</AlertDialogTitle>
              <AlertDialogDescription>
                {options.signedIn ? (
                  <T>Agents stop getting it from Yunoo, and Yunoo signs out of it.</T>
                ) : (
                  <T>Agents stop getting it from Yunoo.</T>
                )}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogClose
                disabled={removing === "busy"}
                render={<Button variant="outline" disabled={removing === "busy"} />}
              >
                <T>Cancel</T>
              </AlertDialogClose>
              <Button
                variant="destructive"
                disabled={removing === "busy"}
                onClick={() => void remove()}
              >
                {removing === "busy" && <Spinner size="sm" />}
                <T>Remove</T>
              </Button>
            </AlertDialogFooter>
          </AlertDialogPopup>
        </AlertDialog>
      </>
    ),
  };
}
