import { Link } from "@tanstack/react-router";
import {
  AUTOMATION_LIMITS,
  type AutomationBotAnswer,
  AutomationBotResult,
  AutomationPromptResult,
  type AutomationReference,
  type AutomationValue,
  type AutomationStep,
  type AutomationGraph,
  type Bot,
  BotId,
  type BotLayout,
  type EnvironmentId,
  isRuntimeModeAbove,
  RuntimeMode,
  type SkillLibraryEntry,
  ThreadId,
  type WorkflowRunDetail,
} from "@yunoo/contracts";
import { formatDuration } from "@yunoo/shared/orchestrationTimingCopy";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { part, plural, useGT, useLocale, useMessages } from "gt-react";
import {
  ArrowUpRightIcon,
  CheckIcon,
  ChevronDownIcon,
  PlusIcon,
  Trash2Icon,
  ZapIcon,
} from "lucide-react";
import { type ElementType, type ReactNode, use, useState } from "react";

import { workflowWaitsFor } from "@yunoo/client-runtime/workflows";
import { cn, randomUUID } from "~/lib/utils";
import { useBotDetails, useBotLayouts, useBotsOf, useSkillLibrary } from "~/state/bots";
import { useProjects } from "~/state/entities";
import { type LinkedMachine, useLinkedMachines } from "~/state/linkedMachines";
import { SkillMark } from "../atelier/skillPresentation";
import { StillBotAvatar } from "../bots/BotAvatar";
import { Bouille } from "../bots/Bouille";
import { BotPickerList } from "../catalog/BotPicker";
import { runtimeModeConfig, runtimeModeOptions } from "../chat/runtimeModeConfig";
import { useAppFrame } from "../new-design/appFrameSlots";
import { Button } from "../ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { Input } from "../ui/input";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { SelectButton } from "../ui/select";
import { Switch } from "../ui/switch";
import {
  Choice,
  Field,
  LengthField,
  Missing,
  ReadOnly,
  SettingsList,
  StillToFill,
} from "./automationFields";
import { BriefField } from "./BriefField";
import { skillsOfBot } from "./briefSkills";

export type BotStep = Extract<AutomationStep, { readonly type: "bot" }>;

/** The bots the steps of an automation can name: those of its machine, and of the linked ones. */
export interface StepBots {
  readonly environmentId: EnvironmentId;
  readonly list: ReadonlyArray<Bot>;
  readonly layout: BotLayout;
  /** False until the server has sent its bots: none is held to be deleted before that. */
  readonly loaded: boolean;
  /** Every skill of the machine, for a bot's own and for their marks. */
  readonly skills: ReadonlyArray<SkillLibraryEntry>;
  /** False until they are read: none is held to be missing before that. */
  readonly areSkillsRead: boolean;
  /** The other machines the steps name, by id. */
  readonly linked: ReadonlyMap<string, LinkedMachine>;
}

const NO_BRIEF: AutomationValue = [];
const NO_SKILLS: ReadonlyArray<SkillLibraryEntry> = [];
const NO_LAYOUT: BotLayout = { ungrouped: [], groups: [] };

/** The machine of a step's bot when it is not the automation's own; undefined for one of its own. */
const farOf = (environmentId: EnvironmentId, step: AutomationStep) =>
  step.type === "bot" && step.environment !== environmentId
    ? (step.environment as EnvironmentId | undefined)
    : undefined;

/** `steps`: those shown, null where no step is. The skills show once one of them is a bot's. */
export function useStepBots(
  environmentId: EnvironmentId,
  steps: ReadonlyArray<AutomationStep> | null,
): StepBots {
  const { bots, loaded } = useBotsOf(environmentId);
  const isNamed =
    steps?.some(
      (step) => step.type === "bot" || (step.type === "prompt" && step.bot !== undefined),
    ) === true;
  const library = useSkillLibrary(isNamed ? environmentId : null).data;
  const linked = useLinkedMachines(environmentId, [
    ...new Set((steps ?? []).flatMap((step) => farOf(environmentId, step) ?? [])),
  ]);
  const layout = useBotLayouts().find((each) => each.environmentId === environmentId)?.layout;
  return {
    environmentId,
    list: bots,
    layout: layout ?? NO_LAYOUT,
    loaded,
    skills: library ?? NO_SKILLS,
    areSkillsRead: library !== null,
    linked,
  };
}

/** The step's bot, when it lives on the automation's machine: two can have a bot of one id. */
export const botOf = (bots: StepBots, step: Extract<AutomationStep, { type: "bot" | "prompt" }>) =>
  farOf(bots.environmentId, step) === undefined
    ? bots.list.find((bot) => bot.id === step.bot)
    : undefined;

/** The step's bot on a linked machine, with that machine; null for a step of the automation's own. */
export function farBotOf(bots: StepBots, step: AutomationStep) {
  const home = farOf(bots.environmentId, step);
  if (home === undefined || step.type !== "bot" || step.bot === undefined) return null;
  const machine = bots.linked.get(home);
  return {
    machine: machine?.name ?? null,
    isOff: machine?.isOff === true,
    isUnlinked: machine?.isUnlinked === true,
    /** Undefined when it is not known from here. */
    bot: machine?.bots?.find((bot) => bot.id === step.bot),
    // Only its own machine can tell, and only while it answers.
    isGone: machine?.bots?.every((bot) => bot.id !== step.bot) === true,
  };
}

/** The name of a step's bot, wherever it lives; undefined when it is not known from here. */
export const botNameOf = (
  bots: StepBots,
  step: Extract<AutomationStep, { type: "bot" | "prompt" }>,
) => (botOf(bots, step) ?? farBotOf(bots, step)?.bot)?.name;

/** The permissions of each step's bot itself; unknown for one this machine does not have. */
export const ownRightsIn = (bots: StepBots) => (step: BotStep) =>
  step.environment === undefined ? botOf(bots, step)?.permissions : undefined;

/** Whether the step names a bot that was deleted. */
export const isBotGone = (bots: StepBots, step: AutomationStep) =>
  (step.type === "bot" || step.type === "prompt") &&
  step.bot !== undefined &&
  (farBotOf(bots, step)?.isGone ?? (bots.loaded && botOf(bots, step) === undefined));

/** What a bot has to answer that a reference reads, when it reads one still asked for. */
export const answerAt = (graph: AutomationGraph, reference: AutomationReference | undefined) => {
  const step = graph.steps.find((each) => each.id === reference?.step);
  return step?.type === "bot" && reference?.path[0] === "answers" && reference.path.length === 2
    ? step.answers?.find((answer) => answer.key === reference.path[1])
    : undefined;
};

const icons = new WeakMap<Bot, ElementType<{ className?: string }>>();

/** A bot's face where a step shows its icon: the infos it gives, their chips. */
export const botIcon = (environmentId: EnvironmentId, bot: Bot) => {
  const known = icons.get(bot);
  if (known !== undefined) return known;
  const Icon = () => <StillBotAvatar environmentId={environmentId} bot={bot} size={14} />;
  icons.set(bot, Icon);
  return Icon;
};

/** A bot nobody chose yet. */
export const AnyBot = (props: { readonly size?: number; readonly className?: string }) => (
  <Bouille still color="#a8a29e" accessory="glasses" state="idle" size={props.size ?? 20} />
);

/** What a bot's step did on the automation's newest run. */
export interface BotStepRun {
  readonly status: "working" | "waiting" | "away" | "done" | "failed";
  /** The machine it waits for, which is off, when it is `away`. */
  readonly awayOn: string | null;
  readonly thread: { readonly environmentId: EnvironmentId; readonly threadId: ThreadId } | null;
  /** What it answered and used, once it is done. */
  readonly result: AutomationBotResult | null;
  /** How long it worked, once it is done. */
  readonly ms: number | null;
}

const asResult = Schema.decodeUnknownOption(AutomationBotResult);

export const botStepRun = (
  detail: WorkflowRunDetail | null | undefined,
  stepId: string,
  environmentId: EnvironmentId,
): BotStepRun | null => {
  const worked = detail?.steps.find((step) => step.name === stepId && step.kind === "agent");
  if (detail === null || detail === undefined || worked === undefined) return null;
  const uses = detail.steps.find((step) => step.name === `${stepId}/uses`);
  const away = workflowWaitsFor(detail.run);
  const awayOn = worked.status === "running" && away?.step === stepId ? away.machine : null;
  return {
    awayOn,
    status:
      worked.status === "failed"
        ? "failed"
        : worked.status === "completed"
          ? "done"
          : detail.run.detail === `asks ${stepId}`
            ? "waiting"
            : awayOn !== null
              ? "away"
              : "working",
    thread:
      worked.threadId === null
        ? null
        : {
            environmentId:
              worked.environmentId === null
                ? environmentId
                : (worked.environmentId as EnvironmentId),
            threadId: ThreadId.make(worked.threadId),
          },
    result: Option.getOrNull(asResult(uses?.result)),
    ms: worked.endedAt === null ? null : Date.parse(worked.endedAt) - Date.parse(worked.startedAt),
  };
};

const asPromptResult = Schema.decodeUnknownOption(AutomationPromptResult);

/** The thread a scheduled task's prompt went to, once it did. */
export const promptThread = (
  result: Schema.Json | undefined,
  environmentId: EnvironmentId,
): BotStepRun["thread"] =>
  Option.match(asPromptResult(result), {
    onNone: () => null,
    onSome: ({ threadId }) => ({ environmentId, threadId }),
  });

/** Opens the thread a bot worked in, to read it or to answer it. */
export function BotThreadLink(props: {
  readonly thread: NonNullable<BotStepRun["thread"]>;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  return (
    <Link
      to="/$environmentId/$threadId"
      params={props.thread}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-md text-sm hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        props.className,
      )}
    >
      {props.children}
      <ArrowUpRightIcon aria-hidden className="size-3.5 shrink-0" />
    </Link>
  );
}

/** The skills a bot has: those written for it, then those it was given. */
export const skillsOf = (bots: StepBots, bot: Bot) => [
  ...new Set([
    ...bots.skills
      .filter((skill) => skill.versions.some((version) => version.botId === bot.id))
      .map((skill) => skill.name),
    ...bot.skills,
  ]),
];

/** Whom a skill was written for, small, before its name; the face of its bot already shows above. */
function Mark(props: { readonly bots: StepBots; readonly name: string }) {
  const skill = props.bots.skills.find((each) => each.name === props.name);
  return (
    <span aria-hidden className="flex size-4 shrink-0 items-center justify-center [&>svg]:size-3.5">
      {skill === undefined || skill.versions[0]?.botId !== undefined ? (
        <ZapIcon className="text-muted-foreground" />
      ) : (
        <SkillMark
          skill={skill}
          environmentId={props.bots.environmentId}
          bots={NO_OWNERS}
          size={16}
        />
      )}
    </span>
  );
}

const NO_OWNERS: ReadonlyMap<string, Bot> = new Map();

const TOOLS_SHOWN = 5;

// ponytail: skills only. A bot's apps take their place here, before its skills, once they are out.
const usedSkills = (result: AutomationBotResult | null) =>
  new Map(
    (result?.used ?? []).flatMap((use) =>
      use.kind === "skill" ? [[use.name.toLowerCase(), use] as const] : [],
    ),
  );

/** A bot's tools on its card; after a run, how many times each was used, the others faded. */
export function BotTools(props: {
  readonly bots: StepBots;
  readonly bot: Bot;
  readonly result: AutomationBotResult | null;
}) {
  const gt = useGT();
  const used = usedSkills(props.result);
  // What it used comes first, so it never hides behind the count of the others.
  const skills = skillsOf(props.bots, props.bot).toSorted(
    (left, right) => Number(used.has(right.toLowerCase())) - Number(used.has(left.toLowerCase())),
  );
  if (skills.length === 0) return null;
  const more = skills.length - TOOLS_SHOWN;
  return (
    <span className="flex w-full flex-wrap gap-x-3 gap-y-1 border-t pt-2 text-xs">
      {skills.slice(0, TOOLS_SHOWN).map((skill) => {
        const use = used.get(skill.toLowerCase());
        return (
          <span
            key={skill}
            className={cn(
              "inline-flex min-w-0 items-center gap-1",
              props.result !== null && use === undefined && "opacity-50",
            )}
          >
            <Mark bots={props.bots} name={skill} />
            <span className="truncate">{skill}</span>
            {use === undefined ? null : (
              <span
                role="img"
                aria-label={gt`${plural({ count: use.count }, { one: part`used once`, other: part`used ${{ count: use.count }} times` })} the last time`}
                className="text-success-foreground tabular-nums"
              >
                {`×${use.count}`}
              </span>
            )}
          </span>
        );
      })}
      {more > 0 ? <span className="text-muted-foreground">{`+${more}`}</span> : null}
    </span>
  );
}

/** The kinds of answer, and an answer given, in words. */
export function useAnswerText() {
  const gt = useGT();
  const locale = useLocale();
  const kindOf = (answer: AutomationBotAnswer) => {
    const choices = answer.choices ?? [];
    switch (answer.kind) {
      case "number":
        return gt`Number`;
      case "yesNo":
        return gt`Yes or no`;
      case "choice": {
        const [first, second] = choices;
        if (first === undefined || second === undefined) return gt`Choice`;
        const inARow = choices.every((choice, at) => choice === String(Number(first) + at));
        return inARow && choices.length > 2
          ? gt`From ${{ first }} to ${{ last: choices.at(-1) ?? "" }}`
          : new Intl.ListFormat(locale, { type: "disjunction" }).format(choices);
      }
      case undefined:
      case "text":
        return gt`Text`;
      default:
        return answer.kind;
    }
  };
  return {
    kind: (answer: AutomationBotAnswer) =>
      answer.mayBeEmpty === true ? gt`${{ kind: kindOf(answer) }}, may stay empty` : kindOf(answer),
    /** Null for one left empty. */
    given: (value: Schema.Json | undefined) =>
      value === undefined || value === null || value === ""
        ? null
        : value === true || value === "true"
          ? gt`Yes`
          : value === false || value === "false"
            ? gt`No`
            : typeof value === "object"
              ? JSON.stringify(value)
              : String(value),
  };
}

/** Where a step's bot lives when it is not on the automation's machine, and what comes of that. */
export function useFarBotText() {
  const gt = useGT();
  return ({ isGone, isOff, isUnlinked, machine }: NonNullable<ReturnType<typeof farBotOf>>) =>
    isGone
      ? { line: gt`This bot was deleted`, note: null }
      : isUnlinked
        ? {
            line:
              machine === null ? gt`Its machine is not linked` : gt`${{ machine }} is not linked`,
            note:
              machine === null
                ? gt`The link to the machine of this bot has expired or was removed. This step fails until you link it again.`
                : gt`The link to ${{ machine }} has expired or was removed. This step fails until you link it again.`,
          }
        : isOff
          ? {
              line: machine === null ? gt`Its machine is off` : gt`${{ machine }} is off`,
              note:
                machine === null
                  ? gt`The machine of this bot is off. A run waits at this step until it is back.`
                  : gt`${{ machine }} is off. A run waits at this step until it is back.`,
            }
          : {
              line: machine === null ? gt`On another machine` : gt`On ${{ machine }}`,
              note: null,
            };
}

/** Chooses the step's bot, among those of this machine by group. */
function BotChoice(props: {
  readonly bots: StepBots;
  readonly step: BotStep;
  readonly onPick: (bot: Bot) => void;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const { bots, step } = props;
  const bot = botOf(bots, step);
  const far = farBotOf(bots, step);
  const farText = useFarBotText();
  const isGone = isBotGone(bots, step);
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm text-muted-foreground">{gt`Bot`}</span>
      {bots.loaded && bots.list.length === 0 && (far === null || isGone) ? (
        <div className="flex items-center justify-between gap-3 text-sm">
          <span>
            {step.bot === undefined ? null : <span className="block">{gt`Deleted bot`}</span>}
            {gt`You have no bot on this computer yet.`}
          </span>
          <Button size="xs" variant="outline" render={<Link to="/bots/new" />}>
            {gt`Create a bot`}
          </Button>
        </div>
      ) : (
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger render={<SelectButton aria-label={gt`Bot`} />}>
            {bot === undefined ? (
              step.bot === undefined ? (
                <span className="text-muted-foreground">{gt`Choose a bot`}</span>
              ) : isGone ? (
                gt`Deleted bot`
              ) : far !== null ? (
                <span className="flex items-center gap-2">
                  <span className="truncate">{far.bot?.name ?? gt`A bot`}</span>
                  <span className="ms-auto truncate text-muted-foreground">
                    {farText(far).line}
                  </span>
                </span>
              ) : (
                "…"
              )
            ) : (
              <span className="flex items-center gap-2">
                <StillBotAvatar environmentId={bots.environmentId} bot={bot} size={20} />
                <span className="truncate">{bot.name}</span>
                <span className="ms-auto truncate text-muted-foreground">{bot.role}</span>
              </span>
            )}
          </PopoverTrigger>
          <PopoverPopup align="start" aria-label={gt`Choose a bot`}>
            <BotPickerList
              environmentId={bots.environmentId}
              bots={bots.list}
              layout={bots.layout}
              has={bot === undefined ? [] : [bot.id]}
              onPick={(picked) => {
                setOpen(false);
                props.onPick(picked);
              }}
            />
          </PopoverPopup>
        </Popover>
      )}
      {far === null || farText(far).note === null ? null : (
        <p role="status" className="text-sm text-muted-foreground">
          {farText(far).note}
        </p>
      )}
      <StillToFill name="bot" />
    </div>
  );
}

const choicesOf = (typed: string) => [
  ...new Set(
    typed
      .split(",")
      .map((choice) => choice.trim())
      .filter((choice) => choice !== ""),
  ),
];

function ChoicesField(props: {
  readonly value: ReadonlyArray<string>;
  readonly onChange: (choices: ReadonlyArray<string>) => void;
}) {
  const gt = useGT();
  /** Kept as typed, commas and all, until it is left. */
  const [typed, setTyped] = useState<string | null>(null);
  return (
    <Field label={gt`Its choices, separated by commas`}>
      <Input
        value={typed ?? props.value.join(", ")}
        placeholder="1, 2, 3, 4"
        onChange={(event) => {
          setTyped(event.target.value);
          props.onChange(choicesOf(event.target.value));
        }}
        onBlur={() => setTyped(null)}
      />
    </Field>
  );
}

// Never one the step had before: a later step, or the last run, can still name an answer taken out.
const freshKey = () => `answer_${randomUUID().replaceAll("-", "").slice(0, 12)}`;

/** What the bot has to answer: a line each, opened to change it. */
function BotAnswers(props: {
  readonly label: string;
  readonly answers: ReadonlyArray<AutomationBotAnswer>;
  readonly onChange: (answers: ReadonlyArray<AutomationBotAnswer>) => void;
}) {
  const gt = useGT();
  const text = useAnswerText();
  const missing = use(Missing);
  const { answers } = props;
  const [open, setOpen] = useState<string | null>(null);
  const change = (next: AutomationBotAnswer) =>
    props.onChange(answers.map((answer) => (answer.key === next.key ? next : answer)));
  return (
    <section aria-label={props.label} className="flex flex-col gap-1">
      <span className="text-sm text-muted-foreground">{props.label}</span>
      {answers.map((answer, index) => {
        const opened = open === answer.key;
        const name = answer.label.trim() === "" ? gt`New answer` : answer.label;
        return (
          <div key={answer.key} className="border-b">
            <button
              type="button"
              aria-expanded={opened}
              className="flex w-full items-center gap-3 rounded-md py-2.5 text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              onClick={() => setOpen(opened ? null : answer.key)}
            >
              <span className="min-w-0 flex-1 truncate">{name}</span>
              <span className="max-w-[60%] truncate text-muted-foreground">
                {text.kind(answer)}
              </span>
              <ChevronDownIcon
                aria-hidden
                className={cn(
                  "size-3.5 shrink-0 text-muted-foreground transition-transform",
                  opened && "rotate-180",
                )}
              />
            </button>
            {opened ? (
              <div className="flex flex-col gap-3 pb-4">
                <Field label={gt`What it answers`}>
                  <Input
                    autoFocus={answer.label === ""}
                    value={answer.label}
                    placeholder={gt`Questions to ask`}
                    onChange={(event) => change({ ...answer, label: event.target.value })}
                  />
                </Field>
                <Choice
                  label={gt`Kind of answer`}
                  value={answer.kind ?? "text"}
                  options={[
                    ["text", gt`Text`],
                    ["number", gt`Number`],
                    ["choice", gt`One choice of a list`],
                    ["yesNo", gt`Yes or no`],
                  ]}
                  onChange={(kind) => change({ ...answer, kind })}
                />
                {answer.kind === "choice" ? (
                  <ChoicesField
                    value={answer.choices ?? []}
                    onChange={(choices) => change({ ...answer, choices })}
                  />
                ) : null}
                <label className="flex items-center justify-between gap-3 text-sm">
                  {gt`May stay empty`}
                  <Switch
                    checked={answer.mayBeEmpty === true}
                    onCheckedChange={(mayBeEmpty) => change({ ...answer, mayBeEmpty })}
                  />
                </label>
                <Button
                  variant="ghost-destructive"
                  size="xs"
                  className="self-start"
                  onClick={() => props.onChange(answers.filter((each) => each !== answer))}
                >
                  <Trash2Icon />
                  {gt`Take this answer out`}
                </Button>
              </div>
            ) : null}
            {missing.has(`answers.${index}`) ? (
              <p className="pb-2.5 text-xs text-muted-foreground">
                {answer.label.trim() !== "" && answer.kind === "choice"
                  ? gt`Give it two choices or more.`
                  : gt`Still to fill in.`}
              </p>
            ) : null}
          </div>
        );
      })}
      {answers.length >= AUTOMATION_LIMITS.answers ? null : (
        <Button
          variant="ghost-muted"
          size="sm"
          className="self-start"
          onClick={() => {
            const key = freshKey();
            props.onChange([...answers, { key, label: "", kind: "text" }]);
            setOpen(key);
          }}
        >
          <PlusIcon />
          {gt`Add an answer`}
        </Button>
      )}
    </section>
  );
}

const isRuntimeMode = Schema.is(RuntimeMode);

/** Its project, its permissions and its time: what the bot's own settings already say. */
function BotOptions(props: {
  readonly bot: Bot;
  readonly step: BotStep;
  /** Started by what a stranger may write, it asks before it acts unless the step says more. */
  readonly asksFirst: boolean;
  readonly onChange: (step: BotStep) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const missing = use(Missing);
  const framed = useAppFrame() !== null;
  const { bot, step } = props;
  const modes = runtimeModeOptions.filter((mode) => !isRuntimeModeAbove(mode, bot.permissions));
  const chosen = isRuntimeMode(step.runtimeMode) ? step.runtimeMode : undefined;
  const wanted = chosen ?? (props.asksFirst ? "approval-required" : bot.permissions);
  const mode = modes.includes(wanted) ? wanted : bot.permissions;
  // A choice of a newer version cannot run here: it shows as it is, not as what would.
  const isNewer = step.runtimeMode !== undefined && chosen === undefined;
  const project = step.project ?? bot.projects[0];
  const projects = useProjects().filter(
    (each) => bot.projects.includes(each.id) || each.id === project,
  );
  const projectChoice =
    projects.length === 0 && step.project === undefined ? null : (
      <Choice
        label={gt`Project`}
        name="project"
        value={project}
        options={projects.map((each) => [each.id, each.title] as const)}
        onChange={(next) => props.onChange({ ...step, project: next })}
      />
    );
  const permissions = (
    <Choice
      label={gt`Permissions`}
      value={isNewer ? step.runtimeMode : mode}
      options={modes.map((each) => [each, m(runtimeModeConfig[each].label)] as const)}
      onChange={(runtimeMode) => props.onChange({ ...step, runtimeMode })}
    />
  );
  const permissionsNote = isNewer ? null : (
    <p className="text-xs text-muted-foreground">
      {chosen === undefined && props.asksFirst
        ? gt`${{ name: bot.name }} asks you before it acts: anyone may have written what it reads.`
        : m(runtimeModeConfig[mode].description)}
    </p>
  );
  const time = (
    <LengthField
      label={gt`Time it has`}
      name="timeout"
      amount={step.timeout?.amount ?? 1}
      unit={step.timeout?.unit ?? "hours"}
      onAmount={(amount) =>
        props.onChange({ ...step, timeout: { amount, unit: step.timeout?.unit ?? "hours" } })
      }
      onUnit={(unit) =>
        props.onChange({ ...step, timeout: { amount: step.timeout?.amount ?? 1, unit } })
      }
    />
  );
  if (framed) {
    return (
      <SettingsList label={gt`Settings`} note={permissionsNote}>
        {projectChoice}
        {permissions}
        {time}
      </SettingsList>
    );
  }
  return (
    <Collapsible defaultOpen={missing.has("project")}>
      <CollapsibleTrigger className="group flex w-full items-center gap-2 rounded-md text-left text-sm text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
        <ChevronDownIcon
          aria-hidden
          className="size-3.5 shrink-0 -rotate-90 transition-transform group-data-panel-open:rotate-0"
        />
        <span className="flex-1">{gt`Advanced options`}</span>
        {mode === "approval-required" && !isNewer ? <span>{gt`Asks before it acts`}</span> : null}
      </CollapsibleTrigger>
      <CollapsiblePanel>
        <div className="flex flex-col gap-4 pt-4">
          {projectChoice}
          <div className="flex flex-col gap-1.5">
            {permissions}
            {permissionsNote}
          </div>
          {time}
        </div>
      </CollapsiblePanel>
    </Collapsible>
  );
}

/** Another bot, of this machine, keeps the brief and the answers, and drops what was the last one's. */
const withBot = (step: BotStep, bot: Bot): BotStep => {
  const { environment: _, project, runtimeMode, ...kept } = step;
  return {
    ...kept,
    bot: bot.id,
    ...(project !== undefined && bot.projects.some((id) => id === project) ? { project } : {}),
    ...(isRuntimeMode(runtimeMode) && !isRuntimeModeAbove(runtimeMode, bot.permissions)
      ? { runtimeMode }
      : {}),
  };
};

/** What the brief of a bot names: its skills, and the files of its project and of its own folder. */
export function useBotBrief(
  bots: StepBots,
  /** Undefined for none, or for one of another machine: what that one has is not read from here. */
  bot: Bot | undefined,
  project: { readonly title: string; readonly workspaceRoot: string } | undefined,
) {
  const gt = useGT();
  const environmentId = bot === undefined ? null : bots.environmentId;
  const folder = useBotDetails(environmentId, BotId.make(bot?.id ?? "none")).data?.folder ?? null;
  const name = bot?.name ?? "";
  return {
    skills: {
      title: gt`Skills of ${{ name }}`,
      otherSaid: gt`${{ name }} does not have this skill`,
      ...skillsOfBot(
        bots.areSkillsRead ? bots.skills : null,
        bot === undefined ? null : skillsOf(bots, bot),
        project?.workspaceRoot ?? null,
      ),
    },
    places: {
      environmentId,
      project:
        bot === undefined || project === undefined
          ? null
          : { title: project.title, folder: project.workspaceRoot },
      botFolder: folder,
      areAllKnown: folder !== null && (project !== undefined || bot?.projects.length === 0),
    },
  };
}

/** The settings of a bot's step. */
export function BotFields(props: {
  readonly bots: StepBots;
  readonly step: BotStep;
  readonly asksFirst: boolean;
  readonly onChange: (step: BotStep) => void;
}) {
  const gt = useGT();
  const readOnly = use(ReadOnly);
  const { bots, step } = props;
  const bot = botOf(bots, step);
  const skills = bot === undefined ? [] : skillsOf(bots, bot);
  const projectId = step.project ?? bot?.projects[0];
  const project = useProjects().find(
    (each) => each.id === projectId && each.environmentId === bots.environmentId,
  );
  const brief = useBotBrief(bots, bot, project);
  return (
    <>
      <BotChoice
        bots={bots}
        step={step}
        onPick={(picked) => props.onChange(withBot(step, picked))}
      />
      <BriefField
        // The caret and what can be undone are of one step's brief.
        key={`${step.id}:${readOnly}`}
        label={bot === undefined ? gt`What it has to do` : gt`What ${{ name: bot.name }} has to do`}
        name="brief"
        value={step.brief ?? NO_BRIEF}
        hint={
          bot === undefined
            ? gt`Write what it has to do.`
            : gt`Tell ${{ name: bot.name }} what to do.`
        }
        takesInfos
        {...brief}
        onChange={(next) => props.onChange({ ...step, brief: next })}
      />
      <BotAnswers
        label={
          bot === undefined
            ? gt`What it has to answer`
            : gt`What ${{ name: bot.name }} has to answer`
        }
        answers={step.answers ?? []}
        onChange={(answers) => props.onChange({ ...step, answers })}
      />
      {bot === undefined || skills.length === 0 ? null : (
        <section aria-label={gt`Its tools`} className="flex flex-col gap-1">
          <div className="flex items-center justify-between gap-3 text-sm text-muted-foreground">
            <span>{gt`Its tools`}</span>
            <Link
              to="/atelier"
              search={{ env: bots.environmentId, bot: BotId.make(bot.id) }}
              className="inline-flex items-center gap-1 rounded-md hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            >
              {gt`In the Atelier`}
              <ArrowUpRightIcon aria-hidden className="size-3.5" />
            </Link>
          </div>
          <ul>
            {skills.map((skill) => (
              <li key={skill} className="flex items-center gap-2.5 border-b py-2.5 text-sm">
                <Mark bots={bots} name={skill} />
                <span className="truncate">{skill}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {bot === undefined ? null : (
        <BotOptions bot={bot} step={step} asksFirst={props.asksFirst} onChange={props.onChange} />
      )}
    </>
  );
}

/** What the step is doing or did on the last run, in one line under its name. */
export function BotRunLine(props: { readonly name: string; readonly run: BotStepRun }) {
  const gt = useGT();
  const m = useMessages();
  const { run } = props;
  if (run.status === "done") {
    return (
      <span className="flex items-center gap-1.5">
        <CheckIcon aria-hidden className="size-3.5 shrink-0 text-success-foreground" />
        {run.ms === null
          ? gt`Finished`
          : gt`Finished in ${{ duration: formatDuration(run.ms, m) }}`}
      </span>
    );
  }
  return run.status === "waiting" ? (
    <span className="text-warning-foreground">
      {gt`${{ name: props.name }} is waiting for your answer`}
    </span>
  ) : run.awayOn !== null ? (
    gt`Waiting for ${{ machine: run.awayOn }}, which is off`
  ) : run.status === "working" ? (
    gt`${{ name: props.name }} is at work`
  ) : (
    gt`${{ name: props.name }} could not finish`
  );
}

/** What the bot answered on the last run and what it used for it. */
export function BotStepResult(props: {
  readonly bots: StepBots;
  readonly step: BotStep;
  readonly run: BotStepRun;
}) {
  const gt = useGT();
  const text = useAnswerText();
  const { result } = props.run;
  if (result === null) {
    return props.run.status === "done" || props.run.status === "failed" ? (
      <p className="text-sm text-muted-foreground">{gt`It left no answer.`}</p>
    ) : (
      <p className="text-sm text-muted-foreground">
        {gt`Its answers show here once it has finished.`}
      </p>
    );
  }
  const answers = (props.step.answers ?? []).filter((answer) => answer.key in result.answers);
  const used = [...usedSkills(result).values()];
  const unused = result.unused.filter((each) => each.kind === "skill");
  return (
    <>
      {answers.length === 0 ? null : (
        <section aria-label={gt`Its answer`} className="flex flex-col gap-1">
          <span className="text-sm text-muted-foreground">{gt`Its answer`}</span>
          <dl className="grid grid-cols-[fit-content(50%)_minmax(0,1fr)] text-sm">
            {answers.map((answer) => {
              const given = text.given(result.answers[answer.key]);
              return (
                <div key={answer.key} className="col-span-2 grid grid-cols-subgrid border-b py-2.5">
                  <dt className="pe-4 text-muted-foreground">{answer.label}</dt>
                  <dd
                    className={cn(
                      "whitespace-pre-wrap break-words",
                      given === null && "text-muted-foreground",
                    )}
                  >
                    {given ?? gt({ context: "an answer a bot left empty" })`None`}
                  </dd>
                </div>
              );
            })}
          </dl>
        </section>
      )}
      {used.length === 0 ? null : (
        <section aria-label={gt`What it used`} className="flex flex-col gap-1">
          <span className="text-sm text-muted-foreground">{gt`What it used`}</span>
          <ul>
            {used.map((use) => (
              <li key={use.name} className="flex items-center gap-3 border-b py-2.5 text-sm">
                <Mark bots={props.bots} name={use.name} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{use.name}</span>
                  {use.why === "" ? null : (
                    <span className="block text-muted-foreground">{use.why}</span>
                  )}
                </span>
                <span className="shrink-0 text-success-foreground">
                  {gt`${plural(
                    { count: use.count },
                    { one: part`once`, other: part`${{ count: use.count }} times` },
                  )}`}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {unused.length === 0 ? null : (
        <section aria-label={gt`Not used`} className="flex flex-col gap-2 text-sm">
          <span className="text-muted-foreground">{gt`Not used`}</span>
          <span className="flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground">
            {unused.map((each) => (
              <span key={each.name} className="inline-flex items-center gap-1.5">
                <Mark bots={props.bots} name={each.name} />
                {each.name}
              </span>
            ))}
          </span>
        </section>
      )}
    </>
  );
}
