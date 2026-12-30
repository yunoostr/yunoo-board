import type { Bot, EnvironmentId, ScheduledTask } from "@yunoo/contracts";

import { ScheduledTaskEditorDialog } from "../settings/ScheduledTasksSettings";
import { SettingsScopeProvider } from "../settings/SettingsScopeContext";

const noop = () => {};

/** Edits a scheduled task of a bot, or adds one for it. */
export function BotAutomationEditor(props: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
  readonly editing: ScheduledTask | "new";
  readonly onClose: () => void;
}) {
  const { editing, environmentId } = props;
  return (
    // The editor reads the settings scope: pin it to the bot's environment.
    <SettingsScopeProvider search={{ machine: environmentId }} onChange={noop} singleEnvironment>
      <ScheduledTaskEditorDialog
        key={editing === "new" ? "new" : editing.id}
        initialEnvironmentId={environmentId}
        task={editing === "new" ? null : editing}
        initialBot={props.bot}
        onClose={props.onClose}
      />
    </SettingsScopeProvider>
  );
}
