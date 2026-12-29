import {
  confirmSettledThreadDeletion,
  settledThreadDelayChoices,
  settledThreadDelayLabel,
  type SettledThreadDeletionTarget,
} from "@yunoo/client-runtime/state/settled-thread-deletion";
import type { ServerSettingsPatch } from "@yunoo/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useState, type ReactNode } from "react";

import * as Dialog from "../../components/ui/Dialog";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { m } from "../../i18n/messages";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsSection } from "./components/SettingsSection";
import { managedSettingReason, type ScopedMobileSettingsTarget } from "./settings-scoped-server";

export function useConfirmSettledThreadDeletion() {
  const gt = useGT();
  const count = useAtomCommand(serverEnvironment.countSettledThreads, { reportFailure: false });
  return (targets: readonly SettledThreadDeletionTarget[]) =>
    confirmSettledThreadDeletion({
      targets,
      count,
      confirm: ({ title, message, confirmLabel }) =>
        new Promise<boolean>((resolve) => {
          Dialog.confirm({
            title,
            message,
            confirmText: confirmLabel,
            destructive: true,
            onConfirm: () => resolve(true),
            onCancel: () => resolve(false),
          });
        }),
      onUncounted: (message) => Dialog.alert(gt`Could not save settings`, message),
      resolve: m,
    });
}

export function SettledThreadDeletionSection(props: {
  readonly targets: readonly ScopedMobileSettingsTarget[];
  readonly disabled: boolean;
  readonly mixedLabel: ReactNode;
  readonly write: (patch: ServerSettingsPatch) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const confirmDeletion = useConfirmSettledThreadDeletion();
  const [isCounting, setIsCounting] = useState(false);
  const { targets } = props;
  const [first] = targets;
  // An older server would drop the setting, so it is offered only where every target reads it.
  if (
    first === undefined ||
    targets.some(
      ({ environment }) =>
        environment.serverConfig.environment.capabilities.settledThreadDeletion !== true,
    )
  )
    return null;

  const saved = first.settings.settledThreadDeleteAfterDays;
  const isMixed = targets.some(({ settings }) => settings.settledThreadDeleteAfterDays !== saved);
  const managed = managedSettingReason(targets, ["settledThreadDeleteAfterDays"], messages);
  const choose = async (afterDays: number | null) => {
    setIsCounting(true);
    const isConfirmed = await confirmDeletion(
      targets.map(({ environment, projectId }) => ({
        environmentId: environment.environmentId,
        projectId,
        afterDays,
      })),
    ).catch(() => false);
    setIsCounting(false);
    if (isConfirmed) props.write({ settledThreadDeleteAfterDays: afterDays });
  };

  return (
    <SettingsSection
      title={gt`Delete settled threads after`}
      trailing={isMixed ? props.mixedLabel : undefined}
      footer={
        managed ??
        gt`Threads are deleted for good, even while your apps are closed. The delay counts while the machine is on. Threads that are pinned, still in use, or have an open pull request or unsent work are kept.`
      }
    >
      {settledThreadDelayChoices(isMixed ? null : saved).map((days, index) => (
        <ListChoiceRow
          key={days ?? "never"}
          label={settledThreadDelayLabel(days, messages)}
          selected={!isMixed && days === saved}
          separated={index > 0}
          disabled={props.disabled || isCounting || managed !== undefined}
          onPress={() => void choose(days)}
        />
      ))}
    </SettingsSection>
  );
}
