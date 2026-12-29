import {
  confirmSettledThreadDeletion,
  settledThreadDelayLabel,
  type SettledThreadDeletionTarget,
} from "@yunoo/client-runtime/state/settled-thread-deletion";
import {
  DEFAULT_SERVER_SETTINGS,
  SETTLED_THREAD_DELETE_DAY_CHOICES,
  type ServerSettings,
} from "@yunoo/contracts";
import { useGT, useMessages } from "gt-react";
import { useState } from "react";

import { m } from "../../i18n/messages";
import { ensureLocalApi, readLocalApi } from "../../localApi";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { toastManager } from "../ui/toast";
import { useSettingsScope } from "./SettingsScopeContext";
import type { ProjectOverrideEntry } from "./scopedSettings";
import { SettingResetButton, SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import {
  useScopedSettings,
  useScopedSettingsMixed,
  useUpdateScopedSettings,
} from "./useScopedSettings";

const NEVER = "never";
const SETTING_KEYS = ["settledThreadDeleteAfterDays"] as const satisfies ReadonlyArray<
  keyof ServerSettings
>;

function useConfirmSettledThreadDeletion() {
  const gt = useGT();
  const count = useAtomCommand(serverEnvironment.countSettledThreads, { reportFailure: false });
  return (targets: readonly SettledThreadDeletionTarget[], onCounted?: () => void) =>
    confirmSettledThreadDeletion({
      targets,
      count,
      confirm: ({ title, message, confirmLabel }) => {
        onCounted?.();
        return (readLocalApi() ?? ensureLocalApi()).dialogs.confirm(`${title}\n${message}`, {
          variant: "destructive",
          confirmLabel,
        });
      },
      onUncounted: (description) =>
        toastManager.add({ type: "error", title: gt`Setting not saved`, description }),
      resolve: m,
    });
}

export function SettledThreadDeletionRow() {
  const gt = useGT();
  const messages = useMessages();
  const setting = useSearchableSetting();
  const { connectedEnvironments, targets } = useSettingsScope();
  const days = useScopedSettings((settings) => settings.settledThreadDeleteAfterDays);
  const mixed = useScopedSettingsMixed(SETTING_KEYS);
  const updateSettings = useUpdateScopedSettings();
  const confirmDeletion = useConfirmSettledThreadDeletion();
  const [counting, setCounting] = useState(false);
  // An older server would drop the setting, so it is offered only where every target reads it.
  if (
    connectedEnvironments.some(
      (environment) =>
        environment.serverConfig?.environment.capabilities.settledThreadDeletion !== true,
    )
  )
    return null;

  const save = (next: number | null) => updateSettings({ settledThreadDeleteAfterDays: next });
  const choose = async (next: number | null) => {
    if (next === null) {
      save(null);
      return;
    }
    setCounting(true);
    const confirmed = await confirmDeletion(
      targets.map(({ environmentId, projectId }) => ({
        environmentId,
        projectId,
        afterDays: next,
      })),
      () => setCounting(false),
    ).catch(() => false);
    setCounting(false);
    if (confirmed) save(next);
  };
  // Without its own value a project follows its machine, whose delay may delete threads at once.
  const confirmClearOverrides = (entries: readonly ProjectOverrideEntry[]) =>
    confirmDeletion(
      entries.map(({ environmentId, projectId }) => ({
        environmentId,
        projectId,
        afterDays:
          connectedEnvironments.find((entry) => entry.environmentId === environmentId)?.serverConfig
            ?.settings.settledThreadDeleteAfterDays ?? null,
      })),
    );
  // A delay saved outside the list stays visible as it is.
  const choices =
    days === null || SETTLED_THREAD_DELETE_DAY_CHOICES.some((choice) => choice === days)
      ? SETTLED_THREAD_DELETE_DAY_CHOICES
      : [...SETTLED_THREAD_DELETE_DAY_CHOICES, days].toSorted((a, b) => a - b);

  return (
    <SettingsRow
      serverScoped
      settingKeys={SETTING_KEYS}
      {...setting("delete-settled-threads")}
      description={gt`Threads are deleted for good, even while your apps are closed. The delay counts while the machine is on. Threads that are pinned, still in use, or have an open pull request or unsent work are kept.`}
      confirmClearOverrides={confirmClearOverrides}
      resetAction={
        mixed || days !== DEFAULT_SERVER_SETTINGS.settledThreadDeleteAfterDays ? (
          <SettingResetButton
            ariaLabel={gt`Reset delete settled threads to default`}
            disabled={counting}
            onClick={() => save(DEFAULT_SERVER_SETTINGS.settledThreadDeleteAfterDays)}
          />
        ) : null
      }
      control={
        <Select
          value={mixed ? null : days === null ? NEVER : String(days)}
          disabled={counting}
          onValueChange={(next) => {
            if (next !== null) void choose(next === NEVER ? null : Number(next));
          }}
        >
          <SelectTrigger size="sm" aria-label={gt`Delete settled threads after`}>
            <SelectValue>
              {counting
                ? gt`Counting threads…`
                : mixed
                  ? gt`Mixed`
                  : settledThreadDelayLabel(days, messages)}
            </SelectValue>
          </SelectTrigger>
          <SelectPopup align="end" alignItemWithTrigger={false}>
            <SelectItem value={NEVER}>{settledThreadDelayLabel(null, messages)}</SelectItem>
            {choices.map((choice) => (
              <SelectItem key={choice} value={String(choice)}>
                {settledThreadDelayLabel(choice, messages)}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      }
    />
  );
}
