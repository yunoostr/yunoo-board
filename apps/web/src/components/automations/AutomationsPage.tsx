import { useNavigate } from "@tanstack/react-router";
import { type EnvironmentAutomation } from "@yunoo/client-runtime/state/automations";
import {
  type AutomationHold,
  automationHold,
  botThatWaits,
  findBot,
  needsChange,
} from "@yunoo/client-runtime/state/automations-by-bot";
import { AuthOrchestrationOperateScope } from "@yunoo/contracts";
import type { AutomationGraph, AutomationSummary, EnvironmentId } from "@yunoo/contracts";
import { T, useGT } from "gt-react";
import { ClockIcon, ListFilterIcon, PlayIcon, PlusIcon, WebhookIcon, WorkflowIcon } from "~/icons";
import { lazy, type ReactNode } from "react";

import {
  automationEnvironment,
  useAskableEnvironments,
  useAutomationWaits,
  type WaitingApproval,
} from "~/state/automations";
import { useEnvironmentBots, useKnownBots } from "~/state/bots";
import { readSpaceToMakeIn } from "~/state/spaces";
import { useAtomCommand } from "~/state/use-atom-command";
import { useEnvironmentScopeDenied } from "~/state/session";
import { IssueGlyph } from "../issue/issuePresentation";
import { isPaused } from "./automationsListed";
import { useQueueFullText, useReleasingText } from "./automationHeld";
import { useFailureText, useOpening } from "./automationRunText";
import { servicePresentation } from "./automationStepText";
import { useWhen } from "./automationWhen";
import { Active, warning } from "./automationLine";
import { useWithheldText } from "./withheldText";
import { PullRequestGlyph } from "../pullRequest/pullRequestIcons";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { Checkbox } from "../ui/checkbox";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";

export interface AutomationsSearch {
  readonly q?: string | undefined;
  /** What to start from; the page opens on an automation otherwise. */
  readonly templates?: boolean | undefined;
  /** One automation, as the inbox links to it: two may share a name. */
  readonly env?: string | undefined;
  readonly id?: string | undefined;
}

/** The icon of what starts an automation: the logo of the service it watches, when it has one. */
export function TriggerGlyph(props: {
  readonly trigger: string | null | undefined;
  readonly service: string | undefined;
}) {
  if (props.service !== undefined) {
    const { Icon } = servicePresentation(props.service);
    return <Icon />;
  }
  switch (props.trigger) {
    case "time":
    case "interval":
    case "scheduledTask":
      return <ClockIcon />;
    case "manual":
      return <PlayIcon />;
    case "issueOpened":
    case "issueChanged":
      return <IssueGlyph.issue />;
    case "pullRequestOpened":
      return <PullRequestGlyph.pullRequest />;
    case "webhook":
      return <WebhookIcon />;
    default:
      return <WorkflowIcon />;
  }
}

/** Its state in words, so it reads without its colour; a button instead when it waits on you. */
function AutomationState(props: {
  readonly automation: AutomationSummary;
  /** How many approvals it waits on; the oldest opens first. */
  readonly waiting: number;
  /** A run of it waits for its owner: an agent asks in its thread, or a step that failed holds it. */
  readonly isHeld: boolean;
  readonly mayAnswer: boolean;
  readonly onReply: () => void;
  readonly onReconnect: () => void;
  readonly onSee: () => void;
}) {
  const gt = useGT();
  const { automation } = props;
  if (props.waiting > 0) {
    return (
      <Button variant="outline" size="sm" disabled={!props.mayAnswer} onClick={props.onReply}>
        {props.waiting === 1 ? gt`Reply` : gt`Reply (${{ count: props.waiting }})`}
      </Button>
    );
  }
  // Its line says what to do: it does not look as if it works.
  if (automation.enabled && automation.cannotStart !== undefined) {
    return (
      <span className="flex items-center gap-1.5 text-sm text-warning-foreground">
        <T>Cannot start</T>
      </span>
    );
  }
  if (automation.problem === "disconnected") {
    const service = automation.triggerService;
    return (
      <Button variant="outline" size="sm" onClick={props.onReconnect}>
        {service === undefined
          ? gt`Reconnect`
          : gt`Reconnect ${{ service: servicePresentation(service).providerName }}`}
      </Button>
    );
  }
  if (automation.problem === "missingTool") {
    return (
      <Button variant="outline" size="sm" onClick={props.onReconnect}>
        {gt`See how to install it`}
      </Button>
    );
  }
  // Stopped on an error, it does not look as if it works: the run is a click away.
  if (
    props.isHeld ||
    (automation.lastRun?.status === "stopped" && automation.lastRun.runId !== undefined)
  ) {
    return (
      <Button variant="outline" size="sm" onClick={props.onSee}>
        <T>See</T>
      </Button>
    );
  }
  if (automation.publishedVersion === null) {
    return (
      <span className="text-sm text-muted-foreground">
        <T>Draft</T>
      </span>
    );
  }
  return automation.enabled ? (
    <Active />
  ) : (
    <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
      <span aria-hidden className="size-1.5 rounded-full border border-muted-foreground" />
      <T>Paused</T>
    </span>
  );
}

/** Its last run is one its owner has to look at. */
const isWrong = (run: AutomationSummary["lastRun"] | null) =>
  run?.status === "stopped" || run?.status === "unfinished";

/** What a run of it waits for its owner on, as the page of the automation says it. */
export function useHoldText(entry: EnvironmentAutomation) {
  const gt = useGT();
  const known = useKnownBots();
  const failure = useFailureText();
  return (hold: Exclude<AutomationHold, { readonly by: "approval" }>): ReactNode => {
    const waits = botThatWaits(entry);
    const found = waits === null ? null : findBot(known, waits);
    const name = found === null ? null : found.state === "known" ? found.bot.name : gt`A bot`;
    if (hold.by === "thread") {
      return name === null
        ? gt`Waiting for your answer`
        : gt`${{ name }} is waiting for your answer`;
    }
    if (hold.item?.onTrigger === true) {
      return warning(failure.unreadTrigger(hold.item.about?.name ?? null));
    }
    return warning(name === null ? gt`A step could not finish` : gt`${{ name }} could not finish`);
  };
}

/** The one line under its name: what it waits on, how its last run went, or when it runs next. */
export function useAutomationLine() {
  const gt = useGT();
  const when = useWhen();
  const releasing = useReleasingText();
  const queueFull = useQueueFullText();
  const opening = useOpening();
  const withheld = useWithheldText();
  return (
    automation: AutomationSummary,
    approval: WaitingApproval | undefined,
    /** What else a run of it waits for its owner on, in words. */
    held: ReactNode,
    /** Under a heading that says it is on or paused: its next start before a run that went well. */
    isUnderState = false,
  ): ReactNode => {
    if (approval !== undefined) {
      const { questionFrom } = approval;
      const question = withheld(approval.question);
      switch (questionFrom) {
        case undefined:
          return gt`Waits for your approval: ${{ question }}`;
        case "bot":
          return gt`Waits for your approval, in a bot's words: ${{ question }}`;
        case "issue":
          return gt`Waits for your approval, in the issue's words: ${{ question }}`;
        case "pullRequest":
          return gt`Waits for your approval, in the pull request's words: ${{ question }}`;
        default:
          return gt`Waits for your approval, in words the automation read: ${{ question }}`;
      }
    }
    if (held !== null && !needsChange(automation)) return held;
    if (automation.enabled) {
      switch (automation.cannotStart) {
        case undefined:
          break;
        case "publish":
          return warning(gt`Publish it again to put it back to work`);
        case "unreadable":
          return warning(gt`It can no longer be read`);
        default:
          return warning(gt`Change its steps, then publish it to put it back to work`);
      }
    }
    // Full, it reads nothing: a service that did not answer before is no longer asked.
    const full =
      automation.enabled &&
      (automation.problem === undefined ||
        automation.problem === "unavailable" ||
        automation.problem === "waiting")
        ? automation.queueFull
        : undefined;
    if (full !== undefined) {
      const said = queueFull.line(full);
      return full.by === "blocked" ? warning(said) : said;
    }
    switch (automation.problem) {
      case undefined:
        break;
      case "disconnected":
        return warning(
          automation.triggerService === undefined
            ? gt`Cannot see what it watches: its account is not connected`
            : gt`${{ service: servicePresentation(automation.triggerService).providerName }} is not connected`,
        );
      case "missingTool":
        return warning(
          automation.triggerService === undefined
            ? gt`Cannot see what it watches: a tool is not installed`
            : gt`The tool for ${{ service: servicePresentation(automation.triggerService).providerName }} is not installed`,
        );
      case "unavailable":
        return warning(gt`Cannot see what it watches for now: the service is not answering`);
      case "waiting":
        return warning(gt`Cannot see what it watches for now: the service asks to wait`);
      case "missingState":
        return warning(gt`The state it watches no longer exists`);
      case "missingLabel":
        return warning(gt`The label it watches no longer exists`);
      default:
        return warning(gt`Cannot see what it watches`);
    }
    if (automation.watching === false) {
      return warning(
        gt`Not watching yet: it could not read its project. It tries again every minute.`,
      );
    }
    if (isPaused(automation)) {
      const pausedAt = automation.pausedAt ?? null;
      if (pausedAt === null) return gt`Paused`;
      return isUnderState
        ? gt({
            context: "since when an automation is paused",
          })`Since ${{ when: when.past(pausedAt) }}`
        : gt`Paused since ${{ when: when.past(pausedAt) }}`;
    }
    const run = automation.lastRun ?? null;
    if (automation.enabled && (automation.heldStarts ?? 0) > 0 && !isWrong(run)) {
      return releasing.line(automation);
    }
    if (automation.missedWhileOff === true) {
      return warning(gt`The last planned time was missed: Yunoo was off`);
    }
    const nextRunAt = automation.enabled ? (automation.nextRunAt ?? null) : null;
    const isOver = run === null || run.status === "completed" || run.status === "cancelled";
    if (isUnderState && isOver && nextRunAt !== null) return opening(when.upcoming(nextRunAt));
    if (run !== null) {
      const at = when.past(run.startedAt);
      switch (run.status) {
        case "running":
        case "waiting":
        case "paused":
          return gt`Running since ${{ when: at }}`;
        case "completed":
          return gt`${{ when: opening(at) }}: finished`;
        case "cancelled":
          return gt`${{ when: opening(at) }}: stopped before the end`;
        case "unfinished":
          return warning(
            gt`Prompt sent ${{ when: when.pastDay(run.startedAt) }}, but the agent did not finish`,
          );
        case "stopped": {
          // Never the service's own words: they are in the run, a click away.
          const day = when.pastDay(run.endedAt ?? run.startedAt);
          const step = run.failedStep ?? "";
          return warning(
            step === ""
              ? gt`Stopped ${{ when: day }}: a step failed`
              : gt`Stopped ${{ when: day }}: the step “${{ step }}” failed`,
          );
        }
      }
    }
    if (automation.publishedVersion === null) return gt`Not published yet`;
    if (nextRunAt !== null) {
      return gt`Next time ${{ when: when.upcoming(nextRunAt) }}`;
    }
    return gt`Has not run yet`;
  };
}

/** One automation among all, on the servers' own ids. */
export const keyOf = ({ environmentId, automation }: EnvironmentAutomation) =>
  `${environmentId}/${automation.id}`;

/** What it is at, or the button that answers what it waits for. */
export function AutomationAnswer(props: {
  readonly entry: EnvironmentAutomation;
  readonly approval: WaitingApproval | undefined;
}) {
  const navigate = useNavigate();
  const { approval } = props;
  const { environmentId, automation } = props.entry;
  const hold = automationHold(props.entry, useAutomationWaits());
  // An approval has its own words, and a button that answers it.
  const held = hold === null || hold.by === "approval" ? null : hold;
  const mayAnswer = !useEnvironmentScopeDenied(environmentId, AuthOrchestrationOperateScope);
  return (
    <AutomationState
      automation={automation}
      waiting={approval?.count ?? 0}
      isHeld={held?.runId !== undefined}
      mayAnswer={mayAnswer}
      onReply={() =>
        void navigate({
          to: "/inbox",
          search: { env: environmentId, item: approval?.itemId },
        })
      }
      onReconnect={() =>
        void navigate({
          to: "/settings/source-control",
          search: { machine: environmentId },
        })
      }
      onSee={() =>
        void navigate({
          to: "/automations/$environmentId/$automationId/runs/$runId",
          params: {
            environmentId,
            automationId: automation.id,
            runId: held?.runId ?? automation.lastRun?.runId ?? "",
          },
        })
      }
    />
  );
}

/** The machines to show, offered once more than one runs automations. */
export function MachineFilter(props: {
  readonly environments: ReadonlyArray<{ readonly id: EnvironmentId; readonly label: string }>;
  readonly shown: ReadonlyArray<EnvironmentId>;
  readonly onChange: (shown: ReadonlyArray<EnvironmentId>) => void;
}) {
  const gt = useGT();
  if (props.environments.length < 2) return null;
  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            variant={props.shown.length > 0 ? "secondary" : "ghost"}
            size="icon-sm"
            aria-label={gt`Filters`}
          />
        }
      >
        <ListFilterIcon />
      </PopoverTrigger>
      <PopoverPopup align="end" aria-label={gt`Filters`}>
        <div className="w-56">
          <div className="mb-1 text-xs font-medium text-muted-foreground">
            <T>Machine</T>
          </div>
          {props.environments.map((environment) => (
            <label
              key={environment.id}
              className="flex cursor-pointer items-center gap-2.5 py-1.5 text-sm"
            >
              <Checkbox
                checked={props.shown.includes(environment.id)}
                onCheckedChange={(checked) =>
                  props.onChange(
                    checked
                      ? [...props.shown, environment.id]
                      : props.shown.filter((id) => id !== environment.id),
                  )
                }
              />
              {environment.label}
            </label>
          ))}
        </div>
      </PopoverPopup>
    </Popover>
  );
}

/** Creates a draft, empty or from a template, and opens it. */
export function useCreate() {
  const gt = useGT();
  const navigate = useNavigate();
  const create = useAtomCommand(automationEnvironment.create);
  return async (environmentId: EnvironmentId, from?: { name: string; graph: AutomationGraph }) => {
    const spaceId = readSpaceToMakeIn(environmentId);
    const result = await create({
      environmentId,
      input: {
        ...(from ?? { name: gt`New automation` }),
        ...(spaceId === undefined ? {} : { spaceId }),
      },
    });
    if (result._tag !== "Success") return;
    void navigate({
      to: "/automations/$environmentId/$automationId",
      params: { environmentId, automationId: result.value.id },
    });
  };
}

// It brings a conversation along: only who opens it loads it.
export const AutomationWithBot = lazy(() =>
  import("./AutomationWithBot").then((module) => ({ default: module.AutomationWithBot })),
);

/** "Create": with a bot or by hand, on the machine chosen when there are several. */
export function CreateMenu(props: {
  readonly environments: ReadonlyArray<{ readonly id: EnvironmentId; readonly label: string }>;
  readonly onAskBot: (environmentId: EnvironmentId) => void;
  readonly onTemplates: () => void;
}) {
  const gt = useGT();
  const build = useCreate();
  const askable = useAskableEnvironments();
  const { entries: bots } = useEnvironmentBots();
  if (props.environments.length === 0) return null;
  const withBot = props.environments.filter(
    ({ id }) => askable.includes(id) && bots.some((entry) => entry.environmentId === id),
  );
  return (
    <Menu>
      <MenuTrigger render={<Button size="sm" variant="outline" />}>
        <PlusIcon />
        <span className="max-md:sr-only">{gt`New automation`}</span>
      </MenuTrigger>
      <MenuPopup align="end">
        {withBot.map((environment) => (
          <MenuItem key={`bot:${environment.id}`} onClick={() => props.onAskBot(environment.id)}>
            {props.environments.length === 1
              ? gt`Create with a bot`
              : gt`Create with a bot on ${{ machine: environment.label }}`}
          </MenuItem>
        ))}
        {props.environments.length === 1
          ? props.environments.map((environment) => (
              <MenuItem key={environment.id} onClick={() => void build(environment.id)}>
                <T>Build it myself</T>
              </MenuItem>
            ))
          : props.environments.map((environment) => (
              <MenuItem key={environment.id} onClick={() => void build(environment.id)}>
                {gt`Build it myself on ${{ machine: environment.label }}`}
              </MenuItem>
            ))}
        <MenuItem onClick={props.onTemplates}>
          <T>Start from a template</T>
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}
