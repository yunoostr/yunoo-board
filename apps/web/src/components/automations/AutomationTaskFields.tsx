import { useAtomValue } from "@effect/atom-react";
import { scheduleTimeZoneLabel } from "@yunoo/client-runtime/scheduled-task-time-zone";
import { scheduledTaskWorktreeBaseRef } from "@yunoo/client-runtime/scheduled-task-worktree";
import {
  type AutomationGraph,
  type AutomationSummary,
  type Bot,
  type EnvironmentId,
  isRuntimeModeAbove,
  type ModelSelection,
  type ProjectId,
  type RuntimeMode,
  type ScheduledTaskId,
  type ScheduledTaskSchedule,
} from "@yunoo/contracts";
import { createModelSelection } from "@yunoo/shared/model";
import { Link } from "@tanstack/react-router";
import { useGT, useLocale, useMessages } from "gt-react";
import { type ReactNode, use, useState } from "react";

import { useEnvironmentSettings } from "~/hooks/useSettings";
import { getCustomModelOptionsByInstance, selectsPlanAgent } from "~/modelSelection";
import { providerInstanceEntriesFor } from "~/providerInstances";
import { useProjects } from "~/state/entities";
import { useEnvironment } from "~/state/environments";
import { useManagedPolicy } from "~/state/managedPolicy";
import { useEnvironmentQuery } from "~/state/query";
import { useScheduledTaskThread } from "~/state/scheduledTaskThread";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { vcsEnvironment } from "~/state/vcs";
import { useProviderWorkspaceSnapshotRefresh } from "../chat/useProviderWorkspaceSnapshotRefresh";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import {
  resolveCompatibleRuntimeMode,
  runtimeModeConfig,
  runtimeModeDenial,
  runtimeModeOptions,
} from "../chat/runtimeModeConfig";
import { TraitsPicker } from "../chat/TraitsPicker";
import {
  runAtOf,
  toDateTimeLocalValue,
  weekdayShortLabel,
} from "../settings/scheduledTasksSettings.logic";
import { SETTINGS_PICKER_TRIGGER_CLASSNAME } from "../settings/settingsLayout";
import { Input } from "../ui/input";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { botOf, isBotGone, type StepBots, useBotBrief } from "./AutomationBotStep";
import { Choice, Field, NumberField, ReadOnly, StillToFill } from "./automationFields";
import { isTextPart, textParts } from "./briefDocument";
import { BriefField } from "./BriefField";
import { skillsOfProvider } from "./briefSkills";
import { ProjectChoice } from "./AutomationProjectChoice";
import { useProjectAt, type useStepText } from "./automationStepText";
import {
  accessWhenRun,
  type HeldTask,
  movedTo,
  type PromptStep,
  runsWith,
  type ScheduleKind,
  freshWorktree,
  scheduleJson,
  scheduleOf,
  startSchedule,
  staysInThread,
  type TaskMove,
  type TaskTrigger,
} from "./automationTask.logic";

/** The scheduled task an automation holds, for the tab to change what it can. */
export interface TaskInTab {
  readonly held: HeldTask;
  /** The clock its times are on: its server's. */
  readonly timeZone: string | undefined;
  /** The schedule that runs. */
  readonly schedule: ScheduledTaskSchedule | null;
}

/**
 * The task of the automation the list tells of; null for none, until it is read, and from a server
 * that does not check what a task becomes when it is published.
 */
export function useTaskInTab(
  environmentId: EnvironmentId,
  summary: AutomationSummary | undefined,
  published: AutomationGraph | null,
): TaskInTab | null {
  const checks =
    useEnvironment(environmentId)?.serverConfig?.environment.capabilities.automationTaskEdits;
  const { data } = useEnvironmentQuery(
    checks === true && summary?.task !== undefined
      ? serverEnvironment.scheduledTasksLive({ environmentId, input: {} })
      : null,
    useMessages(),
  );
  const held = data?.tasks.find((task) => task.id === summary?.task);
  return held === undefined
    ? null
    : { held, timeZone: data?.timeZone, schedule: scheduleOf(published?.trigger) };
}

/** What the task of a step may do when it runs; null while nothing tells. */
export function useAccessWhenRun(
  environmentId: EnvironmentId,
  bots: StepBots,
  task: TaskInTab | null,
  step: PromptStep | undefined,
): RuntimeMode | null {
  const stays = task !== null && step !== undefined && staysInThread(task.held, step);
  const thread = useScheduledTaskThread(environmentId, stays ? task.held.threadId : null);
  if (task === null || step === undefined) return null;
  const bot = botOf(bots, step);
  // Its bot is not read yet, or is gone: nothing runs with more than that bot may do.
  if (!stays && step.bot !== undefined && bot === undefined) return null;
  return accessWhenRun(step, bot, stays ? thread : undefined);
}

/** A setting that is only read here. */
export function Shown(props: {
  readonly label: string;
  readonly name?: string;
  readonly text: string;
  readonly note?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm text-muted-foreground">{props.label}</span>
      <p className="text-sm break-words whitespace-pre-wrap">{props.text}</p>
      <StillToFill name={props.name} />
      {props.note === undefined ? null : <Note>{props.note}</Note>}
    </div>
  );
}
const Note = (props: { readonly children: ReactNode }) => (
  <p className="text-xs text-muted-foreground">{props.children}</p>
);

/** The way to what of a scheduled task is changed in the settings. */
export function SettingsLink(props: {
  readonly environmentId: EnvironmentId;
  readonly task: ScheduledTaskId;
}) {
  const gt = useGT();
  return (
    <Link
      to="/settings/scheduled-tasks"
      search={{ environmentId: props.environmentId, taskId: props.task }}
      className="underline underline-offset-2 hover:text-foreground"
    >
      {gt`Open in Settings`}
    </Link>
  );
}

/** A time or a date: what is half typed is nothing yet, and is not taken. */
function TimeField(props: {
  readonly label: string;
  readonly type: "time" | "datetime-local";
  readonly value: string;
  readonly onChange: (value: string) => void;
}) {
  const [typed, setTyped] = useState<string | null>(null);
  return (
    <Field label={props.label} name="schedule">
      <Input
        nativeInput
        type={props.type}
        value={typed ?? props.value}
        onChange={(event) => {
          setTyped(event.target.value);
          if (event.target.value !== "") props.onChange(event.target.value);
        }}
        onBlur={() => setTyped(null)}
      />
    </Field>
  );
}

const WEEKDAYS = [1, 2, 3, 4, 5, 6, 0] as const;
const MINUTE_MS = 60_000;

/** When a scheduled task runs. Its address, and what is checked there, stay in the settings. */
export function TaskTriggerFields(props: {
  readonly environmentId: EnvironmentId;
  readonly task: TaskInTab;
  readonly trigger: TaskTrigger;
  readonly schedule: ScheduledTaskSchedule;
  readonly onChange: (trigger: TaskTrigger) => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const { schedule, task } = props;
  const set = (next: ScheduledTaskSchedule) =>
    props.onChange({ ...props.trigger, schedule: scheduleJson(next) });
  const kinds: ReadonlyArray<readonly [ScheduleKind, string]> = [
    ["fixed_time", gt`At a time`],
    ["once", gt`Once`],
    ["interval", gt`Over and over`],
    // It takes an address, which only the settings give.
    ...(task.schedule?.type === "webhook" || schedule.type === "webhook"
      ? ([["webhook", gt`When a service calls it`]] as const)
      : []),
  ];
  const zone = scheduleTimeZoneLabel(task.timeZone);
  const days =
    schedule.type !== "fixed_time" || (schedule.weekdays ?? []).length === 0
      ? WEEKDAYS
      : schedule.weekdays!;
  return (
    <div className="flex flex-col gap-4">
      <Choice
        label={gt`What starts it`}
        value={schedule.type}
        options={kinds}
        onChange={(kind) => {
          if (kind === schedule.type) return;
          if (kind !== "webhook") set(startSchedule(kind, task.schedule, Date.now()));
          else if (task.schedule?.type === kind) set(task.schedule);
        }}
      />
      {schedule.type === "fixed_time" ? (
        <>
          <div className="flex flex-col gap-1.5">
            <TimeField
              label={gt`At`}
              type="time"
              // A time input shows nothing for an unpadded hour such as 9:05, which agents may save.
              value={schedule.timeOfDay.padStart(5, "0")}
              onChange={(timeOfDay) => set({ ...schedule, timeOfDay })}
            />
            {zone === undefined ? null : <Note>{gt`On its server's clock: ${{ zone }}`}</Note>}
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="text-sm text-muted-foreground">{gt`On`}</span>
            <ToggleGroup
              multiple
              aria-label={gt`Days`}
              value={days.map(String)}
              onValueChange={(chosen) => {
                const { weekdays: _, ...rest } = schedule;
                if (chosen.length === 0) return;
                set(
                  chosen.length === WEEKDAYS.length
                    ? rest
                    : { ...rest, weekdays: chosen.map(Number).toSorted() },
                );
              }}
            >
              {WEEKDAYS.map((weekday) => (
                <Toggle key={weekday} value={String(weekday)} size="sm">
                  {weekdayShortLabel(weekday, locale)}
                </Toggle>
              ))}
            </ToggleGroup>
          </div>
        </>
      ) : null}
      {schedule.type === "once" ? (
        <TimeField
          label={gt`Date and time`}
          type="datetime-local"
          value={toDateTimeLocalValue(new Date(schedule.runAt))}
          onChange={(typed) => {
            const runAt = runAtOf(typed, schedule.runAt);
            if (runAt !== null) set({ type: "once", runAt });
          }}
        />
      ) : null}
      {schedule.type === "interval" ? (
        <NumberField
          label={gt`Every so many minutes`}
          name="schedule"
          value={schedule.everyMs / MINUTE_MS}
          onChange={(minutes) => set({ type: "interval", everyMs: minutes * MINUTE_MS })}
        />
      ) : null}
      {schedule.type === "webhook" ? (
        <Note>
          {gt`Its address and what is checked there are changed in Settings.`}{" "}
          <SettingsLink environmentId={props.environmentId} task={task.held.id} />
        </Note>
      ) : null}
    </div>
  );
}

/**
 * Moves a prompt once `read` tells what it then starts from, as the prompt is by then. Nothing is
 * applied before that, and nothing changes when it could not be read, which `unread` says.
 */
export type MoveStep = (
  to: TaskMove,
  read: Promise<ReturnType<typeof freshWorktree> | null>,
  unread: string,
) => void;
/** Its usual branch is among the first a project gives. */
const BRANCHES_READ = 100;

/** What a scheduled task sends: the same brief as a bot's, of text alone. */
export function PromptField(props: {
  readonly environmentId: EnvironmentId;
  readonly bots: StepBots;
  readonly step: PromptStep;
  readonly onChange: (prompt: string) => void;
}) {
  const gt = useGT();
  const readOnly = use(ReadOnly);
  const { bots, environmentId, step } = props;
  const bot = botOf(bots, step);
  const project = useProjectAt(environmentId)(step.project);
  const folder = project?.workspaceRoot ?? null;
  const instance = runsWith(step).model?.instanceId;
  const { providers } = useProviderEntries(environmentId, null);
  const { scanning } = useProviderWorkspaceSnapshotRefresh({
    environmentId,
    gitCwd: step.bot === undefined ? folder : null,
    instanceId: instance,
  });
  const ofBot = useBotBrief(bots, bot, project);
  const prompt = step.prompt ?? "";
  return (
    <BriefField
      key={`${step.id}:${readOnly}`}
      label={gt`Prompt`}
      name="prompt"
      value={textParts(prompt)}
      hint={
        bot === undefined
          ? gt`Write what has to be done.`
          : gt`Tell ${{ name: bot.name }} what to do.`
      }
      takesInfos={false}
      {...(step.bot !== undefined
        ? ofBot
        : {
            skills: {
              title: gt`Skills of ${{ name: project?.title ?? "" }}`,
              otherSaid: "",
              ...skillsOfProvider(providers, instance, folder, scanning),
            },
            places: {
              environmentId,
              project:
                project === undefined
                  ? null
                  : { title: project.title, folder: project.workspaceRoot },
              botFolder: null,
              areAllKnown: project !== undefined,
            },
          })}
      onChange={(value) =>
        props.onChange(value.map((part) => (isTextPart(part) ? part.text : "")).join(""))
      }
    />
  );
}

/** What a scheduled task sends, where, and how it runs. */
export function TaskPromptFields(props: {
  readonly environmentId: EnvironmentId;
  readonly task: TaskInTab;
  readonly bots: StepBots;
  readonly step: PromptStep;
  readonly text: ReturnType<typeof useStepText>;
  /** Where it is being moved to, while what it then starts from is read. */
  readonly moving: TaskMove | null;
  readonly onMove: MoveStep;
  readonly onChange: (step: PromptStep) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { bots, environmentId, onChange, step, task, text } = props;
  const { held } = task;
  const { access, model, workspace } = runsWith(step);
  const bot = botOf(bots, step);
  const stays = staysInThread(held, step);
  const thread = useScheduledTaskThread(environmentId, held.threadId);
  const threadName = thread?.title.trim() || gt`Open thread`;
  const project = useProjectAt(environmentId)(step.project);

  // Read once, as it is now: a list that is followed never says that it is done.
  const readRefs = useAtomCommand(vcsEnvironment.readRefs, { reportFailure: false });
  const projects = useProjects();
  /** The usual branch of a project; null when nothing tells which one it is. */
  const readWorktree = async (cwd: string | undefined) => {
    if (cwd === undefined) return null;
    const read = await readRefs({ environmentId, input: { cwd, limit: BRANCHES_READ } });
    if (read._tag !== "Success") return null;
    const { isRepo, refs } = read.value;
    const baseRef = scheduledTaskWorktreeBaseRef("", refs);
    // A folder without git has no branch: its runs start in it, whatever this says.
    return !isRepo || refs.some(({ name }) => name === baseRef) ? freshWorktree(baseRef) : null;
  };
  const move = (to: TaskMove) => {
    const { needsBranch, next } = movedTo(held, step, to);
    if (!needsBranch) return onChange(next);
    const target = projects.find(
      (each) => each.environmentId === environmentId && each.id === next.project,
    );
    const name = target?.title ?? next.project ?? "";
    props.onMove(
      to,
      readWorktree(target?.workspaceRoot),
      gt`The main branch of ${{ project: name }} could not be read, so nothing was changed. Try again, or make this change in Settings.`,
    );
  };
  const shown = { ...step, ...props.moving };
  const isMoving = props.moving !== null;

  return (
    <>
      <PromptField
        environmentId={environmentId}
        bots={bots}
        step={step}
        onChange={(prompt) => onChange({ ...step, prompt })}
      />
      <ProjectChoice
        environmentId={environmentId}
        value={shown.project}
        disabled={isMoving}
        onChange={(next) => {
          if (next !== step.project) move({ project: next });
        }}
      />
      {step.bot === undefined ? null : (
        <Shown
          label={gt`Bot`}
          name="bot"
          text={bot?.name ?? (isBotGone(bots, step) ? gt`Deleted bot` : step.bot)}
        />
      )}
      <div className="flex flex-col gap-1.5">
        <Choice
          label={gt`Thread`}
          name="threadMode"
          value={shown.threadMode}
          disabled={isMoving}
          options={(["new_thread", "continue", "fresh_session"] as const).map(
            (mode) => [mode, text.sendsTo(mode) ?? mode] as const,
          )}
          onChange={(mode) => move({ threadMode: mode })}
        />
        {held.threadId === null ? null : (
          <Note>
            {stays
              ? gt`It goes on in this thread. Choose another one in Settings.`
              : gt`Once applied, it leaves this thread and opens a new one.`}{" "}
            <Link
              to="/$environmentId/$threadId"
              params={{ environmentId, threadId: held.threadId }}
              className="underline underline-offset-2 hover:text-foreground"
            >
              {threadName}
            </Link>
          </Note>
        )}
      </div>
      {/* A bot runs with its own model, in a worktree; a thread, with its own. */}
      {stays ? (
        <>
          {thread === null ? null : (
            <>
              <Shown label={gt`Model`} text={thread.modelSelection.model} />
              <Shown
                label={gt`Permissions`}
                text={m(runtimeModeConfig[thread.runtimeMode].label)}
              />
            </>
          )}
          <Note>{gt`Its thread keeps its own model and permissions: change them in that thread.`}</Note>
        </>
      ) : (
        <>
          {step.bot !== undefined || workspace === null ? null : (
            <Shown
              label={gt`Workspace`}
              text={workspace.type === "root" ? gt`Project folder` : gt`Worktree`}
            />
          )}
          {step.bot !== undefined || model === null ? null : (
            <ModelField
              environmentId={environmentId}
              project={project?.id ?? null}
              model={model}
              onChange={(modelSelection) => onChange({ ...step, modelSelection })}
            />
          )}
          {access === null ? null : (
            <AccessField
              environmentId={environmentId}
              step={step}
              access={access}
              bot={bot}
              onChange={(runtimeMode) => onChange({ ...step, runtimeMode })}
            />
          )}
        </>
      )}
      <Note>
        {gt`Its bot and its workspace are changed in Settings.`}{" "}
        <SettingsLink environmentId={environmentId} task={held.id} />
      </Note>
    </>
  );
}

function useProviderEntries(environmentId: EnvironmentId, project: ProjectId | null) {
  const settings = useEnvironmentSettings(environmentId);
  const providers =
    useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? EMPTY_SERVER_PROVIDERS;
  return { settings, providers, entries: providerInstanceEntriesFor(providers, settings, project) };
}

/** The model of the threads a task opens, with what that model lets one choose. */
function ModelField(props: {
  readonly environmentId: EnvironmentId;
  readonly project: ProjectId | null;
  readonly model: ModelSelection;
  readonly onChange: (model: ModelSelection) => void;
}) {
  const gt = useGT();
  const { model } = props;
  const { entries, providers, settings } = useProviderEntries(props.environmentId, props.project);
  const entry = entries.find((each) => each.instanceId === model.instanceId);
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm text-muted-foreground">{gt`Model`}</span>
      <div className="flex flex-wrap items-center gap-1.5">
        <ProviderModelPicker
          environmentId={props.environmentId}
          activeInstanceId={model.instanceId}
          model={model.model}
          lockedProvider={null}
          instanceEntries={entries}
          modelOptionsByInstance={getCustomModelOptionsByInstance(
            settings,
            providers,
            model.instanceId,
            model.model,
          )}
          isComposerOwned={false}
          triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
          onInstanceModelChange={(instanceId, next) => {
            if (instanceId === model.instanceId && next === model.model) return;
            props.onChange(createModelSelection(instanceId, next));
          }}
        />
        {entry === undefined ? null : (
          <TraitsPicker
            provider={entry.driverKind}
            instanceId={entry.instanceId}
            models={entry.models}
            model={model.model}
            modelOptions={model.options ?? []}
            allowPromptInjectedEffort={false}
            includePlanAgent={selectsPlanAgent(model.options)}
            triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
            onModelOptionsChange={(options) =>
              props.onChange(createModelSelection(model.instanceId, model.model, options))
            }
          />
        )}
      </div>
      <StillToFill name="modelSelection" />
    </div>
  );
}

/** What the task may do without asking: no more than its bot, nor than the organization allows. */
function AccessField(props: {
  readonly environmentId: EnvironmentId;
  readonly step: PromptStep;
  readonly access: RuntimeMode;
  readonly bot: Bot | undefined;
  readonly onChange: (access: RuntimeMode) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { access, bot, step } = props;
  const policy = useManagedPolicy(props.environmentId);
  const { entries } = useProviderEntries(props.environmentId, null);
  const shown = accessWhenRun(step, bot, undefined) ?? access;
  const instance = runsWith(step).model?.instanceId;
  // A bot runs on its own model: what the one kept here can do says nothing.
  const { modes } = resolveCompatibleRuntimeMode(
    access,
    step.bot === undefined
      ? entries.find((each) => each.instanceId === instance)?.snapshot.supportedRuntimeModes
      : undefined,
  );
  const options = runtimeModeOptions.filter(
    (mode) =>
      mode === shown ||
      (modes.includes(mode) &&
        runtimeModeDenial(policy, mode, m) === undefined &&
        (bot === undefined || !isRuntimeModeAbove(mode, bot.permissions))),
  );
  return (
    <div className="flex flex-col gap-1.5">
      <Choice
        label={gt`Permissions`}
        name="runtimeMode"
        value={shown}
        options={options.map((mode) => [mode, m(runtimeModeConfig[mode].label)] as const)}
        onChange={props.onChange}
      />
      <Note>{m(runtimeModeConfig[shown].description)}</Note>
    </div>
  );
}
