import { pausedApps } from "@yunoo/client-runtime/atelier/apps";
import type { EnvironmentId } from "@yunoo/contracts";
import { useAtomValue } from "@effect/atom-react";
import { useGT } from "gt-react-native";
import { useState } from "react";

import { confirm } from "../../components/ui/Dialog";
import { useWhen } from "../../features/automations/automationText";
import { appEnvironment } from "../../state/apps";
import { useAtomCommand } from "../../state/use-atom-command";
import { useNamesText, usePausedText, useProblemText, useRestoreErrorText } from "./appTexts";
import { Note, SmallButton } from "./AtelierParts";
import type { AtelierAppsView } from "./useAtelier";

/** Every app is cut, and the way back. */
function AppsCut(props: { readonly environmentId: EnvironmentId; readonly at: string }) {
  const gt = useGT();
  const when = useWhen();
  const errorText = useRestoreErrorText();
  const { environmentId } = props;
  const restore = useAtomCommand(appEnvironment.restore, { reportFailure: false });
  const mayRestore = useAtomValue(appEnvironment.restore.permissionAtom(environmentId));
  const [isRunning, setIsRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const send = async () => {
    setIsRunning(true);
    setError(null);
    const result = await restore({ environmentId, input: {} });
    setIsRunning(false);
    if (result._tag !== "Success") setError(errorText(result));
  };
  return (
    <>
      <Note
        tone="warning"
        action={
          mayRestore ? (
            <SmallButton
              label={gt({ context: "give the bots their apps back" })`Restore`}
              loading={isRunning}
              onPress={() =>
                confirm({
                  title: gt`Restore your apps?`,
                  message: [
                    gt`Your bots get back at once what you had given them, except what you took away in the meantime.`,
                    gt`What was refused during the cut is not sent on its own.`,
                  ].join("\n\n"),
                  cancelText: gt`Cancel`,
                  confirmText: gt({ context: "give the bots their apps back" })`Restore`,
                  onConfirm: () => void send(),
                })
              }
            />
          ) : undefined
        }
      >
        {gt`Your apps connected through Composio have been cut since ${{ time: when.past(props.at) }}. No bot can use them.`}
      </Note>
      {error === null ? null : <Note tone="error">{error}</Note>}
    </>
  );
}

/** What bots cannot use, and what keeps the apps from being complete, when something does. */
export function AppsNotices(props: {
  readonly environmentId: EnvironmentId;
  readonly view: AtelierAppsView;
}) {
  const gt = useGT();
  const names = useNamesText();
  const pausedText = usePausedText();
  const problemText = useProblemText();
  const { cutAt, error, own, problem, refresh } = props.view;
  const paused = pausedApps(own);
  const why = paused[0]?.connection?.paused;
  const again = <SmallButton label={gt`Try again`} onPress={refresh} />;
  return (
    <>
      {cutAt === null ? null : <AppsCut environmentId={props.environmentId} at={cutAt} />}
      {why === undefined ? null : (
        <Note tone="warning">{pausedText(why, names.apps(paused.map(({ name }) => name)))}</Note>
      )}
      {error !== null ? (
        <Note tone="warning" action={again}>
          {error}
        </Note>
      ) : problem === null || why === "key" ? null : (
        <Note
          {...(problem === "limit" || problem === "unavailable" ? { action: again } : {})}
          tone={problem === "no-key" ? "plain" : "warning"}
        >
          {problemText(problem)}
        </Note>
      )}
    </>
  );
}
