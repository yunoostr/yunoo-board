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
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";

/** In place of the canvas of an automation nobody can read: why, and what is left to do. */
export function AutomationUnreadable(props: {
  readonly environmentId: EnvironmentId;
  readonly automationId: string;
}) {
  const gt = useGT();
  const messages = useMessages();
  const navigate = useNavigate();
  const { environmentId } = props;
  const id = AutomationId.make(props.automationId);
  const mayWrite = !useEnvironmentScopeDenied(environmentId, AuthOrchestrationOperateScope);
  const remove = useAtomCommand(automationEnvironment.delete, { reportFailure: false });
  const listed = useEnvironmentQuery(automationEnvironment.list({ environmentId, input: {} }));
  const summary = listed.data?.automations.find((each) => each.id === id);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const why = (automation: AutomationSummary) => {
    // What runs is another version than the one being changed: it can be sound all the same.
    if (automation.publishedVersion === null || automation.cannotStart !== undefined) {
      return gt`Its steps can no longer be read, so it cannot start, nor be changed.`;
    }
    return automation.enabled
      ? gt`The changes you were making to it can no longer be read, so it cannot be opened. It still runs as you last applied it.`
      : gt`The changes you were making to it can no longer be read, so it cannot be opened. It is paused.`;
  };
  const askThenDelete = async (automation: AutomationSummary) => {
    setBusy(true);
    setFailed(false);
    const starts = (automation.heldStarts ?? 0) + (automation.waitingCalls ?? 0);
    const costs = [
      gt`Its steps, its settings and its history will be gone.`,
      // Several can go on at once, and the list tells of the last one only.
      gt`Any run still going on stops now.`,
      publishLossText({ ...NO_LOSS, starts }, messages),
      gt`This cannot be undone.`,
    ];
    const sure = await (requestConfirmDialog(
      `${gt`Delete “${{ name: automation.name }}”?`}\n${costs.filter(Boolean).join(" ")}`,
      { variant: "destructive", confirmLabel: gt`Delete` },
    ) ?? Promise.resolve(false));
    if (sure) {
      const result = await remove({ environmentId, input: { id } });
      if (result._tag === "Success") return void navigate({ to: "/automations" });
      setFailed(true);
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
      <p className="text-sm text-muted-foreground">
        {/* Made by a newer Yunoo, it reads again once this one is as new. */}
        {`${why(summary)} ${gt`If the Yunoo it runs on is not up to date, update it first: that may be enough.`}`}
      </p>
      {mayWrite ? (
        <>
          <p className="text-sm text-muted-foreground">
            {gt`Otherwise, you can delete it and make it again.`}
          </p>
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
      {failed ? (
        <p role="alert" className="text-sm text-destructive-foreground">
          {gt`It could not be deleted.`}
        </p>
      ) : null}
    </div>
  );
}
