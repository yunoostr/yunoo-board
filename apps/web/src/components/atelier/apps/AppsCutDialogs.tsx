import {
  isAtomCommandOutcomeUnknown,
  squashAtomCommandFailure,
} from "@yunoo/client-runtime/state/runtime";
import { AppAccessError, type EnvironmentId } from "@yunoo/contracts";
import { T, useGT, useLocale } from "gt-react";
import * as Schema from "effect/Schema";
import { useState } from "react";

import { appEnvironment } from "~/state/apps";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../../ui/button";
import { AppsConfirmDialog } from "./AppsConfirmDialog";
import { type AppsCut, useCutTime } from "./useAppsCut";

const isAccessError = Schema.is(AppAccessError);
const reasonOf = (result: Parameters<typeof squashAtomCommandFailure>[0]) => {
  const failure = squashAtomCommandFailure(result);
  return isAccessError(failure) ? failure.reason : null;
};

export function CutAppsDialog(props: {
  readonly environmentId: EnvironmentId;
  /** The apps connected through Composio; empty when they are not all known. */
  readonly apps: ReadonlyArray<string>;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const cut = useAtomCommand(appEnvironment.cut, { reportFailure: false });
  const names = new Intl.ListFormat(locale, { type: "conjunction" }).format(props.apps);
  const confirm = async () => {
    const result = await cut({ environmentId: props.environmentId, input: {} });
    return result._tag === "Success"
      ? null
      : reasonOf(result) === "storage"
        ? gt`Your apps are cut, but this could not be saved: if Yunoo restarts, your bots get them back. Try again.`
        : isAtomCommandOutcomeUnknown(result)
          ? gt`The connection was lost: check here whether your apps are cut.`
          : gt`Something went wrong. Try again.`;
  };
  return (
    <AppsConfirmDialog
      destructive
      title={<T>Cut all apps?</T>}
      description={
        names === ""
          ? gt`Your bots lose access at once to every app connected through Composio, even in the middle of a task.`
          : gt`Your bots lose access at once to ${{ names }}, even in the middle of a task.`
      }
      action={<T context="cut every app off from the bots">Cut</T>}
      onConfirm={confirm}
      onClose={props.onClose}
    >
      <p className="text-sm text-muted-foreground">
        <T>What you gave them stays noted: “Restore” puts everything back as before.</T>
      </p>
      <p className="text-sm text-muted-foreground">
        <T>
          What has already been sent cannot be called back: the app may still do it. Linear, GitHub
          and Jira, which Yunoo connects itself, are not cut, nor are the servers added by hand.
        </T>
      </p>
    </AppsConfirmDialog>
  );
}

export function RestoreAppsDialog(props: {
  readonly environmentId: EnvironmentId;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const restore = useAtomCommand(appEnvironment.restore, { reportFailure: false });
  const confirm = async () => {
    const result = await restore({ environmentId: props.environmentId, input: {} });
    if (result._tag === "Success") return null;
    const reason = reasonOf(result);
    return reason === "off"
      ? gt`Apps are turned off on this computer: your apps are still cut.`
      : reason === "storage"
        ? gt`This could not be saved: your apps are still cut. Try again.`
        : isAtomCommandOutcomeUnknown(result)
          ? gt`The connection was lost: check here whether your apps are cut.`
          : gt`Something went wrong. Try again.`;
  };
  return (
    <AppsConfirmDialog
      title={<T>Restore your apps?</T>}
      description={gt`Your bots get back at once what you had given them, except what you took away in the meantime.`}
      action={<T context="give the bots their apps back">Restore</T>}
      onConfirm={confirm}
      onClose={props.onClose}
    >
      <p className="text-sm text-muted-foreground">
        <T>What was refused during the cut is not sent on its own.</T>
      </p>
    </AppsConfirmDialog>
  );
}

/** Where apps are listed: every one is cut, and the way back. */
export function AppsCutNotice(props: { readonly cut: AppsCut }) {
  const gt = useGT();
  const time = useCutTime(props.cut.at);
  const [restoring, setRestoring] = useState(false);
  return (
    <div role="status" className="flex flex-wrap items-center gap-3 px-2 text-sm">
      <span className="text-warning-foreground">
        {gt`Your apps connected through Composio have been cut since ${{ time }}. No bot can use them.`}
      </span>
      <Button size="sm" variant="outline" onClick={() => setRestoring(true)}>
        <T context="give the bots their apps back">Restore</T>
      </Button>
      {restoring ? (
        <RestoreAppsDialog
          environmentId={props.cut.environmentId}
          onClose={() => setRestoring(false)}
        />
      ) : null}
    </div>
  );
}
