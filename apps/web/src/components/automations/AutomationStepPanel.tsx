import type {
  AutomationBotAnswer,
  AutomationGraph,
  AutomationProblem,
  AutomationReference,
  AutomationTryResult,
  AutomationRule,
  AutomationStep,
  AutomationTrigger,
  AutomationValue,
  EnvironmentId,
} from "@yunoo/contracts";
import {
  AUTOMATION_TRIGGER_ID,
  automationEmptyInfos,
  isAutomationAnswerAsked,
  isAutomationReferencePart,
  isAutomationStartedByOthers,
  isAutomationStartInfo,
  lacksItem,
  isAutomationTextPart,
} from "@yunoo/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useGT, useLocale, useMessages } from "gt-react";
import { PlayIcon, PlusIcon, Trash2Icon, TriangleAlertIcon, XIcon } from "lucide-react";
import { use, useId, useState } from "react";

import { automationEnvironment, useAutomations } from "~/state/automations";
import { useStartableWorkflows } from "~/state/codeWorkflows";
import { useEnvironmentQuery } from "~/state/query";
import { useAppFrame } from "../new-design/appFrameSlots";
import { StepMark, stepTitle, useKindText } from "../new-design/automations/stepLook";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import {
  Combobox,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxList,
  ComboboxPopup,
  ComboboxSearchInput,
  ComboboxTrigger,
} from "../ui/combobox";
import { SelectButton } from "../ui/select";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { StillBotAvatar } from "../bots/BotAvatar";
import { runtimeModeConfig } from "../chat/runtimeModeConfig";
import {
  answerAt,
  AnyBot,
  BotFields,
  botOf,
  BotRunLine,
  type BotStepRun,
  BotStepResult,
  BotThreadLink,
  isBotGone,
  type StepBots,
  useAnswerText,
  botNameOf,
} from "./AutomationBotStep";
import { type CalledAutomation, CallTriggerFields } from "./AutomationCallTrigger";
import { drawnOrder, mapValues, runsBefore, takenWith, triedSteps } from "./automationCanvas.logic";
import { ProjectChoice, type Services } from "./AutomationProjectChoice";
import { isStartingItem } from "./automationReview.logic";
import {
  Choice,
  Field,
  InfoGroups,
  LengthField,
  Missing,
  ReadOnly,
  NumberField,
  StillToFill,
  ValueField,
} from "./automationFields";
import {
  exampleOf,
  InfoChip,
  type InfoGroup,
  InfoLooks,
  InfoPicker,
  infoPaths,
  useInfoNames,
} from "./automationInfos";
import {
  SettingsLink,
  type MoveStep,
  PromptField,
  Shown,
  type TaskInTab,
  TaskPromptFields,
  TaskTriggerFields,
} from "./AutomationTaskFields";
import { LargeBrief } from "./largeBrief";
import { accessWhenRun, runsWith, scheduleOf, type TaskMove } from "./automationTask.logic";
import { usePriorityName, useServicesAt, useStepText } from "./automationStepText";
import { useTrySaid, useTryText } from "./automationTryText";

/** What started the run, to name the issue or the pull request a step acts on. */
const FROM_TRIGGER: AutomationValue = [{ ref: { step: "trigger", path: ["url"] } }];
const fromTrigger = (value: AutomationValue | undefined) =>
  (value ?? []).some((part) => isAutomationReferencePart(part) && part.ref.step === "trigger");
const names = (value: string) =>
  value
    .split(",")
    .map((name) => name.trim())
    .filter((name) => name !== "");

/** Whether a project's issues and pull requests are on the same host, as GitHub's are. */
const sameHost = (found: NonNullable<Services>[string] | undefined) => {
  return found !== undefined && found.issues !== null && found.issues === found.pullRequests;
};

/** Which issue or pull request a step acts on: the one that started the run, or one named. */
function TargetField(props: {
  readonly label: string;
  readonly name: string;
  /** The trigger brings an item of this kind: "the one that started it" makes sense. */
  readonly fromTrigger: boolean;
  readonly startedLabel: string;
  readonly value: AutomationValue | undefined;
  readonly onChange: (value: AutomationValue) => void;
}) {
  const gt = useGT();
  const started = props.fromTrigger && isStartingItem(props.value);
  return (
    <div className="flex flex-col gap-2">
      <Choice
        label={props.label}
        // Said once: here for the trigger's item, under the address for one named.
        {...(started ? { name: props.name } : {})}
        value={started ? "started" : "named"}
        options={[
          ...(props.fromTrigger ? ([["started", props.startedLabel]] as const) : []),
          ["named", gt`One I name`],
        ]}
        onChange={(choice) => props.onChange(choice === "started" ? FROM_TRIGGER : [])}
      />
      {started ? null : (
        <ValueField
          label={gt`Its address`}
          name={props.name}
          value={props.value}
          onChange={props.onChange}
        />
      )}
    </div>
  );
}

/** The states and labels of a project's tracker, or null while they are not known. */
export function useNames(environmentId: EnvironmentId, project: string | undefined) {
  return useEnvironmentQuery(
    project === undefined || project === ""
      ? null
      : automationEnvironment.names({ environmentId, input: { project } }),
  ).data;
}

/** A state the tracker has, chosen in its list; typed when the list did not come. */
export function StateField(props: {
  readonly label: string;
  readonly name: string;
  readonly value: string | undefined;
  readonly options: ReadonlyArray<string> | null | undefined;
  readonly onChange: (value: string) => void;
}) {
  const options = props.options ?? [];
  if (options.length === 0) {
    return (
      <Field label={props.label} name={props.name}>
        <Input value={props.value ?? ""} onChange={(event) => props.onChange(event.target.value)} />
      </Field>
    );
  }
  // One no longer in the list stays shown, so the step does not change by itself.
  const known =
    props.value === undefined || options.includes(props.value)
      ? options
      : [props.value, ...options];
  return (
    <Choice
      label={props.label}
      name={props.name}
      value={props.value}
      options={known.map((option) => [option, option] as const)}
      onChange={props.onChange}
    />
  );
}

/** Labels the tracker has, chosen in its list with a search; typed when the list did not come. */
export function LabelsField(props: {
  readonly label: string;
  readonly name?: string;
  readonly placeholder?: string;
  readonly value: ReadonlyArray<string>;
  readonly options: ReadonlyArray<string> | null | undefined;
  readonly onChange: (value: ReadonlyArray<string>) => void;
}) {
  const gt = useGT();
  const [query, setQuery] = useState("");
  /** What is typed by hand, kept as typed, commas and all, until it is left or Enter. */
  const [typed, setTyped] = useState<string | null>(null);
  const options = props.options ?? [];
  const named = props.name === undefined ? {} : { name: props.name };
  if (options.length === 0) {
    const split = () => {
      if (typed !== null) props.onChange(names(typed));
      setTyped(null);
    };
    return (
      <Field label={props.label} {...named}>
        <Input
          value={typed ?? props.value.join(", ")}
          placeholder={props.placeholder}
          onChange={(event) => setTyped(event.target.value)}
          onBlur={split}
          onKeyDown={(event) => {
            if (event.key === "Enter") split();
          }}
        />
      </Field>
    );
  }
  const all = [...new Set([...props.value, ...options])];
  const items = all.filter((label) => label.toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm text-muted-foreground">{props.label}</span>
      <Combobox
        multiple
        items={items}
        filteredItems={items}
        filter={null}
        value={[...props.value]}
        onValueChange={(chosen) =>
          props.onChange(chosen.filter((each) => typeof each === "string"))
        }
      >
        <ComboboxTrigger render={<SelectButton aria-label={props.label} />}>
          {props.value.length === 0 ? (
            <span className="text-muted-foreground">{props.placeholder ?? gt`Choose…`}</span>
          ) : (
            props.value.join(", ")
          )}
        </ComboboxTrigger>
        <ComboboxPopup align="start" side="bottom" className="w-80">
          <ComboboxSearchInput
            aria-label={gt`Search a label`}
            placeholder={gt`Search`}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <ComboboxEmpty>{gt`No label matches.`}</ComboboxEmpty>
          <ComboboxList scrollAreaClassName="max-h-72">
            {items.map((label, index) => (
              <ComboboxItem key={label} index={index} value={label}>
                {label}
              </ComboboxItem>
            ))}
          </ComboboxList>
        </ComboboxPopup>
      </Combobox>
      <StillToFill name={props.name} />
    </div>
  );
}

const WEEKDAYS = [1, 2, 3, 4, 5, 6, 0] as const;
const TIME_ZONES = Intl.supportedValuesOf("timeZone");

/** A time zone chosen in the list this computer knows, searched by city or region. */
function TimeZoneField(props: {
  readonly value: string;
  readonly onChange: (zone: string) => void;
}) {
  const gt = useGT();
  const [query, setQuery] = useState("");
  const words = query.trim().toLowerCase().replaceAll(" ", "_");
  const items = TIME_ZONES.filter((zone) => zone.toLowerCase().includes(words));
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm text-muted-foreground">{gt`Time zone`}</span>
      <Combobox
        items={items}
        filteredItems={items}
        filter={null}
        autoHighlight
        value={props.value}
        onValueChange={(zone) => {
          if (typeof zone === "string") props.onChange(zone);
          setQuery("");
        }}
      >
        <ComboboxTrigger render={<SelectButton aria-label={gt`Time zone`} />}>
          {props.value.replaceAll("_", " ")}
        </ComboboxTrigger>
        <ComboboxPopup align="start" side="bottom" className="w-80">
          <ComboboxSearchInput
            aria-label={gt`Search a time zone`}
            placeholder={gt`Paris, New York, Tokyo…`}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <ComboboxEmpty>{gt`No time zone matches.`}</ComboboxEmpty>
          <ComboboxList scrollAreaClassName="max-h-72">
            {items.map((zone, index) => (
              <ComboboxItem key={zone} index={index} value={zone}>
                {zone.replaceAll("_", " ")}
              </ComboboxItem>
            ))}
          </ComboboxList>
        </ComboboxPopup>
      </Combobox>
      <StillToFill name="timeZone" />
    </div>
  );
}

/** Where a scheduled task is changed, with the way there from its own automation. */
function TaskNote(props: {
  readonly environmentId: EnvironmentId;
  readonly called: CalledAutomation | null;
}) {
  const gt = useGT();
  const { entries } = useAutomations();
  const task = entries.find(
    ({ automation, environmentId }) =>
      environmentId === props.environmentId && automation.id === props.called?.id,
  )?.automation.task;
  return (
    <>
      {gt`This is a scheduled task: change it in Settings, under Scheduled tasks.`}
      {task === undefined ? null : (
        <>
          {" "}
          <SettingsLink environmentId={props.environmentId} task={task} />
        </>
      )}
    </>
  );
}

/** What a scheduled task sends, and how, as the task has it. */
function PromptShown(props: {
  readonly environmentId: EnvironmentId;
  readonly called: CalledAutomation | null;
  readonly bots: StepBots;
  readonly step: Extract<AutomationStep, { readonly type: "prompt" }>;
  readonly text: ReturnType<typeof useStepText>;
}) {
  const gt = useGT();
  const m = useMessages();
  const { bots, step } = props;
  const { model, workspace } = runsWith(step);
  const bot = botOf(bots, step);
  // One that goes on in a thread may do what that thread may, which is not read here.
  const isKnown = step.threadMode === "new_thread" && (step.bot === undefined || bot !== undefined);
  const access = isKnown ? accessWhenRun(step, bot, undefined) : null;
  return (
    <>
      <ReadOnly value>
        <PromptField
          environmentId={props.environmentId}
          bots={bots}
          step={step}
          onChange={() => undefined}
        />
      </ReadOnly>
      <Shown label={gt`Project`} name="project" text={props.text.projectName(step.project)} />
      {step.bot === undefined ? null : (
        <Shown
          label={gt`Bot`}
          name="bot"
          text={bot?.name ?? (isBotGone(bots, step) ? gt`Deleted bot` : step.bot)}
        />
      )}
      <Shown
        label={gt`Thread`}
        name="threadMode"
        text={props.text.sendsTo(step.threadMode) ?? ""}
      />
      {/* A bot runs with its own model, in a worktree. */}
      {workspace === null || step.bot !== undefined ? null : (
        <Shown
          label={gt`Workspace`}
          text={workspace.type === "root" ? gt`Project folder` : gt`Worktree`}
        />
      )}
      {model === null || step.bot !== undefined ? null : (
        <Shown label={gt`Model`} text={model.model} />
      )}
      {access === null ? null : (
        <Shown label={gt`Permissions`} text={m(runtimeModeConfig[access].label)} />
      )}
      <p className="text-xs text-muted-foreground">
        <TaskNote environmentId={props.environmentId} called={props.called} />
      </p>
    </>
  );
}

function TriggerFields(props: {
  /** The scheduled task it starts, when it can be changed here. */
  readonly task: TaskInTab | null;
  readonly called: CalledAutomation | null;
  readonly onMakeMine: (() => void) | null;
  readonly environmentId: EnvironmentId;
  readonly services?: Services;
  readonly trigger: AutomationTrigger | null;
  readonly nameOf: (trigger: AutomationTrigger) => string;
  readonly onChange: (trigger: AutomationTrigger) => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const { trigger } = props;
  const triggerNames = useNames(
    props.environmentId,
    trigger !== null && "project" in trigger && typeof trigger.project === "string"
      ? trigger.project
      : undefined,
  );
  const isState = trigger?.type === "issueChanged" && (trigger.change ?? "state") === "state";
  const zone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
  const kinds = [
    ["manual", gt`When I start it`],
    ["time", gt`At a time`],
    ["interval", gt`Over and over`],
    ["issueOpened", gt`A new issue`],
    ["issueChanged", gt`An issue changes`],
    ["pullRequestOpened", gt`A new pull request`],
    ["webhook", gt`When a service calls it`],
  ] as const;
  const fresh = (type: (typeof kinds)[number][0]): AutomationTrigger => {
    const project = trigger !== null && "project" in trigger ? trigger.project : undefined;
    const at = project === undefined || typeof project !== "string" ? {} : { project };
    switch (type) {
      case "manual":
      case "webhook":
        return { type };
      case "time":
        return { type, time: "09:00", weekdays: [1], timeZone: zone };
      case "interval":
        return { type, everyMinutes: 60 };
      case "issueChanged":
        return { type, change: "state", ...at };
      default:
        return { type, ...at };
    }
  };
  const day = (weekday: number) =>
    new Intl.DateTimeFormat(locale, { weekday: "short" }).format(new Date(2000, 0, 2 + weekday));
  if (trigger?.type === "scheduledTask") {
    const schedule = scheduleOf(trigger);
    return props.task !== null && schedule !== null ? (
      <TaskTriggerFields
        environmentId={props.environmentId}
        task={props.task}
        trigger={trigger}
        schedule={schedule}
        onChange={props.onChange}
      />
    ) : (
      <Shown
        label={gt`What starts it`}
        text={props.nameOf(trigger)}
        name="schedule"
        note={<TaskNote environmentId={props.environmentId} called={props.called} />}
      />
    );
  }
  return (
    <div className="flex flex-col gap-4">
      <Choice
        label={gt`What starts it`}
        value={trigger?.type === "unsupported" ? trigger.original.type : trigger?.type}
        options={kinds}
        onChange={(type) => props.onChange(fresh(type))}
      />
      {trigger?.type === "time" ? (
        <>
          <Field label={gt`At`} name="time">
            <Input
              type="time"
              value={trigger.time ?? "09:00"}
              onChange={(event) => props.onChange({ ...trigger, time: event.target.value })}
            />
          </Field>
          <div className="flex flex-col gap-1.5">
            <span className="text-sm text-muted-foreground">{gt`On`}</span>
            <ToggleGroup
              multiple
              aria-label={gt`Days`}
              value={(trigger.weekdays ?? []).map(String)}
              onValueChange={(days) =>
                props.onChange({ ...trigger, weekdays: days.map(Number).toSorted() })
              }
            >
              {WEEKDAYS.map((weekday) => (
                <Toggle key={weekday} value={String(weekday)} size="sm">
                  {day(weekday)}
                </Toggle>
              ))}
            </ToggleGroup>
            {(trigger.weekdays ?? []).length === 0 ? (
              <span className="text-xs text-muted-foreground">{gt`No day chosen: every day.`}</span>
            ) : null}
          </div>
          <TimeZoneField
            value={trigger.timeZone ?? zone}
            onChange={(timeZone) => props.onChange({ ...trigger, timeZone })}
          />
        </>
      ) : null}
      {trigger?.type === "interval" ? (
        <NumberField
          label={gt`Every so many minutes`}
          name="everyMinutes"
          value={trigger.everyMinutes ?? 60}
          onChange={(everyMinutes) => props.onChange({ ...trigger, everyMinutes })}
        />
      ) : null}
      {trigger?.type === "issueOpened" ||
      trigger?.type === "issueChanged" ||
      trigger?.type === "pullRequestOpened" ? (
        <ProjectChoice
          environmentId={props.environmentId}
          value={trigger.project}
          services={props.services}
          kind={trigger.type === "pullRequestOpened" ? "pullRequests" : "issues"}
          onChange={(project) => props.onChange({ ...trigger, project })}
        />
      ) : null}
      {trigger?.type === "issueChanged" ? (
        <>
          <Choice
            label={gt`What changes`}
            name="change"
            value={trigger.change}
            options={[
              ["state", gt`Its state`],
              ["label", gt`A label added`],
              ["assignee", gt`Who it is assigned to`],
            ]}
            onChange={(change) => props.onChange({ ...trigger, change })}
          />
          <StateField
            label={
              trigger.change === "label"
                ? gt`The label`
                : trigger.change === "assignee"
                  ? gt`The login`
                  : isState
                    ? gt`The state`
                    : gt`What it changes to`
            }
            name="to"
            value={trigger.to}
            options={
              trigger.change === "label"
                ? triggerNames?.labels
                : isState
                  ? triggerNames?.states
                  : null
            }
            onChange={(to) => props.onChange({ ...trigger, to })}
          />
        </>
      ) : null}
      {trigger?.type === "issueOpened" || trigger?.type === "pullRequestOpened" ? (
        <LabelsField
          label={gt`Only with these labels`}
          placeholder={gt`Any`}
          value={trigger.labels ?? []}
          options={triggerNames?.labels}
          onChange={(labels) => props.onChange({ ...trigger, labels })}
        />
      ) : null}
      {trigger?.type === "webhook" && props.called === null ? (
        <>
          <p className="text-sm text-muted-foreground">
            {props.onMakeMine === null
              ? gt`Another service calls its address. The address and the secret key are set in the automation itself.`
              : gt`Another service calls its address. It has one, and a place for the secret key, once it is your draft.`}
          </p>
          {props.onMakeMine === null ? null : (
            <Button variant="outline" size="sm" className="self-start" onClick={props.onMakeMine}>
              {gt`Make it my draft`}
            </Button>
          )}
        </>
      ) : null}
      {trigger?.type === "webhook" && props.called !== null ? (
        <CallTriggerFields
          environmentId={props.environmentId}
          called={props.called}
          trigger={trigger}
          onChange={props.onChange}
        />
      ) : null}
    </div>
  );
}

/** What a rule compares its info to: one of its choices when a bot gives it, else a text. */
function RuleRight(props: {
  readonly name: string;
  readonly answer: AutomationBotAnswer | undefined;
  readonly value: AutomationValue;
  readonly onChange: (value: AutomationValue) => void;
}) {
  const gt = useGT();
  const { answer } = props;
  // An info in it is no choice of the list: it shows where it can.
  if (
    (answer?.kind !== "yesNo" && answer?.kind !== "choice") ||
    props.value.some(isAutomationReferencePart)
  ) {
    return (
      <ValueField
        label={gt`To this`}
        name={props.name}
        value={props.value}
        onChange={props.onChange}
      />
    );
  }
  const text = props.value.map((part) => (isAutomationTextPart(part) ? part.text : "")).join("");
  return (
    <>
      <Choice
        bare
        label={gt`To this`}
        value={text === "" ? undefined : text}
        options={
          answer.kind === "yesNo"
            ? [
                ["true", gt`Yes`],
                ["false", gt`No`],
              ]
            : (answer.choices ?? []).map((choice) => [choice, choice] as const)
        }
        onChange={(chosen) => props.onChange([{ text: chosen }])}
      />
      <StillToFill name={props.name} />
    </>
  );
}

/** The info a rule looks at, chosen among what the steps before give. */
function RuleInfo(props: {
  readonly name: string;
  readonly value: AutomationValue;
  readonly onChange: (value: AutomationValue) => void;
}) {
  const gt = useGT();
  const groups = use(InfoGroups);
  const lookOf = use(InfoLooks);
  return (
    <div className="flex flex-col gap-1.5">
      <InfoPicker
        groups={groups}
        label={gt`The info it looks at`}
        chosen={
          props.value.length === 0 ? (
            <span className="text-muted-foreground">{gt`Choose an info`}</span>
          ) : (
            // A bot may have put words around it, or more than one: they count too.
            props.value.map((part, index) =>
              isAutomationTextPart(part) ? (
                part.text
              ) : (
                // oxlint-disable-next-line react/no-array-index-key -- parts have no id of their own
                <InfoChip key={index} {...lookOf(part.ref)} />
              ),
            )
          )
        }
        onPick={(picked) => props.onChange([{ ref: picked }])}
      />
      <StillToFill name={props.name} />
    </div>
  );
}

const OPERATORS = [
  "equals",
  "notEquals",
  "contains",
  "isEmpty",
  "isNotEmpty",
  "greaterThan",
  "lessThan",
] as const;

/** How a rule compares its info, in words. */
export function useOperators() {
  const gt = useGT();
  return [
    ["equals", gt`is`],
    ["notEquals", gt`is not`],
    ["contains", gt`contains`],
    ["isEmpty", gt`is empty`],
    ["isNotEmpty", gt`is not empty`],
    ["greaterThan", gt`is more than`],
    ["lessThan", gt`is less than`],
  ] as const satisfies ReadonlyArray<readonly [(typeof OPERATORS)[number], string]>;
}

function StepFields(props: {
  /** The scheduled task its prompt is of, when it can be changed here. */
  readonly task: TaskInTab | null;
  readonly moving: TaskMove | null;
  readonly onMove: MoveStep;
  readonly environmentId: EnvironmentId;
  readonly called: CalledAutomation | null;
  readonly bots: StepBots;
  readonly services?: Services;
  readonly graph: AutomationGraph;
  readonly nameOf: (step: AutomationStep) => string;
  /** What kind of item the trigger brings, if any. */
  readonly brings: "issue" | "pullRequest" | null;
  readonly step: AutomationStep;
  readonly text: ReturnType<typeof useStepText>;
  readonly onChange: (step: AutomationStep) => void;
}) {
  const gt = useGT();
  const priorityName = usePriorityName();
  const operators = useOperators();
  const { step } = props;
  const servicesAt = useServicesAt(props.environmentId, props.services);
  const stepNames = useNames(
    props.environmentId,
    "project" in step && typeof step.project === "string" ? step.project : undefined,
  );
  switch (step.type) {
    case "notify":
      return (
        <>
          <ValueField
            label={gt`The message`}
            name="message"
            multiline
            placeholder={gt`A new issue to look at`}
            value={step.message}
            onChange={(message) => props.onChange({ ...step, message })}
          />
          <p className="text-xs text-muted-foreground">
            {gt`The message arrives in your inbox, in Yunoo. It is sent nowhere else.`}
          </p>
        </>
      );
    case "approval":
      return (
        <>
          <ValueField
            label={gt`The question`}
            name="question"
            multiline
            value={step.question}
            onChange={(question) => props.onChange({ ...step, question })}
          />
          <Field label={gt`The button that approves`}>
            <Input
              value={step.approveLabel ?? ""}
              placeholder={gt`Approve`}
              onChange={(event) => props.onChange({ ...step, approveLabel: event.target.value })}
            />
          </Field>
          <Field label={gt`The button that refuses`}>
            <Input
              value={step.refuseLabel ?? ""}
              placeholder={gt`Refuse`}
              onChange={(event) => props.onChange({ ...step, refuseLabel: event.target.value })}
            />
          </Field>
        </>
      );
    case "wait":
      return (
        <LengthField
          label={gt`Wait`}
          name="duration"
          amount={step.duration?.amount ?? 1}
          unit={step.duration?.unit}
          onAmount={(amount) =>
            props.onChange({
              ...step,
              duration: { amount, unit: step.duration?.unit ?? "hours" },
            })
          }
          onUnit={(unit) =>
            props.onChange({ ...step, duration: { amount: step.duration?.amount ?? 1, unit } })
          }
        />
      );
    case "condition": {
      const setRule = (index: number, rule: AutomationRule) =>
        props.onChange({
          ...step,
          rules: step.rules.map((each, at) => (at === index ? rule : each)),
        });
      // The one a rule has stays shown, even where it fits its answer no longer.
      const operatorsFor = (answer: AutomationBotAnswer | undefined, now: string) =>
        operators.filter(
          ([operator]) =>
            (answer?.kind !== "yesNo" && answer?.kind !== "choice") ||
            operator === now ||
            operator === "equals" ||
            operator === "notEquals" ||
            (answer.mayBeEmpty === true && (operator === "isEmpty" || operator === "isNotEmpty")),
        );
      // Another info starts its comparison over: what fitted the last one may not fit it.
      const lookingAt = (rule: AutomationRule, left: AutomationValue): AutomationRule => {
        const answer = answerAt(props.graph, left.find(isAutomationReferencePart)?.ref);
        const before = answerAt(props.graph, rule.left.find(isAutomationReferencePart)?.ref);
        return answer === undefined && before === undefined
          ? { ...rule, left }
          : {
              ...rule,
              left,
              operator: "equals",
              right: answer?.kind === "yesNo" ? [{ text: "true" }] : [],
            };
      };
      const any = step.match === "any";
      const goesTo = (branch: "yes" | "no") => {
        const to = props.graph.links.find(
          (link) => link.from === step.id && link.branch === branch,
        )?.to;
        const next = props.graph.steps.find((each) => each.id === to);
        return next === undefined ? gt`Nothing more` : props.nameOf(next);
      };
      return (
        <>
          <div className="flex flex-col gap-3">
            <span className="text-sm text-muted-foreground">{gt`If`}</span>
            {step.rules.map((rule, index) => {
              const answer = answerAt(props.graph, rule.left.find(isAutomationReferencePart)?.ref);
              return (
                // oxlint-disable-next-line react/no-array-index-key -- rules have no id of their own
                <div key={index} className="flex flex-col gap-2">
                  {index === 0 ? null : (
                    <span className="text-xs text-muted-foreground">{any ? gt`or` : gt`and`}</span>
                  )}
                  <div className="flex items-center gap-2">
                    <div className="min-w-0 flex-1">
                      <RuleInfo
                        name={`rules.${index}.left`}
                        value={rule.left}
                        onChange={(left) => setRule(index, lookingAt(rule, left))}
                      />
                    </div>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={gt`Remove this rule`}
                      onClick={() =>
                        props.onChange({
                          ...step,
                          rules: step.rules.filter((_, at) => at !== index),
                        })
                      }
                    >
                      <XIcon />
                    </Button>
                  </div>
                  <div className="flex items-start gap-2">
                    <Choice
                      bare
                      label={gt`Compared`}
                      value={rule.operator ?? "equals"}
                      options={operatorsFor(answer, rule.operator ?? "equals")}
                      onChange={(operator) => setRule(index, { ...rule, operator })}
                    />
                    {rule.operator === "isEmpty" || rule.operator === "isNotEmpty" ? null : (
                      <div className="min-w-0 flex-1">
                        <RuleRight
                          name={`rules.${index}.right`}
                          answer={answer}
                          value={rule.right}
                          onChange={(right) => setRule(index, { ...rule, right })}
                        />
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
            <Button
              variant="ghost"
              size="sm"
              className="self-start"
              onClick={() =>
                props.onChange({
                  ...step,
                  rules: [...step.rules, { left: [], operator: "equals", right: [] }],
                })
              }
            >
              <PlusIcon />
              {gt`Add a rule`}
            </Button>
            <StillToFill name="rules" />
          </div>
          {step.rules.length > 1 ? (
            <Choice
              label={gt`It takes the yes path when`}
              value={step.match ?? "all"}
              options={[
                ["all", gt`All the rules hold`],
                ["any", gt`At least one holds`],
              ]}
              onChange={(match) => props.onChange({ ...step, match })}
            />
          ) : null}
          <div className="flex flex-col gap-1.5">
            <span className="text-sm text-muted-foreground">{gt`Then`}</span>
            <dl className="grid grid-cols-[auto_1fr] gap-x-6 text-sm">
              <dt className="border-b py-2 text-muted-foreground">{gt`Yes`}</dt>
              <dd className="truncate border-b py-2">{goesTo("yes")}</dd>
              <dt className="py-2 text-muted-foreground">{gt`No`}</dt>
              <dd className="truncate py-2">{goesTo("no")}</dd>
            </dl>
          </div>
        </>
      );
    }
    case "issue": {
      // On a host that has both, a step goes from its issues to its pull requests and back.
      const both = sameHost(servicesAt(step.project));
      return (
        <>
          <ProjectChoice
            environmentId={props.environmentId}
            value={step.project}
            services={props.services}
            kind="issues"
            onChange={(project) => props.onChange({ ...step, project })}
          />
          <Choice
            label={gt`What it does`}
            name="action"
            value={step.action}
            options={[
              ["comment", gt`Comment on the issue`],
              ["setState", gt`Move the issue`],
              ["setPriority", gt`Set its priority`],
              ["replaceLabels", gt`Set its labels`],
              ["replaceAssignees", gt`Assign it`],
              ["create", gt`File an issue`],
              ["read", gt`Read the issue`],
              ...(both
                ? ([
                    ["pr:comment", gt`Comment on the pull request`],
                    ["pr:label", gt`Label it`],
                    ["pr:merge", gt`Merge it`],
                  ] as const)
                : []),
            ]}
            onChange={(action) =>
              props.onChange(
                action.startsWith("pr:")
                  ? {
                      id: step.id,
                      title: step.title,
                      type: "pullRequest",
                      action: action.slice(3),
                      // What means the same on both sides goes along: the text, the labels, the
                      // item named; the trigger's own item only if it is a pull request.
                      ...(step.project === undefined ? {} : { project: step.project }),
                      pullRequest:
                        props.brings === "pullRequest" || !fromTrigger(step.issue)
                          ? (step.issue ?? [])
                          : [],
                      ...(step.body === undefined ? {} : { body: step.body }),
                      ...(step.labels === undefined ? {} : { labels: step.labels }),
                    }
                  : { ...step, action },
              )
            }
          />
          {step.action === "create" ? (
            <ValueField
              label={gt`Its title`}
              name="issueTitle"
              value={step.issueTitle}
              onChange={(issueTitle) => props.onChange({ ...step, issueTitle })}
            />
          ) : (
            <TargetField
              label={gt`Which issue`}
              name="issue"
              fromTrigger={props.brings === "issue"}
              startedLabel={gt({
                context: "the issue that started the automation",
              })`The one that started it`}
              value={step.issue}
              onChange={(issue) => props.onChange({ ...step, issue })}
            />
          )}
          {step.action === "comment" || step.action === "create" ? (
            <ValueField
              label={step.action === "create" ? gt`Its description` : gt`The comment`}
              name="body"
              multiline
              value={step.body}
              onChange={(body) => props.onChange({ ...step, body })}
            />
          ) : null}
          {step.action === "setState" ? (
            <StateField
              label={gt`The state`}
              name="state"
              value={step.state}
              options={stepNames?.states}
              onChange={(state) => props.onChange({ ...step, state })}
            />
          ) : null}
          {step.action === "setPriority" ? (
            <Choice
              label={gt`The priority`}
              name="priority"
              value={step.priority}
              options={(["urgent", "high", "medium", "low", "none"] as const).map(
                (priority) => [priority, priorityName(priority)] as const,
              )}
              onChange={(priority) => props.onChange({ ...step, priority })}
            />
          ) : null}
          {step.action === "replaceLabels" ? (
            <LabelsField
              label={gt`Its labels, in place of those it has`}
              name="labels"
              value={step.labels ?? []}
              options={stepNames?.labels}
              onChange={(labels) => props.onChange({ ...step, labels })}
            />
          ) : null}
          {step.action === "replaceAssignees" ? (
            <ValueField
              label={gt`Who, in place of those it has`}
              name="assignee"
              value={step.assignee}
              onChange={(assignee) => props.onChange({ ...step, assignee })}
            />
          ) : null}
        </>
      );
    }
    case "pullRequest": {
      const both = sameHost(servicesAt(step.project));
      return (
        <>
          <ProjectChoice
            environmentId={props.environmentId}
            value={step.project}
            services={props.services}
            kind="pullRequests"
            onChange={(project) => props.onChange({ ...step, project })}
          />
          <Choice
            label={gt`What it does`}
            name="action"
            value={step.action}
            options={[
              ["comment", gt`Comment on the pull request`],
              ["label", gt`Label it`],
              ["merge", gt`Merge it`],
              ["read", gt`Read the pull request`],
              ...(both
                ? ([
                    ["issue:comment", gt`Comment on the issue`],
                    ["issue:setState", gt`Move the issue`],
                    ["issue:create", gt`File an issue`],
                  ] as const)
                : []),
            ]}
            onChange={(action) =>
              props.onChange(
                action.startsWith("issue:")
                  ? {
                      id: step.id,
                      title: step.title,
                      type: "issue",
                      action: action.slice(6),
                      ...(step.project === undefined ? {} : { project: step.project }),
                      issue:
                        props.brings === "issue" || !fromTrigger(step.pullRequest)
                          ? (step.pullRequest ?? [])
                          : [],
                      ...(step.body === undefined ? {} : { body: step.body }),
                      ...(step.labels === undefined ? {} : { labels: step.labels }),
                    }
                  : { ...step, action },
              )
            }
          />
          <TargetField
            label={gt`Which pull request`}
            name="pullRequest"
            fromTrigger={props.brings === "pullRequest"}
            startedLabel={gt({
              context: "the pull request that started the automation",
            })`The one that started it`}
            value={step.pullRequest}
            onChange={(pullRequest) => props.onChange({ ...step, pullRequest })}
          />
          {step.action === "comment" ? (
            <ValueField
              label={gt`The comment`}
              name="body"
              multiline
              value={step.body}
              onChange={(body) => props.onChange({ ...step, body })}
            />
          ) : null}
          {step.action === "label" ? (
            <LabelsField
              label={gt`The labels`}
              name="labels"
              value={step.labels ?? []}
              options={stepNames?.labels}
              onChange={(labels) => props.onChange({ ...step, labels })}
            />
          ) : null}
        </>
      );
    }
    case "bot":
      return (
        <BotFields
          bots={props.bots}
          step={step}
          asksFirst={isAutomationStartedByOthers(props.graph.trigger)}
          onChange={props.onChange}
        />
      );
    case "prompt":
      return props.task === null ? (
        <PromptShown {...props} step={step} />
      ) : (
        <TaskPromptFields
          environmentId={props.environmentId}
          task={props.task}
          bots={props.bots}
          step={step}
          text={props.text}
          moving={props.moving}
          onMove={props.onMove}
          onChange={props.onChange}
        />
      );
    case "workflow":
      return (
        <>
          <WorkflowChoice
            environmentId={props.environmentId}
            value={step.workflow}
            onChange={(workflow) => props.onChange({ ...step, workflow })}
          />
          <ValueField
            label={gt`What it gives the workflow`}
            name="payload"
            multiline
            value={step.payload}
            onChange={(payload) => props.onChange({ ...step, payload })}
          />
          <p className="text-xs text-muted-foreground">
            {gt`Leave it empty if the workflow needs nothing. Text written as JSON is given as such.`}
          </p>
        </>
      );
    default:
      return (
        <p className="text-sm text-muted-foreground">{gt`Update Yunoo to change this step.`}</p>
      );
  }
}

/** Which workflow written in code a step starts, among those its machine runs. */
function WorkflowChoice(props: {
  readonly environmentId: EnvironmentId;
  readonly value: string | undefined;
  readonly onChange: (workflow: string) => void;
}) {
  const gt = useGT();
  const { names, state } = useStartableWorkflows(props.environmentId);
  const isTold = use(Missing).has("workflow");
  const isGone = names.length > 0 && Boolean(props.value) && !names.includes(props.value ?? "");
  const note =
    names.length > 0
      ? // Renamed or deleted since it was chosen. Refused for it, the setting says so itself.
        isGone && !isTold
        ? gt`No workflow of this name runs on this server.`
        : null
      : state === "loading"
        ? null
        : state === "unread"
          ? gt`The workflows could not be read.`
          : gt`No workflow written in code runs on this machine.`;
  return (
    <>
      <Choice
        label={gt`The workflow`}
        name="workflow"
        value={props.value}
        options={names.map((name) => [name, name] as const)}
        disabled={names.length === 0}
        onChange={props.onChange}
      />
      {note === null ? null : <p className="text-xs text-muted-foreground">{note}</p>}
    </>
  );
}

/** What publishing it would be refused for, said as the panel's settings name it. */
export function useProblemText() {
  const gt = useGT();
  const emptyText = useEmptyInfoText();
  return (problem: AutomationProblem) => {
    switch (problem.code) {
      case "noTrigger":
        return gt`Choose what starts it.`;
      case "required":
        return gt`Some of its settings are still empty.`;
      case "triggerGivesNoItem":
        return problem.detail === "pullRequest"
          ? gt`What starts it brings no pull request: name one.`
          : gt`What starts it brings no issue: name one.`;
      case "triggerGivesNoInfo":
        return Option.match(readPaths(problem.detail), {
          onNone: () => gt`It cannot be turned on like this yet.`,
          onSome: emptyText.says,
        });
      case "missingReference":
        return gt`An info it uses is no longer there.`;
      case "referenceNotBefore":
        return gt`An info it uses comes from a step that does not always run before it.`;
      case "loop":
        return gt`This step leads back to itself.`;
      case "duplicateStep":
        return gt`Two steps have the same name inside.`;
      case "missingStep":
        return gt`A link goes to a step that is no longer there.`;
      case "linkFromBranchless":
        return gt`This step has a single path, not “Yes” and “No”.`;
      case "tooManyLinks":
        return gt`This step goes on in two places at once.`;
      case "branchTaken":
        return gt`One of its paths goes on in two places at once.`;
      case "unreachable":
        return gt`Nothing leads to this step.`;
      case "branchRequired":
        return gt`Both its paths need a step or nothing, not a plain link.`;
      case "unknownTimeZone":
        return gt`This server does not know its time zone.`;
      case "unknownWorkflow":
        return gt`No workflow of this name runs on this server.`;
      case "needsTerminalAccess":
        return gt`Starting a workflow needs terminal access to this server.`;
      case "mergeNeedsApproval":
        return gt`A merge needs your approval before it, on every path.`;
      case "badAnswer":
        return gt`An answer is not finished: say what it answers, and give a choice two options or more.`;
      case "unknownBot":
        return gt`This bot was deleted. Choose another one: what it had to do is kept.`;
      case "notBotProject":
        return gt`The bot does not work in this project: choose one of its own.`;
      case "cannotWatch":
        return problem.detail === "to"
          ? gt`This state does not exist in the project's tracker.`
          : gt`Yunoo cannot watch this project's service for this yet.`;
      case "missingKey":
        return gt`Checking the signature of calls needs the secret key of your service.`;
      case "shortKey":
        return gt`The secret key is too short.`;
      case "blockedByPolicy":
        return gt`Your organization does not allow a service to start an automation.`;
      case "notATask":
        return gt`Only a scheduled task can have this.`;
      case "taskRefused":
        return problem.detail === "past"
          ? gt`The time it was to run has passed. Choose one to come.`
          : problem.detail === "access"
            ? gt`Your organization does not allow the access this scheduled task has.`
            : problem.detail === "address"
              ? gt`Calls start it: give it an address in Settings first, and a secret key if it checks signatures.`
              : problem.detail === "tooOften"
                ? gt`It can start once a minute at most.`
                : gt`This scheduled task cannot be turned on for now.`;
      case "unsupported":
        return gt`It needs a newer version of Yunoo.`;
      default:
        return gt`It cannot be turned on like this yet.`;
    }
  };
}

/** Why it was refused: one line for each step that holds it back, by its name, in their order. */
export function useRefusalText() {
  const gt = useGT();
  const problemText = useProblemText();
  return (
    graph: AutomationGraph,
    problems: ReadonlyArray<AutomationProblem>,
    nameOf: (id: string) => string,
  ) => {
    const said = new Map<string, Set<string>>();
    for (const problem of problems) {
      said.set(problem.step, (said.get(problem.step) ?? new Set()).add(problemText(problem)));
    }
    const order = drawnOrder(graph);
    const lineOf = (id: string) => [...(said.get(id) ?? [])].join(" ");
    return [
      ...order.flatMap((id) =>
        said.has(id) ? [gt`${{ name: nameOf(id) }}: ${{ problem: lineOf(id) }}`] : [],
      ),
      // Of a step that is not there, only the reason.
      ...[...said.keys()].flatMap((id) => (order.includes(id) ? [] : [lineOf(id)])),
    ].join("\n");
  };
}

const readPaths = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Array(Schema.Array(Schema.String))),
);

/** Which infos a step uses that what starts the automation never gives, and what to do about it. */
function useEmptyInfoText() {
  const gt = useGT();
  const locale = useLocale();
  const infoName = useInfoNames();
  const listed = (paths: ReadonlyArray<ReadonlyArray<string>>) =>
    new Intl.ListFormat(locale, { type: "conjunction" }).format(
      new Set(paths.map((path) => gt`“${{ name: infoName(path) }}”`)),
    );
  return {
    says: (paths: ReadonlyArray<ReadonlyArray<string>>) =>
      gt`What starts it never gives ${{ infos: listed(paths) }}. Remove what is missing, or choose another start.`,
    takeOut: (paths: ReadonlyArray<ReadonlyArray<string>>) =>
      gt`Take out ${{ infos: listed(paths) }}`,
  };
}

/** The problems that a lost info of an earlier step makes. */
const LOST: ReadonlySet<string> = new Set(["missingReference", "referenceNotBefore"]);

/** The problems said under the setting they are about. */
const UNDER_A_FIELD: ReadonlySet<string> = new Set([
  "required",
  "triggerGivesNoItem",
  "unknownTimeZone",
  "unknownWorkflow",
  "cannotWatch",
  "badAnswer",
  "unknownBot",
  "notBotProject",
  "missingKey",
]);

/** The step whose task is being moved, and where to, until the branch it starts from is read. */
export interface StepMoving {
  readonly step: string;
  readonly to: TaskMove;
}

/** The settings of the trigger or of one step, in one column. */
export function AutomationStepPanel(props: {
  readonly environmentId: EnvironmentId;
  /** Null while it is a bot's proposal, which nothing calls. */
  readonly called: CalledAutomation | null;
  /** Makes a bot's draft the owner's; null when it cannot be. */
  readonly onMakeMine?: (() => void) | null;
  /** The scheduled task it holds, when it can be changed here. */
  readonly task?: TaskInTab | null;
  readonly moving?: StepMoving | null;
  readonly onMoveStep?: (id: string, ...move: Parameters<MoveStep>) => void;
  readonly bots: StepBots;
  /** What the open bot's step did on the newest run; null for another step, or before one. */
  readonly run: BotStepRun | null;
  readonly services?: Services;
  readonly graph: AutomationGraph;
  readonly selected: string;
  readonly title: string;
  readonly problems: ReadonlyArray<AutomationProblem>;
  /** Added a moment ago and not set yet: what it lacks is not held against it. */
  readonly fresh?: boolean;
  /** Shown, not changed: a newer version's step, or a device that may only look. */
  readonly readOnly?: boolean;
  /** What each step gave the last run, for examples. */
  readonly examples: Readonly<Record<string, Schema.Json>> | undefined;
  readonly trial: AutomationTryResult | null;
  readonly trying: boolean;
  readonly onTry: () => void;
  readonly onChangeTrigger: (trigger: AutomationTrigger) => void;
  readonly onChangeStep: (step: AutomationStep) => void;
  readonly onRemove: (id: string) => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const problemText = useProblemText();
  const step =
    props.selected === "trigger"
      ? null
      : (props.graph.steps.find((each) => each.id === props.selected) ?? null);
  // Nothing is held against a step just added, nor against an empty canvas.
  const mine =
    props.fresh === true ||
    (step === null && props.graph.trigger === null && props.graph.steps.length === 0)
      ? []
      : props.problems.filter((problem) => problem.step === props.selected);
  const missing = new Map(
    mine.flatMap((problem) =>
      problem.detail !== undefined && UNDER_A_FIELD.has(problem.code)
        ? [
            [
              problem.detail,
              problem.code !== "required"
                ? problemText(problem)
                : problem.detail === "bot"
                  ? gt`Choose the bot that does it.`
                  : gt`Still to fill in.`,
            ] as const,
          ]
        : [],
    ),
  );
  const said = [
    ...new Set(
      mine
        // Said with the button that takes them out.
        .filter(({ code, detail }) => code !== "triggerGivesNoInfo" && !missing.has(detail ?? ""))
        .map(problemText),
    ),
  ];
  const lost = mine.some((problem) => LOST.has(problem.code));
  const { graph } = props;
  const emptyText = useEmptyInfoText();
  const empty =
    props.fresh === true
      ? []
      : (automationEmptyInfos(graph).find((each) => each.step === props.selected)?.paths ?? []);
  const task = props.readOnly === true ? null : (props.task ?? null);
  const text = useStepText(
    props.services === undefined ? {} : { services: props.services },
    graph,
    props.bots,
  );
  const framed = useAppFrame() !== null;
  const largeBrief = use(LargeBrief);
  const isBriefLarge = largeBrief !== null && largeBrief.place !== null;
  const kindText = useKindText();
  const look = step === null ? text.trigger(graph.trigger) : text.step(step);
  const answerText = useAnswerText();
  const infoName = useInfoNames();
  const before = step === null ? [] : runsBefore(graph, step.id);
  const lookOfStep = (id: string) => {
    if (id === AUTOMATION_TRIGGER_ID) {
      return { of: graph.trigger, text: text.trigger(graph.trigger) };
    }
    const found = graph.steps.find((each) => each.id === id);
    return found === undefined ? null : { of: found, text: text.step(found) };
  };
  const tryText = useTryText((id) => lookOfStep(id)?.text.name ?? "");
  const trySaid = useTrySaid();
  // What each earlier step gives, with what it was on the last run: never logged, only shown.
  const groups = before.flatMap((id): ReadonlyArray<InfoGroup> => {
    const found = lookOfStep(id);
    const paths = found === null ? [] : infoPaths(found.of, props.examples?.[id]);
    if (found === null || (paths.length === 0 && found.of?.type !== "webhook")) return [];
    return [
      {
        step: id,
        name: found.text.name,
        Icon: found.text.Icon,
        infos: paths.map((path) => {
          const example = exampleOf(props.examples, { step: id, path });
          const yesNo = answerAt(graph, { step: id, path })?.kind === "yesNo";
          return {
            path,
            label: infoName(path, found.of),
            example: yesNo && example !== null ? answerText.given(example) : example,
            yesNo,
          };
        }),
      },
    ];
  });
  const given = (reference: AutomationReference) =>
    before.includes(reference.step) && isAutomationAnswerAsked(graph, reference);
  const isEmpty = (reference: AutomationReference) =>
    reference.step === AUTOMATION_TRIGGER_ID &&
    !isAutomationStartInfo(graph.trigger, reference.path);
  const lookOf = (reference: AutomationReference) => ({
    label: infoName(reference.path, lookOfStep(reference.step)?.of),
    Icon: lookOfStep(reference.step)?.text.Icon ?? TriangleAlertIcon,
    lost: !given(reference),
    empty: isEmpty(reference),
  });
  // Takes out what came from a step that is gone or does not always run before it.
  const dropLost = (each: AutomationStep) =>
    mapValues(each, (value) =>
      value.filter((part) => !isAutomationReferencePart(part) || given(part.ref)),
    );
  // The issue or the pull request it acts on stays: its own field says to name one.
  const dropEmpty = (each: AutomationStep): AutomationStep => {
    const kept = mapValues(each, (value) =>
      value.filter((part) => !isAutomationReferencePart(part) || !isEmpty(part.ref)),
    );
    if (!lacksItem(graph.trigger, each)) return kept;
    return kept.type === "issue" && each.type === "issue" && each.issue !== undefined
      ? { ...kept, issue: each.issue }
      : kept.type === "pullRequest" && each.type === "pullRequest" && each.pullRequest !== undefined
        ? { ...kept, pullRequest: each.pullRequest }
        : kept;
  };
  const tried =
    props.trial === null
      ? undefined
      : triedSteps(props.trial).find((each) => each.step === props.selected);
  const [view, setView] = useState<"settings" | "last">("settings");
  // What only the path left out led to: said before the step is taken out.
  const leavingId = useId();
  const leaving = new Intl.ListFormat(locale, { type: "conjunction" }).format(
    step === null || props.readOnly
      ? []
      : takenWith(graph, step.id).map((each) => gt`“${{ name: text.step(each).name }}”`),
  );
  const bot = step?.type === "bot" ? botOf(props.bots, step) : undefined;
  const run = step?.type === "bot" && props.trial === null ? props.run : null;
  const last = step?.type === "bot" && run !== null && view === "last" ? { step, run } : null;
  const botName = (step?.type === "bot" ? botNameOf(props.bots, step) : undefined) ?? gt`A bot`;
  return (
    <aside
      aria-label={gt`Settings of the step`}
      className="relative flex w-[400px] shrink-0 flex-col border-l bg-background"
    >
      <header
        // While its brief is large, the step is named over it.
        hidden={isBriefLarge}
        className="flex items-start justify-between gap-2 border-b px-5 py-4"
      >
        {framed ? (
          <StepMark step={step} bots={props.bots} text={look} size={36} />
        ) : step?.type !== "bot" ? null : bot === undefined ? (
          <AnyBot size={40} />
        ) : (
          <StillBotAvatar environmentId={props.bots.environmentId} bot={bot} size={40} />
        )}
        <div className="min-w-0 flex-1">
          {framed ? (
            <>
              <p className="truncate text-xs text-nd-text-muted">
                {kindText(step, props.bots, look)}
              </p>
              <h2 className="line-clamp-3 font-semibold wrap-anywhere">{stepTitle(step, look)}</h2>
            </>
          ) : (
            <h2 className="text-base font-semibold">{props.title}</h2>
          )}
          {(bot === undefined && run === null) ||
          (framed && (run === null || (last === null && run.status === "done"))) ? null : (
            <p className="text-sm text-muted-foreground">
              {run !== null && (last !== null || run.status !== "done") ? (
                <BotRunLine name={botName} run={run} />
              ) : (
                gt`A thread of its own, with its tools`
              )}
            </p>
          )}
        </div>
        <Button variant="ghost" size="icon-sm" aria-label={gt`Close`} onClick={props.onClose}>
          <XIcon />
        </Button>
      </header>
      <InfoLooks value={lookOf}>
        <InfoGroups value={groups}>
          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 py-4">
            {run === null ? null : (
              <ToggleGroup
                aria-label={gt`What to show of the step`}
                value={[view]}
                onValueChange={([next]) => {
                  if (next === "settings" || next === "last") setView(next);
                  // The last run shows no brief to write.
                  if (next === "last") largeBrief?.close();
                }}
              >
                <Toggle value="settings" size="sm">{gt`Settings`}</Toggle>
                <Toggle value="last" size="sm">{gt`Last time`}</Toggle>
              </ToggleGroup>
            )}
            {last !== null ? (
              <BotStepResult bots={props.bots} step={last.step} run={last.run} />
            ) : (
              <>
                {said.map((sentence) => (
                  <p key={sentence} role="status" className="text-sm text-muted-foreground">
                    {sentence}
                  </p>
                ))}
                {step !== null && lost && !props.readOnly ? (
                  <Button
                    variant="outline"
                    size="xs"
                    className="self-start"
                    onClick={() => props.onChangeStep(dropLost(step))}
                  >
                    {gt`Take these infos out`}
                  </Button>
                ) : null}
                {step === null || empty.length === 0 ? null : (
                  <div className="flex flex-col items-start gap-2">
                    <p role="status" className="text-sm text-warning-foreground wrap-anywhere">
                      {emptyText.says(empty)}
                    </p>
                    {props.readOnly ? null : (
                      <Button
                        variant="outline"
                        size="xs"
                        className="h-auto max-w-full whitespace-normal text-left"
                        onClick={() => props.onChangeStep(dropEmpty(step))}
                      >
                        {emptyText.takeOut(empty)}
                      </Button>
                    )}
                  </div>
                )}
                <Missing value={missing}>
                  {/* Read only, every setting is shown and none takes a change. */}
                  <ReadOnly value={props.readOnly === true}>
                    <fieldset
                      disabled={props.readOnly}
                      className="m-0 flex min-w-0 flex-col gap-4 border-0 p-0"
                    >
                      {step === null ? (
                        <TriggerFields
                          task={task}
                          called={props.called}
                          onMakeMine={props.onMakeMine ?? null}
                          environmentId={props.environmentId}
                          services={props.services}
                          trigger={props.graph.trigger}
                          nameOf={(trigger) => text.trigger(trigger).name}
                          onChange={props.onChangeTrigger}
                        />
                      ) : (
                        <>
                          <Field label={gt`Name of the step`}>
                            <Input
                              value={step.title}
                              placeholder={props.title}
                              onChange={(event) =>
                                props.onChangeStep({ ...step, title: event.target.value })
                              }
                            />
                          </Field>
                          <StepFields
                            task={task}
                            moving={props.moving?.step === step.id ? props.moving.to : null}
                            onMove={(...move) => props.onMoveStep?.(step.id, ...move)}
                            environmentId={props.environmentId}
                            called={props.called}
                            bots={props.bots}
                            services={props.services}
                            brings={
                              props.graph.trigger?.type === "pullRequestOpened"
                                ? "pullRequest"
                                : props.graph.trigger?.type === "issueOpened" ||
                                    props.graph.trigger?.type === "issueChanged"
                                  ? "issue"
                                  : null
                            }
                            graph={graph}
                            nameOf={(each) => text.step(each).name}
                            step={step}
                            text={text}
                            onChange={props.onChangeStep}
                          />
                          {props.readOnly || step.type === "prompt" ? null : (
                            <div className="mt-2 flex flex-col items-start gap-1">
                              <Button
                                variant="ghost-destructive"
                                size="sm"
                                aria-describedby={leaving === "" ? undefined : leavingId}
                                onClick={() => props.onRemove(step.id)}
                              >
                                <Trash2Icon />
                                {gt`Take this step out`}
                              </Button>
                              {leaving === "" ? null : (
                                <p id={leavingId} className="text-xs text-muted-foreground">
                                  {gt`This also takes out: ${{ names: leaving }}.`}
                                </p>
                              )}
                            </div>
                          )}
                        </>
                      )}
                    </fieldset>
                  </ReadOnly>
                </Missing>
              </>
            )}
            {step === null ? (
              <p className="text-xs text-muted-foreground">
                {gt`What an automation does starts no other.`}
              </p>
            ) : null}
          </div>
        </InfoGroups>
      </InfoLooks>
      {step === null ? null : (
        <footer className="flex flex-col gap-3 border-t px-5 py-4">
          {props.trial === null ? null : (
            <div role="status" className="flex flex-col gap-1 text-sm">
              {tried === undefined ? (
                <span className="text-muted-foreground">
                  {gt`This try did not go through this step.`}
                </span>
              ) : (
                <>
                  <span className="font-medium">{tryText(step, tried, props.trial.on) ?? ""}</span>
                  {trySaid(tried) === null ? null : (
                    <span className="text-muted-foreground wrap-anywhere">{trySaid(tried)}</span>
                  )}
                  {tried.lastAnswers === true ? (
                    <span className="text-muted-foreground">
                      {gt`The steps after it go by the answers of the last run.`}
                    </span>
                  ) : null}
                  {tried.outcome === "held" && step.type === "issue" && step.action === "create" ? (
                    <span className="text-muted-foreground">
                      {gt`Files an issue in ${{ project: text.projectName(step.project) }}`}
                    </span>
                  ) : null}
                  {(tried.outcome === "held" || step.type === "bot") &&
                  (tried.text ?? "") !== "" ? (
                    <p className="max-h-40 overflow-y-auto whitespace-pre-wrap rounded-md bg-muted/50 px-3 py-2 text-muted-foreground">
                      {tried.text}
                    </p>
                  ) : null}
                  {(tried.body ?? "") === "" ? null : (
                    <div className="flex flex-col gap-1">
                      <span className="text-muted-foreground">{gt`Description`}</span>
                      <p className="max-h-60 overflow-y-auto whitespace-pre-wrap rounded-md bg-muted/50 px-3 py-2 text-muted-foreground">
                        {tried.body}
                      </p>
                    </div>
                  )}
                  {(tried.empty ?? []).length === 0 ? null : (
                    <span className="text-warning-foreground">
                      {gt`Empty on this item: ${{
                        infos: [
                          ...new Set(
                            (tried.empty ?? []).map((each) =>
                              infoName(
                                each.slice(each.indexOf(":") + 1).split("."),
                                lookOfStep(each.slice(0, each.indexOf(":")))?.of,
                              ),
                            ),
                          ),
                        ].join(", "),
                      }}`}
                    </span>
                  )}
                  {lost ? (
                    <span className="text-warning-foreground">
                      {gt`An info it uses comes from a step that is gone: it was left out.`}
                    </span>
                  ) : null}
                </>
              )}
            </div>
          )}
          <div className="flex items-center justify-between gap-3">
            {last !== null ? null : (
              <Button
                variant="outline"
                size="sm"
                disabled={props.trying || props.readOnly === true}
                onClick={props.onTry}
              >
                <PlayIcon />
                {gt`Try the step`}
              </Button>
            )}
            {run === null ||
            run.thread === null ||
            (last === null && run.status === "done") ? null : (
              <BotThreadLink thread={run.thread} className="py-1 text-muted-foreground">
                {run.status === "waiting"
                  ? gt`Answer ${{ name: botName }}`
                  : gt`Open the thread of ${{ name: botName }}`}
              </BotThreadLink>
            )}
          </div>
        </footer>
      )}
    </aside>
  );
}
