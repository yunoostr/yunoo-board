import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@yunoo/contracts";
import {
  serverUpdateStateAtom,
  type ServerUpdateFailureReason,
} from "@yunoo/client-runtime/state/serverUpdate";
import { AsyncResult } from "effect/reactivity";
import { T, useGT } from "gt-react";
import { useState } from "react";

import { serverUpdateStatusAtom, updateServer } from "../../state/serverUpdate";
import { useAtomCommand } from "../../state/use-atom-command";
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
import { stackedThreadToast, toastManager } from "../ui/toast";

/** Asks the server to run `yunoo update` itself; shown only to a device it lets do that. */
export function ServerUpdateButton({
  environmentId,
  host,
  targetVersion,
}: {
  readonly environmentId: EnvironmentId;
  readonly host: string;
  readonly targetVersion: string;
}) {
  const gt = useGT();
  const [confirming, setConfirming] = useState(false);
  const status = useAtomValue(serverUpdateStatusAtom(environmentId));
  const state = useAtomValue(serverUpdateStateAtom(environmentId));
  const update = useAtomCommand(updateServer, { reportFailure: false });

  const failureText = (reason: ServerUpdateFailureReason, detail: string | undefined): string => {
    switch (reason) {
      case "forbidden":
        return gt`Could not update ${{ host }}: this device may not update it.`;
      case "not-a-service":
        return gt`Could not update ${{ host }}: Yunoo does not run as a service there. Run yunoo update on that machine.`;
      case "desktop-managed":
        return gt`Could not update ${{ host }}: Yunoo runs inside the desktop app there. Update that app.`;
      case "up-to-date":
        return gt`Could not update ${{ host }}: it already runs this version or a newer one.`;
      case "in-progress":
        return gt`Could not update ${{ host }}: an update is already running there.`;
      case "github-unreachable":
        return gt`Could not update ${{ host }}: it could not reach GitHub.`;
      case "unreachable":
        return gt`Could not update ${{ host }}: this device could not reach it.`;
      case "timeout":
        return gt`Could not update ${{ host }}: it did not come back within 10 minutes.`;
      case "failed":
      case "launch-failed":
        return gt`Could not update ${{ host }}: ${{ message: (detail ?? "").replace(/\.$/, "") }}.`;
    }
  };

  if (state.status === "updating") {
    return (
      <span role="status" className="text-foreground">
        {gt`Updating ${{ host }}…`}
      </span>
    );
  }
  const failure =
    state.status === "failed" ? (
      <span role="alert" className="basis-full text-destructive">
        {failureText(state.reason, state.detail)}
      </span>
    ) : null;
  if (!AsyncResult.isSuccess(status)) return failure;
  const fromVersion = status.value.version;

  const runUpdate = async () => {
    setConfirming(false);
    const result = await update({ environmentId, version: targetVersion });
    if (result._tag === "Success") {
      toastManager.add(
        stackedThreadToast({
          type: "success",
          title: gt`${{ host }} is on Yunoo ${{ version: result.value }}`,
        }),
      );
    }
  };

  return (
    <>
      <Button type="button" size="xs" variant="outline" onClick={() => setConfirming(true)}>
        <T>Update server</T>
      </Button>
      {failure}
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>{gt`Update ${{ host }}?`}</AlertDialogTitle>
            <AlertDialogDescription>
              {gt`Yunoo on ${{ host }} goes from ${{ fromVersion }} to ${{ targetVersion }} and restarts. Agent turns running there stop and resume after the restart.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" />}>
              <T>Cancel</T>
            </AlertDialogClose>
            <Button onClick={() => void runUpdate()}>
              {gt({ context: "verb, updates the server" })`Update`}
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </>
  );
}
