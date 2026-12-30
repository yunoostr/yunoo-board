import { useAtomValue } from "@effect/atom-react";
import { pauseAllText, pausedTogetherIn } from "@yunoo/client-runtime/state/automations";
import {
  type AtomCommandResult,
  squashAtomCommandFailure,
} from "@yunoo/client-runtime/state/runtime";
import type { AutomationSummary, EnvironmentId } from "@yunoo/contracts";
import { part, plural, useGT, useMessages } from "gt-react-native";
import { useRef, useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import {
  automationEnvironment,
  readAutomationsHeld,
  useEnvironmentAutomations,
} from "../../state/automations";
import { useEnvironmentServerConfig } from "../../state/entities";
import { useSpaceView } from "../../state/spaces";
import { useAtomCommand } from "../../state/use-atom-command";

/** Pauses every automation of one machine, and turns back on those it paused. */
export function AutomationsPauseAll(props: {
  readonly environmentId: EnvironmentId;
  readonly automations: ReadonlyArray<AutomationSummary>;
  /** Said only when there are several machines. */
  readonly machine: string | undefined;
  /** Workflows written in code run there: they are not paused. */
  readonly hasCode: boolean;
  /** Only what tells of those paused together, or only the button that pauses them all. */
  readonly part?: "paused" | "pause";
  /** Reads the list again. */
  readonly onChanged: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId, machine } = props;
  // The page may show one space only: pausing all, and undoing it, is for the whole machine.
  const isOneSpace = useSpaceView().open !== null;
  const whole = useEnvironmentAutomations(environmentId);
  const automations = whole?.kind === "listed" ? whole.list.automations : props.automations;
  const canPause =
    useEnvironmentServerConfig(environmentId)?.environment.capabilities.automationsPauseAll ===
    true;
  const mayWrite = useAtomValue(automationEnvironment.pauseAll.permissionAtom(environmentId));
  const readHeld = useAtomCommand(readAutomationsHeld, { reportFailure: false });
  const pauseAll = useAtomCommand(automationEnvironment.pauseAll, { reportFailure: false });
  const resumeAll = useAtomCommand(automationEnvironment.resumeAll, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  // Taken in the handler itself: a second tap can land before the busy state renders.
  const acting = useRef(false);
  const paused = pausedTogetherIn(automations);
  const isSomeOn = automations.some(({ enabled }) => enabled);
  if (!canPause || (paused === 0 && !(isSomeOn && mayWrite))) return null;

  const failed = (title: string, result: AtomCommandResult<unknown, unknown>) => {
    const error = result._tag === "Failure" ? squashAtomCommandFailure(result) : undefined;
    Dialog.alert(title, error instanceof Error ? error.message : gt`Something went wrong.`);
  };
  const alone = async (act: () => Promise<void>) => {
    if (acting.current) return;
    acting.current = true;
    setBusy(true);
    await act();
    acting.current = false;
    setBusy(false);
  };
  const pause = () =>
    alone(async () => {
      const result = await pauseAll({ environmentId, input: {} });
      if (result._tag === "Failure") failed(gt`The automations could not be paused`, result);
      props.onChanged();
    });
  const ask = () =>
    alone(async () => {
      // What the server has now, not the list on screen: that one can be half a minute old.
      const result = await readHeld({ environmentId, input: {} });
      if (result._tag === "Failure" || result.value.pausing === undefined) {
        failed(gt`The automations could not be paused`, result);
        return;
      }
      if (result.value.pausing.active === 0) {
        props.onChanged();
        return;
      }
      Dialog.confirm({
        title: isOneSpace
          ? machine === undefined
            ? gt`Pause all automations of every space?`
            : gt`Pause all automations of every space on ${{ machines: machine }}?`
          : machine === undefined
            ? gt`Pause all automations?`
            : gt`Pause all automations on ${{ machines: machine }}?`,
        message: pauseAllText(result.value.pausing, props.hasCode, m).join("\n\n"),
        confirmText: gt`Pause all`,
        onConfirm: () => void pause(),
      });
    });
  const resume = () =>
    alone(async () => {
      const result = await resumeAll({ environmentId, input: {} });
      if (result._tag === "Failure") {
        failed(gt`The automations could not be turned back on`, result);
      } else if (result.value.refused.length > 0) {
        const names = result.value.refused.map(({ name }) => name).join(", ");
        Dialog.alert(
          gt`Some stay paused`,
          gt`They cannot run as they are: ${{ names }}. Open them to see why.`,
        );
      }
      props.onChanged();
    });
  return (
    <>
      {paused === 0 || props.part === "pause" ? null : (
        <View className="mx-5 my-2 gap-2 rounded-2xl border border-warning-border bg-warning p-4">
          <Text
            accessibilityRole="header"
            textRole="body"
            className="font-yunoo-medium text-warning-foreground"
          >
            {gt`${plural({ count: paused }, { one: part`${{ count: paused }} automation was paused with “Pause all”`, other: part`${{ count: paused }} automations were paused with “Pause all”` })}`}
          </Text>
          {isOneSpace ? (
            <Text textRole="footnote" className="text-foreground">
              {gt`This is for every space.`}
            </Text>
          ) : null}
          <Text textRole="footnote" className="text-foreground">
            {gt`Those that were paused before stay paused. What came due in the meantime is not caught up.`}
          </Text>
          {mayWrite ? (
            <Button
              size="compact"
              label={gt({
                context: "verb, turn on again the automations paused together",
              })`Turn them back on`}
              loading={busy}
              onPress={() => void resume()}
            />
          ) : null}
        </View>
      )}
      {isSomeOn && mayWrite && props.part !== "paused" ? (
        <View className="px-5 py-2">
          <Button size="compact" label={gt`Pause all`} loading={busy} onPress={() => void ask()} />
        </View>
      ) : null}
    </>
  );
}
