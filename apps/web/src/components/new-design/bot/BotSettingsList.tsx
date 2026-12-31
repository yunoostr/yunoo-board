import { useAtomValue } from "@effect/atom-react";
import { formatModelSelectionEffort } from "@yunoo/client-runtime/state/thread-execution";
import { BOT_THREADS_AT_ONCE_DEFAULT, type Bot, type EnvironmentId } from "@yunoo/contracts";
import { formatModelSlugName } from "@yunoo/shared/model";
import { useGT, useMessages } from "gt-react";
import { type ReactNode, useState } from "react";

import { useServerConfigs } from "~/state/entities";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "~/state/server";
import { useAppsShown, useAtelierApps } from "../../atelier/apps/useAtelierApps";
import { BotAppsRow } from "../../bots/BotAppsRow";
import { botApps } from "../../bots/botApps.logic";
import { runtimeModeConfig } from "../../chat/runtimeModeConfig";
import { BotFieldError } from "../../settings/BotFieldError";
import { AddFolderDialog, BotProjectsRow } from "../../settings/BotProjectsRow";
import {
  BotCreatesBotsRow,
  BotMemoryRow,
  BotMergesAloneRow,
  BotModelRow,
  botModelOptions,
  BotPermissionsRow,
  BotSettingsNotice,
  BotThreadsAtOnceRow,
  type useBotSettings,
  useKeepsCreatesBots,
} from "../../settings/BotSettingsPanel";
import { BotSkillsRow, useBotSkillNames } from "../../settings/BotSkillsRow";
import { Popover, PopoverPopup, PopoverTrigger } from "../../ui/popover";
import { PageButton } from "../PageButton";
import { Block, FramedList, FramedRow } from "./Block";

type SettingId =
  | "model"
  | "permissions"
  | "threadsAtOnce"
  | "mergesAlone"
  | "createsBots"
  | "projects"
  | "skills"
  | "apps"
  | "folder";

/** A setting in one line; the click opens what changes it. */
function Setting(props: {
  readonly name: string;
  readonly value: ReactNode;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly children: ReactNode;
}) {
  return (
    <Popover open={props.open} onOpenChange={props.onOpenChange}>
      <PopoverTrigger
        nativeButton
        render={(triggerProps) => (
          <FramedRow {...triggerProps} className="h-9" end={props.value}>
            {props.name}
          </FramedRow>
        )}
      />
      <PopoverPopup side="left" align="start" padding="none" aria-label={props.name}>
        <div className="w-100 max-w-[calc(100vw---spacing(8))]">{props.children}</div>
      </PopoverPopup>
    </Popover>
  );
}

/** Its model and effort in words, as the threads say them. */
function useModelText(environmentId: EnvironmentId, bot: Bot): string {
  const gt = useGT();
  const providers =
    useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? EMPTY_SERVER_PROVIDERS;
  if (bot.model === null) return gt`Default`;
  const { instanceId, model } = bot.model;
  const provider = providers.find((entry) => entry.instanceId === instanceId);
  const options = provider === undefined ? [] : botModelOptions(provider.driver, bot.effort);
  const effort = formatModelSelectionEffort({ instanceId, model, options }, provider?.models);
  return [formatModelSlugName(model), effort].filter((part) => part !== null).join(", ");
}

/** How many apps it has; nothing while they are read, or where this device may not see them. */
function AppCount(props: { readonly environmentId: EnvironmentId; readonly bot: Bot }) {
  const gt = useGT();
  const view = useAtelierApps(props.environmentId);
  if (!view.ownLoaded) return null;
  const count = botApps(view, props.bot.id).length;
  return count === 0 ? gt`None` : count;
}

/** Every setting of a bot, one line each. */
export function BotSettingsList(props: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
  readonly folder: string | null;
  readonly settings: ReturnType<typeof useBotSettings>;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const { bot, environmentId, folder } = props;
  const { saveWork, takeError, decide, dialog } = props.settings;
  const model = useModelText(environmentId, bot);
  const skills = useBotSkillNames(environmentId, bot);
  const skillCount = skills.own.length + skills.given.length;
  const config = useServerConfigs().get(environmentId);
  const hasApps =
    config?.environment.capabilities.apps === true && config.settings.appsEnabled === true;
  const appsShown = useAppsShown(environmentId);
  const keepsCreatesBots = useKeepsCreatesBots(environmentId);
  const none = gt`None`;
  const [opened, setOpened] = useState<SettingId | null>(null);
  const [addsFolder, setAddsFolder] = useState(false);
  /** One at a time, and none under a dialog: a popover would cover it. */
  const popover = (id: SettingId) => ({
    open: opened === id && dialog === null,
    onOpenChange: (open: boolean) =>
      setOpened((current) => (open ? id : current === id ? null : current)),
  });
  return (
    <Block title={gt`Settings`}>
      {bot.settingsNotice === undefined ? null : (
        <div className="mb-3 flex flex-col items-start gap-2">
          <BotSettingsNotice bot={bot} />
          {bot.settingsNotice === "changed" ? (
            <PageButton onClick={decide}>
              {bot.oldSettings === undefined ? gt`Start over` : gt`Take the old settings`}
            </PageButton>
          ) : null}
          <BotFieldError message={takeError} />
        </div>
      )}
      <FramedList>
        <Setting {...popover("model")} name={gt`Model`} value={model}>
          <BotModelRow environmentId={environmentId} bot={bot} save={saveWork} />
        </Setting>
        <Setting
          {...popover("permissions")}
          name={gt`Permissions`}
          value={resolve(runtimeModeConfig[bot.permissions].label)}
        >
          <BotPermissionsRow bot={bot} save={saveWork} />
        </Setting>
        <Setting
          {...popover("threadsAtOnce")}
          name={gt`Threads at once`}
          value={bot.threadsAtOnce ?? BOT_THREADS_AT_ONCE_DEFAULT}
        >
          <BotThreadsAtOnceRow bot={bot} save={saveWork} />
        </Setting>
        <Setting
          {...popover("mergesAlone")}
          name={gt({
            context: "bot setting, whether it merges pull requests by itself",
          })`Merges alone`}
          value={bot.mergesAlone ? gt`Yes` : gt`No`}
        >
          <BotMergesAloneRow bot={bot} save={saveWork} />
        </Setting>
        {keepsCreatesBots ? (
          <Setting
            {...popover("createsBots")}
            name={gt`Can create bots`}
            value={bot.createsBots === true ? gt`Yes` : gt`No`}
          >
            <BotCreatesBotsRow bot={bot} save={saveWork} />
          </Setting>
        ) : null}
        <Setting
          {...popover("projects")}
          name={gt`Projects`}
          value={bot.projects.length === 0 ? none : bot.projects.length}
        >
          <BotProjectsRow
            environmentId={environmentId}
            bot={bot}
            save={saveWork}
            onAddFolder={() => {
              setOpened(null);
              setAddsFolder(true);
            }}
          />
        </Setting>
        <Setting
          {...popover("skills")}
          name={gt`Skills`}
          value={skillCount === 0 ? none : skillCount}
        >
          <BotSkillsRow environmentId={environmentId} bot={bot} />
        </Setting>
        {hasApps ? (
          <Setting
            {...popover("apps")}
            name={gt`Apps`}
            value={appsShown ? <AppCount environmentId={environmentId} bot={bot} /> : null}
          >
            <BotAppsRow environmentId={environmentId} bot={bot} />
          </Setting>
        ) : null}
        <Setting {...popover("folder")} name={gt`Folder`} value={folder?.split(/[\\/]/).at(-1)}>
          <BotMemoryRow environmentId={environmentId} folder={folder} />
        </Setting>
      </FramedList>
      {addsFolder ? (
        <AddFolderDialog
          environmentId={environmentId}
          bot={bot}
          save={saveWork}
          onClose={() => setAddsFolder(false)}
        />
      ) : null}
      {dialog}
    </Block>
  );
}
