import { useNavigate } from "@tanstack/react-router";
import {
  type EnvironmentAutomation,
  pausedTogetherIn,
} from "@yunoo/client-runtime/state/automations";
import {
  type AutomationHold,
  automationHold,
  automationsByBot,
  botThatWaits,
  filterAutomationsByBot,
  findBot,
  needsChange,
} from "@yunoo/client-runtime/state/automations-by-bot";
import { AuthOrchestrationOperateScope } from "@yunoo/contracts";
import type {
  AutomationGraph,
  AutomationProjectServices,
  AutomationSummary,
  EnvironmentId,
} from "@yunoo/contracts";
import { T, useGT } from "gt-react";
import {
  ChevronDownIcon,
  ClockIcon,
  CodeIcon,
  InboxIcon,
  MessageSquareIcon,
  ListFilterIcon,
  PlayIcon,
  TriangleAlertIcon,
  UserCheckIcon,
  WebhookIcon,
  WorkflowIcon,
} from "lucide-react";
import { lazy, type ReactNode, Suspense, useState } from "react";

import { cn } from "~/lib/utils";
import {
  automationEnvironment,
  type EnvironmentProposal,
  useAskableEnvironments,
  useAutomationProposals,
  useAutomations,
  useAutomationWaits,
  type WaitingApproval,
} from "~/state/automations";
import { useEnvironmentBots, useKnownBots } from "~/state/bots";
import { useCodeWorkflows, useStoppedWorkflowEnvironmentIds } from "~/state/codeWorkflows";
import { useAtomCommand } from "~/state/use-atom-command";
import { useEnvironments } from "~/state/environments";
import { useEnvironmentScopeDenied } from "~/state/session";
import { CatalogHeader, CatalogPage, CatalogRow, CatalogSection } from "../catalog/Catalog";
import { IssueGlyph } from "../issue/issuePresentation";
import { AnyBot, useStepBots } from "./AutomationBotStep";
import { useQueueFullText, useReleasingText } from "./automationHeld";
import { ProposalBot, useProposalBotName } from "./AutomationReviewPanel";
import { useFailureText, useOpening } from "./automationRunText";
import { servicePresentation, useServicesAt } from "./automationStepText";
import { AutomationsByBotList, type UnderHeading } from "./AutomationsByBotList";
import { AutomationTemplates } from "./automationTemplates";
import { useWhen } from "./automationWhen";
import { AutomationsOff } from "./AutomationsOff";
import { PauseAll, PausedTogether } from "./AutomationsPauseAll";
import { AutomationsUnread } from "./AutomationsUnread";
import { CodeWorkflowRow, CodeWorkflowsNotice, WorkflowFilesRow } from "./CodeWorkflowRows";
import { Active, warning } from "./automationLine";
import { useWithheldText } from "./withheldText";
import { PullRequestGlyph } from "../pullRequest/pullRequestIcons";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { Checkbox } from "../ui/checkbox";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { WorkspaceBreadcrumbItem, WorkspaceBreadcrumbText } from "../WorkspaceBreadcrumb";

export interface AutomationsSearch {
  readonly q?: string | undefined;
  /** One automation, as the inbox links to it: two may share a name. */
  readonly env?: string | undefined;
  readonly id?: string | undefined;
}

type Show = "all" | "active" | "paused";

const isPaused = (automation: AutomationSummary) =>
  !automation.enabled && automation.publishedVersion !== null;

/** What starts it, as the icon on the left of its row: the logo of the service it watches. */
export function TriggerIcon(props: {
  readonly trigger: string | null | undefined;
  readonly service: string | undefined;
  readonly className?: string;
}) {
  const Icon =
    props.service !== undefined
      ? servicePresentation(props.service).Icon
      : props.trigger === "time" ||
          props.trigger === "interval" ||
          props.trigger === "scheduledTask"
        ? ClockIcon
        : props.trigger === "manual"
          ? PlayIcon
          : props.trigger === "issueOpened" || props.trigger === "issueChanged"
            ? IssueGlyph.issue
            : props.trigger === "pullRequestOpened"
              ? PullRequestGlyph.pullRequest
              : props.trigger === "webhook"
                ? WebhookIcon
                : WorkflowIcon;
  return (
    <span
      aria-hidden
      className={cn(
        "flex size-9 items-center justify-center rounded-lg border [&_svg]:size-4.5",
        // A service's logo in the text's colour; a plain kind of trigger in the muted one.
        props.service === undefined ? "text-muted-foreground" : "text-foreground",
        props.className,
      )}
    >
      <Icon />
    </span>
  );
}

/**
 * What its steps use, once each: the logos of the services they act on, then a bot, code, an
 * approval, the inbox. Issues and pull requests show as such only where the server cannot tell the service.
 */
function StepApps(props: {
  readonly steps: ReadonlyArray<string>;
  readonly services: ReadonlyArray<string>;
  /** What comes before them, in the same column. */
  readonly lead?: ReactNode;
}) {
  const gt = useGT();
  const named = props.services.length > 0;
  const apps: ReadonlyArray<readonly [string, string, ReactNode]> = [
    ...props.services.map((service): readonly [string, string, ReactNode] => {
      const { providerName, Icon } = servicePresentation(service);
      return [service, providerName, <Icon key={service} />];
    }),
    ...(named
      ? []
      : ([
          ["issue", gt`Issues`, <IssueGlyph.issue key="issue" />],
          ["pullRequest", gt`Pull requests`, <PullRequestGlyph.pullRequest key="pullRequest" />],
        ] as const)),
    ["bot", gt`A bot`, <AnyBot key="bot" size={16} />],
    ["prompt", gt`A prompt`, <MessageSquareIcon key="prompt" />],
    ["workflow", gt`Code`, <CodeIcon key="workflow" />],
    ["approval", gt`Your approval`, <UserCheckIcon key="approval" />],
    ["notify", gt`Inbox`, <InboxIcon key="notify" />],
  ];
  const used = apps.filter(([type]) => props.services.includes(type) || props.steps.includes(type));
  return (
    <span className="flex min-w-[116px] shrink-0 items-center justify-end gap-2 max-sm:hidden">
      {props.lead}
      {used.length === 0 ? null : (
        <span
          role="img"
          aria-label={gt`Uses: ${{ apps: used.map(([, label]) => label).join(", ") }}`}
          className="flex items-center gap-2"
        >
          {used.map(([type, , icon]) => (
            <span
              key={type}
              className={cn(
                "flex size-6 items-center justify-center rounded-md border [&_svg]:size-3.5",
                props.services.includes(type) ? "text-foreground" : "text-muted-foreground",
              )}
            >
              {icon}
            </span>
          ))}
        </span>
      )}
    </span>
  );
}

/** What a bot prepared, waiting for its owner: a new automation, or a change to one. */
function ProposalRow(props: {
  readonly entry: EnvironmentProposal;
  readonly services: AutomationProjectServices;
  /** Its machine, when there are several. */
  readonly machine: string | undefined;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const when = useWhen();
  const { environmentId, proposal } = props.entry;
  const bots = useStepBots(environmentId, null);
  const bot = useProposalBotName(bots, proposal.botId);
  const kind = proposal.trigger === "pullRequestOpened" ? "pullRequests" : "issues";
  const servicesAt = useServicesAt(environmentId, props.services);
  const at = when.past(proposal.updatedAt);
  const open = () =>
    void navigate({
      to: "/automations/$environmentId/$automationId/proposal",
      params: { environmentId, automationId: proposal.id },
    });
  return (
    <CatalogRow
      onOpen={open}
      icon={
        <TriggerIcon
          trigger={proposal.trigger}
          service={servicesAt(proposal.triggerProject ?? undefined)?.[kind] ?? undefined}
        />
      }
      name={proposal.name}
      note={props.machine}
      wraps
      description={
        <>
          <span aria-hidden className="me-1.5 inline-flex align-text-bottom">
            <ProposalBot bots={bots} botId={proposal.botId} size={16} />
          </span>
          {proposal.isStale
            ? gt`${{ name: bot }} has to make this change again: you changed the automation since`
            : proposal.isNew
              ? gt`New, prepared by ${{ name: bot }} ${{ when: at }}`
              : gt`A change proposed by ${{ name: bot }} ${{ when: at }}`}
        </>
      }
      trailing={
        <span className="flex items-center gap-8">
          <StepApps steps={proposal.steps} services={[]} />
          <span className="flex shrink-0 sm:min-w-24 justify-end">
            <Button variant="outline" size="sm" onClick={open}>
              {gt({ context: "verb, reads what a bot proposes" })`Review`}
            </Button>
          </span>
        </span>
      }
    />
  );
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
      return pausedAt === null ? gt`Paused` : gt`Paused since ${{ when: when.past(pausedAt) }}`;
    }
    const run = automation.lastRun ?? null;
    if (automation.enabled && (automation.heldStarts ?? 0) > 0 && !isWrong(run)) {
      return releasing.line(automation);
    }
    if (automation.missedWhileOff === true) {
      return warning(gt`The last planned time was missed: Yunoo was off`);
    }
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
    const nextRunAt = automation.nextRunAt ?? null;
    if (automation.enabled && nextRunAt !== null) {
      return gt`Next time ${{ when: when.upcoming(nextRunAt) }}`;
    }
    return gt`Has not run yet`;
  };
}

/** One automation among all, on the servers' own ids. */
export const keyOf = ({ environmentId, automation }: EnvironmentAutomation) =>
  `${environmentId}/${automation.id}`;

/** An automation in a list: what starts it, how it goes, what it uses. */
export function AutomationRow(props: {
  readonly entry: EnvironmentAutomation;
  readonly approval: WaitingApproval | undefined;
  /** Its machine, when there are several. */
  readonly machine?: string | undefined;
  /** Its place in the list by bot, whose heading says the bot. */
  readonly under?: UnderHeading;
}) {
  const navigate = useNavigate();
  const line = useAutomationLine();
  const { approval, under } = props;
  const { environmentId, automation } = props.entry;
  const steps = automation.steps ?? [];
  const hold = automationHold(props.entry, useAutomationWaits());
  const holdText = useHoldText(props.entry);
  // An approval has its own words, and a button that answers it.
  const held = hold === null || hold.by === "approval" ? null : hold;
  const mayAnswer = !useEnvironmentScopeDenied(environmentId, AuthOrchestrationOperateScope);
  return (
    <CatalogRow
      onOpen={() =>
        void navigate({
          to: "/automations/$environmentId/$automationId",
          params: { environmentId, automationId: automation.id },
        })
      }
      icon={<TriggerIcon trigger={automation.trigger} service={automation.triggerService} />}
      name={under?.name ?? automation.name}
      fullName={automation.name}
      note={props.machine}
      description={line(automation, approval, held === null ? null : holdText(held))}
      trailing={
        <span className="flex items-center gap-8">
          <StepApps
            steps={under === undefined ? steps : steps.filter((step) => step !== "bot")}
            services={automation.stepServices ?? []}
            lead={under?.others}
          />
          <span className="flex min-w-24 shrink-0 justify-end">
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
          </span>
        </span>
      }
    />
  );
}

/** The machines to show, offered once more than one runs automations. */
function MachineFilter(props: {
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
            size="icon-lg"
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
function useCreate() {
  const gt = useGT();
  const navigate = useNavigate();
  const create = useAtomCommand(automationEnvironment.create);
  return async (environmentId: EnvironmentId, from?: { name: string; graph: AutomationGraph }) => {
    const result = await create({
      environmentId,
      input: from === undefined ? { name: gt`New automation` } : from,
    });
    if (result._tag !== "Success") return;
    void navigate({
      to: "/automations/$environmentId/$automationId",
      params: { environmentId, automationId: result.value.id },
    });
  };
}

// It brings a conversation along: only who opens it loads it.
const AutomationWithBot = lazy(() =>
  import("./AutomationWithBot").then((module) => ({ default: module.AutomationWithBot })),
);

/** "Create": with a bot or by hand, on the machine chosen when there are several. */
function CreateMenu(props: {
  readonly environments: ReadonlyArray<{ readonly id: EnvironmentId; readonly label: string }>;
  readonly onAskBot: (environmentId: EnvironmentId) => void;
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
      <MenuTrigger render={<Button />}>
        <T>Create</T>
        <ChevronDownIcon />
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
      </MenuPopup>
    </Menu>
  );
}

function AutomationsBreadcrumb() {
  return (
    <WorkspaceBreadcrumbItem current className="gap-1.5">
      <WorkflowIcon aria-hidden className="size-4 shrink-0" />
      <WorkspaceBreadcrumbText>
        <T>Automations</T>
      </WorkspaceBreadcrumbText>
    </WorkspaceBreadcrumbItem>
  );
}

export function AutomationsPage(props: { readonly search: AutomationsSearch }) {
  const gt = useGT();
  const navigate = useNavigate();
  const { entries, environments, off, services, stopped, loaded, unread, waiting } =
    useAutomations();
  const proposals = useAutomationProposals();
  const codeOf = useCodeWorkflows();
  const stoppedFiles = useStoppedWorkflowEnvironmentIds();
  const build = useCreate();
  // ponytail: templates and the empty card go to the first server; a choice when several matters.
  const home = environments[0];
  const { environments: known } = useEnvironments();
  const byBot = automationsByBot(entries, useKnownBots());
  const [show, setShow] = useState<Show>("all");
  const [machines, setMachines] = useState<ReadonlyArray<EnvironmentId>>([]);
  /** The machine whose bot is asked for an automation, while that window is open. */
  const [asking, setAsking] = useState<EnvironmentId | null>(null);
  const query = props.search.q ?? "";
  const labelOf = (id: EnvironmentId) =>
    known.find((environment) => environment.environmentId === id)?.label ?? id;
  const words = query.trim().toLocaleLowerCase();
  const isShown = ({ environmentId, automation }: EnvironmentAutomation) =>
    (props.search.id === undefined ||
      (automation.id === props.search.id && environmentId === props.search.env)) &&
    (machines.length === 0 || machines.includes(environmentId)) &&
    (show === "all" || (show === "active" ? automation.enabled : isPaused(automation))) &&
    automation.name.toLocaleLowerCase().includes(words);
  const shown = entries.filter(isShown);
  // Nothing pauses one alone, and the inbox links to none of them.
  const code =
    show === "paused" || props.search.id !== undefined
      ? []
      : codeOf
          .filter(({ environmentId }) => machines.length === 0 || machines.includes(environmentId))
          .flatMap(({ environmentId, hasLatestRuns, workflows }) =>
            workflows
              .filter(({ workflow }) => workflow.name.toLocaleLowerCase().includes(words))
              .map((each) => ({ environmentId, hasLatestRuns, code: each })),
          );
  // Its projects are not known either: a template would say that it has none.
  const isHomeUnread = unread.some((each) => each.environmentId === home && !each.isListed);
  const hasCode = codeOf.some(({ workflows }) => workflows.length > 0);
  const isCodeRead = codeOf.every(({ state }) => state !== "loading");
  /** Every machine something of this page is on. */
  const places = [
    ...new Set([...environments, ...off, ...codeOf.map(({ environmentId }) => environmentId)]),
  ];
  const isSeveral = new Set([...places, ...stoppedFiles]).size > 1;
  // Never among what is active or paused: it is about files, whatever they define.
  const withFiles =
    show !== "all" || props.search.id !== undefined || words !== ""
      ? []
      : [
          ...codeOf
            // An older server does not say what is in its folder: what it defines tells of files.
            .filter(({ hasFilesReview, workflows }) => hasFilesReview || workflows.length > 0)
            .map(({ environmentId, hasFilesReview }) => ({
              environmentId,
              hasReview: hasFilesReview,
              isAllowed: true,
            })),
          ...stoppedFiles.map((environmentId) => ({
            environmentId,
            hasReview: true,
            isAllowed: false,
          })),
        ].filter(({ environmentId }) => machines.length === 0 || machines.includes(environmentId));
  const isListed = shown.length + code.length > 0;
  const fileRows = withFiles.map((each) => (
    <WorkflowFilesRow
      key={each.environmentId}
      {...each}
      label={labelOf(each.environmentId)}
      machine={isSeveral ? labelOf(each.environmentId) : undefined}
    />
  ));
  // The inbox links to one automation: what waits beside it is not what it is about.
  const toReview =
    show !== "all" || props.search.id !== undefined
      ? []
      : proposals.filter(
          ({ environmentId, proposal }) =>
            (machines.length === 0 || machines.includes(environmentId)) &&
            proposal.name.toLocaleLowerCase().includes(words),
        );

  let body: ReactNode;
  if (environments.length === 0 && isCodeRead && !hasCode) {
    body =
      off.length > 0 ? null : (
        <p className="px-2 text-sm text-muted-foreground">
          <T>No machine is connected.</T>
        </p>
      );
  } else if ((!loaded || !isCodeRead) && entries.length === 0 && !hasCode) {
    body = (
      <p className="px-2 text-sm text-muted-foreground">
        <T>Reading the automations…</T>
      </p>
    );
  } else if (entries.length === 0 && !hasCode && (proposals.length > 0 || unread.length > 0)) {
    // What could not be read is said above: it is not that nothing runs.
    body = null;
  } else if (entries.length === 0 && !hasCode) {
    body = (
      <div className="flex items-center gap-4 rounded-xl border px-5 py-4">
        <span
          aria-hidden
          className="flex size-10 shrink-0 items-center justify-center rounded-lg border text-muted-foreground"
        >
          <WorkflowIcon className="size-5" />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-sm font-medium">
            <T>Nothing runs yet</T>
          </span>
          <span className="text-sm text-muted-foreground">
            <T>Start from a template below, or build your own step by step.</T>
          </span>
        </span>
        {home === undefined ? null : (
          <Button variant="outline" onClick={() => void build(home)}>
            <T>Build it myself</T>
          </Button>
        )}
      </div>
    );
  } else if (!isListed && toReview.length > 0) {
    body = null;
  } else if (!isListed) {
    body = (
      <p className="px-2 text-sm text-muted-foreground">
        <T>No automation matches.</T>
      </p>
    );
  } else if (byBot.sections.length > 0) {
    body = (
      <AutomationsByBotList
        list={filterAutomationsByBot(byBot, isShown)}
        code={code}
        files={fileRows}
        stoppedFiles={withFiles.flatMap((each) => (each.isAllowed ? [] : [each.environmentId]))}
        isSeveral={isSeveral}
        isSearching={words !== "" || props.search.id !== undefined}
        labelOf={labelOf}
        renderRow={(entry, machine, under) => (
          <AutomationRow
            key={keyOf(entry)}
            entry={entry}
            approval={waiting.get(keyOf(entry))}
            machine={machine}
            {...(under === undefined ? {} : { under })}
          />
        )}
      />
    );
  } else {
    body = (
      <CatalogSection title={<T>Your automations</T>} count={shown.length + code.length}>
        <ul className="[&>li:last-child>div]:border-b-0">
          {shown.map((entry) => {
            const machine = isSeveral ? labelOf(entry.environmentId) : undefined;
            return (
              <AutomationRow
                key={keyOf(entry)}
                entry={entry}
                approval={waiting.get(keyOf(entry))}
                machine={machine}
              />
            );
          })}
          {code.map((entry) => (
            <CodeWorkflowRow
              key={`${entry.environmentId}/code/${entry.code.workflow.name}`}
              {...entry}
              machine={isSeveral ? labelOf(entry.environmentId) : undefined}
            />
          ))}
          {fileRows}
        </ul>
      </CatalogSection>
    );
  }

  return (
    <CatalogPage
      area="automations"
      breadcrumbLabel={gt`Automations breadcrumb`}
      breadcrumb={<AutomationsBreadcrumb />}
    >
      <CatalogHeader
        title={<T>Automations</T>}
        description={<T>What starts by itself, with or without your bots.</T>}
        search={query}
        onSearchChange={(q) =>
          void navigate({ to: "/automations", search: q === "" ? {} : { q }, replace: true })
        }
        searchPlaceholder={gt`Search an automation`}
        tabs={{
          label: gt`Automations to show`,
          value: show,
          options: [
            { value: "all", label: gt({ context: "every automation" })`All` },
            { value: "active", label: gt({ context: "automations that are on" })`Active` },
            { value: "paused", label: gt({ context: "automations that are paused" })`Paused` },
          ],
          onChange: setShow,
        }}
        controls={
          <>
            <MachineFilter
              environments={places.map((id) => ({ id, label: labelOf(id) }))}
              shown={machines}
              onChange={setMachines}
            />
            <PauseAll
              machines={places
                .filter((id) => machines.length === 0 || machines.includes(id))
                .map((id) => ({
                  id,
                  label: labelOf(id),
                  hasCode: codeOf.some(
                    ({ environmentId, workflows }) => environmentId === id && workflows.length > 0,
                  ),
                }))}
              entries={entries}
              isSeveral={isSeveral}
            />
            <CreateMenu
              environments={environments.map((id) => ({ id, label: labelOf(id) }))}
              onAskBot={setAsking}
            />
          </>
        }
      />
      {off
        .filter((id) => machines.length === 0 || machines.includes(id))
        .map((id) => (
          <AutomationsOff
            key={id}
            environmentId={id}
            machine={isSeveral ? labelOf(id) : undefined}
          />
        ))}
      {environments
        .filter((id) => machines.length === 0 || machines.includes(id))
        .map((id) => (
          <PausedTogether
            key={id}
            environmentId={id}
            count={pausedTogetherIn(
              entries.flatMap(({ automation, environmentId }) =>
                environmentId === id ? [automation] : [],
              ),
            )}
            machine={isSeveral ? labelOf(id) : undefined}
          />
        ))}
      {unread
        .filter(({ environmentId }) => machines.length === 0 || machines.includes(environmentId))
        .map((each) => (
          <AutomationsUnread
            key={each.environmentId}
            {...each}
            machine={isSeveral ? labelOf(each.environmentId) : undefined}
          />
        ))}
      {stopped.map((id) => (
        <p
          key={id}
          role="status"
          className="flex items-center gap-1.5 px-2 text-sm text-warning-foreground"
        >
          <TriangleAlertIcon aria-hidden className="size-3.5 shrink-0" />
          {environments.length > 1
            ? gt`Automations are stopped for now on ${{ machine: labelOf(id) }}. Yunoo tries again by itself.`
            : gt`Automations are stopped for now. Yunoo tries again by itself.`}
        </p>
      ))}
      {codeOf.map((from) => (
        <CodeWorkflowsNotice
          key={from.environmentId}
          from={from}
          label={labelOf(from.environmentId)}
        />
      ))}
      {toReview.length === 0 ? null : (
        <CatalogSection title={<T>To review</T>} count={toReview.length}>
          <ul className="[&>li:last-child>div]:border-b-0">
            {toReview.map((entry) => (
              <ProposalRow
                key={`${entry.environmentId}/${entry.proposal.id}`}
                entry={entry}
                services={services.get(entry.environmentId) ?? {}}
                machine={isSeveral ? labelOf(entry.environmentId) : undefined}
              />
            ))}
          </ul>
        </CatalogSection>
      )}
      {body}
      {isListed || withFiles.length === 0 ? null : (
        <ul className="empty:hidden [&>li:last-child>div]:border-b-0">{fileRows}</ul>
      )}
      {home === undefined || !loaded || isHomeUnread ? null : (
        <AutomationTemplates
          environmentId={home}
          services={services.get(home) ?? {}}
          onOpen={(name, graph) => void build(home, { name, graph })}
        />
      )}
      {asking === null ? null : (
        <Suspense fallback={null}>
          <AutomationWithBot environmentId={asking} onClose={() => setAsking(null)} />
        </Suspense>
      )}
    </CatalogPage>
  );
}
