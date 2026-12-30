import { useNavigate } from "@tanstack/react-router";
import { NO_LOSS, publishLossText } from "@yunoo/client-runtime/automation-loss";
import {
  AuthOrchestrationOperateScope,
  AutomationId,
  type AutomationSummary,
  type EnvironmentId,
} from "@yunoo/contracts";
import { T, useGT, useMessages } from "gt-react";
import { useState } from "react";

import { requestConfirmDialog } from "~/confirmDialog";
import { automationEnvironment } from "~/state/automations";
import { useEnvironmentQuery } from "~/state/query";
import { useEnvironmentScopeDenied } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { forgetAutomation } from "../new-design/automations/automationsView";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import { useUnreadText } from "./automationUnreadText";

/** In place of the canvas of an automation nobody can read: why, and what is left to do. */
export function AutomationUnreadable(props: {
  readonly environmentId: EnvironmentId;
  readonly automationId: string;
  /** Opens it once its draft was made anew; null when its published version cannot be read either. */
  readonly onRestarted: (() => void) | null;
}) {
  const gt = useGT();
  const messages = useMessages();
  const navigate = useNavigate();
  const unreadText = useUnreadText();
  const { environmentId, onRestarted } = props;
  const id = AutomationId.make(props.automationId);
  const mayWrite = !useEnvironmentScopeDenied(environmentId, AuthOrchestrationOperateScope);
  const remove = useAtomCommand(automationEnvironment.delete, { reportFailure: false });
  const restart = useAtomCommand(automationEnvironment.restartDraft, { reportFailure: false });
  const listed = useEnvironmentQuery(automationEnvironment.list({ environmentId, input: {} }));
  const summary = listed.data?.automations.find((each) => each.id === id);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<"delete" | "restart" | null>(null);

  const why = (automation: AutomationSummary) => {
    if (onRestarted !== null && automation.cannotStart !== undefined) {
      return gt`The changes you were making to it can no longer be read, so it cannot be opened. It cannot start either.`;
    }
    // What runs is another version than the one being changed: it can be sound all the same.
    if (automation.publishedVersion === null || automation.cannotStart !== undefined) {
      return gt`Its steps can no longer be read, so it cannot start, nor be changed.`;
    }
    return automation.enabled
      ? gt`The changes you were making to it can no longer be read, so it cannot be opened. It still runs as you last applied it.`
      : gt`The changes you were making to it can no longer be read, so it cannot be opened. It is paused.`;
  };
  const askThenRestart = async (automation: AutomationSummary, onDone: () => void) => {
    setBusy(true);
    setFailed(null);
    const costs = [
      gt`The changes you were making to it are replaced and cannot be had back. The version you last applied does not change.`,
      unreadText.updateFirst,
    ];
    const sure = await (requestConfirmDialog(
      `${gt`Start “${{ name: automation.name }}” again from the version you last applied?`}\n${costs.join("\n")}`,
      { variant: "destructive", confirmLabel: gt`Start again` },
    ) ?? Promise.resolve(false));
    if (sure) {
      const result = await restart({ environmentId, input: { id } });
      if (result._tag === "Success") return onDone();
      setFailed("restart");
    }
    setBusy(false);
  };
  const askThenDelete = async (automation: AutomationSummary) => {
    setBusy(true);
    setFailed(null);
    const starts = (automation.heldStarts ?? 0) + (automation.waitingCalls ?? 0);
    const costs = [
      gt`Its steps, its settings and its history will be gone.`,
      // Several can go on at once, and the list tells of the last one only.
      gt`Any run still going on stops now.`,
      publishLossText({ ...NO_LOSS, starts }, messages),
      gt`This cannot be undone.`,
    ];
    const sure = await (requestConfirmDialog(
      `${gt`Delete “${{ name: automation.name }}”?`}\n${costs.filter(Boolean).join(" ")}\n${unreadText.updateFirst}`,
      { variant: "destructive", confirmLabel: gt`Delete` },
    ) ?? Promise.resolve(false));
    if (sure) {
      const result = await remove({ environmentId, input: { id } });
      if (result._tag === "Success") {
        forgetAutomation(id);
        listed.refresh();
        return void navigate({ to: "/automations" });
      }
      setFailed("delete");
    }
    setBusy(false);
  };

  // Its name and what goes with it come from the list: nothing is offered before it is read.
  if (summary === undefined) {
    return listed.error === null && listed.data === null ? (
      <Spinner size="lg" tone="muted" />
    ) : (
      <div className="flex flex-col items-center gap-3">
        <p className="text-sm text-muted-foreground">{gt`This automation could not be read.`}</p>
        <Button size="sm" variant="outline" onClick={listed.refresh}>
          <T>Try again</T>
        </Button>
      </div>
    );
  }
  return (
    <div className="flex max-w-md flex-col items-center gap-3 px-6 text-center">
      <h1 className="text-base font-medium wrap-anywhere">{summary.name}</h1>
      <p className="text-sm text-muted-foreground">{`${why(summary)} ${unreadText.updateFirst}`}</p>
      {mayWrite ? (
        <>
          <p className="text-sm text-muted-foreground">
            {onRestarted === null
              ? gt`Otherwise, you can delete it and make it again.`
              : gt`Otherwise, you can start again from the version you last applied, or delete it.`}
          </p>
          {onRestarted === null ? null : (
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => void askThenRestart(summary, onRestarted)}
            >
              <T>Start again from the version you last applied</T>
            </Button>
          )}
          <Button
            size="sm"
            variant="destructive-outline"
            disabled={busy}
            onClick={() => void askThenDelete(summary)}
          >
            <T>Delete</T>
          </Button>
        </>
      ) : null}
      {failed !== null ? (
        <p role="alert" className="text-sm text-destructive-foreground">
          {failed === "delete"
            ? gt`It could not be deleted.`
            : gt`It could not be started again from that version. Try again.`}
        </p>
      ) : null}
    </div>
  );
}
