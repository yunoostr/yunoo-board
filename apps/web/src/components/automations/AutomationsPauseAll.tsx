import {
  type EnvironmentAutomation,
  pauseAllText,
  pausingTogether,
} from "@yunoo/client-runtime/state/automations";
import {
  type AtomCommandResult,
  squashAtomCommandFailure,
} from "@yunoo/client-runtime/state/runtime";
import type { EnvironmentId } from "@yunoo/contracts";
import { part, plural, T, useGT, useMessages } from "gt-react";
import { PauseIcon } from "lucide-react";
import { useState } from "react";

import { requestConfirmDialog } from "~/confirmDialog";
import { automationEnvironment, usePausableEnvironments } from "~/state/automations";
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

/** Past it, a machine that does not answer no longer keeps the others from being paused. */
const READ_LIMIT_MS = 10_000;

/** Pauses every automation of these machines, once a person read what that does. */
export function PauseAll(props: {
  readonly machines: ReadonlyArray<{
    readonly id: EnvironmentId;
    readonly label: string;
    /** Workflows written in code run there: they are not paused. */
    readonly hasCode: boolean;
  }>;
  readonly entries: ReadonlyArray<EnvironmentAutomation>;
  readonly isSeveral: boolean;
  /**
   * In one space, `machines` are those of every space, and these are out of reach: what is not
   * paused is named.
   */
  readonly away?: ReadonlyArray<string>;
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
  const isOn = (id: EnvironmentId) =>
    props.entries.some(
      ({ automation, environmentId }) => environmentId === id && automation.enabled,
    );
  // For every space, one whose list could not be read is asked too: it may have some on.
  const machines = props.machines.filter(
    ({ id }) => pausable.includes(id) && (isBeyondSpace || isOn(id)),
  );
  if (!machines.some(({ id }) => isOn(id))) return null;

  const notPaused = (machine: string, description: string) =>
    toastManager.add({
      type: "error",
      title: gt`The automations of ${{ machine }} could not be paused`,
      description,
    });
  const failed = (label: string, result: AtomCommandResult<unknown, unknown>) =>
    notPaused(label, reasonOf(result) ?? gt`Something went wrong.`);
  const sayOthers = () => {
    if (!isBeyondSpace) return;
    for (const { id, label } of props.machines) {
      if (isOn(id) && !pausable.includes(id)) {
        notPaused(label, gt`Its version, or your access to it, does not allow it.`);
      }
    }
    for (const label of props.away ?? []) {
      notPaused(label, gt`${{ environment: label }} is not connected.`);
    }
  };
  const ask = async () => {
    // What the server has now, not the list on screen: that one can be half a minute old.
    const read = await Promise.all(
      machines.map(async (machine) => {
        const signal = AbortSignal.timeout(READ_LIMIT_MS);
        const result = await readHeld({ environmentId: machine.id, input: {} }, { signal });
        return { machine, result, isLate: signal.aborted };
      }),
    );
    const known = read.flatMap(({ isLate, machine, result }) => {
      if (result._tag === "Success" && result.value.pausing !== undefined) {
        return result.value.pausing.active === 0
          ? []
          : [{ machine, pausing: result.value.pausing }];
      }
      if (isLate) notPaused(machine.label, gt`It did not answer in time.`);
      else failed(machine.label, result);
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
      sayOthers();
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

/** What a pause of all left paused, on one machine or on all of them together, and the way back. */
export function PausedTogether(props: {
  readonly machines: ReadonlyArray<{
    readonly id: EnvironmentId;
    readonly label: string;
    readonly count: number;
  }>;
  /** Said only when there are several machines. */
  readonly machine: string | undefined;
}) {
  const gt = useGT();
  const { machine } = props;
  const machines = props.machines.filter((each) => each.count > 0);
  const count = machines.reduce((sum, each) => sum + each.count, 0);
  const isBeyondSpace = useSpaceView().open !== null;
  const pausable = usePausableEnvironments();
  const resumeAll = useAtomCommand(automationEnvironment.resumeAll, { reportFailure: false });
  const readList = useAtomQueryRunner(automationEnvironment.list, {
    reportFailure: false,
    refresh: true,
  });
  const [busy, setBusy] = useState(false);
  if (count === 0) return null;
  const notResumed = (label: string, description: string) =>
    toastManager.add({
      type: "error",
      title:
        machines.length > 1
          ? gt`The automations of ${{ machine: label }} could not be turned back on`
          : gt`The automations could not be turned back on`,
      description,
    });
  const resumeOne = async ({ id, label }: (typeof machines)[number]) => {
    if (!pausable.includes(id)) {
      notResumed(label, gt`Its version, or your access to it, does not allow it.`);
      return;
    }
    const result = await resumeAll({ environmentId: id, input: {} });
    if (result._tag === "Failure") {
      notResumed(label, reasonOf(result) ?? gt`Something went wrong.`);
    } else if (result.value.refused.length > 0) {
      const names = result.value.refused.map(({ name }) => name).join(", ");
      toastManager.add({
        type: "warning",
        title: gt`Some stay paused`,
        description: gt`They cannot run as they are: ${{ names }}. Open them to see why.`,
      });
    }
    await readList({ environmentId: id, input: {} });
  };
  const resume = async () => {
    setBusy(true);
    await Promise.all(machines.map(resumeOne));
    setBusy(false);
  };
  const mayWrite = machines.some(({ id }) => pausable.includes(id));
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
