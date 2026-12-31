import { Link, useBlocker, useNavigate } from "@tanstack/react-router";
import { onceAgreed, publishLossText } from "@yunoo/client-runtime/automation-loss";
import { squashAtomCommandFailure } from "@yunoo/client-runtime/state/runtime";
import { stuckRunsText } from "@yunoo/client-runtime/workflows";
import {
  AUTOMATION_ISSUE_ACTIONS,
  AUTOMATION_PULL_REQUEST_ACTIONS,
  AUTOMATION_TRIGGER_ID,
  type Automation,
  type AutomationChanged,
  AutomationConflictError,
  type AutomationProposal,
  type AutomationGraph,
  AutomationGraphError,
  AutomationNotFoundError,
  AutomationPausedError,
  AutomationRunError,
  type AutomationProblem,
  type AutomationPublishLoss,
  automationProblems,
  type AutomationStep,
  type AutomationTryItem,
  type AutomationTryResult,
  AutomationId,
  AuthOrchestrationOperateScope,
  AuthTerminalOperateScope,
  automationWatches,
  type EnvironmentId,
  canRestartAutomation,
  isAutomationUnreadable,
  whileRunningOf,
  type WorkflowStepFailure,
} from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { part, plural, T, useGT, useLocale, useMessages } from "gt-react";
import {
  ChevronDownIcon,
  EllipsisIcon,
  HistoryIcon,
  PlayIcon,
  Redo2Icon,
  Undo2Icon,
  WorkflowIcon,
} from "lucide-react";
import { type ComponentProps, useEffect, useEffectEvent, useRef, useState } from "react";

import { requestConfirmDialog } from "~/confirmDialog";
import { isElectron } from "~/env";
import { useMediaQuery } from "~/hooks/useMediaQuery";
import { cn, isMacPlatform } from "~/lib/utils";
import { useConnectedEnvironmentIds, useEnvironment } from "~/state/environments";
import { useStartableWorkflows } from "~/state/codeWorkflows";
import { useEnvironmentScopeDenied } from "~/state/session";
import { useEnvironmentQuery } from "~/state/query";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { automationEnvironment, useAutomationProposals } from "~/state/automations";
import { issueTrackerEnvironment } from "~/state/issueTrackers";
import { useAtomCommand } from "~/state/use-atom-command";
import { useAtomQueryRunner } from "~/state/use-atom-query-runner";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { SidebarInset } from "../ui/sidebar";
import { Spinner } from "../ui/spinner";
import { Switch } from "../ui/switch";
import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
  WorkspaceBreadcrumbText,
} from "../WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { runtimeModeConfig } from "../chat/runtimeModeConfig";
import { CanvasView, type StepChoice, useBotChoices, useFlowChoices } from "./AutomationCanvas";
import {
  type CanvasNode,
  canvasTree,
  type Doubt,
  drawnOrder,
  type ForRealPath,
  forRealPaths,
  refusalsTold,
  freshStepId,
  insertStep,
  type Place,
  removeStep,
  sameGraph,
  triedSteps,
  updateStep,
} from "./automationCanvas.logic";
import {
  asPublished,
  readsLater,
  useLostText,
  useReadPublishLoss,
  useQueueFullText,
  useReleasingText,
  type Waiting,
} from "./automationHeld";
import {
  afterSaves,
  ANSWER_WITHIN_MS,
  answeredWithin,
  draftKeeper,
  draftSaver,
} from "./automationDraftSaves";
import { AutomationStepPanel, type StepMoving, useRefusalText } from "./AutomationStepPanel";
import { isInSamePlace } from "./automationTask.logic";
import {
  BotThreadLink,
  botStepRun,
  isBotGone,
  type StepBots,
  useStepBots,
} from "./AutomationBotStep";
import { AutomationHistory } from "./AutomationHistory";
import { AutomationStuckRuns } from "./AutomationStuckRuns";
import { AutomationUnreadable } from "./AutomationUnreadable";
import { useAccessWhenRun, useTaskInTab } from "./AutomationTaskFields";
import { useInternetText } from "./AutomationInternet";
import { AutomationReviewPanel, ProposalBot, useProposalBotName } from "./AutomationReviewPanel";
import { AutomationLastRun, useNewestRun } from "./AutomationLastRun";
import {
  servicePresentation,
  useProjectAt,
  useServicesAt,
  useStepText,
  useToWrite,
  writesElsewhere,
} from "./automationStepText";
import { forgetAutomation } from "../new-design/automations/automationsView";
import { useAppFrame } from "../new-design/appFrameSlots";
import { NodeView } from "../new-design/automations/AutomationGraph";
import { AutomationPanels, NoStepChosen } from "../new-design/automations/AutomationPanels";
import { LargeBriefView } from "../new-design/automations/LargeBriefView";
import { LargeBrief } from "./largeBrief";
import { useSilentText, useTriedCard, useTrySaid, useTryText } from "./automationTryText";
import { useUnreadText } from "./automationUnreadText";

const SAVE_AFTER_MS = 500;
const isConflict = Schema.is(AutomationConflictError);
const isRefusedGraph = Schema.is(AutomationGraphError);
const isRunError = Schema.is(AutomationRunError);
const isGone = Schema.is(AutomationNotFoundError);
const isPaused = Schema.is(AutomationPausedError);
const HISTORY_KEPT = 100;
/** The step a try could not do, past which it shows nothing. */
const stoppedAt = (trial: AutomationTryResult) =>
  triedSteps(trial).find((each) => each.outcome === "failed");
/** Causes another try cannot settle: the step names something wrong, or that is gone. */
const TO_CORRECT: ReadonlySet<WorkflowStepFailure["code"]> = new Set([
  "notConnected",
  "missingProject",
  "missingItem",
  "missingState",
  "missingWorkflow",
  "notANumber",
]);
const ISSUE_ACTIONS: ReadonlySet<string> = new Set(AUTOMATION_ISSUE_ACTIONS);
const PULL_REQUEST_ACTIONS: ReadonlySet<string> = new Set(AUTOMATION_PULL_REQUEST_ACTIONS);
/** Changes of one field closer than this undo together, as typing does. */
const TYPING_MS = 1000;
const onMac = isMacPlatform(navigator.platform);
const draftKey = (environmentId: EnvironmentId, automationId: string) =>
  `${environmentId}/${automationId}`;

/** What started the run, to name the issue or the pull request a new step acts on. */
const FROM_TRIGGER = [{ ref: { step: AUTOMATION_TRIGGER_ID, path: ["url"] } }];

/** The steps of the apps the automation's project uses: its issues, its pull requests. */
function useAppChoices(
  environmentId: EnvironmentId,
  automation: Automation,
  graph: AutomationGraph,
): ReadonlyArray<StepChoice> {
  const gt = useGT();
  const trigger = graph.trigger;
  const projectAt = useProjectAt(environmentId);
  const servicesAt = useServicesAt(environmentId, automation.services);
  const named =
    trigger !== null && "project" in trigger && typeof trigger.project === "string"
      ? trigger.project
      : undefined;
  const triggerProject = projectAt(named)?.id ?? named;
  const onIssue = trigger?.type === "issueOpened" || trigger?.type === "issueChanged";
  const projects = Object.entries(automation.services ?? {});
  // The trigger's project first, so a new step acts where the automation already looks.
  const projectFor = (kind: "issues" | "pullRequests", service: string) => {
    const known = servicesAt(named);
    return (
      // Its services not told, it is still the one meant: never another without a word.
      (triggerProject !== undefined && (known === undefined || known[kind] === service)
        ? triggerProject
        : projects.find(([, services]) => services[kind] === service)?.[0]) ?? ""
    );
  };
  const kinds = [
    ...new Set(
      projects.flatMap(([, services]) =>
        [services.issues, services.pullRequests].flatMap((kind) => (kind === null ? [] : [kind])),
      ),
    ),
  ];
  // An account that no longer answers stays in the menu, to be reconnected.
  const navigate = useNavigate();
  const connections = useEnvironmentQuery(
    issueTrackerEnvironment.connections({ environmentId, input: {} }),
  ).data;
  const away = (connections?.trackers ?? []).filter(
    (tracker) => tracker.connected && tracker.account === null,
  );
  const reconnect = away.map((tracker): StepChoice => {
    const { providerName, Icon } = servicePresentation(tracker.tracker);
    return {
      key: `reconnect-${tracker.tracker}`,
      label: providerName,
      detail: gt`Reconnect`,
      Icon,
      section: "apps",
      make: (id) => ({ id, title: "", type: "notify", message: [] }),
      instead: () =>
        void navigate({ to: "/settings/source-control", search: { machine: environmentId } }),
    };
  });
  // One entry per connected service, with its logo; the project is chosen in the step's settings.
  const connected = kinds.filter((kind) => !away.some((tracker) => tracker.tracker === kind));
  return [
    ...reconnect,
    ...connected.map((service): StepChoice => {
      const issues = projects.some(([, services]) => services.issues === service);
      const pullRequests = projects.some(([, services]) => services.pullRequests === service);
      const { providerName, Icon } = servicePresentation(service);
      const asIssue = issues && (onIssue || !pullRequests);
      return {
        key: asIssue ? `issue-${service}` : `pullRequest-${service}`,
        label: providerName,
        detail:
          issues && pullRequests
            ? gt`Pull requests, issues`
            : issues
              ? gt`Issues, comments`
              : gt`Pull requests`,
        Icon,
        section: "apps",
        make: (id) =>
          asIssue
            ? {
                id,
                title: "",
                type: "issue",
                action: "comment",
                project: projectFor("issues", service),
                ...(onIssue ? { issue: FROM_TRIGGER } : {}),
              }
            : {
                id,
                title: "",
                type: "pullRequest",
                action: "comment",
                project: projectFor("pullRequests", service),
                ...(trigger?.type === "pullRequestOpened" ? { pullRequest: FROM_TRIGGER } : {}),
              },
      };
    }),
  ];
}

/** The issue or pull request a try runs on: one of those that suit, or one at an address. */
function TryItemPicker(props: {
  readonly items: ReadonlyArray<AutomationTryItem>;
  readonly chosen: string | undefined;
  /** A service did not say what it has. */
  readonly incomplete: boolean;
  readonly busy: boolean;
  readonly onPick: (url: string) => void;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const [address, setAddress] = useState("");
  const pick = (url: string) => {
    setOpen(false);
    setAddress("");
    props.onPick(url);
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<Button variant="outline" size="sm" disabled={props.busy} />}>
        <T>Try on another one</T>
        <ChevronDownIcon />
      </PopoverTrigger>
      <PopoverPopup align="end" className="w-96">
        <div className="flex flex-col">
          {props.items.length === 0 ? (
            <p className="px-2 py-1.5 text-sm text-muted-foreground">
              {props.incomplete
                ? gt`None found among the services that answered.`
                : gt`None suits what starts it yet.`}
            </p>
          ) : (
            props.items.map((item) => (
              <button
                key={item.url}
                type="button"
                aria-current={item.url === props.chosen}
                className="flex items-baseline gap-3 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent focus-visible:bg-accent focus-visible:outline-none aria-[current=true]:font-medium"
                onClick={() => pick(item.url)}
              >
                <span className="w-20 shrink-0 tabular-nums">{item.name}</span>
                <span className="min-w-0 flex-1 truncate text-muted-foreground">{item.title}</span>
              </button>
            ))
          )}
        </div>
        <form
          className="mt-2 flex gap-2 border-t pt-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (address.trim() !== "") pick(address.trim());
          }}
        >
          <Input
            value={address}
            onChange={(event) => setAddress(event.target.value)}
            placeholder={gt`Address of an issue or a pull request`}
            aria-label={gt`Address of an issue or a pull request`}
          />
          <Button type="submit" variant="outline" size="sm">
            <T>Try on it</T>
          </Button>
        </form>
      </PopoverPopup>
    </Popover>
  );
}

/** What runs, as the server last said it. */
const publishedOf = (automation: AutomationChanged) => ({
  version: automation.publishedVersion,
  graph: automation.published,
  enabled: automation.enabled,
  internet: automation.internet,
});

/** Undo and redo over the graphs it was, newest last. */
interface History {
  readonly past: ReadonlyArray<AutomationGraph>;
  readonly future: ReadonlyArray<AutomationGraph>;
}

/** A new automation as its bot prepared it, on the canvas until its owner decides. */
export interface ProposedDraft {
  readonly proposal: AutomationProposal;
  /** Its bot changed it since: what is on screen can no longer be kept nor turned on. */
  readonly moved: boolean;
  /** This window is deciding: what the server then says of it is no news. */
  readonly onDeciding: (deciding: boolean) => void;
  /** It ended somewhere else while something was typed here, which no longer has a place to go. */
  readonly ended: boolean;
  /** Whether something typed here is not saved: the canvas then stays, whatever becomes of it. */
  readonly onTyped: (isTyped: boolean) => void;
  /** Shows the change its bot proposes since; false when it could not be read. */
  readonly onReview: () => Promise<boolean>;
  /** Problems may be settled: what it needs is read again. */
  readonly onSettled: () => void;
}

/** What keeps `graph` from being turned on, as far as this screen can tell. */
const problemsOf = (graph: AutomationGraph, bots: StepBots): ReadonlyArray<AutomationProblem> => [
  ...automationProblems(graph, { publishing: true }),
  // The server says it only once published: here a bot just deleted shows at once.
  ...graph.steps.flatMap((step): ReadonlyArray<AutomationProblem> =>
    isBotGone(bots, step)
      ? [{ code: "unknownBot", step: step.id, detail: "bot", message: "" }]
      : [],
  ),
];

/** The last refusal, for as long as a step it named still holds the automation back. */
interface Refusal {
  /** What only the server could tell. */
  readonly problems: ReadonlyArray<AutomationProblem>;
  /** The steps it named. */
  readonly steps: ReadonlyArray<string>;
}
const NOT_REFUSED: Refusal = { problems: [], steps: [] };

/** `refusal` without the steps that no longer hold `graph` back. */
const stillRefused = (refusal: Refusal, graph: AutomationGraph, bots: StepBots): Refusal => {
  const holding = new Set(
    [...problemsOf(graph, bots), ...refusal.problems].map(({ step }) => step),
  );
  return { ...refusal, steps: refusal.steps.filter((step) => holding.has(step)) };
};

/** The same once `before` became `next`: what the server said of a step changed since is over. */
const refusedAfter = (
  refusal: Refusal,
  before: AutomationGraph,
  next: AutomationGraph,
  bots: StepBots,
) => {
  const partOf = (graph: AutomationGraph, id: string) =>
    id === AUTOMATION_TRIGGER_ID ? graph.trigger : graph.steps.find((step) => step.id === id);
  const problems = refusal.problems.filter(({ step }) => {
    const part = partOf(next, step);
    return part !== undefined && part === partOf(before, step);
  });
  return stillRefused({ ...refusal, problems }, next, bots);
};

/** The step it starts with, or its start while it has none. */
const firstStep = (graph: AutomationGraph) => drawnOrder(graph)[1] ?? AUTOMATION_TRIGGER_ID;

/** An error of several lines, which scrolls rather than hide the canvas. */
const ERROR_LINES =
  "max-h-40 overflow-y-auto whitespace-pre-line text-destructive-foreground wrap-anywhere";

export function Editor(props: {
  readonly environmentId: EnvironmentId;
  readonly automation: Automation;
  readonly proposed?: ProposedDraft;
  readonly onReload: () => void;
  readonly showHistory: boolean;
  readonly onHistory: (open: boolean) => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const { environmentId, automation, proposed } = props;
  const framed = useAppFrame() !== null;
  const wide = useMediaQuery("md");
  const updateDraft = useAtomCommand(automationEnvironment.updateDraft, { reportFailure: false });
  const publish = useAtomCommand(automationEnvironment.publish, { reportFailure: false });
  const setEnabled = useAtomCommand(automationEnvironment.setEnabled, { reportFailure: false });
  const read = useAtomCommand(automationEnvironment.read, { reportFailure: false });
  const create = useAtomCommand(automationEnvironment.create, { reportFailure: false });
  const readProposal = useAtomCommand(automationEnvironment.readProposal, { reportFailure: false });
  const keepProposal = useAtomCommand(automationEnvironment.keepProposal, { reportFailure: false });
  const applyProposal = useAtomCommand(automationEnvironment.applyProposal, {
    reportFailure: false,
  });
  const refuseProposal = useAtomCommand(automationEnvironment.refuseProposal, {
    reportFailure: false,
  });
  /** It is its bot's until the owner changes it or turns it on. */
  const [theirs, setTheirs] = useState(proposed !== undefined);
  const [showReview, setShowReview] = useState(true);
  // Its bot's draft has no history: it never was an automation.
  const showHistory = props.showHistory && !theirs;
  const runNow = useAtomCommand(automationEnvironment.runNow, { reportFailure: false });
  const tryGraph = useAtomCommand(automationEnvironment.tryIt, { reportFailure: false });
  // What each step gave the last run: shown as examples, kept on the server that ran it.
  const examples = useEnvironmentQuery(
    automationEnvironment.examples({
      environmentId,
      input: { id: AutomationId.make(automation.id) },
    }),
  ).data?.results;
  /** What the last try did, step by step; null outside a try. */
  const [trial, setTrial] = useState<AutomationTryResult | null>(null);
  const [trying, setTrying] = useState(false);
  /** How many times the canvas changed, for a try to tell whether it is still the one it walked. */
  const canvasChanges = useRef(0);
  const [graph, setGraph] = useState(automation.draft.graph);
  const [saved, setSaved] = useState(automation.draft.graph);
  const [answered, setAnswered] = useState(publishedOf(automation));
  /** What started the draft at each time its server gave, newest last: the list tells of one. */
  const [starts, setStarts] = useState([
    { at: automation.updatedAt, trigger: automation.draft.graph.trigger },
  ]);
  const noteStart = ({ draft, updatedAt }: Pick<Automation, "draft" | "updatedAt">) =>
    setStarts((before) =>
      automationWatches(before.at(-1)?.trigger) === automationWatches(draft.graph.trigger)
        ? before
        : [...before, { at: updatedAt, trigger: draft.graph.trigger }],
    );
  const [history, setHistory] = useState<History>({ past: [], future: [] });
  const [selected, setSelected] = useState<string | null>(
    // In the new design the panel is always there: it opens on what the automation does first.
    automation.draft.graph.trigger === null
      ? AUTOMATION_TRIGGER_ID
      : framed && wide && proposed === undefined
        ? firstStep(automation.draft.graph)
        : null,
  );
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** Being paused or turned on: a second click would ask for the opposite. */
  const [toggling, setToggling] = useState(false);
  /** Sent to be applied: it waits for a start under way, which can take many seconds. */
  const [applying, setApplying] = useState(false);
  /** A task being moved, while what it then starts from is read: nothing is applied until then. */
  const [moving, setMoving] = useState<StepMoving | null>(null);
  /** Whether that move could be made; null when none is under way. */
  const moveMade = useRef<Promise<boolean> | null>(null);
  /** Why the last one was not. */
  const [unmoved, setUnmoved] = useState<string | null>(null);
  /** Changed in another window: nothing more is saved until one version is chosen. */
  const [conflict, setConflict] = useState(false);
  /** The last save failed: leaving would lose the change, so it asks first. */
  const [unsent, setUnsent] = useState(false);
  /** Why it was not applied: said, and marked on their steps. */
  const [refusal, setRefusal] = useState(NOT_REFUSED);
  /** Leaving waits for a save: it says so, so the link does not look dead. */
  const [leaving, setLeaving] = useState(false);
  /** What a screen reader hears after a step is added or taken out. */
  const [announced, setAnnounced] = useState("");
  /** The step whose brief is written over the steps, with more room; null for none. */
  const [largeStep, setLargeStep] = useState<string | null>(null);
  const [largePlace, setLargePlace] = useState<HTMLElement | null>(null);
  /** The card that takes the focus once the canvas is drawn again under it. */
  const focusing = useRef<string | null>(null);
  const refusalText = useRefusalText();
  // Denied only once the session says so: no read-only banner while it loads.
  const mayWrite = !useEnvironmentScopeDenied(environmentId, AuthOrchestrationOperateScope);
  const remove_ = useAtomCommand(automationEnvironment.delete, { reportFailure: false });
  const navigate = useNavigate();
  const listed = useEnvironmentQuery(automationEnvironment.list({ environmentId, input: {} }));
  const readList = useAtomQueryRunner(automationEnvironment.list, {
    reportFailure: false,
    refresh: true,
  });
  const releasingText = useReleasingText();
  const queueFullText = useQueueFullText();
  const lostText = useLostText();
  const unreadText = useUnreadText();
  const readLoss = useReadPublishLoss(environmentId);
  const internetText = useInternetText(environmentId);
  /** When it was last published here. */
  const [publishedAt, setPublishedAt] = useState("");
  const summary = asPublished(
    listed.data?.automations.find((each) => each.id === automation.id),
    publishedAt,
  );
  const messages = useMessages();
  /** The list as it was at the last answer here: a newer one knows if the server paused it since. */
  const [listThen, setListThen] = useState(listed.data);
  const published =
    summary === undefined || listed.data === listThen
      ? answered
      : { ...answered, enabled: summary.enabled };
  const setPublished = (now: AutomationChanged) => {
    setAnswered(publishedOf(now));
    setListThen(listed.data);
  };
  /** An error that comes with the way out of it: connect a service, install its tool, try again. */
  const [wayOut, setWayOut] = useState<{
    readonly error: string;
    readonly by: "connect" | "install" | "retry" | "turnOn";
    /** What to try again on; absent, the newest that suits. */
    readonly item?: string | undefined;
  } | null>(null);
  const failWith = (
    said: string,
    by: "connect" | "install" | "retry" | "turnOn",
    item?: string,
  ) => {
    setWayOut({ error: said, by, item });
    setError(said);
  };
  const openConnections = () =>
    void navigate({ to: "/settings/source-control", search: { machine: environmentId } });
  const connected = useConnectedEnvironmentIds().includes(environmentId);
  const machine = useEnvironment(environmentId)?.label ?? environmentId;
  /** Its server answers nothing: what is on screen stays, to read only. */
  const away = framed && !connected;
  const awayText = gt`${{ label: machine }} is disconnected. You can act on this once it reconnects.`;
  const [name, setName] = useState(automation.name);
  const [renaming, setRenaming] = useState(false);
  /** Steps added here and not set yet: what they lack is not held against them. */
  const [fresh, setFresh] = useState<ReadonlySet<string>>(new Set());
  /** The last change, so typing in one field undoes as one step. */
  const lastChange = useRef<{ readonly key: string; readonly at: number } | null>(null);
  /** The renames in flight, one after the other. */
  const renames = useRef<Promise<void>>(Promise.resolve());
  /** Deleted: nothing more is saved, and leaving asks nothing. */
  const deleted = useRef(false);
  const canvas = useRef<HTMLDivElement>(null);
  const bots = useStepBots(environmentId, graph.steps);
  const task = useTaskInTab(environmentId, summary, published.graph);
  const promptStep = graph.steps.find((step) => step.type === "prompt");
  const access = useAccessWhenRun(environmentId, bots, task, promptStep);
  const botName = useProposalBotName(bots, proposed?.proposal.botId ?? null);
  /** The change a bot proposes to this automation. */
  const offered = useAutomationProposals().find(
    (each) =>
      each.environmentId === environmentId &&
      each.proposal.id === automation.id &&
      !each.proposal.isNew,
  );
  const offeredBy = useProposalBotName(bots, offered?.proposal.botId ?? null);
  const text = useStepText(automation, graph, bots);
  const stepName = (stepId: string) => {
    const step = graph.steps.find((each) => each.id === stepId);
    return step === undefined ? text.trigger(graph.trigger).name : text.step(step).name;
  };
  const tryText = useTryText(stepName);
  const triedCard = useTriedCard(stepName);
  const trySaid = useTrySaid();
  const silentText = useSilentText();
  const toWrite = useToWrite(text, graph, bots, stepName);
  const botChoices = useBotChoices(bots);
  // The server refuses to turn on a step that runs code for a device without terminal access.
  const mayRunCode = !useEnvironmentScopeDenied(environmentId, AuthTerminalOperateScope);
  const hasWorkflow = useStartableWorkflows(environmentId).names.length > 0;
  const flowChoices = useFlowChoices(mayRunCode && hasWorkflow);
  const appChoices = useAppChoices(environmentId, automation, graph);
  const id = AutomationId.make(automation.id);
  /** Makes a bot's draft the owner's own, before their first change is saved. */
  const [keeper] = useState(() =>
    draftKeeper(
      async (over) => {
        if (proposed === undefined) return "kept";
        proposed.onDeciding(true);
        const stamp = over ?? proposed.proposal.stamp;
        const result = await keepProposal({ environmentId, input: { id, stamp } });
        if (result._tag === "Success") {
          setTheirs(false);
          return "kept";
        }
        proposed.onDeciding(false);
        return isConflict(squashAtomCommandFailure(result)) ? "conflict" : "failed";
      },
      { isKept: proposed === undefined },
    ),
  );
  const [saver] = useState(() =>
    draftSaver(
      draftKey(environmentId, automation.id),
      { graph: automation.draft.graph, revision: automation.draft.revision },
      async (next, revision) => {
        const kept = await keeper.keep();
        if (kept !== "kept") return { kind: kept };
        const result = await updateDraft({ environmentId, input: { id, revision, graph: next } });
        if (result._tag === "Success") {
          const { draft, updatedAt } = result.value;
          if (draft !== undefined) noteStart({ draft, updatedAt });
          // Left out only when it cannot be read: a save is one more all the same.
          return { kind: "saved", revision: draft?.revision ?? revision + 1 };
        }
        return isConflict(squashAtomCommandFailure(result))
          ? { kind: "conflict" }
          : { kind: "failed" };
      },
      {
        saved: (next) => {
          setSaved(next);
          setUnsent(false);
          setError(null);
        },
        conflict: () => setConflict(true),
        failed: () => {
          setUnsent(true);
          setError(gt`The change was not saved.`);
        },
        reread: async () => {
          const fresh = await read({ environmentId, input: { id } });
          if (fresh._tag !== "Success") return null;
          noteStart(fresh.value);
          return { graph: fresh.value.draft.graph, revision: fresh.value.draft.revision };
        },
      },
      { answerWithinMs: ANSWER_WITHIN_MS },
    ),
  );
  /** What is on the canvas now, for the save made on leaving. */
  const latest = useRef(graph);
  /** The save that goes by itself a moment after the last change. */
  const waiting = useRef<ReturnType<typeof setTimeout>>(undefined);

  // A step or trigger of a newer version is drawn but not changed: taking it out would drop the
  // paths only that version knows. Without the right to change automations, nothing changes.
  const newer =
    graph.trigger?.type === "unsupported" ||
    graph.steps.some((step) => step.type === "unsupported");
  const moved = theirs && proposed?.moved === true;
  /** Something was changed here that the server does not have. */
  const isTyped = !sameGraph(graph, saved);
  const ended = theirs && proposed?.ended === true;
  const isLocked = newer || !mayWrite || moved;
  const readOnly = isLocked || away;

  /** What a try showed, or is about to show, is of the canvas as it was. */
  const closeTrial = () => {
    canvasChanges.current += 1;
    setTrial(null);
  };
  /** A change; with a key, one made right after another of the same key undoes with it. */
  const change = (next: AutomationGraph, key?: string) => {
    if (readOnly) return;
    closeTrial();
    setRefusal(refusedAfter(refusal, graph, next, bots));
    setUnmoved(null);
    const now = Date.now();
    const last = lastChange.current;
    lastChange.current = key === undefined ? null : { key, at: now };
    if (key === undefined || last?.key !== key || now - last.at > TYPING_MS) {
      setHistory({ past: [...history.past, graph].slice(-HISTORY_KEPT), future: [] });
    }
    setGraph(next);
  };
  const moveStep: ComponentProps<typeof AutomationStepPanel>["onMoveStep"] = (
    stepId,
    to,
    read,
    unread,
  ) => {
    const from = graph.steps.find((each) => each.id === stepId);
    if (readOnly || from?.type !== "prompt") return;
    setMoving({ step: stepId, to });
    setUnmoved(null);
    moveMade.current = (async () => {
      const workspaceStrategy = await answeredWithin(read, ANSWER_WITHIN_MS, null);
      setMoving(null);
      moveMade.current = null;
      if (workspaceStrategy === null) {
        setUnmoved(unread);
        return false;
      }
      // Of the canvas as it is by then, which a page being left saves.
      const before = latest.current;
      const found = before.steps.find((each) => each.id === stepId);
      // Moved another way since, what was read is not of where it is now.
      if (found?.type !== "prompt" || !isInSamePlace(from, found)) return true;
      const next = updateStep(before, { ...found, ...to, workspaceStrategy });
      closeTrial();
      setRefusal((now) => refusedAfter(now, before, next, bots));
      lastChange.current = null;
      setHistory(({ past }) => ({ past: [...past, before].slice(-HISTORY_KEPT), future: [] }));
      latest.current = next;
      setGraph(next);
      return true;
    })();
  };
  // Not while a task is being moved: its move would land on a canvas it was not made on.
  const undo = () => {
    if (moving !== null) return;
    setUnmoved(null);
    lastChange.current = null;
    const previous = history.past.at(-1);
    if (previous === undefined) return;
    closeTrial();
    setRefusal(refusedAfter(refusal, graph, previous, bots));
    setHistory({ past: history.past.slice(0, -1), future: [graph, ...history.future] });
    setGraph(previous);
  };
  const redo = () => {
    if (moving !== null) return;
    setUnmoved(null);
    const [next, ...rest] = history.future;
    if (next === undefined) return;
    closeTrial();
    setRefusal(refusedAfter(refusal, graph, next, bots));
    setHistory({ past: [...history.past, graph], future: rest });
    setGraph(next);
  };

  const failed = (
    result: Parameters<typeof squashAtomCommandFailure>[0],
    /** Whether it is of what is on the canvas, not of what was published before. */
    isOfCanvas = true,
  ) => {
    const failure = squashAtomCommandFailure(result);
    // Changed or published from another window meanwhile: said, nothing more is saved until the
    // owner chooses, and nothing is lost.
    if (isConflict(failure)) {
      saver.block();
      return setConflict(true);
    }
    if (isRefusedGraph(failure)) {
      if (failure.problems.length === 0) return setError(gt`It cannot run like this yet.`);
      // The server checks one thing after another and may tell only the first: with what shows
      // here, all that holds it back is said at once.
      const known = isOfCanvas ? problemsOf(graph, bots) : [];
      setRefusal({
        problems: failure.problems.filter(
          ({ step, code }) => !known.some((each) => each.step === step && each.code === code),
        ),
        steps: [...new Set([...known, ...failure.problems].map(({ step }) => step))],
      });
      setError(null);
      // Refused, every step counts as set: one just added stays marked until it is.
      setFresh(new Set());
      // Its key is set on its start, once the draft is the owner's: the panel that says so opens.
      if (theirs && failure.problems.some(({ code }) => code === "missingKey")) {
        setSelected(AUTOMATION_TRIGGER_ID);
      }
      return;
    }
    setError(gt`It could not be applied.`);
  };

  /** After a failed save, only the next one tells what the server has. */
  const isInDoubt = useEffectEvent(() => unsent);
  // The draft saves itself, a moment after the last change. A save that failed waits for the
  // next change, for its Try again, or for the connection to come back.
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- a timer that saves the draft to the server
  useEffect(() => {
    latest.current = graph;
    if (graph === saved && !isInDoubt()) return;
    const timer = setTimeout(() => void saver.save(graph), SAVE_AFTER_MS);
    waiting.current = timer;
    return () => clearTimeout(timer);
  }, [graph, saved, saver]);
  /**
   * A save someone asks for takes the place of the one waiting, which would try it again alone.
   * Without a graph, it sends what is on screen by then: more may have been typed since the click.
   */
  const saveNow = (agreed?: AutomationGraph) => {
    clearTimeout(waiting.current);
    return saver.save(agreed ?? latest.current);
  };
  const saveAgain = useEffectEvent(() => void saveNow());
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- a save sent as the connection comes back
  useEffect(() => {
    if (connected && isInDoubt()) saveAgain();
  }, [connected]);
  const tellTyped = useEffectEvent((typed: boolean) => proposed?.onTyped(typed));
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- its page keeps this canvas while something typed is not saved
  useEffect(() => tellTyped(isTyped), [isTyped]);
  // Leaving the page sends what is waiting at once; an editor opened again waits for its answer.
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- a save sent as the editor goes away
  useEffect(
    () => () => {
      if (!deleted.current) void saver.save(latest.current);
    },
    [saver],
  );
  // Leaving waits for what is waiting to be saved, and asks only when it could not be: refused,
  // or kept back by a change made in another window. Closing the tab with a change waiting asks.
  useBlocker({
    shouldBlockFn: async () => {
      if (deleted.current) return false;
      setLeaving(true);
      const isMoved = (await moveMade.current) ?? true;
      const outcome = await saver.save(latest.current);
      setLeaving(false);
      return (
        !(isMoved && outcome === "saved") &&
        !(await (requestConfirmDialog(gt`Leave anyway? Your last change could not be saved.`, {
          variant: "destructive",
        }) ?? Promise.resolve(false)))
      );
    },
    enableBeforeUnload: () => conflict || unsent || moving !== null || graph !== saved,
  });

  /** A new name, at once and without Apply: it is not part of what runs. */
  const rename = (typed: string) => {
    setRenaming(false);
    const next = typed.trim();
    if (next === "" || next === name) return;
    const before = name;
    setName(next);
    // One at a time, each after the last one's answer. A name alone moves no revision on the
    // server: it goes straight away, conflict or not, and gives up after the delay of a save.
    renames.current = renames.current.then(async () => {
      const outcome = await answeredWithin(
        keeper.keep().then(async (kept) => {
          if (kept !== "kept") return "refused";
          const input = { id, revision: saver.revision(), name: next };
          const result = await updateDraft({ environmentId, input });
          return result._tag === "Success" ? "saved" : "refused";
        }),
        ANSWER_WITHIN_MS,
        "late",
      );
      if (outcome === "saved") return;
      // No answer in time: the name is read back, as it may have been taken all the same.
      const fresh = outcome === "late" ? await read({ environmentId, input: { id } }) : null;
      const known = fresh?._tag === "Success" ? fresh.value.name : before;
      setName(known);
      if (known !== next) setError(gt`The new name was not saved.`);
    });
  };
  // A try walks the canvas on screen on the item that last started it, reading what the steps
  // read and showing what they would write. It writes nothing.
  const startTry = async (item?: string) => {
    if (trying) return;
    setTrying(true);
    if (wayOut?.error === error) setError(null);
    const changes = canvasChanges.current;
    const result = await tryGraph({
      environmentId,
      input: { id, graph, ...(item === undefined ? {} : { item }) },
    });
    setTrying(false);
    if (changes !== canvasChanges.current) return;
    if (result._tag === "Success") return setTrial(result.value);
    tryFailed(result, item);
  };
  /** Why a try failed, in the person's words; a service not connected offers to connect it. */
  const tryFailed = (result: Parameters<typeof squashAtomCommandFailure>[0], item?: string) => {
    const failure = squashAtomCommandFailure(result);
    if (item !== undefined && !(isRunError(failure) && failure.trouble !== undefined)) {
      return setError(gt`This address is not an issue or a pull request that starts it.`);
    }
    const service = isRunError(failure)
      ? servicePresentation(failure.service ?? "").providerName || gt`The tracker`
      : "";
    if (isRunError(failure) && failure.trouble === "disconnected") {
      return failure.toolMissing === true
        ? failWith(
            gt`The try could not read ${{ service }}: its tool is not installed on this computer. Install it, then try again.`,
            "install",
          )
        : failWith(
            gt`The try could not read ${{ service }}: it is not connected. Connect it, then try again.`,
            "connect",
          );
    }
    setError(
      !isRunError(failure)
        ? gt`The try could not be made.`
        : failure.trouble === "unavailable"
          ? gt`The try could not read ${{ service }}: it is not answering for now. Try again in a moment.`
          : failure.trouble === "waiting"
            ? gt`The try could not read ${{ service }}: it asks to wait. Try again in a moment.`
            : gt`The try could not be made: ${{ problem: failure.problem }}`,
    );
  };
  // For real is a second choice, on what the try showed: the same canvas, the same item, and a
  // confirmation that names the item and then each write.
  /** One run for real at a time: a second click while it asks or sends does nothing. */
  const runningForReal = useRef(false);
  /** The run started here for real, shown before the live list has it. */
  const [started, setStarted] = useState<string | null>(null);
  const [sendingForReal, setSendingForReal] = useState(false);
  const newestRun = useNewestRun(environmentId, automation.id, started);
  const runForReal = async (shown: AutomationTryResult | null = trial) => {
    if (runningForReal.current) return;
    runningForReal.current = true;
    setSendingForReal(true);
    await runForRealOnce(shown).finally(() => {
      runningForReal.current = false;
      setSendingForReal(false);
    });
  };
  const runForRealOnce = async (trial: AutomationTryResult | null) => {
    if (trial === null) return;
    if (wayOut?.error === error) setError(null);
    if (!published.enabled) {
      return setError(gt`It is paused: turn it on, then do it for real.`);
    }
    // A step with no action or no bot chosen yet is still to set up.
    const unset = graph.steps.some(
      (step) =>
        ((step.type === "issue" || step.type === "pullRequest") && (step.action ?? "") === "") ||
        (step.type === "bot" && (step.bot === undefined || isBotGone(bots, step))),
    );
    if (unset) return setError(gt`A step is still to set up: nothing was run.`);
    // A step this version cannot do could write anything: nothing runs.
    const unknown = graph.steps.some(
      (step) =>
        step.type === "unsupported" ||
        (step.type === "issue" && !ISSUE_ACTIONS.has(step.action ?? "")) ||
        (step.type === "pullRequest" && !PULL_REQUEST_ACTIONS.has(step.action ?? "")),
    );
    if (unknown) {
      return setError(
        gt`A step of this automation is one this version cannot do: nothing was run.`,
      );
    }
    // Past a step that failed, nothing was shown: the page says so, with another try to make.
    if (stoppedAt(trial) !== undefined) return setTrial(trial);
    let version = published.version;
    if (differs) {
      const applyFirst = await (requestConfirmDialog(
        gt`The canvas shown does not run yet. Apply the changes, then do it for real?`,
      ) ?? Promise.resolve(false));
      if (!applyFirst) return;
      version = await apply(false);
      if (version === null) return;
    }
    const goesBy = ({ step, by }: Doubt) =>
      `• ${
        by === "untold"
          ? gt`What comes next, which this try did not show`
          : by === "answers"
            ? gt`Then what comes next, by what “${{ name: stepName(step) }}” answers`
            : by === "does"
              ? gt`Then what comes next, by what “${{ name: stepName(step) }}” changes`
              : gt`Then what comes next, by what “${{ name: stepName(step) }}” gives at that moment`
      }`;
    /** What a path writes, in lines, and whether any of it does write. */
    const writesOf = ({ sure, doubt, maybe }: ForRealPath) => {
      const lines: Array<string> = [];
      let writes = false;
      // Said yes to, an approval nothing comes after leads to nothing more.
      let approved: string | null = null;
      const say = (...more: ReadonlyArray<string>) => {
        if (approved !== null) lines.push("", approved);
        approved = null;
        lines.push(...more);
      };
      for (const { tried, step, textBy } of sure) {
        const does = tried.outcome === "read" ? null : toWrite({ step, tried, textBy }, trial);
        if (does === null) continue;
        if (does.writes) writes = true;
        const [first = "", ...more] = does.lines;
        say(`• ${first}`, ...more.map((line) => `– ${line}`));
        if (step.type === "approval") {
          approved = gt`If you say yes to “${{ name: stepName(step.id) }}”:`;
        }
      }
      if (doubt === null || maybe.length === 0) return { lines, writes };
      say(goesBy(doubt));
      for (const step of maybe) {
        const does = toWrite({ step, tried: null }, trial);
        if (does === null) continue;
        if (does.writes) writes = true;
        const [first = "", ...more] = does.lines;
        say(`– ${gt`maybe: ${{ line: first }}`}`, ...more.map((line) => `– ${line}`));
      }
      return { lines, writes };
    };
    const paths = forRealPaths(graph, trial).map((path) => ({ ...path, ...writesOf(path) }));
    const [approved, ...refusals] = paths;
    const inOneLine = new Intl.ListFormat(locale, { type: "conjunction" });
    const refusedLines = refusalsTold(refusals).flatMap(({ refused, after, lines }) => {
      const name = stepName(refused ?? "");
      return [
        "",
        after.length === 0
          ? gt`If you say no to “${{ name }}”:`
          : gt`If you say no to “${{ name }}”, after a no to ${{ names: inOneLine.format(after.map((each) => gt`“${{ name: stepName(each) }}”`)) }}:`,
        ...(lines.length === 0 ? [`• ${gt`nothing more is written`}`] : lines),
      ];
    });
    const waitsItsTurn =
      whileRunningOf(graph) === "queue" &&
      (summary?.lastRun?.endedAt === null || newestRun?.run.endedAt === null);
    const nothing = !paths.some((path) => path.writes);
    // The item is named above all of it only when nothing is written anywhere else.
    const written = paths.flatMap(({ sure, maybe }) => [
      ...sure,
      ...maybe.map((step) => ({ step, tried: null })),
    ]);
    const onItem =
      trial.on !== null &&
      written.some(({ step }) => step.type === "issue" || step.type === "pullRequest") &&
      !written.some((each) => writesElsewhere(each, trial))
        ? trial.on
        : null;
    const confirmed = await (requestConfirmDialog(
      [
        // The dialog takes the first line that ends in a question mark as its title: this one,
        // never a question the automation would ask.
        gt`Do it for real?`,
        nothing
          ? gt`It runs the automation as it is turned on. Nothing it does writes.`
          : onItem === null
            ? gt`It will really write:`
            : gt`It will really write on ${{ item: onItem }}:`,
        ...(approved?.lines ?? []),
        ...refusedLines,
        ...(waitsItsTurn
          ? ["", gt`The run before it is not over: this one starts once it is.`]
          : []),
      ].join("\n"),
      {
        confirmLabel: nothing
          ? gt`Run it`
          : onItem === null
            ? gt`Write for real`
            : gt`Write on ${{ item: onItem }}`,
      },
    ) ?? Promise.resolve(false));
    if (!confirmed) return;
    const result = await runNow({
      environmentId,
      input: {
        id,
        ...(version === null ? {} : { version }),
        ...(trial.tryId === undefined ? {} : { tryId: trial.tryId }),
      },
    });
    if (result._tag === "Success") {
      // What it does then shows at the top, as it happens.
      setStarted(result.value.runId);
      return setTrial(null);
    }
    const failure = squashAtomCommandFailure(result);
    if (isConflict(failure)) {
      return setError(
        gt`It was published again in another window: nothing was written. Reload it, then try again.`,
      );
    }
    if (isPaused(failure)) return setError(gt`It is paused: turn it on, then do it for real.`);
    /** This try can no longer run: it leaves the page, and another one is offered. */
    const tryAgain = (why: string, item?: string) => {
      setTrial(null);
      failWith(why, "retry", item);
    };
    if (isRunError(failure) && failure.trouble !== undefined) {
      const service = servicePresentation(failure.service ?? "").providerName || gt`The tracker`;
      setTrial(trial);
      return setError(
        gt`${{ service }} could not be read: nothing was written. Try doing it for real again in a moment.`,
      );
    }
    const item = trial.on ?? "";
    switch (isRunError(failure) ? failure.code : "startUnknown") {
      case "noLongerSuits":
        return tryAgain(gt`${{ item }} no longer suits what starts it: nothing was written.`);
      case "itemChanged":
        return tryAgain(
          gt`${{ item }} changed since the try: nothing was written. Make a new try to see what will be written.`,
          trial.url,
        );
      case "tryUsed":
        return tryAgain(
          gt`It already ran for real since this try. Make a new try to run it once more.`,
          trial.url,
        );
      case "tryForgotten":
        return tryAgain(
          gt`Yunoo no longer keeps this try: nothing was written. Make a new try first.`,
          trial.url,
        );
      case "tryStopped":
        return tryAgain(
          gt`A step of this try failed: nothing was written. Make a new try first.`,
          trial.url,
        );
      case "tryOther":
        return tryAgain(
          gt`What was tried is not what runs: nothing was written. Make a new try first.`,
          trial.url,
        );
      case "tryNeeded":
        return tryAgain(gt`Nothing was run. Make a try first, then do it for real.`);
      case "callGone":
        return tryAgain(
          gt`The call this try was on is no longer kept: nothing was written. Make a new try first.`,
        );
      case "running":
        setTrial(trial);
        return setError(
          gt`A run is still going on: nothing was written, and nothing will start later. Do it for real again once it is over.`,
        );
      case "queueFull":
        setTrial(trial);
        return setError(
          gt`Too many runs already wait their turn: nothing was written, and nothing will start later. Do it for real again once fewer do.`,
        );
      case "startUnknown":
        // The same try stays on screen: asked again, it is the same run, never a second one.
        setTrial(trial);
        return setError(
          gt`It may not have started. You can safely do it for real again: the same try never runs twice.`,
        );
      default:
        return setError(gt`It could not be run.`);
    }
  };
  /** Started by hand and on: run it, after the same confirmation a try then "for real" gives. */
  const launch = async () => {
    if (trying || runningForReal.current) return;
    setTrying(true);
    if (wayOut?.error === error) setError(null);
    const result = await tryGraph({ environmentId, input: { id, graph } });
    setTrying(false);
    if (result._tag !== "Success") return tryFailed(result);
    await runForReal(result.value);
  };
  /** Asks first, saying which run it stops, then goes back to the list. */
  const removeAll = async () => {
    // Not read yet, the list cannot say whether a run is going on: the question says so.
    const going = summary === undefined ? null : summary.lastRun?.endedAt === null;
    const asks =
      going === null
        ? gt`Delete “${{ name }}”? A run going on would stop now.`
        : going
          ? gt`Delete “${{ name }}”? Its run going on stops now.`
          : gt`Delete “${{ name }}”? This cannot be undone.`;
    const confirmed = await (requestConfirmDialog(
      isAgain ? `${asks}\n${unreadText.updateFirst}` : asks,
      { variant: "destructive" },
    ) ?? Promise.resolve(false));
    if (!confirmed) return;
    deleted.current = true;
    const result = await remove_({ environmentId, input: { id } });
    if (result._tag !== "Success") {
      deleted.current = false;
      return setError(gt`It could not be deleted.`);
    }
    forgetAutomation(id);
    listed.refresh();
    void navigate({ to: "/automations" });
  };

  /** Keeps this window's version: the next save replaces what the other one saved. */
  const keepMine = async () => {
    // Chosen once: a second click would choose again, over a change nobody was told of.
    if (busy) return;
    setBusy(true);
    const fresh = await read({ environmentId, input: { id } });
    setBusy(false);
    if (fresh._tag !== "Success") return failed(fresh);
    saver.keepMine(fresh.value.draft.revision);
    setPublished(fresh.value);
    setConflict(false);
    void saveNow();
  };

  /** Makes the bot's draft the owner's with what they typed, in place of what the bot has now. */
  const keepMineOverTheirs = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const now = await readProposal({ environmentId, input: { id } });
    if (now._tag === "Success") {
      keeper.over(now.value.stamp);
      saver.keepMine(automation.draft.revision);
      setConflict(false);
      // Changed once more meanwhile, or not reached: what was typed stays, to be tried again.
      await saveNow();
    } else setError(gt`The change was not saved.`);
    setBusy(false);
  };
  /** Its bot's draft ended somewhere else: what was typed goes to what it became, or to a new one. */
  const keepMineAfterEnd = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const now = await read({ environmentId, input: { id } });
    if (now._tag === "Success") {
      keeper.settle();
      saver.keepMine(now.value.draft.revision);
      setConflict(false);
      if ((await saveNow()) === "saved") return toItsPage();
    } else if (isGone(squashAtomCommandFailure(now))) {
      const made = await create({ environmentId, input: { name, graph: latest.current } });
      if (made._tag === "Success") {
        // It has its own place now: closing this one must not send it again.
        deleted.current = true;
        return toItsPage(made.value.id);
      }
      setError(gt`The change was not saved.`);
    } else setError(gt`The change was not saved.`);
    setBusy(false);
  };
  /** The change a bot proposes, once what was typed here is saved: it would be out of date. */
  const review = async () => {
    if (proposed === undefined || busy) return;
    setBusy(true);
    if ((await saveNow()) === "saved" && !(await proposed.onReview())) {
      setError(gt`This proposal could not be read.`);
    }
    setBusy(false);
  };
  /** Another version takes the place of this one: what was typed and never saved goes with it. */
  const seeTheNewOne = async () => {
    if (isTyped) {
      const goes = await (requestConfirmDialog(
        gt`See the new one? What you changed here is not saved, and will be lost.`,
        { variant: "destructive", confirmLabel: gt`See the new one` },
      ) ?? Promise.resolve(false));
      if (!goes) return;
      // Given up: closing this one must not send it.
      saver.block();
      setConflict(true);
    }
    props.onReload();
  };

  const add = (place: Place, choice: StepChoice) => {
    if (readOnly) return;
    const step = choice.make(freshStepId(choice.section === "bots" ? "bot" : choice.key));
    change(insertStep(graph, place, step));
    setFresh(new Set([...fresh, step.id]));
    setSelected(step.id);
    if (showHistory) props.onHistory(false);
    focusing.current = step.id;
    setAnnounced(gt`“${{ name: choice.label }}” added`);
  };
  const remove = (stepId: string) => {
    if (readOnly) return;
    const step = graph.steps.find((each) => each.id === stepId);
    // What a scheduled task sends is the task: it goes with it.
    if (step?.type === "prompt") return;
    change(removeStep(graph, stepId));
    setSelected(null);
    // The focus goes to the step that led to it, where the canvas goes on.
    focusing.current =
      graph.links.find((link) => link.to === stepId)?.from ?? AUTOMATION_TRIGGER_ID;
    if (step !== undefined) setAnnounced(gt`“${{ name: text.step(step).name }}” taken out`);
  };
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- the focus follows a step added or taken out, once it is drawn
  useEffect(() => {
    const target = focusing.current;
    if (target === null) return;
    focusing.current = null;
    canvas.current?.querySelector<HTMLElement>(`[data-step="${CSS.escape(target)}"]`)?.focus();
  });

  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- the window's keys: undo, redo, close the panel
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const typing =
        event.target instanceof HTMLElement &&
        (event.target.isContentEditable || ["INPUT", "TEXTAREA"].includes(event.target.tagName));
      const key = event.key.toLowerCase();
      if ((event.metaKey || event.ctrlKey) && key === "z" && !typing) {
        event.preventDefault();
        if (event.shiftKey) redo();
        else undo();
      } else if (event.ctrlKey && !onMac && key === "y" && !typing) {
        event.preventDefault();
        redo();
      } else if (event.key === "Escape" && !typing && largeStep !== null) {
        setLargeStep(null);
      } else if (event.key === "Escape" && !typing) {
        setSelected(null);
        if (showHistory) props.onHistory(false);
      } else if (
        (event.key === "Delete" || event.key === "Backspace") &&
        !typing &&
        // Only on the canvas: the same keys in the panel or the sidebar are someone else's.
        canvas.current?.contains(document.activeElement) === true &&
        // Over the history no step is marked, nor what would go with it said.
        !showHistory &&
        selected !== null &&
        selected !== AUTOMATION_TRIGGER_ID
      ) {
        event.preventDefault();
        remove(selected);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  /** It was published, and nobody can read what was. */
  const isAgain = published.version !== null && published.graph === null;
  const differs = published.graph !== null && !sameGraph(published.graph, graph);
  const lostBy = (told: Waiting | undefined) =>
    lostText({
      summary: told,
      published: published.graph,
      listed:
        (starts.findLast(({ at }) => at <= (told?.updatedAt ?? "")) ?? starts[0])?.trigger ?? null,
      next: graph,
    });
  const said = lostBy(summary);
  /** Publishes what is on screen; the version it published, or null when it did not. */
  const apply = async (enable: boolean): Promise<number | null> => {
    if (busy || moving !== null) return null;
    setBusy(true);
    // As its bot made it, it is applied whole; changed here, it is the owner's draft by now.
    const stampNow = () =>
      proposed === undefined || keeper.isKept() ? undefined : proposed.proposal.stamp;
    const reaching = internetText({ id, internet: published.internet }, graph);
    let agreed: AutomationPublishLoss | undefined;
    let lost: string | null;
    if (readLoss !== null) {
      // The server counts for the draft it has: what is on screen is sent first.
      if ((await saveNow(graph)) !== "saved") {
        setBusy(false);
        return null;
      }
      const stamp = stampNow();
      agreed = await readLoss({ id, ...(stamp === undefined ? {} : { stamp }) });
      lost = publishLossText(agreed, messages);
    } else {
      // Read now when it would drop what waits: the list on screen may be half a minute old.
      const drops = lostBy({ ...summary, heldStarts: 1, waitingCalls: 1 }) !== null;
      const told = drops
        ? await answeredWithin(readList({ environmentId, input: {} }), ANSWER_WITHIN_MS, null)
        : null;
      lost =
        told?._tag === "Success"
          ? lostBy(told.value.automations.find((each) => each.id === id) ?? summary)
          : said;
    }
    const reach = await reaching;
    // Over a version nobody can read, there are no changes to tell: it is published again. A sound
    // one that a newer Yunoo made may be replaced, so it is always asked.
    const replaced = isAgain ? [unreadText.updateFirst, unreadText.draftTakesOver] : [];
    const done = await onceAgreed({
      costs: [...replaced, lost, reach].filter(Boolean).join("\n") || null,
      agreed,
      resolve: messages,
      ask: async (costs) => {
        setBusy(false);
        const asks = isAgain ? gt`Publish it again?` : gt`Apply the changes?`;
        const goes = await (requestConfirmDialog(`${asks}\n${costs}`, {
          variant: "destructive",
          confirmLabel: isAgain ? gt`Publish` : gt`Apply the changes`,
        }) ?? Promise.resolve(false));
        setBusy(goes);
        return goes;
      },
      send: async (given) => {
        // After the save going on, and this graph's own: what is published is what was agreed to.
        if ((await saveNow(graph)) !== "saved") return null;
        setApplying(true);
        const stamp = stampNow();
        if (stamp === undefined) {
          const revision = saver.revision();
          const input = {
            id,
            baseVersion: published.version,
            revision,
            ...(given === undefined ? {} : { agreed: given }),
          };
          return publish({ environmentId, input }).finally(() => setApplying(false));
        }
        proposed?.onDeciding(true);
        const applied = await applyProposal({
          environmentId,
          input: { id, stamp, ...(given === undefined ? {} : { agreed: given }) },
        }).finally(() => setApplying(false));
        if (applied._tag !== "Success") proposed?.onDeciding(false);
        else {
          keeper.settle();
          setTheirs(false);
        }
        return applied;
      },
    });
    if (done?._tag !== "Success") {
      setBusy(false);
      if (done !== null) failed(done);
      return null;
    }
    let now: AutomationChanged = done.value;
    setRefusal(NOT_REFUSED);
    setPublishedAt(now.updatedAt);
    let isOff = false;
    if (enable && !now.enabled) {
      setApplying(true);
      const on = await setEnabled({ environmentId, input: { id, enabled: true } }).finally(() =>
        setApplying(false),
      );
      if (on._tag === "Success") now = on.value;
      else isOff = true;
    }
    // What runs is what the server says it published, never what the editor supposes.
    setPublished(now);
    setBusy(false);
    // Turned on, it may at once find it cannot see what it watches: said without waiting.
    listed.refresh();
    if (!sameGraph(now.published, graph)) {
      saver.block();
      setConflict(true);
      return null;
    }
    if (isOff) {
      notTurnedOn();
      return now.publishedVersion;
    }
    setError(null);
    if (enable) toItsPage();
    return now.publishedVersion;
  };
  const notTurnedOn = () =>
    failWith(gt`Everything is saved, but it could not be turned on.`, "turnOn");
  /** Turns on what is applied already: nothing is applied a second time. */
  const turnOn = async () => {
    if (busy) return;
    setBusy(true);
    const result = await setEnabled({ environmentId, input: { id, enabled: true } });
    setBusy(false);
    if (result._tag !== "Success") return notTurnedOn();
    setError(null);
    setPublished(result.value);
    listed.refresh();
    toItsPage();
  };
  /** Turned on from its proposal, it goes on at its own address. */
  const toItsPage = (other?: AutomationId) => {
    if (proposed === undefined) return;
    void navigate({
      to: "/automations/$environmentId/$automationId",
      params: { environmentId, automationId: other ?? automation.id },
      replace: true,
      ignoreBlocker: true,
    });
  };
  /** Throws away what the bot prepared, once asked. */
  const throwAway = async () => {
    if (proposed === undefined || busy) return;
    const confirmed = await (requestConfirmDialog(
      gt`Throw away “${{ name }}”? This cannot be undone.`,
      { variant: "destructive", confirmLabel: gt`Throw away` },
    ) ?? Promise.resolve(false));
    if (!confirmed) return;
    setBusy(true);
    deleted.current = true;
    proposed.onDeciding(true);
    const result = await refuseProposal({
      environmentId,
      input: { id, stamp: proposed.proposal.stamp },
    });
    if (result._tag === "Success") {
      forgetAutomation(id);
      return void navigate({ to: "/automations" });
    }
    setBusy(false);
    deleted.current = false;
    proposed.onDeciding(false);
    setError(
      isConflict(squashAtomCommandFailure(result))
        ? gt`Its bot changed it meanwhile: it was not thrown away.`
        : gt`It could not be thrown away.`,
    );
  };
  const toggle = async (held?: "start" | "drop") => {
    setToggling(true);
    const result = await setEnabled({
      environmentId,
      input: { id, enabled: !published.enabled, ...(held === undefined ? {} : { held }) },
    });
    setToggling(false);
    if (result._tag !== "Success") return failed(result, sameGraph(published.graph, graph));
    if (!published.enabled) setRefusal(NOT_REFUSED);
    setPublished(result.value);
    listed.refresh();
  };

  // A step undone or taken out closes its panel.
  const open =
    selected === AUTOMATION_TRIGGER_ID || graph.steps.some((step) => step.id === selected)
      ? selected
      : null;
  /** What a step's bot did last; nothing once that bot is deleted: the step waits for another. */
  const runOf = (stepId: string) =>
    graph.steps.some((step) => step.id === stepId && isBotGone(bots, step))
      ? null
      : botStepRun(newestRun, stepId, environmentId);
  /** Its bot's words and its try show beside the canvas, unless a step's settings do. */
  const reviewing = proposed !== undefined && theirs && showReview && open === null;
  const takeOver = async () => {
    const kept = await keeper.keep();
    if (kept === "conflict") setConflict(true);
    if (kept === "failed") setError(gt`It could not be made your draft. Try again.`);
  };
  const heldStarts = published.enabled ? 0 : (summary?.heldStarts ?? 0);
  const releasing = published.enabled && (summary?.heldStarts ?? 0) > 0;
  // A project is read again later; a call past the most it keeps is refused.
  const readsRestLater = summary?.heldFull === true && readsLater(published.graph?.trigger?.type);
  const stuck = summary === undefined ? null : stuckRunsText(summary, messages);
  const stuckRun = summary?.stuckRuns?.runIds[0];
  /**
   * The one thing said at the top of one that is on: what keeps it from starting at all, then
   * what fills it, as it reads nothing meanwhile, then what goes on by itself.
   */
  const notice = !published.enabled
    ? null
    : listed.data?.stopped === true || summary?.cannotStart !== undefined
      ? "cannotStart"
      : summary?.problem === "disconnected" || summary?.problem === "missingTool"
        ? "problem"
        : // What fills it as long as nobody stops them.
          stuck !== null
          ? "stuck"
          : summary?.queueFull !== undefined
            ? "queueFull"
            : releasing && summary?.heldFull === true
              ? "releasing"
              : summary?.problem === "unavailable" || summary?.problem === "waiting"
                ? "problem"
                : summary?.lastRun?.status === "stopped"
                  ? "lastRun"
                  : releasing
                    ? "releasing"
                    : null;
  const { root, loose } = canvasTree(graph);
  const textOf = (node: CanvasNode) => {
    if (node.step === null) return text.trigger(graph.trigger);
    const said = text.step(node.step);
    return node.step === promptStep && access === "full-access"
      ? { ...said, access: messages(runtimeModeConfig[access].label) }
      : said;
  };
  const nameOf = (step: AutomationStep) => text.step(step).name;
  // Nothing is held against a step just added, nor against an empty canvas.
  // Worked out at each change, as the server does: a step taken out shows at once what it breaks.
  const shown = problemsOf(graph, bots).filter(
    ({ code, step }) =>
      refusal.steps.includes(step) ||
      ((code !== "noTrigger" || graph.steps.length > 0) && !fresh.has(step)),
  );
  const holding = [...shown, ...refusal.problems];
  /** The last thing that went wrong, or what still holds back what was refused. */
  const told =
    error ??
    (refusalText(
      graph,
      holding.filter(({ step }) => refusal.steps.includes(step)),
      stepName,
    ) ||
      null);
  const stopped = trial === null ? undefined : stoppedAt(trial);
  const stoppedStep = graph.steps.find((step) => step.id === stopped?.step);
  const silent = trial === null ? null : silentText(trial);
  const isTooNew = stopped?.failure?.code === "unsupported";
  const stoppedSaid = stopped === undefined ? null : trySaid(stopped);
  const isToCorrect = stopped?.failure !== undefined && TO_CORRECT.has(stopped.failure.code);
  const connectBy =
    stopped?.failure?.code === "disconnected"
      ? "connect"
      : stopped?.failure?.code === "missingTool"
        ? "install"
        : null;
  const canvasProps = {
    selected: showHistory ? null : open,
    problems: new Set(holding.map(({ step }) => step)),
    readOnly,
    ...(trial === null ? {} : { tried: triedCard(trial) }),
    afterName: (place: Place) =>
      place.branch === undefined
        ? gt`Add a step after “${{ name: stepName(place.from) }}”`
        : place.branch === "yes"
          ? gt`Add a step on the “Yes” path of “${{ name: stepName(place.from) }}”`
          : gt`Add a step on the “No” path of “${{ name: stepName(place.from) }}”`,
    choices: [...botChoices, ...appChoices, ...flowChoices],
    bots,
    runOf,
    textOf,
    nameOf,
    onSelect: (stepId: string) => {
      setSelected(stepId);
      if (showHistory) props.onHistory(false);
    },
    onAdd: add,
  };
  const openStep = graph.steps.find((step) => step.id === open);
  const selectedTitle =
    open === AUTOMATION_TRIGGER_ID
      ? text.trigger(graph.trigger).name
      : openStep === undefined
        ? ""
        : nameOf(openStep);

  const tryActions =
    trial === null ? null : (
      <>
        {trial.items === undefined ? null : (
          <TryItemPicker
            items={trial.items}
            chosen={trial.url}
            incomplete={silent !== null}
            busy={trying}
            onPick={(url) => void startTry(url)}
          />
        )}
        {published.version === null ||
        !mayWrite ||
        stopped !== undefined ||
        (trial.items !== undefined && trial.url === undefined) ? null : (
          <Button
            variant="outline"
            size="sm"
            disabled={sendingForReal || moving !== null}
            onClick={() => void runForReal()}
          >
            <T>Do it for real</T>
          </Button>
        )}
        <Button variant="outline" size="sm" onClick={() => setTrial(null)}>
          <T>Close the try</T>
        </Button>
      </>
    );
  const triedOn =
    trial === null ? null : trial.on === null ? gt`Try` : gt`Try on ${{ item: trial.on }}`;
  // In the title bar; under it in a narrow window, where they would leave no room for the name.
  const actions = tryActions ?? (
    <>
      {theirs || (framed && wide) ? null : (
        <Button
          variant="ghost"
          size="sm"
          aria-pressed={showHistory}
          onClick={() => props.onHistory(!showHistory)}
        >
          <HistoryIcon />
          <span className="md:max-lg:sr-only">
            <T>History</T>
          </span>
        </Button>
      )}
      {!mayWrite ? null : (
        <>
          {/* Started by hand and on: started from here, as it says. */}
          {published.enabled && published.graph?.trigger?.type === "manual" ? (
            <Button size="sm" disabled={trying || sendingForReal} onClick={() => void launch()}>
              {sendingForReal ? <Spinner /> : <PlayIcon />}
              {gt`Run it`}
            </Button>
          ) : null}
          <Button
            variant="outline"
            size="sm"
            disabled={trying || graph.trigger === null}
            onClick={() => void startTry()}
          >
            {trying ? <Spinner /> : framed ? null : <PlayIcon />}
            <T>Try</T>
          </Button>
        </>
      )}
      {proposed === undefined || !theirs || reviewing || (framed && wide) ? null : (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            setSelected(null);
            setShowReview(true);
          }}
        >
          <ProposalBot bots={bots} botId={proposed.proposal.botId} size={18} />
          <span className="md:max-lg:sr-only">{gt`${{ name: botName }}'s draft`}</span>
        </Button>
      )}
    </>
  );
  const applyChanges = (
    <>
      <span
        className={cn(
          "text-sm text-muted-foreground max-md:min-w-0 max-md:flex-1",
          // The row has no room for it beside the name; the button says as much.
          framed && "md:sr-only",
        )}
      >
        <T>Your changes do not run yet</T>
      </span>
      <Button
        size="sm"
        disabled={busy || moving !== null || conflict}
        onClick={() => void apply(false)}
      >
        {applying ? <Spinner size="sm" /> : null}
        <T>Apply the changes</T>
      </Button>
    </>
  );
  const endedText = gt`This draft was decided somewhere else meanwhile. What you changed here is not saved.`;
  const hasChanges = !isLocked && trial === null && published.version !== null && differs;

  const nameField = renaming ? (
    <input
      autoFocus
      aria-label={gt`Name of the automation`}
      defaultValue={name}
      className="min-w-0 rounded-md border bg-background px-2 py-0.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      onBlur={(event) => rename(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === "Enter") rename(event.currentTarget.value);
        if (event.key === "Escape") setRenaming(false);
      }}
    />
  ) : !mayWrite || away ? (
    <WorkspaceBreadcrumbText>{name}</WorkspaceBreadcrumbText>
  ) : (
    <button
      type="button"
      aria-label={gt`Rename “${{ name }}”`}
      className="flex min-w-0 rounded-md hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      onClick={() => setRenaming(true)}
    >
      <WorkspaceBreadcrumbText>{name}</WorkspaceBreadcrumbText>
    </button>
  );
  const savingAndTurnOn = (
    <>
      {leaving ? (
        <span role="status" className="flex items-center gap-1.5 text-sm text-muted-foreground">
          <Spinner size="sm" tone="muted" />
          <T>Saving…</T>
        </span>
      ) : null}
      {isLocked || trial !== null || reviewing ? null : published.version === null ? (
        <Button
          size="sm"
          disabled={busy || moving !== null || conflict || ended}
          onClick={() => void apply(true)}
        >
          {applying ? <Spinner size="sm" /> : null}
          <T>Turn on</T>
        </Button>
      ) : null}
    </>
  );
  /** It can be stopped at any time, changes waiting or not. */
  const onOrPaused =
    published.version === null || !mayWrite ? null : framed && heldStarts === 0 ? (
      <label className="flex cursor-pointer items-center gap-2 text-xs text-nd-text-muted">
        {published.enabled ? <T>Active</T> : <T>Paused</T>}
        <Switch
          checked={published.enabled}
          disabled={toggling || away}
          onCheckedChange={() => void toggle()}
        />
      </label>
    ) : (
      <Menu>
        <MenuTrigger disabled={away} render={<Button variant="ghost" size="sm" />}>
          <span
            aria-hidden
            className={cn(
              "size-1.5 rounded-full",
              !published.enabled
                ? "border border-muted-foreground"
                : summary?.cannotStart !== undefined || listed.data?.stopped === true
                  ? "bg-warning"
                  : "bg-success",
            )}
          />
          {published.enabled ? <T>Active</T> : <T>Paused</T>}
          <ChevronDownIcon />
        </MenuTrigger>
        <MenuPopup align="end">
          {heldStarts > 0 ? (
            <>
              <MenuItem onClick={() => void toggle("start")}>
                <T>Turn it on and start what waited</T>
              </MenuItem>
              <MenuItem onClick={() => void toggle("drop")}>
                <T>Turn it on without what waited</T>
              </MenuItem>
            </>
          ) : (
            <MenuItem onClick={() => void toggle()}>
              {published.enabled ? <T>Pause it</T> : <T>Turn it back on</T>}
            </MenuItem>
          )}
        </MenuPopup>
      </Menu>
    );
  /** A newer version's step keeps the graph as it is, not the name nor deleting. */
  const moreMenu = !mayWrite ? null : (
    <Menu>
      <MenuTrigger
        disabled={away}
        render={<Button variant="ghost" size="icon-sm" aria-label={gt`More`} />}
      >
        <EllipsisIcon />
      </MenuTrigger>
      <MenuPopup align="end">
        <MenuItem onClick={() => setRenaming(true)}>
          <T>Rename</T>
        </MenuItem>
        {theirs ? (
          <MenuItem variant="destructive" onClick={() => void throwAway()}>
            <T>Throw away</T>
          </MenuItem>
        ) : (
          <MenuItem variant="destructive" onClick={() => void removeAll()}>
            <T>Delete</T>
          </MenuItem>
        )}
      </MenuPopup>
    </Menu>
  );
  const banners = (
    <>
      {ended ? (
        <div role="alert" className="flex items-center gap-3 border-b px-6 py-2 text-sm">
          <span className="min-w-0 flex-1">
            {endedText}
            {told === null ? null : <span className={cn("block", ERROR_LINES)}>{told}</span>}
          </span>
          {mayWrite ? (
            <Button
              size="xs"
              variant="outline"
              disabled={busy}
              onClick={() => void keepMineAfterEnd()}
            >
              <T>Keep my version</T>
            </Button>
          ) : null}
        </div>
      ) : theirs && (conflict || moved) ? (
        <div role="alert" className="flex items-center gap-3 border-b px-6 py-2 text-sm">
          <span className="min-w-0 flex-1">
            {gt`${{ name: botName }} changed this draft since you opened it.`}
            {told === null ? null : <span className={cn("block", ERROR_LINES)}>{told}</span>}
          </span>
          {isTyped && mayWrite ? (
            <Button
              size="xs"
              variant="outline"
              disabled={busy}
              onClick={() => void keepMineOverTheirs()}
            >
              <T>Keep my version</T>
            </Button>
          ) : null}
          <Button size="xs" variant="outline" disabled={busy} onClick={() => void seeTheNewOne()}>
            <T>See the new one</T>
          </Button>
        </div>
      ) : conflict ? (
        <div role="alert" className="flex items-center gap-3 border-b px-6 py-2 text-sm">
          <span className="min-w-0 flex-1">
            <T>This automation was changed in another window.</T>
          </span>
          <Button size="xs" variant="outline" disabled={busy} onClick={() => void keepMine()}>
            <T>Keep my version</T>
          </Button>
          <Button size="xs" variant="outline" onClick={props.onReload}>
            <T>Take the other one</T>
          </Button>
        </div>
      ) : told === null && unmoved === null ? null : (
        <div role="alert" className="flex items-center gap-3 border-b px-6 py-2 text-sm">
          <span className={cn("min-w-0 flex-1", ERROR_LINES)}>{told ?? unmoved}</span>
          {unsent ? (
            <Button size="xs" variant="outline" onClick={() => void saveNow()}>
              <T>Try again</T>
            </Button>
          ) : null}
          {told !== wayOut?.error ? null : wayOut.by === "retry" ? (
            <Button
              size="xs"
              variant="outline"
              disabled={trying}
              onClick={() => void startTry(wayOut.item)}
            >
              <T>Make a new try</T>
            </Button>
          ) : wayOut.by === "turnOn" ? (
            <Button size="xs" variant="outline" disabled={busy} onClick={() => void turnOn()}>
              <T>Turn it on again</T>
            </Button>
          ) : (
            <Button size="xs" variant="outline" onClick={openConnections}>
              {wayOut.by === "install" ? gt`See how to install it` : gt`Connect`}
            </Button>
          )}
        </div>
      )}
      {proposed === undefined || theirs || published.version !== null ? null : (
        <div role="status" className="flex items-center gap-3 border-b px-6 py-2 text-sm">
          <span className="min-w-0 flex-1 text-muted-foreground">
            {gt`This is your draft now: ${{ name: botName }} no longer changes it.`}
          </span>
          {proposed.proposal.threadId === null ? null : (
            <BotThreadLink
              thread={{ environmentId, threadId: proposed.proposal.threadId }}
              className="text-muted-foreground"
            >
              {gt`Open the thread of ${{ name: botName }}`}
            </BotThreadLink>
          )}
        </div>
      )}
      {offered === undefined ? null : (
        <div role="status" className="flex items-center gap-3 border-b px-6 py-2 text-sm">
          <ProposalBot bots={bots} botId={offered.proposal.botId} size={18} />
          <span className="min-w-0 flex-1">
            {offered.proposal.isStale
              ? gt`${{ name: offeredBy }} proposed a change, which has to be made again: you changed the automation since.`
              : gt`${{ name: offeredBy }} proposes a change. Nothing changes before you agree.`}
          </span>
          <Button
            size="xs"
            variant="outline"
            {...(proposed === undefined
              ? {
                  render: (
                    <Link
                      to="/automations/$environmentId/$automationId/proposal"
                      params={{ environmentId, automationId: automation.id }}
                    />
                  ),
                }
              : // Already at its address: another proposal takes the place of the one it was.
                { disabled: busy, onClick: () => void review() })}
          >
            {gt({ context: "verb, reads what a bot proposes" })`Review`}
          </Button>
        </div>
      )}
      {trial === null ? null : (
        <div role="status" className="flex items-center gap-3 border-b px-6 py-2 text-sm">
          <span className="min-w-0 flex-1 text-muted-foreground">
            {stopped !== undefined ? (
              <>
                <span className="block text-warning-foreground">
                  {isTooNew
                    ? gt`The try stopped at “${{ name: stepName(stopped.step) }}”: what comes after it is not known. Update Yunoo to try it whole.`
                    : isToCorrect
                      ? gt`The try stopped at “${{ name: stepName(stopped.step) }}”: what comes after it is not known. Correct this step, then make a new try.`
                      : gt`The try stopped at “${{ name: stepName(stopped.step) }}”: what comes after it is not known. Make a new try before doing it for real.`}
                </span>
                {stopped.failure === undefined && stopped.text === undefined ? null : (
                  <span className="block">{tryText(stoppedStep ?? null, stopped, trial.on)}</span>
                )}
                {stoppedSaid === null ? null : (
                  <span className="block wrap-anywhere">{stoppedSaid}</span>
                )}
              </>
            ) : trial.items !== undefined && trial.on === null && silent === null ? (
              gt`No issue or pull request suits what starts it yet`
            ) : (
              gt`Try: nothing was written in your apps`
            )}
          </span>
          {connectBy === null ? null : (
            <Button size="xs" variant="outline" onClick={openConnections}>
              {connectBy === "install" ? gt`See how to install it` : gt`Connect`}
            </Button>
          )}
          {stopped === undefined || isTooNew ? null : isToCorrect ? (
            open === stopped.step && !showHistory ? null : (
              <Button
                size="xs"
                variant="outline"
                onClick={() => canvasProps.onSelect(stopped.step)}
              >
                <T>Correct the step</T>
              </Button>
            )
          ) : (
            <Button
              size="xs"
              variant="outline"
              disabled={trying}
              onClick={() => void startTry(trial.url)}
            >
              <T>Make a new try</T>
            </Button>
          )}
        </div>
      )}
      {silent === null ? null : (
        <div role="status" className="border-b px-6 py-2 text-sm text-warning-foreground">
          {silent}
        </div>
      )}
      {/* No engine could start: nothing here is wrong, nor to be done. */}
      {listed.data?.stopped === true && published.version !== null && error === null ? (
        <div role="status" className="border-b px-6 py-2 text-sm text-warning-foreground">
          <T>Automations are stopped for now. Yunoo tries again by itself.</T>
        </div>
      ) : null}
      {summary?.cannotStart !== undefined && error === null ? (
        <div
          role="status"
          className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b px-6 py-2 text-sm"
        >
          <span className="min-w-0 flex-1 basis-64 text-warning-foreground">
            {isAgain
              ? `${gt`This automation cannot start: the version that was running can no longer be read.`} ${unreadText.updateFirst}`
              : published.enabled
                ? summary.cannotStart === "publish"
                  ? gt`This automation cannot start. Publish it again to put it back to work.`
                  : gt`This automation cannot start. Change its steps, then publish it to put it back to work.`
                : summary.cannotStart === "publish"
                  ? gt`This automation cannot start, even turned on, until you publish it again.`
                  : gt`This automation cannot start, even turned on, until you change its steps and publish it.`}
            {/* Paused, the line that offers to start them tells how many. */}
            {releasing && !(said !== null && published.graph !== null)
              ? ` ${releasingText.waiting(summary.heldStarts ?? 0)}`
              : null}
            {said === null ? null : ` ${said}`}
            {/* Publishing takes all of the draft: more than what stopped, when it was changed since. */}
            {summary.cannotStart !== "publish" ? null : published.graph === null ? (
              <span className="block">
                {gt`Otherwise, publish it again: the draft on screen takes its place, with any changes you have not published yet.`}
              </span>
            ) : differs ? (
              <span className="block">
                {gt`Your changes that are not applied yet will be published too.`}
              </span>
            ) : null}
          </span>
          {summary.cannotStart === "publish" && !readOnly && trial === null ? (
            <Button
              size="xs"
              disabled={busy || moving !== null || conflict}
              onClick={() => void apply(false)}
            >
              {applying ? <Spinner size="xs" /> : null}
              <T>Publish</T>
            </Button>
          ) : null}
        </div>
      ) : null}
      {/* On, but blind to what it watches: said here as in the list, with the way to fix it. */}
      {notice === "problem" && summary !== undefined && error === null ? (
        <div role="status" className="flex items-center gap-3 border-b px-6 py-2 text-sm">
          <span className="min-w-0 flex-1 text-warning-foreground">
            {summary.problem === "disconnected"
              ? summary.triggerService === undefined
                ? gt`Its account is not connected: it cannot see what it watches.`
                : gt`${{ service: servicePresentation(summary.triggerService).providerName }} is not connected: it cannot see what it watches.`
              : summary.problem === "missingTool"
                ? summary.triggerService === undefined
                  ? gt`A tool is not installed on this computer: it cannot see what it watches.`
                  : gt`The tool for ${{ service: servicePresentation(summary.triggerService).providerName }} is not installed on this computer: it cannot see what it watches.`
                : summary.problem === "waiting"
                  ? gt`It cannot see what it watches for now: the service asks to wait.`
                  : gt`It cannot see what it watches for now: the service is not answering.`}
          </span>
          {summary.problem === "disconnected" || summary.problem === "missingTool" ? (
            <Button size="xs" variant="outline" onClick={openConnections}>
              {summary.problem === "missingTool" ? gt`See how to install it` : gt`Connect`}
            </Button>
          ) : null}
        </div>
      ) : null}
      {/* Paused too: nothing else ends them. */}
      {(notice === "stuck" || !published.enabled) &&
      stuck !== null &&
      stuckRun !== undefined &&
      error === null ? (
        <AutomationStuckRuns
          key={stuckRun}
          environmentId={environmentId}
          automationId={automation.id}
          runId={stuckRun}
          text={stuck}
          onOver={listed.refresh}
        />
      ) : null}
      {/* On, but with no room for one more run: what waits, and what makes room. */}
      {notice === "queueFull" && summary?.queueFull !== undefined && error === null ? (
        <div
          role="status"
          className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b px-6 py-2 text-sm"
        >
          <span
            className={cn(
              "min-w-0 flex-1 basis-64",
              summary.queueFull.by === "blocked" && "text-warning-foreground",
            )}
          >
            {queueFullText.full(summary, summary.queueFull)}
          </span>
          {summary.queueFull.by === "blocked" && !showHistory ? (
            <Button size="xs" variant="outline" onClick={() => props.onHistory(true)}>
              {gt`See the history`}
            </Button>
          ) : null}
        </div>
      ) : null}
      {/* On again, it makes the starts it kept a few at a time. */}
      {notice === "releasing" && summary !== undefined && error === null ? (
        <div
          role="status"
          className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b px-6 py-2 text-sm"
        >
          <span className="min-w-0 flex-1 basis-64">{releasingText.full(summary)}</span>
          {mayWrite ? (
            <Button size="xs" variant="outline" onClick={() => void toggle()}>
              <T>Pause it</T>
            </Button>
          ) : null}
        </div>
      ) : null}
      {/* Paused by itself, for its own starts or everyone's: what came since waits for a choice. */}
      {heldStarts > 0 && mayWrite && error === null ? (
        <div
          role="status"
          className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b px-6 py-2 text-sm"
        >
          <span className="min-w-0 flex-1 basis-64 text-warning-foreground">
            {summary?.pausedByPerson === true
              ? `${gt`It is paused.`} ${releasingText.waiting(heldStarts)}`
              : readsRestLater
                ? gt`Too many starts in an hour: it was paused. ${{ count: heldStarts }} starts are waiting, which is the most it keeps. The rest will be read once there is room.`
                : gt`${plural(
                    { count: heldStarts },
                    {
                      one: part`Too many starts in an hour: it was paused. ${{ count: heldStarts }} start is waiting.`,
                      other: part`Too many starts in an hour: it was paused. ${{ count: heldStarts }} starts are waiting.`,
                    },
                  )}`}
          </span>
          <Button size="xs" variant="outline" onClick={() => void toggle("drop")}>
            <T>Turn it on without them</T>
          </Button>
          <Button size="xs" onClick={() => void toggle("start")}>
            <T>Turn it on and start them</T>
          </Button>
        </div>
      ) : null}
      {/* On, but stopping on an error: said at the top, with the run a click away. */}
      {notice === "lastRun" && summary?.lastRun?.status === "stopped" ? (
        <div role="status" className="flex items-center gap-3 border-b px-6 py-2 text-sm">
          <span className="min-w-0 flex-1 text-warning-foreground">
            {(summary.lastRun.failedStep ?? "") === ""
              ? gt`It is on, but its last run stopped: a step failed.`
              : gt`It is on, but its last run stopped: the step “${{ step: summary.lastRun.failedStep ?? "" }}” failed.`}
          </span>
          {summary.lastRun.runId === undefined ? null : (
            <Button
              size="xs"
              variant="outline"
              onClick={() =>
                void navigate({
                  to: "/automations/$environmentId/$automationId/runs/$runId",
                  params: {
                    environmentId,
                    automationId: automation.id,
                    runId: summary.lastRun?.runId ?? "",
                  },
                })
              }
            >
              <T>See the run</T>
            </Button>
          )}
        </div>
      ) : null}
    </>
  );
  const lastRun =
    published.version === null || published.graph === null ? null : (
      <AutomationLastRun
        environmentId={environmentId}
        automationId={automation.id}
        graph={published.graph}
        bots={bots}
        detail={newestRun}
      />
    );
  const readOnlyNotice = (
    <>
      {newer || !mayWrite ? (
        <p role="status" className="border-b px-6 py-2 text-sm text-muted-foreground">
          {newer
            ? gt`A step of this automation comes from a newer version of Yunoo. Update Yunoo to change it.`
            : gt`This device can look at automations, not change them.`}
        </p>
      ) : null}
      <div aria-live="polite" className="sr-only">
        {announced}
      </div>
    </>
  );
  const steps = (
    <CanvasView
      canvas={canvas}
      tools={
        readOnly ? null : (
          <>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={gt`Undo`}
              disabled={moving !== null || history.past.length === 0}
              onClick={undo}
            >
              <Undo2Icon />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={gt`Redo`}
              disabled={moving !== null || history.future.length === 0}
              onClick={redo}
            >
              <Redo2Icon />
            </Button>
          </>
        )
      }
    >
      <NodeView {...canvasProps} node={root} />
      {loose.length === 0 ? null : (
        <div className="flex flex-col items-center gap-6">
          <p className="text-sm text-muted-foreground">
            <T>Nothing leads to these steps yet</T>
          </p>
          {loose.map((node) => (
            <NodeView key={node.id} {...canvasProps} node={node} />
          ))}
        </div>
      )}
    </CanvasView>
  );
  const historyPanel = showHistory ? (
    <AutomationHistory
      environmentId={environmentId}
      automationId={automation.id}
      onClose={() => props.onHistory(false)}
    />
  ) : null;
  const stepPanel =
    open === null || showHistory ? null : (
      <AutomationStepPanel
        environmentId={environmentId}
        onMakeMine={mayWrite && !moved && !away ? () => void takeOver() : null}
        called={
          theirs
            ? null
            : {
                id,
                onCall:
                  published.graph?.trigger?.type !== "webhook"
                    ? "shows"
                    : published.enabled
                      ? releasing
                        ? "follows"
                        : "starts"
                      : heldStarts > 0 && summary?.pausedByPerson !== true
                        ? "waits"
                        : "shows",
                mayWrite: mayWrite && !away,
                checksNow:
                  published.graph?.trigger?.type === "webhook"
                    ? published.graph.trigger.verifySignature === true
                    : null,
                version: published.version,
                internet: published.internet,
                onHistory: () => props.onHistory(true),
                onKeySaved: () => {
                  const problems = refusal.problems.filter(({ code }) => code !== "missingKey");
                  setRefusal(stillRefused({ ...refusal, problems }, graph, bots));
                },
              }
        }
        bots={bots}
        run={runOf(open)}
        services={automation.services}
        task={theirs ? null : task}
        graph={graph}
        selected={open}
        title={selectedTitle}
        problems={holding}
        readOnly={readOnly}
        examples={examples}
        trial={trial}
        trying={trying}
        onTry={() => void startTry()}
        onChangeTrigger={(trigger) => change({ ...graph, trigger }, "trigger")}
        fresh={fresh.has(open)}
        onChangeStep={(step) => {
          if (fresh.has(step.id)) setFresh(new Set([...fresh].filter((each) => each !== step.id)));
          change(updateStep(graph, step), `step:${step.id}`);
        }}
        moving={moving}
        onMoveStep={moveStep}
        onRemove={remove}
        onClose={() => setSelected(null)}
      />
    );
  const reviewPanel =
    proposed === undefined || !reviewing ? null : (
      <AutomationReviewPanel
        environmentId={environmentId}
        proposal={proposed.proposal}
        change={null}
        services={automation.services}
        bots={bots}
        mayWrite={mayWrite}
        busy={busy || away}
        applying={applying}
        held={
          away
            ? awayText
            : moved || conflict
              ? gt`${{ name: botName }} changed this draft since you opened it.`
              : ended
                ? endedText
                : null
        }
        error={null}
        onSelect={canvasProps.onSelect}
        onAccept={() => void apply(true)}
        onRefuse={() => void throwAway()}
        onSettled={proposed.onSettled}
        onClose={() => setShowReview(false)}
      />
    );

  const largeOf =
    open === null || showHistory || reviewing || !framed || !wide
      ? undefined
      : graph.steps.find((step) => step.id === open && ["bot", "prompt"].includes(step.type));
  // Another step or another tab closes it for good: coming back finds the steps.
  if (largeStep !== null && largeOf?.id !== largeStep) setLargeStep(null);
  const isLarge = largeOf !== undefined && largeOf.id === largeStep;
  const largeBrief =
    largeOf === undefined
      ? null
      : {
          place: isLarge ? largePlace : null,
          open: () => setLargeStep(largeOf.id),
          close: () => setLargeStep(null),
        };

  if (framed) {
    const tab = showHistory ? "runs" : reviewing ? "proposal" : "step";
    /** What a run going on or in trouble calls for shows over the steps; the rest is with the runs. */
    const isRunNews = newestRun?.run.endedAt === null || summary?.lastRun?.status === "unfinished";
    return (
      <LargeBrief value={largeBrief}>
        <AutomationPanels
          tab={tab}
          tabs={theirs ? ["proposal", "step"] : ["step", "runs"]}
          onTab={(next) => {
            if (next === "proposal") {
              setSelected(null);
              setShowReview(true);
            }
            if (next === "step" && open === null) setSelected(firstStep(graph));
            if (!theirs) props.onHistory(next === "runs");
          }}
          isSideOpen={showHistory || reviewing || open !== null}
          header={
            <>
              <h2 className="flex min-w-0 shrink font-semibold">{nameField}</h2>
              {triedOn === null ? null : (
                <span className="shrink-0 text-nd-text-muted max-md:hidden">{triedOn}</span>
              )}
              <fieldset disabled={away} className="ms-auto flex shrink-0 items-center gap-2">
                {hasChanges ? <div className="contents max-md:hidden">{applyChanges}</div> : null}
                <div className="contents max-md:hidden">{actions}</div>
                {savingAndTurnOn}
                {moreMenu}
                {onOrPaused}
              </fieldset>
            </>
          }
          side={
            tab === "runs" ? (
              <>
                {isRunNews ? null : lastRun}
                {historyPanel}
              </>
            ) : tab === "proposal" ? (
              reviewPanel
            ) : (
              (stepPanel ?? <NoStepChosen />)
            )
          }
        >
          {away ? (
            <p role="status" className="border-b px-6 py-2 text-sm text-muted-foreground">
              {awayText}
            </p>
          ) : null}
          <fieldset
            disabled={away}
            className="flex min-w-0 flex-wrap items-center gap-2 border-b border-nd-line px-3.5 py-2 empty:hidden md:hidden"
          >
            {triedOn === null ? null : <span className="font-medium">{triedOn}</span>}
            {actions}
            {hasChanges ? applyChanges : null}
          </fieldset>
          <fieldset disabled={away} className="contents">
            {banners}
          </fieldset>
          {isRunNews ? lastRun : null}
          {readOnlyNotice}
          {isLarge ? (
            <LargeBriefView
              step={largeOf}
              bots={bots}
              text={text.step(largeOf)}
              // Nothing is said of a brief that a banner says is not kept.
              saving={readOnly || conflict || unsent ? null : isTyped ? "underWay" : "done"}
              onPlace={setLargePlace}
              onClose={() => setLargeStep(null)}
            />
          ) : null}
          {/* Under a brief written large they stay as they were, scrolled where they were. */}
          <div className="relative flex min-h-0 flex-1" hidden={isLarge}>
            {steps}
          </div>
        </AutomationPanels>
      </LargeBrief>
    );
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      <WorkspacePageHeader electron={isElectron} className="relative bg-background">
        <WorkspaceBreadcrumb ariaLabel={gt`Automation breadcrumb`}>
          <WorkspaceBreadcrumbItem className="max-md:shrink-0">
            <Link
              to="/automations"
              className="flex min-w-0 items-center gap-1.5 hover:text-foreground"
            >
              <WorkflowIcon aria-hidden className="size-4 shrink-0" />
              <WorkspaceBreadcrumbText className="max-md:sr-only">
                <T>Automations</T>
              </WorkspaceBreadcrumbText>
            </Link>
          </WorkspaceBreadcrumbItem>
          <WorkspaceBreadcrumbSeparator />
          <WorkspaceBreadcrumbItem current>{nameField}</WorkspaceBreadcrumbItem>
          {triedOn === null ? null : (
            <>
              <WorkspaceBreadcrumbSeparator className="max-md:hidden" />
              <WorkspaceBreadcrumbItem current className="shrink-0 max-md:hidden">
                <WorkspaceBreadcrumbText>{triedOn}</WorkspaceBreadcrumbText>
              </WorkspaceBreadcrumbItem>
            </>
          )}
        </WorkspaceBreadcrumb>
        <div className="ms-auto flex min-w-0 items-center gap-2 max-md:shrink-0 max-md:gap-1">
          <div className="contents max-md:hidden">{actions}</div>
          {savingAndTurnOn}
          {hasChanges ? <div className="contents max-md:hidden">{applyChanges}</div> : null}
          {onOrPaused}
          {moreMenu}
        </div>
      </WorkspacePageHeader>
      <div className="flex flex-wrap items-center gap-2 border-b px-6 py-2 empty:hidden md:hidden">
        {triedOn === null ? null : <span className="text-sm font-medium">{triedOn}</span>}
        {actions}
        {hasChanges ? applyChanges : null}
      </div>
      {banners}
      {lastRun}
      {readOnlyNotice}
      <div className="relative flex min-h-0 flex-1">
        {steps}
        {historyPanel}
        {stepPanel}
        {reviewPanel}
      </div>
    </div>
  );
}

interface EditorPageProps {
  readonly environmentId: EnvironmentId;
  readonly automationId: string;
  /** The history beside the canvas, which the page's address keeps. */
  readonly showHistory: boolean;
  readonly onHistory: (open: boolean) => void;
}

/** The canvas of one automation of one machine: another one starts over, never shown as this one. */
export function AutomationEditor(props: EditorPageProps) {
  return <OpenedEditor key={draftKey(props.environmentId, props.automationId)} {...props} />;
}

/** The canvas of one automation, opened on what its server has now. */
function OpenedEditor(props: EditorPageProps) {
  const gt = useGT();
  const read = useAtomCommand(automationEnvironment.read, { reportFailure: false });
  const [opened, setOpened] = useState<{
    readonly automation: Automation;
    readonly generation: number;
  } | null>(null);
  const [failed, setFailed] = useState<"unread" | "unreadable" | "unreadableDraft" | null>(null);
  const key = draftKey(props.environmentId, props.automationId);
  // Opened from its address, the page comes up before its server is connected: it reads then.
  const connected = useConnectedEnvironmentIds().includes(props.environmentId);
  /** Read once what an earlier editor sent has its answer: never a draft the server replaced. */
  const fetchFresh = () => {
    void afterSaves(key)
      .then(() =>
        read({
          environmentId: props.environmentId,
          input: { id: AutomationId.make(props.automationId) },
        }),
      )
      .then((result) => {
        if (result._tag !== "Success") {
          const failure = squashAtomCommandFailure(result);
          return setFailed(
            canRestartAutomation(failure)
              ? "unreadableDraft"
              : isAutomationUnreadable(failure)
                ? "unreadable"
                : "unread",
          );
        }
        setOpened((current) => ({
          automation: result.value,
          generation: (current?.generation ?? 0) + 1,
        }));
      });
  };
  const reload = () => {
    setOpened(null);
    setFailed(null);
    fetchFresh();
  };
  /** Read once: a reconnection does not open it again under the person's hands. */
  const asked = useRef(false);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- reads the automation from its server each time it opens
  useEffect(() => {
    if (!connected || asked.current) return;
    asked.current = true;
    fetchFresh();
  }, [connected, fetchFresh]);
  return (
    <SidebarInset
      {...workspaceAreaProps("automation", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
      panels={opened !== null}
    >
      {opened === null ? (
        <div className="flex flex-1 items-center justify-center">
          {failed === "unreadable" || failed === "unreadableDraft" ? (
            <AutomationUnreadable
              environmentId={props.environmentId}
              automationId={props.automationId}
              onRestarted={failed === "unreadableDraft" ? reload : null}
            />
          ) : failed === "unread" ? (
            <div className="flex flex-col items-center gap-3">
              <p className="text-sm text-muted-foreground">
                {gt`This automation could not be read.`}
              </p>
              <Button size="sm" variant="outline" onClick={reload}>
                <T>Try again</T>
              </Button>
            </div>
          ) : (
            <Spinner size="lg" tone="muted" />
          )}
        </div>
      ) : (
        <Editor
          key={opened.generation}
          environmentId={props.environmentId}
          automation={opened.automation}
          onReload={reload}
          showHistory={props.showHistory}
          onHistory={props.onHistory}
        />
      )}
    </SidebarInset>
  );
}
