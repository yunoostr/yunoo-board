import { useAtomValue } from "@effect/atom-react";
import * as Schema from "effect/Schema";
import { thrownErrorMessage } from "@yunoo/client-runtime/errors";
import { squashAtomCommandFailure } from "@yunoo/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  BOT_THREADS_AT_ONCE_DEFAULT,
  BOT_THREADS_AT_ONCE_MAX,
  type Bot,
  type BotOldSettings,
  BotSettingsDecisionError,
  type BotUpdateInput,
  type EnvironmentId,
  ProviderDriverKind,
  type RuntimeMode,
} from "@yunoo/contracts";
import { Link, useNavigate } from "@tanstack/react-router";
import { part, plural, T, useGT, useMessages } from "gt-react";
import { FolderOpenIcon, Trash2Icon } from "~/icons";
import { useState, type ReactNode } from "react";

import { isElectron } from "~/env";
import { useEnvironmentSettings } from "~/hooks/useSettings";
import { getCustomModelOptionsByInstance } from "~/modelSelection";
import {
  getDefaultProviderInstanceModel,
  providerInstanceEntriesFor,
  resolveSelectableProviderInstanceEntry,
} from "~/providerInstances";
import { botEnvironment, useBotDetails, useEnvironmentBots } from "~/state/bots";
import { useEnvironment } from "~/state/environments";
import { localEnvironmentIdAtom } from "~/state/primaryEnvironment";
import { findEnvironmentBot } from "../bots/botAddress.logic";
import { useProjects, useServerConfigs } from "~/state/entities";
import { useEnvironmentScope } from "~/state/session";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "~/state/server";
import { useEnvironmentQueryData } from "~/state/query";
import { shellEnvironment } from "~/state/shell";
import { useAtomCommand } from "~/state/use-atom-command";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import { runtimeModeConfig, runtimeModeOptions } from "../chat/runtimeModeConfig";
import { TraitsPicker } from "../chat/TraitsPicker";
import { revealInFileExplorerLabelForOs } from "../preview/fileExplorerLabel";
import { StillBotAvatar } from "../bots/BotAvatar";
import { EditLookButton } from "../bots/EditLookButton";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import {
  NumberField,
  NumberFieldDecrement,
  NumberFieldGroup,
  NumberFieldIncrement,
  NumberFieldInput,
} from "../ui/number-field";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";
import {
  SETTINGS_PICKER_TRIGGER_CLASSNAME,
  SettingsPageContainer,
  SettingsRow,
  SettingsSection,
} from "./settingsLayout";
import { BotFieldError, type BotSave } from "./BotFieldError";
import { BotProjectsRow } from "./BotProjectsRow";
import { BotSkillsRow } from "./BotSkillsRow";
import { commitNumberFieldOnEnter } from "./commitNumberFieldOnEnter";
import { useAutosave } from "./useAutosave";
import { BotSecretsSection } from "../vault/BotSecretsSection";

// Bots run on Claude, Codex or OhMyPi for now.
const BOT_DRIVER_KINDS: ReadonlyArray<ProviderDriverKind> = [
  ProviderDriverKind.make("claudeAgent"),
  ProviderDriverKind.make("codex"),
  ProviderDriverKind.make("omp"),
];

const effortOptionId = (driverKind: ProviderDriverKind) =>
  driverKind === "codex" ? "reasoningEffort" : driverKind === "omp" ? "thinking" : "effort";

/** A bot's effort as the options of its model. */
export const botModelOptions = (driverKind: ProviderDriverKind, effort: string | null) =>
  effort === null ? [] : [{ id: effortOptionId(driverKind), value: effort }];

export function BotModelRow(props: { environmentId: EnvironmentId; bot: Bot; save: BotSave }) {
  const gt = useGT();
  const [error, setError] = useState<string | null>(null);
  const settings = useEnvironmentSettings(props.environmentId);
  const providers =
    useAtomValue(serverEnvironment.providersValueAtom(props.environmentId)) ??
    EMPTY_SERVER_PROVIDERS;
  const entries = providerInstanceEntriesFor(providers, settings, null).filter((entry) =>
    BOT_DRIVER_KINDS.includes(entry.driverKind),
  );
  const saved = props.bot.model;
  const selectedEntry = entries.find((entry) => entry.instanceId === saved?.instanceId);
  const entry = selectedEntry ?? resolveSelectableProviderInstanceEntry(entries, undefined);
  const model =
    selectedEntry === undefined
      ? entry === undefined
        ? ""
        : (getDefaultProviderInstanceModel(providers, entry.instanceId) ?? "")
      : saved!.model;
  const effortId = entry === undefined ? "effort" : effortOptionId(entry.driverKind);
  const modelOptions =
    selectedEntry === undefined ? [] : botModelOptions(selectedEntry.driverKind, props.bot.effort);
  const modelOptionsByInstance = getCustomModelOptionsByInstance(
    settings,
    providers,
    entry?.instanceId,
    model,
  );
  const save = async (fields: Omit<BotUpdateInput, "id">) => setError(await props.save(fields));

  return (
    <SettingsRow
      title={gt`Model`}
      description={gt`Model and effort for the bot's main chat and new tasks.`}
      status={<BotFieldError message={error} />}
      control={
        entry === undefined ? (
          <span className="text-xs text-muted-foreground">{gt`Claude, Codex and OhMyPi are not set up.`}</span>
        ) : (
          <div className="flex flex-wrap items-center justify-end gap-1.5">
            <ProviderModelPicker
              environmentId={props.environmentId}
              activeInstanceId={entry.instanceId}
              model={model}
              lockedProvider={null}
              instanceEntries={entries}
              modelOptionsByInstance={modelOptionsByInstance}
              isComposerOwned={false}
              popupAlign="end"
              triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
              onInstanceModelChange={(instanceId, nextModel) => {
                if (instanceId === saved?.instanceId && nextModel === saved.model) return;
                void save({ model: { instanceId, model: nextModel }, effort: null });
              }}
            />
            {model === "" ? null : (
              <TraitsPicker
                provider={entry.driverKind}
                instanceId={entry.instanceId}
                models={entry.models}
                model={model}
                modelOptions={modelOptions}
                allowPromptInjectedEffort={false}
                triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
                onModelOptionsChange={(options) => {
                  const effort = options?.find((option) => option.id === effortId)?.value;
                  void save({
                    model: { instanceId: entry.instanceId, model },
                    effort: typeof effort === "string" ? effort : null,
                  });
                }}
              />
            )}
          </div>
        )
      }
    />
  );
}

export function BotPermissionsRow(props: { bot: Bot; save: BotSave }) {
  const gt = useGT();
  const m = useMessages();
  const [error, setError] = useState<string | null>(null);
  const current = runtimeModeConfig[props.bot.permissions];
  const CurrentIcon = current.icon;
  return (
    <SettingsRow
      title={gt`Permissions`}
      description={gt`How much the bot may do without asking.`}
      status={<BotFieldError message={error} />}
      control={
        <Select
          value={props.bot.permissions}
          onValueChange={async (value: RuntimeMode | null) => {
            if (value !== null) setError(await props.save({ permissions: value }));
          }}
        >
          <SelectTrigger size="sm" aria-label={gt`Permissions`}>
            <CurrentIcon className="size-3.5 shrink-0 text-muted-foreground" />
            <SelectValue>{m(current.label)}</SelectValue>
          </SelectTrigger>
          <SelectPopup align="end" alignItemWithTrigger={false}>
            {runtimeModeOptions.map((mode) => {
              const option = runtimeModeConfig[mode];
              const Icon = option.icon;
              return (
                <SelectItem key={mode} value={mode} className="min-w-64">
                  <div className="grid gap-0.5">
                    <span className="inline-flex items-center gap-1.5 font-medium">
                      <Icon className="size-3.5 shrink-0 text-muted-foreground" />
                      {m(option.label)}
                    </span>
                    <span className="text-xs leading-4 text-muted-foreground">
                      {m(option.description)}
                    </span>
                  </div>
                </SelectItem>
              );
            })}
          </SelectPopup>
        </Select>
      }
    />
  );
}

export function BotMergesAloneRow(props: { bot: Bot; save: BotSave }) {
  const gt = useGT();
  const [error, setError] = useState<string | null>(null);
  return (
    <SettingsRow
      title={gt`Merge risk:low and risk:medium pull requests alone`}
      description={gt`Once ready to merge, the bot squash-merges them and tells you in its thread. They no longer ask you.`}
      status={<BotFieldError message={error} />}
      control={
        <Switch
          checked={props.bot.mergesAlone}
          onCheckedChange={async (checked) =>
            setError(await props.save({ mergesAlone: Boolean(checked) }))
          }
          aria-label={gt`Merge risk:low and risk:medium pull requests alone`}
        />
      }
    />
  );
}

/** Whether the server keeps "Can create bots"; one that is older would drop it. */
export const useKeepsCreatesBots = (environmentId: EnvironmentId): boolean =>
  useServerConfigs().get(environmentId)?.environment.capabilities.botsCreateBots === true;

export function BotCreatesBotsRow(props: { bot: Bot; save: BotSave }) {
  const gt = useGT();
  const [error, setError] = useState<string | null>(null);
  return (
    <SettingsRow
      title={gt`Can create bots`}
      description={gt`When you ask it to, the bot creates another one. The new bot never gets more permissions or projects than this one.`}
      status={<BotFieldError message={error} />}
      control={
        <Switch
          checked={props.bot.createsBots === true}
          onCheckedChange={async (checked) =>
            setError(await props.save({ createsBots: Boolean(checked) }))
          }
          aria-label={gt`Can create bots`}
        />
      }
    />
  );
}

export function BotThreadsAtOnceRow(props: { bot: Bot; save: BotSave }) {
  const gt = useGT();
  const saved = props.bot.threadsAtOnce ?? BOT_THREADS_AT_ONCE_DEFAULT;
  const [error, setError] = useState<string | null>(null);
  // `sent` can be ahead of `saved` until the bot's new settings arrive.
  const [field, setField] = useState({ saved, sent: saved, draft: saved as number | null });
  if (field.saved !== saved) setField({ saved, sent: saved, draft: saved });
  return (
    <SettingsRow
      title={gt`Threads at once`}
      description={gt`How many of the threads it opened the bot works on at the same time. The others wait in the queue and start by themselves.`}
      status={<BotFieldError message={error} />}
      control={
        <NumberField
          value={field.draft}
          min={1}
          max={BOT_THREADS_AT_ONCE_MAX}
          step={1}
          size="sm"
          className="w-28"
          onValueChange={(draft) => setField((current) => ({ ...current, draft }))}
          onValueCommitted={async (value) => {
            const next =
              value === null
                ? field.sent
                : Math.min(BOT_THREADS_AT_ONCE_MAX, Math.max(1, Math.round(value)));
            setField((current) => ({ ...current, sent: next, draft: next }));
            if (next === field.sent) return;
            const failure = await props.save({ threadsAtOnce: next });
            setError(failure);
            // Nothing is saved yet while the person decides about the bot's old settings.
            if (failure !== null || props.bot.settingsNotice === "changed") {
              setField((current) =>
                current.sent === next
                  ? { ...current, sent: current.saved, draft: current.saved }
                  : current,
              );
            }
          }}
        >
          <NumberFieldGroup>
            <NumberFieldDecrement aria-label={gt`Fewer threads at once`} />
            <NumberFieldInput
              aria-label={gt`Threads at once`}
              onKeyDown={commitNumberFieldOnEnter}
            />
            <NumberFieldIncrement aria-label={gt`More threads at once`} />
          </NumberFieldGroup>
        </NumberField>
      }
    />
  );
}

/** The name of the machine a bot lives on, or null when that machine is this one. */
function useRemoteEnvironmentLabel(environmentId: EnvironmentId): string | null {
  const isLocal = useAtomValue(localEnvironmentIdAtom) === environmentId;
  const environment = useEnvironment(environmentId);
  return isLocal ? null : (environment?.label ?? environmentId);
}

/** Shows the bot's memory in the file manager; null where this device cannot. */
export function useRevealBotMemory(environmentId: EnvironmentId, folder: string | null) {
  const m = useMessages();
  const isRemote = useRemoteEnvironmentLabel(environmentId) !== null;
  const openInEditor = useAtomCommand(shellEnvironment.openInEditor);
  const serverConfig = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  // The file manager opens on the machine of this app, not on the bot's.
  if (
    !isElectron ||
    isRemote ||
    !canOperate ||
    folder === null ||
    serverConfig?.availableEditors.includes("file-manager") !== true
  ) {
    return null;
  }
  return {
    label: revealInFileExplorerLabelForOs(serverConfig.environment.platform.os, m),
    reveal: () =>
      void openInEditor({
        environmentId,
        input: { cwd: `${folder}/memory`, editor: "file-manager" },
      }),
  };
}

export function BotMemoryRow(props: { environmentId: EnvironmentId; folder: string | null }) {
  const gt = useGT();
  const remoteLabel = useRemoteEnvironmentLabel(props.environmentId);
  const reveal = useRevealBotMemory(props.environmentId, props.folder);
  const path = props.folder === null ? null : `${props.folder}/memory`;
  return (
    <SettingsRow
      title={gt`Memory folder`}
      description={
        path === null
          ? gt`One file per topic and date, linked from MEMORY.md.`
          : remoteLabel === null
            ? gt`${{ path }} holds one file per topic and date. MEMORY.md links each file.`
            : gt`${{ path }} on ${{ environment: remoteLabel }} holds one file per topic and date. MEMORY.md links each file.`
      }
      control={
        reveal === null ? undefined : (
          <Button size="sm" variant="outline" onClick={reveal.reveal}>
            <FolderOpenIcon />
            {reveal.label}
          </Button>
        )
      }
    />
  );
}

/** Bots are removed into `.trash` beside their own folders. */
const trashFolderOf = (folder: string) => {
  const cut = Math.max(folder.lastIndexOf("/"), folder.lastIndexOf("\\"));
  return `${folder.slice(0, cut + 1)}.trash`;
};

/** Asks before a bot goes to the trash. `onError` gets why it stayed. */
export function BotDeleteDialog(props: {
  environmentId: EnvironmentId;
  bot: Bot;
  folder: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDeleted: () => void | Promise<void>;
  onError: (message: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const remoteLabel = useRemoteEnvironmentLabel(props.environmentId);
  const remove = useAtomCommand(botEnvironment.remove, { reportFailure: false });
  const [pending, setPending] = useState(false);
  const name = props.bot.name;
  const trash = props.folder === null ? null : trashFolderOf(props.folder);
  const tasks = useEnvironmentQueryData(
    serverEnvironment.scheduledTasksLive({ environmentId: props.environmentId, input: {} }),
  );
  const count = (tasks?.tasks ?? []).filter((task) => task.botId === props.bot.id).length;

  const confirm = async () => {
    setPending(true);
    const result = await remove({
      environmentId: props.environmentId,
      input: { id: props.bot.id },
    });
    setPending(false);
    if (result._tag === "Success") {
      await props.onDeleted();
      return;
    }
    props.onError(thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`Could not delete.`);
  };

  return (
    <AlertDialog open={props.open} onOpenChange={(next) => !pending && props.onOpenChange(next)}>
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>{gt`Delete ${{ name }}?`}</AlertDialogTitle>
          <AlertDialogDescription>
            {trash === null
              ? gt`Their folder moves to the trash.`
              : remoteLabel === null
                ? gt`Their folder moves to the trash in ${{ path: trash }}.`
                : gt`Their folder moves to the trash in ${{ path: trash }} on ${{ environment: remoteLabel }}.`}
            {count === 0
              ? null
              : ` ${gt`${plural(
                  { count },
                  {
                    "=1": "Its automation will be deleted too.",
                    other: part`Its ${{ count }} automations will be deleted too.`,
                  },
                )}`}`}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose render={<Button variant="outline" disabled={pending} />}>
            <T>Cancel</T>
          </AlertDialogClose>
          <Button variant="destructive" disabled={pending} onClick={() => void confirm()}>
            <T>Delete</T>
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}

function BotDeleteRow(props: { environmentId: EnvironmentId; bot: Bot; folder: string | null }) {
  const gt = useGT();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      <SettingsRow
        title={gt`Delete bot`}
        description={gt`Moves the bot and its folder to the trash.`}
        status={<BotFieldError message={error} />}
        control={
          <Button size="sm" variant="destructive-outline" onClick={() => setOpen(true)}>
            <Trash2Icon />
            {gt`Delete bot`}
          </Button>
        }
      />
      <BotDeleteDialog
        environmentId={props.environmentId}
        bot={props.bot}
        folder={props.folder}
        open={open}
        onOpenChange={setOpen}
        onDeleted={() => navigate({ to: "/settings/bots" })}
        onError={setError}
      />
    </>
  );
}

/**
 * Saves a bot's fields. `saveWork` is for those under Work: they wait in `dialog` for a choice
 * while the bot's old settings changed without the person.
 */
export function useBotSettings(environmentId: EnvironmentId, bot: Bot) {
  const gt = useGT();
  const m = useMessages();
  const update = useAtomCommand(botEnvironment.update, { reportFailure: false });

  const failure = (result: Parameters<typeof squashAtomCommandFailure>[0]) => {
    const error = squashAtomCommandFailure(result);
    if (isDecisionError(error)) {
      return error.reason === "undecided"
        ? gt`${{ name: error.botName }} waits for your choice: take their old settings or start over.`
        : gt`${{ name: error.botName }}'s old settings changed again since you saw them. Look at them again.`;
    }
    return thrownErrorMessage(error, m) ?? gt`Could not save.`;
  };
  const save = async (fields: Omit<BotUpdateInput, "id">) => {
    const result = await update({ environmentId, input: { id: bot.id, ...fields } });
    return result._tag === "Success" ? null : failure(result);
  };

  const [takeError, setTakeError] = useState<string | null>(null);
  // Old settings changed without the person: a change under Work waits for their choice.
  const [deciding, setDeciding] = useState<Omit<BotUpdateInput, "id"> | null>(null);
  const saveWork: BotSave = async (fields) => {
    if (
      bot.settingsNotice === "changed" &&
      WORK_FIELDS.some((field) => fields[field] !== undefined)
    ) {
      setDeciding(fields);
      return null;
    }
    return save(fields);
  };

  const dialog =
    deciding === null ? null : (
      <BotOldSettingsDialog
        environmentId={environmentId}
        name={bot.name}
        old={bot.oldSettings}
        choose={async (choice) => {
          const error = await save(
            choice === "take" && bot.oldSettings !== undefined
              ? { ...deciding, takeOldSettings: bot.oldSettings.hash }
              : { ...deciding, startOver: true },
          );
          setTakeError(error);
          setDeciding(null);
        }}
        onCancel={() => setDeciding(null)}
      />
    );
  return {
    save,
    saveWork,
    takeError,
    /** Opens the choice about the bot's old settings. */
    decide: () => setDeciding({}),
    dialog,
  };
}

/** Settings missing or unreadable: the bot started over on the most cautious ones. */
export function BotSettingsNotice({ bot }: { bot: Bot }) {
  const gt = useGT();
  if (bot.settingsNotice === undefined) return null;
  return (
    <p className="text-sm text-warning">
      {bot.settingsNotice === "changed"
        ? gt`${{ name: bot.name }}'s old settings changed since Yunoo tried to take them, maybe by the bot itself. They run on Supervised, with no project and no shared skill, until you decide.`
        : gt`Yunoo did not find ${{ name: bot.name }}'s settings. They start again on Supervised, with no project and no shared skill.`}
    </p>
  );
}

function BotPanelBody(props: { environmentId: EnvironmentId; bot: Bot }) {
  const gt = useGT();
  const { environmentId, bot } = props;
  const details = useBotDetails(environmentId, bot.id);
  const { save, saveWork, takeError, decide, dialog } = useBotSettings(environmentId, bot);
  const keepsCreatesBots = useKeepsCreatesBots(environmentId);

  const name = useAutosave(bot.name, (value) =>
    value.trim() === "" ? Promise.resolve(gt`Give the bot a name.`) : save({ name: value.trim() }),
  );
  const role = useAutosave(bot.role, (value) => save({ role: value.trim() }));

  return (
    <SettingsPageContainer className="gap-8">
      <div className="flex items-center gap-4">
        <StillBotAvatar environmentId={environmentId} bot={bot} size={48} />
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-lg font-semibold">{bot.name}</h1>
          <p className="text-sm text-muted-foreground">
            {bot.role === "" ? "" : `${bot.role}. `}
            {gt`Changes save as you type.`}
          </p>
          <BotSettingsNotice bot={bot} />
          <BotFieldError message={takeError} />
        </div>
        {bot.settingsNotice === undefined ? null : (
          <div className="flex shrink-0 flex-wrap justify-end gap-2">
            {bot.settingsNotice === "changed" ? (
              <Button size="sm" variant="outline" onClick={decide}>
                {bot.oldSettings === undefined ? gt`Start over` : gt`Take the old settings`}
              </Button>
            ) : null}
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                const work = document.getElementById("bot-work");
                work?.scrollIntoView({ behavior: "smooth", block: "start" });
                work?.focus({ preventScroll: true });
              }}
            >
              {gt`Review their settings`}
            </Button>
          </div>
        )}
      </div>
      <SettingsSection id="bot-profile" title={gt`Profile`}>
        <SettingsRow
          title={gt`Name`}
          description={gt`Their first name, shown in the sidebar and in threads.`}
          status={<BotFieldError message={name.error} />}
          control={
            <Input
              className="w-64 max-w-full"
              aria-label={gt`Name`}
              aria-invalid={name.error !== null}
              value={name.value}
              onChange={(event) => name.onChange(event.target.value)}
              onBlur={name.onBlur}
            />
          }
        />
        <SettingsRow
          title={gt`Role`}
          description={gt`Their job on the team, shown under their name.`}
          status={<BotFieldError message={role.error} />}
          control={
            <Input
              className="w-64 max-w-full"
              aria-label={gt`Role`}
              aria-invalid={role.error !== null}
              value={role.value}
              onChange={(event) => role.onChange(event.target.value)}
              onBlur={role.onBlur}
            />
          }
        />
        <SettingsRow
          title={gt`Look`}
          description={gt`Its shape, its color and its accessory, or a photo.`}
          control={
            <>
              <StillBotAvatar environmentId={environmentId} bot={bot} size={40} />
              <EditLookButton environmentId={environmentId} bot={bot} />
            </>
          }
        />
        {details.data === null ? (
          <SettingsRow title={gt`Instructions`} description={details.error ?? gt`Loading…`} />
        ) : (
          <BotInstructionsRow
            initial={details.data.instructions}
            name={bot.name}
            save={(instructions) => save({ instructions })}
          />
        )}
      </SettingsSection>
      <SettingsSection id="bot-work" title={gt`Work`}>
        <BotModelRow environmentId={environmentId} bot={bot} save={saveWork} />
        <BotPermissionsRow bot={bot} save={saveWork} />
        <BotThreadsAtOnceRow bot={bot} save={saveWork} />
        <BotMergesAloneRow bot={bot} save={saveWork} />
        {keepsCreatesBots ? <BotCreatesBotsRow bot={bot} save={saveWork} /> : null}
        <BotProjectsRow environmentId={environmentId} bot={bot} save={saveWork} />
        <BotSkillsRow environmentId={environmentId} bot={bot} />
      </SettingsSection>
      <BotSecretsSection environmentId={environmentId} bot={bot} />
      <SettingsSection id="bot-memory" title={gt`Memory`}>
        <BotMemoryRow environmentId={environmentId} folder={details.data?.folder ?? null} />
      </SettingsSection>
      {dialog}
      <SettingsSection id="bot-danger" title={gt`Danger`}>
        <BotDeleteRow
          environmentId={environmentId}
          bot={bot}
          folder={details.data?.folder ?? null}
        />
      </SettingsSection>
    </SettingsPageContainer>
  );
}

const isDecisionError = Schema.is(BotSettingsDecisionError);

// Fields a person sets under Work, which wait for a choice about changed old settings.
const WORK_FIELDS = [
  "projects",
  "model",
  "effort",
  "permissions",
  "skills",
  "mergesAlone",
  "createsBots",
  "threadsAtOnce",
  "addProjects",
  "removeProjects",
  "addSkills",
  "removeSkills",
] as const;

/**
 * A bot whose old settings changed without the person: what taking them would give it, or
 * starting over. Cancel changes nothing.
 */
function BotOldSettingsDialog(props: {
  environmentId: EnvironmentId;
  name: string;
  old: BotOldSettings | undefined;
  choose: (choice: "take" | "start-over") => Promise<void>;
  onCancel: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const [pending, setPending] = useState(false);
  const projects = useProjects().filter((project) => project.environmentId === props.environmentId);
  const { old, name } = props;
  const choose = async (choice: "take" | "start-over") => {
    setPending(true);
    await props.choose(choice);
    setPending(false);
  };
  return (
    <AlertDialog open onOpenChange={(next) => !pending && !next && props.onCancel()}>
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>{gt`Take ${{ name }}'s old settings?`}</AlertDialogTitle>
          <AlertDialogDescription>
            {old === undefined
              ? gt`Their bot.json no longer reads. ${{ name }} can only start over: Supervised, with no project and no shared skill.`
              : gt`The bot may have changed them itself. ${{ name }} would get:`}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {old === undefined ? null : (
          <ul className="grid gap-1 px-6 pb-6 text-sm">
            <li className={old.permissions === "full-access" ? "text-warning" : undefined}>
              {gt`Permissions: ${{ mode: m(runtimeModeConfig[old.permissions].label) }}`}
            </li>
            <li>{old.mergesAlone ? gt`Merges alone: yes` : gt`Merges alone: no`}</li>
            <li>
              {old.projects.length === 0
                ? gt`Projects: none`
                : gt`Projects: ${{
                    projects: old.projects
                      .map((id) => projects.find((project) => project.id === id)?.title ?? id)
                      .join(", "),
                  }}`}
            </li>
            <li>
              {old.skills.length === 0
                ? gt`Skills: none`
                : gt`Skills: ${{ skills: old.skills.join(", ") }}`}
            </li>
            <li>
              {old.model === null ? gt`Model: default` : gt`Model: ${{ model: old.model.model }}`}
            </li>
            <li>
              {old.effort === null ? gt`Effort: default` : gt`Effort: ${{ effort: old.effort }}`}
            </li>
          </ul>
        )}
        <AlertDialogFooter>
          <AlertDialogClose render={<Button variant="outline" disabled={pending} />}>
            <T>Cancel</T>
          </AlertDialogClose>
          <Button variant="outline" disabled={pending} onClick={() => void choose("start-over")}>
            {gt`Start over`}
          </Button>
          {old === undefined ? null : (
            <Button disabled={pending} onClick={() => void choose("take")}>
              {gt`Take them`}
            </Button>
          )}
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}

function BotInstructionsRow(props: {
  initial: string;
  name: string;
  save: (instructions: string) => Promise<string | null>;
}) {
  const gt = useGT();
  const instructions = useAutosave(props.initial, props.save);
  return (
    <SettingsRow
      title={gt`Instructions`}
      description={gt`Who ${{ name: props.name }} is and how they work. Saved to SOUL.md and read at the start of every task.`}
      status={<BotFieldError message={instructions.error} />}
    >
      <Textarea
        className="my-2"
        aria-label={gt`Instructions`}
        rows={5}
        value={instructions.value}
        onChange={(event) => instructions.onChange(event.target.value)}
        onBlur={instructions.onBlur}
      />
    </SettingsRow>
  );
}

function Message({ children }: { children: ReactNode }) {
  return (
    <SettingsPageContainer>
      <p className="text-sm text-muted-foreground">{children}</p>
    </SettingsPageContainer>
  );
}

/** `environmentId` and `botId` come from the address bar, so they may name no bot at all. */
export function BotSettingsPanel({
  environmentId,
  botId,
}: {
  environmentId: string;
  botId: string;
}) {
  const gt = useGT();
  const { entries, loaded } = useEnvironmentBots();
  const found = findEnvironmentBot(entries, environmentId, botId);
  if (!loaded && found === undefined) return <Message>{gt`Loading…`}</Message>;
  if (found === undefined) {
    return (
      <Message>
        {gt`This bot does not exist.`}{" "}
        <Link to="/settings/bots" className="underline">
          {gt`Back to Bots`}
        </Link>
      </Message>
    );
  }
  return (
    <BotPanelBody
      key={`${found.environmentId}:${found.bot.id}`}
      environmentId={found.environmentId}
      bot={found.bot}
    />
  );
}
