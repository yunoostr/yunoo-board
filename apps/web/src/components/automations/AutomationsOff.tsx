import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@yunoo/client-runtime/state/runtime";
import { automationsHeldText } from "@yunoo/client-runtime/state/automations";
import { AuthSettingsWriteScope, type EnvironmentId, isManagedSettingPath } from "@yunoo/contracts";
import { T, useGT, useMessages } from "gt-react";
import { useState } from "react";

import { automationEnvironment } from "~/state/automations";
import { useEnvironment } from "~/state/environments";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { useEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "../ui/alert";
import { Button } from "../ui/button";

/** A machine whose automations are off: what goes on once they run again, for a person to decide. */
export function AutomationsOff(props: {
  readonly environmentId: EnvironmentId;
  /** Said only when there are several machines. */
  readonly machine: string | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId, machine } = props;
  const config = useEnvironment(environmentId)?.serverConfig ?? null;
  const policy = config?.managedPolicy;
  const isKeptOff = isManagedSettingPath(policy, "automationsEnabled");
  const canSay = config?.environment.capabilities.automationsHeld === true && !isKeptOff;
  const held = useEnvironmentQuery(
    canSay ? automationEnvironment.held({ environmentId, input: {} }) : null,
  );
  const canRestart = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const update = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: false });
  const [isSaving, setIsSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  if (config === null) return null;
  const title =
    machine === undefined
      ? gt`Automations are stopped`
      : gt`Automations are stopped on ${{ machine }}`;
  if (isKeptOff) {
    return (
      <Alert>
        <AlertTitle>{title}</AlertTitle>
        <AlertDescription>
          {gt`${{ organization: policy?.organization ?? "" }} keeps them off.`}
        </AlertDescription>
      </Alert>
    );
  }
  const isReading = canSay && held.data === null && held.error === null;
  const restart = async () => {
    setIsSaving(true);
    setFailure(null);
    const result = await update({ environmentId, input: { patch: { automationsEnabled: true } } });
    setIsSaving(false);
    if (result._tag === "Success" || isAtomCommandInterrupted(result)) return;
    const error = squashAtomCommandFailure(result);
    setFailure(error instanceof Error ? error.message : gt`Something went wrong.`);
  };
  return (
    <Alert variant="warning" role="status">
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>
        <p>
          <T>
            Nothing starts until you restart them. What came due in the meantime is not caught up.
          </T>
        </p>
        {isReading ? (
          <p>
            <T>Reading what would go on…</T>
          </p>
        ) : held.data === null ? (
          <p>
            <T>Those that are on start again, and unfinished runs go on.</T>
          </p>
        ) : (
          <ul className="list-disc ps-5">
            {automationsHeldText(held.data, m).map((line) => (
              <li key={line} className="wrap-anywhere">
                {line}
              </li>
            ))}
          </ul>
        )}
        {canRestart ? null : (
          <p>
            <T>This connection cannot restart them. Use a client that can change settings.</T>
          </p>
        )}
        {failure === null ? null : (
          <p role="alert" className="text-destructive-foreground">
            {failure}
          </p>
        )}
      </AlertDescription>
      <AlertAction>
        <Button
          size="sm"
          disabled={!canRestart || isSaving || isReading}
          onClick={() => void restart()}
        >
          <T context="verb, let the automations of a machine run again">Restart</T>
        </Button>
      </AlertAction>
    </Alert>
  );
}
