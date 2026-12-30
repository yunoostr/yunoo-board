import { Link, Navigate, useNavigate } from "@tanstack/react-router";
import { onceAgreed, publishLossText } from "@yunoo/client-runtime/automation-loss";
import { squashAtomCommandFailure } from "@yunoo/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  type Automation,
  AUTOMATION_TRIGGER_ID,
  AutomationConflictError,
  AutomationGraphError,
  AutomationId,
  AutomationNotFoundError,
  type AutomationProposal,
  type EnvironmentId,
} from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { T, useGT, useMessages } from "gt-react";
import { HistoryIcon, WorkflowIcon } from "lucide-react";
import { type ReactNode, useEffect, useEffectEvent, useState } from "react";

import { requestConfirmDialog } from "~/confirmDialog";
import { isElectron } from "~/env";
import { newMessageId } from "~/lib/utils";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { automationEnvironment } from "~/state/automations";
import { useThreadShell } from "~/state/entities";
import { useConnectedEnvironmentIds } from "~/state/environments";
import { useEnvironmentQuery } from "~/state/query";
import { useEnvironmentScopeDenied } from "~/state/session";
import { threadEnvironment } from "~/state/threads";
import { useAtomCommand } from "~/state/use-atom-command";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { Button } from "../ui/button";
import { SidebarInset } from "../ui/sidebar";
import { Spinner } from "../ui/spinner";
import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
  WorkspaceBreadcrumbText,
} from "../WorkspaceBreadcrumb";
import { useAppFrame } from "../new-design/appFrameSlots";
import { AutomationHeader, AutomationPanels } from "../new-design/automations/AutomationPanels";
import { Panel } from "../new-design/Panel";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { BotThreadLink, ownRightsIn, type StepBots, useStepBots } from "./AutomationBotStep";
import type { CardMark } from "./AutomationCanvas";
import { drawnOrder } from "./automationCanvas.logic";
import { Editor } from "./AutomationEditor";
import { useLostText, useReadPublishLoss } from "./automationHeld";
import { AutomationHistory } from "./AutomationHistory";
import { useInternetText } from "./AutomationInternet";
import { useUnreadText } from "./automationUnreadText";
import { reviewedChange } from "./automationReview.logic";
import {
  openStep,
  ProposalCanvas,
  ProposalStepPanel,
  useProposalText,
} from "./AutomationProposalCanvas";
import { AutomationReviewPanel, ProposalBot, useProposalBotName } from "./AutomationReviewPanel";
import { useRefusalText } from "./AutomationStepPanel";

interface ProposalPageProps {
  readonly environmentId: EnvironmentId;
  readonly automationId: string;
  /** The history beside the canvas, which the page's address keeps. */
  readonly showHistory: boolean;
  readonly onHistory: (open: boolean) => void;
}

const isConflict = Schema.is(AutomationConflictError);
const isRefusedGraph = Schema.is(AutomationGraphError);
const isGone = Schema.is(AutomationNotFoundError);

/** The trail to the page, with the name of what is reviewed; in the new design, its own row. */
function Trail(props: {
  readonly environmentId: EnvironmentId;
  readonly automationId: string;
  /** The automation it changes; null for a new one, which has no page of its own yet. */
  readonly name: string | null;
  readonly current: string;
  readonly children?: ReactNode;
}) {
  const gt = useGT();
  const { automationId, environmentId } = props;
  if (useAppFrame() !== null) {
    return (
      <>
        <h2 className="flex min-w-0 font-semibold">
          {props.name === null ? (
            <WorkspaceBreadcrumbText>{props.current}</WorkspaceBreadcrumbText>
          ) : (
            <Link
              to="/automations/$environmentId/$automationId"
              params={{ environmentId, automationId }}
              className="min-w-0 hover:text-foreground"
            >
              <WorkspaceBreadcrumbText>{props.name}</WorkspaceBreadcrumbText>
            </Link>
          )}
        </h2>
        {props.name === null ? null : (
          <span className="flex min-w-0 text-nd-text-muted">
            <WorkspaceBreadcrumbText>{props.current}</WorkspaceBreadcrumbText>
          </span>
        )}
        <div className="ms-auto flex shrink-0 items-center gap-1 md:hidden">{props.children}</div>
      </>
    );
  }
  return (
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
        {props.name === null ? null : (
          <>
            <WorkspaceBreadcrumbSeparator />
            <WorkspaceBreadcrumbItem className="shrink">
              <Link
                to="/automations/$environmentId/$automationId"
                params={{ environmentId, automationId }}
                className="min-w-0 hover:text-foreground"
              >
                <WorkspaceBreadcrumbText>{props.name}</WorkspaceBreadcrumbText>
              </Link>
            </WorkspaceBreadcrumbItem>
          </>
        )}
        <WorkspaceBreadcrumbSeparator />
        <WorkspaceBreadcrumbItem current>
          <WorkspaceBreadcrumbText>{props.current}</WorkspaceBreadcrumbText>
        </WorkspaceBreadcrumbItem>
      </WorkspaceBreadcrumb>
      <div className="ms-auto flex shrink-0 items-center gap-1">{props.children}</div>
    </WorkspacePageHeader>
  );
}

/** Asks the bot to make its change again, in the thread it prepared it in. */
function useAskAgain(environmentId: EnvironmentId, proposal: AutomationProposal) {
  const { threadId } = proposal;
  const shell = useThreadShell(threadId === null ? null : { environmentId, threadId });
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  const askBot = useAtomCommand(automationEnvironment.askBot, { reportFailure: false });
  return async (): Promise<boolean> => {
    const text = `I changed the automation “${proposal.automation?.name ?? proposal.name}” (id ${proposal.id}) after you prepared your change, so I can no longer apply it. Start your change over from the automation as it is now, and prepare it again.`;
    if (threadId === null || shell === null) {
      const asked = await askBot({
        environmentId,
        input: { botId: proposal.botId, request: text },
      });
      return asked._tag === "Success";
    }
    const sent = await startTurn({
      environmentId,
      input: {
        threadId,
        message: { messageId: newMessageId(), role: "user", text, attachments: [] },
        modelSelection: shell.modelSelection,
        runtimeMode: shell.runtimeMode,
        interactionMode: shell.interactionMode,
        createdAt: new Date().toISOString(),
      },
    });
    return sent._tag === "Success";
  };
}

/** A change to an automation, on its canvas: looked at, applied or refused, never edited. */
function ChangeReview(
  props: ProposalPageProps & {
    readonly proposal: AutomationProposal;
    readonly automation: Automation;
    readonly bots: StepBots;
    /** Its bot changed it since it was read. */
    readonly moved: boolean;
    readonly asked: boolean;
    readonly onAsked: () => void;
    readonly onDeciding: (deciding: boolean) => void;
    readonly onReload: () => void;
    /** What it needs is read again, under the same proposal. */
    readonly onSettled: () => void;
  },
) {
  const gt = useGT();
  const navigate = useNavigate();
  const { automation, automationId, bots, environmentId, proposal, showHistory } = props;
  const { graph } = proposal;
  const framed = useAppFrame() !== null;
  const listed = useEnvironmentQuery(automationEnvironment.list({ environmentId, input: {} })).data;
  const services = listed?.services;
  const summary = listed?.automations.find((each) => each.id === automation.id);
  const lostText = useLostText();
  const readLoss = useReadPublishLoss(environmentId);
  const messages = useMessages();
  const unreadText = useUnreadText();
  const internetText = useInternetText(environmentId);
  const mayWrite = !useEnvironmentScopeDenied(environmentId, AuthOrchestrationOperateScope);
  const apply = useAtomCommand(automationEnvironment.applyProposal, { reportFailure: false });
  const refuse = useAtomCommand(automationEnvironment.refuseProposal, { reportFailure: false });
  const askAgain = useAskAgain(environmentId, proposal);
  const refusalText = useRefusalText();
  const { nameOf } = useProposalText(proposal, services, bots);
  const name = useProposalBotName(bots, proposal.botId);
  const [selected, setSelected] = useState<string | null>(null);
  const [showReview, setShowReview] = useState(true);
  const [busy, setBusy] = useState(false);
  /** Sent to be applied: it waits for a start under way, which can take many seconds. */
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const change = reviewedChange(proposal, ownRightsIn(bots));
  const marks = new Map(
    [...(proposal.isStale ? [] : change.marks)].map(([id, { by, kind }]): [string, CardMark] => [
      id,
      {
        kind,
        label:
          kind === "added"
            ? by === "bot"
              ? gt`Added by ${{ name }}`
              : gt`Added by you`
            : by === "bot"
              ? gt`Changed by ${{ name }}`
              : gt`Changed by you`,
      },
    ]),
  );
  const open = openStep(proposal, selected);

  const decide = async (accept: boolean) => {
    if (busy) return;
    if (!accept) {
      const confirmed = await (requestConfirmDialog(
        gt`Refuse the change ${{ name }} proposes? Your automation stays as it is.`,
        { variant: "destructive", confirmLabel: gt`Refuse` },
      ) ?? Promise.resolve(false));
      if (!confirmed) return;
    }
    const { id, stamp } = proposal;
    const applyIt = async () => {
      const [reach, agreed] = await Promise.all([
        internetText(automation, graph, true),
        readLoss?.({ id, stamp }),
      ]);
      // Said before, as the editor does: what waited cannot be had back.
      const lost =
        agreed !== undefined
          ? publishLossText(agreed, messages)
          : lostText({
              summary,
              published: automation.published,
              listed: automation.draft.graph.trigger,
              next: graph,
            });
      // What replaces a version nobody can read is always asked: a newer Yunoo may still read it.
      const replaced =
        automation.publishedVersion !== null && automation.published === null
          ? [
              unreadText.updateFirst,
              gt`The version that was running can no longer be read: this change takes its place.`,
            ]
          : [];
      return onceAgreed({
        costs: [...replaced, lost, reach].filter(Boolean).join("\n") || null,
        agreed,
        resolve: messages,
        ask: async (costs) => {
          setBusy(false);
          const goes = await (requestConfirmDialog(`${gt`Apply the changes?`}\n${costs}`, {
            variant: "destructive",
            confirmLabel: gt`Apply the changes`,
          }) ?? Promise.resolve(false));
          setBusy(goes);
          return goes;
        },
        send: async (given) => {
          setError(null);
          props.onDeciding(true);
          setApplying(true);
          const applied = await apply({
            environmentId,
            input: { id, stamp, ...(given === undefined ? {} : { agreed: given }) },
          }).finally(() => setApplying(false));
          if (applied._tag !== "Success") props.onDeciding(false);
          return applied;
        },
      });
    };
    const refuseIt = () => {
      setError(null);
      props.onDeciding(true);
      return refuse({ environmentId, input: { id, stamp } });
    };
    setBusy(true);
    const result = await (accept ? applyIt() : refuseIt());
    if (result === null) return;
    if (result._tag === "Success") {
      return void navigate({
        to: "/automations/$environmentId/$automationId",
        params: { environmentId, automationId },
        replace: true,
      });
    }
    setBusy(false);
    props.onDeciding(false);
    const failure = squashAtomCommandFailure(result);
    // What changed meanwhile shows with the new read: nothing was applied.
    if (isConflict(failure) || isGone(failure)) {
      props.onSettled();
      return setError(gt`It changed meanwhile: nothing was done.`);
    }
    setError(
      isRefusedGraph(failure) && failure.problems.length > 0
        ? refusalText(proposal.graph, [...proposal.problems, ...failure.problems], nameOf)
        : accept
          ? gt`It could not be applied.`
          : gt`It could not be refused.`,
    );
  };

  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- the window's Escape closes the panel
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setSelected(null);
      if (showHistory) props.onHistory(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  const select = (id: string) => {
    setSelected(id);
    if (showHistory) props.onHistory(false);
  };
  const shown = { environmentId, proposal, services, bots };
  const held = props.moved ? (
    <span className="flex flex-wrap items-center gap-2">
      <span className="min-w-0 flex-1 basis-40">
        {gt`${{ name }} changed this proposal since you opened it.`}
      </span>
      <Button size="xs" variant="outline" onClick={props.onReload}>
        <T>See the new one</T>
      </Button>
    </span>
  ) : proposal.isStale ? (
    <span className="flex flex-col items-start gap-2">
      <span>
        {props.asked
          ? gt`You asked ${{ name }} to make it again. The new one will show here.`
          : gt`You changed this automation since ${{ name }} prepared this. It has to be made again before it can be applied.`}
      </span>
      {props.asked || !mayWrite ? null : (
        <Button
          size="xs"
          variant="outline"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setError(null);
            const sent = await askAgain();
            setBusy(false);
            if (sent) props.onAsked();
            else setError(gt`${{ name }} could not be asked. Try again.`);
          }}
        >
          {gt`Ask ${{ name }} to make it again`}
        </Button>
      )}
    </span>
  ) : null;
  const trail = (
    <Trail
      environmentId={environmentId}
      automationId={automationId}
      name={automation.name}
      current={gt`Change proposed by ${{ name }}`}
    >
      {showReview && open === null && !showHistory ? null : (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            select("");
            setShowReview(true);
          }}
        >
          <ProposalBot bots={bots} botId={proposal.botId} size={18} />
          <span className="max-lg:sr-only">{gt`${{ name }}'s proposal`}</span>
        </Button>
      )}
      <Button
        variant="ghost"
        size="sm"
        aria-pressed={showHistory}
        onClick={() => props.onHistory(!showHistory)}
      >
        <HistoryIcon />
        <span className="max-md:sr-only">
          <T>History</T>
        </span>
      </Button>
    </Trail>
  );
  const canvas = (
    <ProposalCanvas
      {...shown}
      selected={showHistory ? null : open}
      marks={marks}
      onSelect={select}
    />
  );
  const side = showHistory ? (
    <AutomationHistory
      environmentId={environmentId}
      automationId={automationId}
      onClose={() => props.onHistory(false)}
    />
  ) : open !== null ? (
    <ProposalStepPanel {...shown} selected={open} onClose={() => setSelected(null)} />
  ) : showReview || framed ? (
    <AutomationReviewPanel
      environmentId={environmentId}
      proposal={proposal}
      change={change}
      services={services}
      bots={bots}
      mayWrite={mayWrite}
      busy={busy}
      applying={applying}
      held={held}
      error={error}
      onSelect={select}
      onAccept={() => void decide(true)}
      onRefuse={() => void decide(false)}
      onSettled={props.onSettled}
      onClose={() => setShowReview(false)}
    />
  ) : null;
  if (framed) {
    return (
      <AutomationPanels
        tab={showHistory ? "runs" : open === null ? "proposal" : "step"}
        tabs={["proposal", "step", "runs"]}
        onTab={(tab) => {
          if (tab === "runs") return props.onHistory(true);
          select(tab === "step" ? (open ?? drawnOrder(graph)[1] ?? AUTOMATION_TRIGGER_ID) : "");
          setShowReview(true);
        }}
        isSideOpen={showHistory || open !== null || showReview}
        header={trail}
        side={side}
      >
        <div className="relative flex min-h-0 flex-1">{canvas}</div>
      </AutomationPanels>
    );
  }
  return (
    <>
      {trail}
      <div className="relative flex min-h-0 flex-1">
        {canvas}
        {side}
      </div>
    </>
  );
}

/** What a bot prepared for its owner, a new automation or a change to one, before they decide. */
export function AutomationProposalPage(props: ProposalPageProps) {
  return <OpenedProposal key={`${props.environmentId}/${props.automationId}`} {...props} />;
}

function OpenedProposal(props: ProposalPageProps) {
  const gt = useGT();
  const { automationId, environmentId } = props;
  const read = useAtomCommand(automationEnvironment.readProposal, { reportFailure: false });
  const list = useEnvironmentQuery(automationEnvironment.proposals({ environmentId, input: {} }));
  const services = useEnvironmentQuery(automationEnvironment.list({ environmentId, input: {} }));
  const connected = useConnectedEnvironmentIds().includes(environmentId);
  const [opened, setOpened] = useState<{
    readonly proposal: AutomationProposal;
    /** Moves when another version is put on screen. */
    readonly generation: number;
  } | null>(null);
  const [failed, setFailed] = useState(false);
  /** This window is deciding, or made the draft its owner's: what ends here is no news to it. */
  const [deciding, setDeciding] = useState(false);
  const [asked, setAsked] = useState(false);
  /** Something typed on the canvas of a new one is not saved: it is not taken away with it. */
  const [isTyped, setIsTyped] = useState(false);
  const live = list.data?.proposals.find((each) => each.id === automationId);
  const seen = opened?.proposal;
  const moved = seen !== undefined && live !== undefined && live.stamp !== seen.stamp;
  const end =
    live === undefined
      ? list.data?.ended.find(
          (each) => each.id === automationId && (seen === undefined || each.at >= seen.createdAt),
        )
      : undefined;

  /** Reads it as it is now; `swap` puts another version on screen, else only the same one is. */
  const fetchFresh = (swap: boolean): Promise<boolean> =>
    read({ environmentId, input: { id: AutomationId.make(automationId) } }).then((result) => {
      if (result._tag !== "Success") {
        // Decided or taken back meanwhile: the list says which.
        if (!isGone(squashAtomCommandFailure(result))) setFailed(true);
        return false;
      }
      setFailed(false);
      if (swap) setAsked(false);
      setOpened((now) =>
        now === null || swap
          ? { proposal: result.value, generation: (now?.generation ?? 0) + 1 }
          : now.proposal.stamp === result.value.stamp
            ? { ...now, proposal: result.value }
            : now,
      );
      return true;
    });
  const follow = useEffectEvent(fetchFresh);
  const liveKey =
    live === undefined ? null : `${live.stamp} ${live.updatedAt} ${String(live.isStale)}`;
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- reads the proposal from its server each time its bot or its owner moves it
  useEffect(() => {
    if (!connected || liveKey === null) return;
    void follow(false);
  }, [connected, liveKey]);

  const bots = useStepBots(environmentId, seen?.graph.steps ?? null);
  const name = useProposalBotName(bots, seen?.botId ?? end?.botId ?? null);
  const toItsPage = (
    <Navigate
      to="/automations/$environmentId/$automationId"
      params={{ environmentId, automationId }}
      replace
    />
  );
  const framed = useAppFrame() !== null;
  const trail = (
    <Trail
      environmentId={environmentId}
      automationId={automationId}
      name={null}
      current={seen?.name ?? gt`A proposal`}
    />
  );
  const inPanel = (content: ReactNode) =>
    framed ? (
      <Panel className="flex-1 max-md:rounded-none max-md:border-0">{content}</Panel>
    ) : (
      content
    );
  const message = (said: string, action: ReactNode) =>
    inPanel(
      <>
        {framed ? <AutomationHeader>{trail}</AutomationHeader> : trail}
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
          <p role="status" className="text-sm text-muted-foreground">
            {said}
          </p>
          {action}
        </div>
      </>,
    );
  const loading = inPanel(
    <div className="flex flex-1 items-center justify-center">
      <Spinner size="lg" tone="muted" />
    </div>,
  );
  const toList = (
    <Button size="sm" variant="outline" render={<Link to="/automations" />}>
      <T>See the automations</T>
    </Button>
  );

  const hasEnded = !deciding && list.data !== null && live === undefined;
  const body = ((): ReactNode => {
    if (hasEnded && !(isTyped && opened?.proposal.automation === null)) {
      if (end !== undefined && (end.outcome === "applied" || end.outcome === "kept")) {
        return toItsPage;
      }
      if (end !== undefined) return message(gt`What ${{ name }} prepared was refused.`, toList);
      const thread = seen?.threadId ?? null;
      return seen === undefined
        ? message(gt`There is nothing to review here any more.`, toList)
        : message(
            asked
              ? gt`${{ name }} is making it again. It will show here once it is ready.`
              : gt`${{ name }} took it back, or the automation it changes was deleted.`,
            <span className="flex items-center gap-4">
              {thread === null ? null : (
                <BotThreadLink
                  thread={{ environmentId, threadId: thread }}
                  className="text-muted-foreground"
                >
                  {gt`Open the thread of ${{ name }}`}
                </BotThreadLink>
              )}
              {toList}
            </span>,
          );
    }
    if (opened === null) {
      return failed || list.error !== null
        ? message(
            gt`This proposal could not be read.`,
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                list.refresh();
                void fetchFresh(true);
              }}
            >
              <T>Try again</T>
            </Button>,
          )
        : loading;
    }
    const { proposal, generation } = opened;
    if (proposal.automation !== null) {
      return (
        <ChangeReview
          key={generation}
          {...props}
          proposal={proposal}
          automation={proposal.automation}
          bots={bots}
          moved={moved}
          asked={asked}
          onAsked={() => setAsked(true)}
          onDeciding={setDeciding}
          onReload={() => void fetchFresh(true)}
          onSettled={() => void fetchFresh(false)}
        />
      );
    }
    // Its canvas needs to know which services its projects use: opened before, it would name none.
    if (services.data === null && services.error === null) {
      return loading;
    }
    return (
      <Editor
        key={generation}
        environmentId={environmentId}
        automation={draftOf(proposal, services.data?.services)}
        proposed={{
          proposal,
          moved,
          onDeciding: setDeciding,
          ended: hasEnded,
          onTyped: setIsTyped,
          onReview: async () => {
            const isRead = await fetchFresh(true);
            // Another proposal is on screen: what comes of it is news again.
            if (isRead) setDeciding(false);
            return isRead;
          },
          onSettled: () => void fetchFresh(false),
        }}
        onReload={() => void fetchFresh(true)}
        showHistory={props.showHistory}
        onHistory={props.onHistory}
      />
    );
  })();

  return (
    <SidebarInset
      {...workspaceAreaProps("automation-proposal", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
      panels
    >
      {framed ? (
        body
      ) : (
        <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">{body}</div>
      )}
    </SidebarInset>
  );
}

/** A new automation as the editor opens one: what it is once kept, off and never published. */
const draftOf = (proposal: AutomationProposal, services: Automation["services"]): Automation => ({
  id: proposal.id,
  name: proposal.name,
  enabled: false,
  publishedVersion: null,
  createdAt: proposal.createdAt,
  updatedAt: proposal.updatedAt,
  draft: {
    graph: proposal.graph,
    problems: proposal.problems,
    revision: 0,
    updatedAt: proposal.updatedAt,
  },
  published: null,
  ...(services === undefined ? {} : { services }),
});
