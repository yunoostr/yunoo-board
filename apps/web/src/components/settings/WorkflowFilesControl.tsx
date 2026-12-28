import { thrownErrorMessage } from "@yunoo/client-runtime/errors";
import { squashAtomCommandFailure } from "@yunoo/client-runtime/state/runtime";
import {
  AuthSettingsWriteScope,
  AuthTerminalOperateScope,
  isManagedSettingPath,
} from "@yunoo/contracts";
import { Link } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import { useState } from "react";

import type { EnvironmentPresentation } from "../../state/environments";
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
import { Switch } from "../ui/switch";
import { toastManager } from "../ui/toast";

/** Allows a server's workflow files, by way of the page that shows them, or stops them. */
export function WorkflowFilesControl({
  environment,
}: {
  readonly environment: Pick<EnvironmentPresentation, "environmentId" | "label" | "serverConfig">;
}) {
  const { environmentId, label, serverConfig } = environment;
  const gt = useGT();
  const m = useMessages();
  const [isAsking, setIsAsking] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const stop = useAtomCommand(serverEnvironment.stopWorkflowFiles, { reportFailure: false });
  const update = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: false });
  const canStop = useEnvironmentScope(environmentId, AuthTerminalOperateScope);
  const canWriteSettings = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  if (serverConfig === null) return null;
  const isOn = serverConfig.settings.workflowsEnabled;

  const save = async (
    saving: ReturnType<typeof stop> | ReturnType<typeof update>,
  ): Promise<void> => {
    setIsSaving(true);
    const result = await saving;
    setIsSaving(false);
    setIsAsking(false);
    if (result._tag === "Success") return;
    toastManager.add({
      type: "error",
      title: gt`Setting not saved`,
      description:
        thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`Something went wrong.`,
    });
  };

  // A server from before the consent goes by its setting.
  if (serverConfig.environment.capabilities.workflowFilesConsent !== true) {
    return (
      <Switch
        checked={isOn}
        disabled={
          isSaving ||
          !canWriteSettings ||
          isManagedSettingPath(serverConfig.managedPolicy, "workflowsEnabled")
        }
        onCheckedChange={(checked) =>
          void save(
            update({ environmentId, input: { patch: { workflowsEnabled: Boolean(checked) } } }),
          )
        }
        aria-label={gt`Workflows on ${{ name: label }}`}
      />
    );
  }
  if (!isOn) {
    return (
      <Button
        size="xs"
        variant="outline"
        aria-label={gt`Review the workflow files of ${{ name: label }}`}
        render={<Link to="/workflows" search={{ env: environmentId }} />}
      >
        <T>Review files</T>
      </Button>
    );
  }
  return (
    <>
      <Button
        size="xs"
        variant="outline"
        disabled={!canStop}
        aria-label={gt`Stop workflows on ${{ name: label }}`}
        onClick={() => setIsAsking(true)}
      >
        <T>Stop…</T>
      </Button>
      <AlertDialog open={isAsking} onOpenChange={(next) => !isSaving && setIsAsking(next)}>
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>{gt`Stop workflows on ${{ name: label }}?`}</AlertDialogTitle>
            <AlertDialogDescription>
              <T>
                Runs under way stop where they are, and an agent already at work finishes its turn.
                No schedule starts one, and a run that waits for your answer cannot take it. Nothing
                is deleted: once you allow the files again, runs go on, and a step cut short starts
                over.
              </T>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" disabled={isSaving} />}>
              <T>Cancel</T>
            </AlertDialogClose>
            <Button
              variant="destructive"
              disabled={isSaving}
              onClick={() => void save(stop({ environmentId, input: {} }))}
            >
              <T>Stop workflows</T>
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </>
  );
}
