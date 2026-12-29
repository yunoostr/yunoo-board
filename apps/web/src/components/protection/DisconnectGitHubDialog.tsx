import {
  BOTS_GITHUB_ENDED,
  BOTS_GITHUB_NO_KEY,
  BOTS_GITHUB_SIGN_IN_INSTANCE_ID,
  type EnvironmentId,
  type GitHubKeyKind,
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
import { GitHubKeysLeft } from "./GitHubKeysLeft";
import { CopyButton } from "./Step";

/** Takes the bots' access to GitHub back, and says so when a key they had may still work. */
export function DisconnectGitHubDialog(props: {
  readonly environmentId: EnvironmentId;
  readonly finalFocus: () => HTMLElement | null;
  readonly onClose: () => void;
}) {
  const logout = useAtomCommand(serverEnvironment.logoutProviderAuth, { reportFailure: false });
  const [state, setState] = useState<"idle" | "running" | "failed">("idle");
  /** The keys that may still work, and why, in English. */
  const [doubt, setDoubt] = useState<{
    readonly kinds: ReadonlyArray<GitHubKeyKind>;
    readonly detail: string;
  } | null>(null);
  const confirm = async () => {
    setState("running");
    const result = await logout({
      environmentId: props.environmentId,
      input: { instanceId: BOTS_GITHUB_SIGN_IN_INSTANCE_ID },
    });
    if (result._tag !== "Success") return setState("failed");
    const { gitHubKeysLeft, message } = result.value;
    // A server from before `gitHubKeysLeft` only says it in words.
    const isEnded = message === BOTS_GITHUB_ENDED || message === BOTS_GITHUB_NO_KEY;
    const kinds = gitHubKeysLeft ?? (isEnded ? [] : (["account", "token"] as const));
    if (kinds.length === 0) return props.onClose();
    setState("idle");
    setDoubt({ kinds, detail: message ?? "" });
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
              <GitHubKeysLeft kinds={doubt.kinds} />
            )}
          </AlertDialogDescription>
          {doubt === null || doubt.detail === "" ? null : (
            <div>
              <CopyButton size="sm" text={doubt.detail}>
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
