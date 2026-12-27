import { Link, Navigate, useNavigate } from "@tanstack/react-router";
import { squashAtomCommandFailure } from "@yunoo/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  type Automation,
  AutomationConflictError,
  AutomationGraphError,
  AutomationId,
  AutomationNotFoundError,
  type AutomationProposal,
  automationWatches,
  type EnvironmentId,
} from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { T, useGT } from "gt-react";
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
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { BotThreadLink, ownRightsIn, type StepBots, useStepBots } from "./AutomationBotStep";
import { type CardMark, CanvasView, NodeView } from "./AutomationCanvas";
import { canvasTree } from "./automationCanvas.logic";
import { Editor } from "./AutomationEditor";
import { useDroppedText, useGivenUpText } from "./automationHeld";
import { AutomationHistory } from "./AutomationHistory";
import { reviewedChange } from "./automationReview.logic";
import { AutomationReviewPanel, ProposalBot, useProposalBotName } from "./AutomationReviewPanel";
import { AutomationStepPanel, useProblemText } from "./AutomationStepPanel";
import { useStepText } from "./automationStepText";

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

/** The trail to the page, with the name of what is reviewed. */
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
  const listed = useEnvironmentQuery(automationEnvironment.list({ environmentId, input: {} })).data;
  const services = listed?.services;
  const summary = listed?.automations.find((each) => each.id === automation.id);
  const droppedText = useDroppedText();
  const givenUpText = useGivenUpText();
  const mayWrite = !useEnvironmentScopeDenied(environmentId, AuthOrchestrationOperateScope);
  const apply = useAtomCommand(automationEnvironment.applyProposal, { reportFailure: false });
  const refuse = useAtomCommand(automationEnvironment.refuseProposal, { reportFailure: false });
  const askAgain = useAskAgain(environmentId, proposal);
  const problemText = useProblemText();
  const name = useProposalBotName(bots, proposal.botId);
  const text = useStepText(services === undefined ? {} : { services }, graph, bots);
  const [selected, setSelected] = useState<string | null>(null);
  const [showReview, setShowReview] = useState(true);
  const [busy, setBusy] = useState(false);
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
  const step = graph.steps.find((each) => each.id === selected);
  const open = selected === "trigger" || step !== undefined ? selected : null;
  const { root, loose } = canvasTree(graph);

  /** What applying it gives up of what waits to start; null for nothing. */
  const lostByApplying = () => {
    // One that cannot start: the server told what its draft would give up, looking at the same.
    if (automation.published === null && summary?.cannotStart !== undefined) {
      const isAsDraft =
        automationWatches(automation.draft.graph.trigger) === automationWatches(graph.trigger);
      return !isAsDraft || summary.publishGivesUp === true
        ? givenUpText(isAsDraft && summary.publishKeepsHeld === true)
        : null;
    }
    return droppedText(summary, automation.published, graph);
  };
  const decide = async (accept: boolean) => {
    if (busy) return;
    if (!accept) {
      const confirmed = await (requestConfirmDialog(
        gt`Refuse the change ${{ name }} proposes? Your automation stays as it is.`,
        { variant: "destructive", confirmLabel: gt`Refuse` },
      ) ?? Promise.resolve(false));
      if (!confirmed) return;
    }
    // Said before, as the editor does: what waited cannot be had back.
    const lost = accept ? lostByApplying() : null;
    if (lost !== null) {
      const goes = await (requestConfirmDialog(`${gt`Apply the changes?`}\n${lost}`, {
        variant: "destructive",
        confirmLabel: gt`Apply the changes`,
      }) ?? Promise.resolve(false));
      if (!goes) return;
    }
    setBusy(true);
    setError(null);
    props.onDeciding(true);
    const result = await (accept ? apply : refuse)({
      environmentId,
      input: { id: proposal.id, stamp: proposal.stamp },
    });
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
        ? [...new Set(failure.problems.map(problemText))].join(" ")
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
  const canvasProps = {
    selected: showHistory ? null : open,
    problems: new Set(proposal.problems.map((problem) => problem.step)),
    readOnly: true,
    afterName: () => "",
    marks,
    choices: [],
    bots,
    runOf: () => null,
    textOf: ({ step: of }: { readonly step: Parameters<typeof text.step>[0] | null }) =>
      of === null ? text.trigger(graph.trigger) : text.step(of),
    nameOf: (of: Parameters<typeof text.step>[0]) => text.step(of).name,
    onSelect: select,
    onAdd: () => {},
  };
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
  return (
    <>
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
      <div className="relative flex min-h-0 flex-1">
        <CanvasView tools={null} opensWhole>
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
        {showHistory ? (
          <AutomationHistory
            environmentId={environmentId}
            automationId={automationId}
            onClose={() => props.onHistory(false)}
          />
        ) : open !== null ? (
          <AutomationStepPanel
            key={open}
            environmentId={environmentId}
            called={null}
            bots={bots}
            run={null}
            {...(services === undefined ? {} : { services })}
            graph={graph}
            selected={open}
            title={step === undefined ? text.trigger(graph.trigger).name : text.step(step).name}
            problems={proposal.problems}
            readOnly
            examples={undefined}
            trial={proposal.lastTry?.result ?? null}
            trying={false}
            onTry={() => {}}
            onChangeTrigger={() => {}}
            onChangeStep={() => {}}
            onRemove={() => {}}
            onClose={() => setSelected(null)}
          />
        ) : showReview ? (
          <AutomationReviewPanel
            environmentId={environmentId}
            proposal={proposal}
            change={change}
            services={services}
            bots={bots}
            mayWrite={mayWrite}
            busy={busy}
            held={held}
            error={error}
            onSelect={select}
            onAccept={() => void decide(true)}
            onRefuse={() => void decide(false)}
            onSettled={props.onSettled}
            onClose={() => setShowReview(false)}
          />
        ) : null}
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

  const bots = useStepBots(
    environmentId,
    seen?.graph.steps.some((step) => step.type === "bot") === true,
  );
  const name = useProposalBotName(bots, seen?.botId ?? end?.botId ?? null);
  const toItsPage = (
    <Navigate
      to="/automations/$environmentId/$automationId"
      params={{ environmentId, automationId }}
      replace
    />
  );
  const message = (said: string, action: ReactNode) => (
    <>
      <Trail
        environmentId={environmentId}
        automationId={automationId}
        name={null}
        current={seen?.name ?? gt`A proposal`}
      />
      <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
        <p role="status" className="text-sm text-muted-foreground">
          {said}
        </p>
        {action}
      </div>
    </>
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
      return failed || list.error !== null ? (
        message(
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
      ) : (
        <div className="flex flex-1 items-center justify-center">
          <Spinner size="lg" tone="muted" />
        </div>
      );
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
      return (
        <div className="flex flex-1 items-center justify-center">
          <Spinner size="lg" tone="muted" />
        </div>
      );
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
    >
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">{body}</div>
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
