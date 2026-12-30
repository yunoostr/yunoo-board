import {
  type EnvironmentAutomation,
  pauseAllText,
  pausingTogether,
} from "@yunoo/client-runtime/state/automations";
import {
  type AtomCommandResult,
  squashAtomCommandFailure,
} from "@yunoo/client-runtime/state/runtime";
import { AuthOrchestrationOperateScope, type EnvironmentId } from "@yunoo/contracts";
import { part, plural, T, useGT, useMessages } from "gt-react";
import { PauseIcon } from "lucide-react";
import { useState } from "react";

import { requestConfirmDialog } from "~/confirmDialog";
import { automationEnvironment, usePausableEnvironments } from "~/state/automations";
import { useEnvironmentScope } from "~/state/session";
import { useSpaceView } from "~/state/spaces";
import { useAtomCommand } from "~/state/use-atom-command";
import { useAtomQueryRunner } from "~/state/use-atom-query-runner";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "../ui/alert";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { toastManager } from "../ui/toast";

const reasonOf = (result: AtomCommandResult<unknown, unknown>) => {
  const error = result._tag === "Failure" ? squashAtomCommandFailure(result) : undefined;
  return error instanceof Error ? error.message : undefined;
};

/** Pauses every automation of the machines shown, once a person read what that does. */
export function PauseAll(props: {
  readonly machines: ReadonlyArray<{
    readonly id: EnvironmentId;
    readonly label: string;
    /** Workflows written in code run there: they are not paused. */
    readonly hasCode: boolean;
  }>;
  readonly entries: ReadonlyArray<EnvironmentAutomation>;
  readonly isSeveral: boolean;
  /** Its icon alone, among the tools of the new design. */
  readonly isIcon?: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const pausable = usePausableEnvironments();
  const readHeld = useAtomQueryRunner(automationEnvironment.held, {
    reportFailure: false,
    refresh: true,
  });
  const readList = useAtomQueryRunner(automationEnvironment.list, {
    reportFailure: false,
    refresh: true,
  });
  const pauseAll = useAtomCommand(automationEnvironment.pauseAll, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  // A machine is paused whole: the page shows one space of it.
  const isBeyondSpace = useSpaceView().open !== null;
  const machines = props.machines.filter(
    ({ id }) =>
      pausable.includes(id) &&
      props.entries.some(
        ({ automation, environmentId }) => environmentId === id && automation.enabled,
      ),
  );
  if (machines.length === 0) return null;

  const failed = (label: string, result: AtomCommandResult<unknown, unknown>) =>
    toastManager.add({
      type: "error",
      title: gt`The automations of ${{ machine: label }} could not be paused`,
      description: reasonOf(result) ?? gt`Something went wrong.`,
    });
  const ask = async () => {
    // What the server has now, not the list on screen: that one can be half a minute old.
    const read = await Promise.all(
      machines.map(async (machine) => ({
        machine,
        result: await readHeld({ environmentId: machine.id, input: {} }),
      })),
    );
    const known = read.flatMap(({ machine, result }) => {
      if (result._tag === "Success" && result.value.pausing !== undefined) {
        return result.value.pausing.active === 0
          ? []
          : [{ machine, pausing: result.value.pausing }];
      }
      failed(machine.label, result);
      return [];
    });
    if (known.length > 0) {
      const names = known.map(({ machine }) => machine.label).join(", ");
      const title = props.isSeveral
        ? isBeyondSpace
          ? gt`Pause all automations of every space on ${{ machines: names }}?`
          : gt`Pause all automations on ${{ machines: names }}?`
        : isBeyondSpace
          ? gt`Pause all automations of every space?`
          : gt`Pause all automations?`;
      const text = pauseAllText(
        pausingTogether(known.map(({ pausing }) => pausing)),
        known.some(({ machine }) => machine.hasCode),
        m,
      );
      const isSure = await (requestConfirmDialog([title, ...text].join("\n"), {
        confirmLabel: gt`Pause all`,
      }) ?? Promise.resolve(false));
      if (!isSure) return;
      await Promise.all(
        known.map(async ({ machine }) => {
          const result = await pauseAll({ environmentId: machine.id, input: {} });
          if (result._tag === "Failure") failed(machine.label, result);
        }),
      );
    }
    await Promise.all(machines.map(({ id }) => readList({ environmentId: id, input: {} })));
  };
  const onClick = () => {
    // Busy while the question is up, so a second click asks nothing more.
    setBusy(true);
    void ask().finally(() => setBusy(false));
  };
  if (props.isIcon === true) {
    const label = isBeyondSpace ? gt`Pause all, in every space` : gt`Pause all`;
    return (
      <SharedTooltipTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={label}
            disabled={busy}
            onClick={onClick}
          />
        }
        label={label}
      >
        <PauseIcon />
      </SharedTooltipTrigger>
    );
  }
  return (
    <Button variant="outline" disabled={busy} onClick={onClick}>
      <PauseIcon />
      <T>Pause all</T>
    </Button>
  );
}

/** What a pause of all left paused on one machine, and the way back. */
export function PausedTogether(props: {
  readonly environmentId: EnvironmentId;
  readonly count: number;
  /** Said only when there are several machines. */
  readonly machine: string | undefined;
}) {
  const gt = useGT();
  const { count, environmentId, machine } = props;
  const isBeyondSpace = useSpaceView().open !== null;
  const mayWrite = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const resumeAll = useAtomCommand(automationEnvironment.resumeAll, { reportFailure: false });
  const readList = useAtomQueryRunner(automationEnvironment.list, {
    reportFailure: false,
    refresh: true,
  });
  const [busy, setBusy] = useState(false);
  if (count === 0) return null;
  const resume = async () => {
    setBusy(true);
    const result = await resumeAll({ environmentId, input: {} });
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: gt`The automations could not be turned back on`,
        description: reasonOf(result) ?? gt`Something went wrong.`,
      });
    } else if (result.value.refused.length > 0) {
      const names = result.value.refused.map(({ name }) => name).join(", ");
      toastManager.add({
        type: "warning",
        title: gt`Some stay paused`,
        description: gt`They cannot run as they are: ${{ names }}. Open them to see why.`,
      });
    }
    await readList({ environmentId, input: {} });
    setBusy(false);
  };
  return (
    <Alert variant="warning" role="status">
      <AlertTitle>
        {machine === undefined
          ? gt`${plural({ count }, { one: part`${{ count }} automation was paused with “Pause all”`, other: part`${{ count }} automations were paused with “Pause all”` })}`
          : gt`${plural({ count }, { one: part`${{ count }} automation was paused with “Pause all” on ${{ machine }}`, other: part`${{ count }} automations were paused with “Pause all” on ${{ machine }}` })}`}
      </AlertTitle>
      <AlertDescription>
        {isBeyondSpace ? <>{gt`This is for every space.`} </> : null}
        <T>
          Those that were paused before stay paused. What came due in the meantime is not caught up.
        </T>
      </AlertDescription>
      <AlertAction>
        <Button size="sm" disabled={!mayWrite || busy} onClick={() => void resume()}>
          <T context="verb, turn on again the automations paused together">Turn them back on</T>
        </Button>
      </AlertAction>
    </Alert>
  );
}
