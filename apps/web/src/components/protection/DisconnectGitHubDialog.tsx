import {
  BOTS_GITHUB_ENDED,
  BOTS_GITHUB_NO_KEY,
  BOTS_GITHUB_SIGN_IN_INSTANCE_ID,
  type EnvironmentId,
} from "@yunoo/contracts";
import { T } from "gt-react";
import { useState } from "react";

import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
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
import { CopyButton } from "./Step";

/** Takes the bots' access to GitHub back, and says so when a key they had may still work. */
export function DisconnectGitHubDialog(props: {
  readonly environmentId: EnvironmentId;
  readonly finalFocus: () => HTMLElement | null;
  readonly onClose: () => void;
}) {
  const logout = useAtomCommand(serverEnvironment.logoutProviderAuth, { reportFailure: false });
  const [state, setState] = useState<"idle" | "running" | "failed">("idle");
  /** Why a key may still work, in English. */
  const [doubt, setDoubt] = useState<string | null>(null);
  const confirm = async () => {
    setState("running");
    const result = await logout({
      environmentId: props.environmentId,
      input: { instanceId: BOTS_GITHUB_SIGN_IN_INSTANCE_ID },
    });
    if (result._tag !== "Success") return setState("failed");
    const { message } = result.value;
    if (message === BOTS_GITHUB_ENDED || message === BOTS_GITHUB_NO_KEY) return props.onClose();
    setState("idle");
    setDoubt(message ?? "");
  };
  return (
    <AlertDialog
      open
      onOpenChange={(open) => {
        if (!open && state !== "running") props.onClose();
      }}
    >
      <AlertDialogPopup finalFocus={props.finalFocus}>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {doubt === null ? <T>Disconnect GitHub?</T> : <T>Your bots left GitHub</T>}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {doubt === null ? (
              <T>Your bots still work, but can’t push their work until you connect it again.</T>
            ) : (
              <T>
                Yunoo can’t confirm that every key they had stopped working. To be sure, remove
                “GitHub CLI” in your GitHub settings, under Applications: it also signs out the ones
                you use yourself.
              </T>
            )}
          </AlertDialogDescription>
          {doubt === null || doubt === "" ? null : (
            <div>
              <CopyButton size="sm" text={doubt}>
                <T>Copy the details for support</T>
              </CopyButton>
            </div>
          )}
          {state === "failed" ? (
            <p role="alert" className="text-sm text-destructive-foreground">
              <T>GitHub could not be disconnected: your bots may still have access. Try again.</T>
            </p>
          ) : null}
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose render={<Button variant="outline" disabled={state === "running"} />}>
            {doubt === null ? <T>Cancel</T> : <T context="button, closes the dialog">Close</T>}
          </AlertDialogClose>
          {doubt === null ? (
            <Button
              variant="destructive"
              disabled={state === "running"}
              onClick={() => void confirm()}
            >
              <T>Disconnect</T>
            </Button>
          ) : null}
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}
