import { thrownErrorMessage } from "@yunoo/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@yunoo/client-runtime/state/runtime";
import {
  AuthSettingsWriteScope,
  AuthTerminalOperateScope,
  type EnvironmentId,
  isManagedSettingPath,
} from "@yunoo/contracts";
import { T, useGT, useMessages } from "gt-react";
import { useState } from "react";

import { useEnvironment } from "../../state/environments";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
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
import { toastManager } from "../ui/toast";

/** Stops the workflow files of a server that runs them. Reading them again is how they restart. */
export function WorkflowFilesStop({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const m = useMessages();
  const environment = useEnvironment(environmentId);
  const [isAsking, setIsAsking] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const stop = useAtomCommand(serverEnvironment.stopWorkflowFiles, { reportFailure: false });
  const update = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: false });
  const canOperate = useEnvironmentScope(environmentId, AuthTerminalOperateScope);
  const canWriteSettings = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const config = environment?.serverConfig ?? null;
  if (environment === null || config === null) return null;
  const name = environment.label;
  // A server from before the consent goes by its setting.
  const hasConsent = config.environment.capabilities.workflowFilesConsent === true;
  const canStop = hasConsent
    ? canOperate
    : canWriteSettings && !isManagedSettingPath(config.managedPolicy, "workflowsEnabled");

  const stopNow = async () => {
    setIsSaving(true);
    const result = await (hasConsent
      ? stop({ environmentId, input: {} })
      : update({ environmentId, input: { patch: { workflowsEnabled: false } } }));
    setIsSaving(false);
    setIsAsking(false);
    if (result._tag === "Success" || isAtomCommandInterrupted(result)) return;
    toastManager.add({
      type: "error",
      title: gt`The workflows were not stopped`,
      description:
        thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`Something went wrong.`,
    });
  };

  return (
    <>
      <Button
        size="sm"
        variant="outline"
        disabled={!canStop}
        aria-label={gt`Stop workflows on ${{ name }}`}
        onClick={() => setIsAsking(true)}
      >
        <T>Stop…</T>
      </Button>
      <AlertDialog open={isAsking} onOpenChange={(next) => !isSaving && setIsAsking(next)}>
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>{gt`Stop workflows on ${{ name }}?`}</AlertDialogTitle>
            <AlertDialogDescription>
              <T>
                Runs under way stop where they are, and an agent already at work finishes its turn.
                No schedule starts one, and a run that waits for your answer cannot take it. Nothing
                is deleted: once you allow the files again, runs go on, and a step cut short starts
                over.
              </T>
              {hasConsent ? null : (
                <>
                  {" "}
                  <T>This machine has an older Yunoo: update it to allow them again.</T>
                </>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" disabled={isSaving} />}>
              <T>Cancel</T>
            </AlertDialogClose>
            <Button variant="destructive" disabled={isSaving} onClick={() => void stopNow()}>
              <T>Stop workflows</T>
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </>
  );
}
