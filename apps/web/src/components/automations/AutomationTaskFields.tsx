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
import { type ReactNode, useState } from "react";

import { useEnvironmentSettings } from "~/hooks/useSettings";
import { getCustomModelOptionsByInstance, selectsPlanAgent } from "~/modelSelection";
import { providerInstanceEntriesFor } from "~/providerInstances";
import { useProjects } from "~/state/entities";
import { useEnvironment } from "~/state/environments";
import { useManagedPolicy } from "~/state/managedPolicy";
import { useEnvironmentQuery } from "~/state/query";
import { useScheduledTaskThread } from "~/state/scheduledTaskThread";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "~/state/server";
import { useAtomQueryRunner } from "~/state/use-atom-query-runner";
import { vcsEnvironment } from "~/state/vcs";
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
import { Textarea } from "../ui/textarea";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { botOf, isBotGone, type StepBots } from "./AutomationBotStep";
import { Choice, Field, NumberField, StillToFill } from "./automationFields";
import { ProjectChoice } from "./AutomationProjectChoice";
import { useProjectAt, type useStepText } from "./automationStepText";
import {
  accessWhenRun,
  type HeldTask,
  inProject,
  inThreads,
  type PromptStep,
  runsWith,
  type ScheduleKind,
  freshWorktree,
  USUAL_BRANCH,
  scheduleJson,
  scheduleOf,
  startSchedule,
  staysInThread,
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

/** Changes a prompt as it is by then; the change is part of the last one made to it. */
export type SettleStep = (settle: (step: PromptStep) => PromptStep) => void;
/** Its usual branch is among the first a project gives. */
const BRANCHES_READ = 100;

/** What a scheduled task sends, where, and how it runs. */
export function TaskPromptFields(props: {
  readonly environmentId: EnvironmentId;
  readonly task: TaskInTab;
  readonly bots: StepBots;
  readonly step: PromptStep;
  readonly text: ReturnType<typeof useStepText>;
  readonly onSettle: SettleStep;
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

  // A worktree starts from the branch of its new project, read once that project is chosen.
  const listBranches = useAtomQueryRunner(vcsEnvironment.listRefs, { reportFailure: false });
  const projects = useProjects();
  const move = async (next: PromptStep) => {
    onChange(next);
    const cwd = projects.find(
      (each) => each.environmentId === environmentId && each.id === next.project,
    )?.workspaceRoot;
    const isNew = next.workspaceStrategy !== step.workspaceStrategy;
    if (!isNew || cwd === undefined || runsWith(next).workspace?.type !== "worktree") return;
    const read = await listBranches({ environmentId, input: { cwd, limit: BRANCHES_READ } });
    if (read._tag !== "Success") return;
    const baseRef = scheduledTaskWorktreeBaseRef("", read.value.refs);
    if (baseRef === USUAL_BRANCH) return;
    const workspaceStrategy = freshWorktree(baseRef);
    props.onSettle((now) =>
      now.project === next.project && now.workspaceStrategy === next.workspaceStrategy
        ? { ...now, workspaceStrategy }
        : now,
    );
  };

  return (
    <>
      <Field label={gt`Prompt`} name="prompt">
        <Textarea
          value={step.prompt ?? ""}
          onChange={(event) => onChange({ ...step, prompt: event.target.value })}
        />
      </Field>
      <ProjectChoice
        environmentId={environmentId}
        value={step.project}
        onChange={(next) => void move(inProject(held, step, next))}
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
          value={step.threadMode}
          options={(["new_thread", "continue", "fresh_session"] as const).map(
            (mode) => [mode, text.sendsTo(mode) ?? mode] as const,
          )}
          onChange={(mode) => void move(inThreads(held, step, mode))}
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
