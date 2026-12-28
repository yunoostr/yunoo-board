import { useAtomValue } from "@effect/atom-react";
import * as Schema from "effect/Schema";
import { thrownErrorMessage } from "@yunoo/client-runtime/errors";
import { squashAtomCommandFailure } from "@yunoo/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  BOT_PICTURE_MAX_BYTES,
  BOT_THREADS_AT_ONCE_DEFAULT,
  BOT_THREADS_AT_ONCE_MAX,
  type Bot,
  type BotSetPictureInput,
  type BotOldSettings,
  BotSettingsDecisionError,
  type BotUpdateInput,
  type EnvironmentId,
  ProviderDriverKind,
  type RuntimeMode,
  YUNOO_ACCESSORIES,
  YUNOO_COLORS,
} from "@yunoo/contracts";
import { suggestAccessory } from "@yunoo/shared/botAccessory";
import { Link, useNavigate } from "@tanstack/react-router";
import { part, plural, T, useGT, useMessages } from "gt-react";
import { FolderOpenIcon, Trash2Icon, UploadIcon } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";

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
import { useProjects } from "~/state/entities";
import { useEnvironmentScope } from "~/state/session";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "~/state/server";
import { useEnvironmentQueryData } from "~/state/query";
import { shellEnvironment } from "~/state/shell";
import { useAtomCommand } from "~/state/use-atom-command";
import { cn } from "~/lib/utils";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import { runtimeModeConfig, runtimeModeOptions } from "../chat/runtimeModeConfig";
import { TraitsPicker } from "../chat/TraitsPicker";
import { revealInFileExplorerLabelForOs } from "../preview/fileExplorerLabel";
import { Bouille } from "../bots/Bouille";
import { StillBotAvatar } from "../bots/BotAvatar";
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
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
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

// Bots run on Claude, Codex or OhMyPi for now.
const BOT_DRIVER_KINDS: ReadonlyArray<ProviderDriverKind> = [
  ProviderDriverKind.make("claudeAgent"),
  ProviderDriverKind.make("codex"),
  ProviderDriverKind.make("omp"),
];

const effortOptionId = (driverKind: ProviderDriverKind) =>
  driverKind === "codex" ? "reasoningEffort" : driverKind === "omp" ? "thinking" : "effort";

function BotPictureControl(props: {
  environmentId: EnvironmentId;
  bot: Bot;
  onChange: (picture: BotSetPictureInput["picture"]) => Promise<string | null>;
}) {
  const gt = useGT();
  const input = useRef<HTMLInputElement>(null);
  const [charactersOpen, setCharactersOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const current = props.bot.picture;

  const choose = async (picture: BotSetPictureInput["picture"]) => {
    setError(await props.onChange(picture));
  };

  const upload = (file: File | undefined) => {
    if (file === undefined) return;
    if (file.size > BOT_PICTURE_MAX_BYTES) {
      setError(gt`The picture is larger than 2 MB.`);
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") void choose({ kind: "image", dataUrl: reader.result });
    };
    reader.readAsDataURL(file);
  };

  return (
    <SettingsRow
      title={gt`Picture`}
      description={gt`A built-in character, or your own image.`}
      status={<BotFieldError message={error} />}
      control={
        <>
          <StillBotAvatar environmentId={props.environmentId} bot={props.bot} size={32} />
          <Popover open={charactersOpen} onOpenChange={setCharactersOpen}>
            <PopoverTrigger render={<Button size="sm" variant="outline" />}>
              {gt`Characters`}
            </PopoverTrigger>
            <PopoverPopup align="end">
              <div role="radiogroup" aria-label={gt`Characters`} className="grid grid-cols-8 gap-1">
                {YUNOO_ACCESSORIES.flatMap((accessory) =>
                  YUNOO_COLORS.map((color) => {
                    const picture = { kind: "yunoo", accessory, color } as const;
                    const selected =
                      current.kind === "yunoo" &&
                      current.accessory === accessory &&
                      current.color === color;
                    return (
                      <button
                        key={`${accessory}-${color}`}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        aria-label={`${accessory} ${color}`}
                        className={cn(
                          "rounded-md p-1 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70",
                          selected && "bg-accent ring-2 ring-inset ring-ring/70",
                        )}
                        onClick={() => {
                          setCharactersOpen(false);
                          void choose(picture);
                        }}
                      >
                        <Bouille still color={color} accessory={accessory} state="idle" size={32} />
                      </button>
                    );
                  }),
                )}
              </div>
            </PopoverPopup>
          </Popover>
          <Button size="sm" variant="outline" onClick={() => input.current?.click()}>
            <UploadIcon />
            {gt`Upload image`}
          </Button>
          <input
            ref={input}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            hidden
            onChange={(event) => {
              upload(event.target.files?.[0]);
              event.target.value = "";
            }}
          />
        </>
      }
    />
  );
}

function BotCharacterRow(props: {
  environmentId: EnvironmentId;
  bot: Bot;
  onChange: (picture: BotSetPictureInput["picture"]) => Promise<string | null>;
}) {
  const gt = useGT();
  const [error, setError] = useState<string | null>(null);
  const canEdit = useAtomValue(botEnvironment.setPicture.permissionAtom(props.environmentId));
  const { picture } = props.bot;
  if (picture.kind !== "yunoo") return null;
  const suggested = suggestAccessory(props.bot.role);
  const names = {
    headphones: gt`Headphones`,
    glasses: gt`Glasses`,
    hardhat: gt`Hard hat`,
    beret: gt`Beret`,
    magnifier: gt`Magnifier`,
  } as const;

  return (
    <SettingsRow
      title={gt`Character`}
      description={gt`Changing the role keeps this character.`}
      status={<BotFieldError message={error} />}
      control={
        <>
          <Bouille
            still
            color={picture.color}
            accessory={picture.accessory}
            state="idle"
            size={48}
          />
          <div role="radiogroup" aria-label={gt`Character`} className="flex gap-1">
            {YUNOO_ACCESSORIES.map((accessory) => {
              const selected = picture.accessory === accessory;
              return (
                <button
                  key={accessory}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  aria-label={
                    accessory === suggested ? gt`${names[accessory]} (suggested)` : names[accessory]
                  }
                  disabled={!canEdit}
                  className={cn(
                    "flex w-14 flex-col items-center gap-0.5 rounded-md p-1 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70 disabled:pointer-events-none disabled:opacity-50",
                    selected && "bg-accent ring-2 ring-inset ring-ring/70",
                  )}
                  onClick={async () => setError(await props.onChange({ ...picture, accessory }))}
                >
                  <Bouille
                    still
                    color={picture.color}
                    accessory={accessory}
                    state="idle"
                    size={32}
                  />
                  <span aria-hidden className="h-3 text-3xs leading-3 text-muted-foreground">
                    {accessory === suggested ? gt`Suggested` : ""}
                  </span>
                </button>
              );
            })}
          </div>
        </>
      }
    />
  );
}

function BotModelRow(props: { environmentId: EnvironmentId; bot: Bot; save: BotSave }) {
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
    selectedEntry === undefined || props.bot.effort === null
      ? []
      : [{ id: effortId, value: props.bot.effort }];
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

function BotPermissionsRow(props: { bot: Bot; save: BotSave }) {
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

function BotMergesAloneRow(props: { bot: Bot; save: BotSave }) {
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

function BotThreadsAtOnceRow(props: { bot: Bot; save: BotSave }) {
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

function BotMemoryRow(props: { environmentId: EnvironmentId; folder: string | null }) {
  const gt = useGT();
  const m = useMessages();
  const remoteLabel = useRemoteEnvironmentLabel(props.environmentId);
  const openInEditor = useAtomCommand(shellEnvironment.openInEditor);
  const serverConfig = useAtomValue(serverEnvironment.configValueAtom(props.environmentId));
  const canOperate = useEnvironmentScope(props.environmentId, AuthOrchestrationOperateScope);
  const path = props.folder === null ? null : `${props.folder}/memory`;
  // The file manager opens on the machine of this app, not on the bot's.
  const canReveal =
    isElectron &&
    remoteLabel === null &&
    canOperate &&
    path !== null &&
    serverConfig?.availableEditors.includes("file-manager") === true;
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
        canReveal && serverConfig && path !== null ? (
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              void openInEditor({
                environmentId: props.environmentId,
                input: { cwd: path, editor: "file-manager" },
              })
            }
          >
            <FolderOpenIcon />
            {revealInFileExplorerLabelForOs(serverConfig.environment.platform.os, m)}
          </Button>
        ) : undefined
      }
    />
  );
}

/** Bots are removed into `.trash` beside their own folders. */
const trashFolderOf = (folder: string) => {
  const cut = Math.max(folder.lastIndexOf("/"), folder.lastIndexOf("\\"));
  return `${folder.slice(0, cut + 1)}.trash`;
};

function BotDeleteRow(props: { environmentId: EnvironmentId; bot: Bot; folder: string | null }) {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const remoteLabel = useRemoteEnvironmentLabel(props.environmentId);
  const remove = useAtomCommand(botEnvironment.remove, { reportFailure: false });
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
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
      await navigate({ to: "/settings/bots" });
      return;
    }
    setError(thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`Could not delete.`);
  };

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
      <AlertDialog open={open} onOpenChange={(next) => !pending && setOpen(next)}>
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
    </>
  );
}

function BotPanelBody(props: { environmentId: EnvironmentId; bot: Bot }) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId, bot } = props;
  const update = useAtomCommand(botEnvironment.update, { reportFailure: false });
  const setPicture = useAtomCommand(botEnvironment.setPicture, { reportFailure: false });
  const details = useBotDetails(environmentId, bot.id);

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

  const name = useAutosave(bot.name, (value) =>
    value.trim() === "" ? Promise.resolve(gt`Give the bot a name.`) : save({ name: value.trim() }),
  );
  const role = useAutosave(bot.role, (value) => save({ role: value.trim() }));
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
          {/* Settings missing or unreadable: the bot started over on the most cautious ones. */}
          {bot.settingsNotice === undefined ? null : bot.settingsNotice === "changed" ? (
            <p className="text-sm text-warning">
              {gt`${{ name: bot.name }}'s old settings changed since Yunoo tried to take them, maybe by the bot itself. They run on Supervised, with no project and no shared skill, until you decide.`}
            </p>
          ) : (
            <p className="text-sm text-warning">
              {gt`Yunoo did not find ${{ name: bot.name }}'s settings. They start again on Supervised, with no project and no shared skill.`}
            </p>
          )}
          <BotFieldError message={takeError} />
        </div>
        {bot.settingsNotice === undefined ? null : (
          <div className="flex shrink-0 flex-wrap justify-end gap-2">
            {bot.settingsNotice === "changed" ? (
              <Button size="sm" variant="outline" onClick={() => setDeciding({})}>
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
        <BotPictureControl
          environmentId={environmentId}
          bot={bot}
          onChange={async (picture) => {
            const result = await setPicture({ environmentId, input: { id: bot.id, picture } });
            return result._tag === "Success" ? null : failure(result);
          }}
        />
        <BotCharacterRow
          environmentId={environmentId}
          bot={bot}
          onChange={async (picture) => {
            const result = await setPicture({ environmentId, input: { id: bot.id, picture } });
            return result._tag === "Success" ? null : failure(result);
          }}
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
        <BotProjectsRow environmentId={environmentId} bot={bot} save={saveWork} />
        <BotSkillsRow environmentId={environmentId} bot={bot} />
      </SettingsSection>
      <SettingsSection id="bot-memory" title={gt`Memory`}>
        <BotMemoryRow environmentId={environmentId} folder={details.data?.folder ?? null} />
      </SettingsSection>
      {deciding === null ? null : (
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
      )}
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
