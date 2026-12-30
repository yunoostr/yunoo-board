import { useAtomValue } from "@effect/atom-react";
import { useNavigate } from "@tanstack/react-router";
import { scopeThreadRef } from "@yunoo/client-runtime/environment";
import { thrownErrorMessage } from "@yunoo/client-runtime/errors";
import { threadRuntimeIsActive } from "@yunoo/client-runtime/state/models";
import { isInOpenSpace, spaceRefOfBot } from "@yunoo/client-runtime/state/open-space";
import { squashAtomCommandFailure } from "@yunoo/client-runtime/state/runtime";
import {
  AUTOMATION_LIMITS,
  type AutomationId,
  type AutomationProposal,
  type Bot,
  type BotId,
  type EnvironmentId,
  type ThreadId,
} from "@yunoo/contracts";
import { T, useGT, useMessages } from "gt-react";
import { type ReactNode, useState } from "react";

import { requestConfirmDialog } from "~/confirmDialog";
import { cn } from "~/lib/utils";
import { automationEnvironment, useThreadProposals } from "~/state/automations";
import { useBotsOf } from "~/state/bots";
import { useQuietThreadShell } from "~/state/entities";
import { useEnvironmentQuery } from "~/state/query";
import { useSpaceView } from "~/state/spaces";
import { environmentThreadDetails, threadEnvironment } from "~/state/threads";
import { useAtomCommand } from "~/state/use-atom-command";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { SimpleThread, SKILL_CHAT_FORM } from "../atelier/SimpleThread";
import { AskBotDialog } from "../bots/AskBotDialog";
import { Button } from "../ui/button";
import { Dialog, DialogFooter, DialogHeader, DialogPopup, DialogTitle } from "../ui/dialog";
import { useStepBots } from "./AutomationBotStep";
import {
  openStep,
  ProposalCanvas,
  ProposalStepPanel,
  useLiveProposal,
  useProposalText,
} from "./AutomationProposalCanvas";
import { TurnOnDialog, useOpenReview } from "./AutomationTurnOn";
import { useTriedLine } from "./automationTryText";

/** The bot's thread the window talks in. */
interface AskedThread {
  readonly botId: BotId;
  readonly threadId: ThreadId;
}

/**
 * "Create with a bot": which bot and what to automate, then its thread beside what it draws. The
 * thread and the draft are the real ones: closing the window keeps both.
 */
export function AutomationWithBot(props: {
  readonly environmentId: EnvironmentId;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId, onClose } = props;
  const { bots } = useBotsOf(environmentId);
  const view = useSpaceView();
  const here = bots.filter((bot) =>
    isInOpenSpace(view, spaceRefOfBot(view, environmentId, bot.id)),
  );
  const askBot = useAtomCommand(automationEnvironment.askBot, { reportFailure: false });
  const [asked, setAsked] = useState<AskedThread | null>(null);
  if (asked !== null) {
    return (
      <DrawingWindow
        environmentId={environmentId}
        asked={asked}
        bot={bots.find((each) => each.id === asked.botId)}
        onClose={onClose}
      />
    );
  }
  return (
    <AskBotDialog
      environmentId={environmentId}
      // What it makes shows where the bot is. A space without a bot borrows one.
      bots={here.length > 0 ? here : bots}
      botId={null}
      title={<T>Create with a bot</T>}
      description={
        <T>
          It asks its questions, draws the automation and tries it, writing nothing in your apps.
        </T>
      }
      label={<T>What you want to automate</T>}
      placeholder={gt`When an issue comes in, study it. If something is missing, ask on the issue. Otherwise, sort it and tell me.`}
      maxLength={AUTOMATION_LIMITS.request}
      onClose={onClose}
      onStart={async (botId, request) => {
        const result = await askBot({ environmentId, input: { botId, request } });
        if (result._tag !== "Success") {
          return (
            thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`Something went wrong.`
          );
        }
        setAsked({ botId, threadId: result.value.threadId });
        return null;
      }}
    />
  );
}

function DrawingWindow(props: {
  readonly environmentId: EnvironmentId;
  readonly asked: AskedThread;
  readonly bot: Bot | undefined;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const { asked, bot, environmentId, onClose } = props;
  const name = bot?.name ?? gt`A bot`;
  const threadRef = scopeThreadRef(environmentId, asked.threadId);
  const shell = useQuietThreadShell(threadRef);
  const pending = useAtomValue(environmentThreadDetails.pendingRequestsAtom(threadRef));
  const { ended, waiting } = useThreadProposals(threadRef);
  const [live] = waiting;
  const { failed, proposal, retry } = useLiveProposal(environmentId, live);
  const services = useEnvironmentQuery(automationEnvironment.list({ environmentId, input: {} }))
    .data?.services;
  const bots = useStepBots(environmentId, proposal?.graph.steps ?? null);
  const review = useOpenReview(environmentId);
  const interrupt = useOrchestrationCommand(threadEnvironment.interruptTurn, {
    reportFailure: false,
  });
  const refuse = useAtomCommand(automationEnvironment.refuseProposal, { reportFailure: false });
  const [selected, setSelected] = useState<string | null>(null);
  const [isTurningOn, setIsTurningOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const asks = (pending?.userInputs.length ?? 0) + (pending?.approvals.length ?? 0) > 0;
  // Just asked, its thread may not be known here yet: it is at work all the same.
  const isWorking = shell === null || threadRuntimeIsActive(shell.runtime);
  const open = proposal === null ? null : openStep(proposal, selected);
  /** Decided from another window, or on its own canvas: what is drawn here is past. */
  const end = live === undefined ? ended[0] : undefined;

  const toAutomation = (automationId: AutomationId) =>
    void navigate({
      to: "/automations/$environmentId/$automationId",
      params: { environmentId, automationId },
    });
  /** Stops the bot, and throws away what it drew once that was asked. */
  const cancel = async () => {
    if (busy) return;
    if (live !== undefined) {
      const confirmed = await (requestConfirmDialog(
        gt`Throw “${{ name: live.name }}” away?
Close the window instead to keep it: it waits for you in the list.`,
        { variant: "destructive", confirmLabel: gt`Throw away` },
      ) ?? Promise.resolve(false));
      if (!confirmed) return;
    }
    setBusy(true);
    setProblem(null);
    // Always: what is known here of its work can be late, or leave out what runs behind it.
    const stopped = await interrupt({ environmentId, input: { threadId: asked.threadId } });
    if (stopped._tag !== "Success") {
      setBusy(false);
      return setProblem(gt`${{ name }} could not be stopped. Try again.`);
    }
    if (live !== undefined) {
      const thrown = await refuse({ environmentId, input: { id: live.id, stamp: live.stamp } });
      if (thrown._tag !== "Success") {
        setBusy(false);
        return setProblem(gt`${{ name }} changed it meanwhile: it was not thrown away.`);
      }
    }
    onClose();
  };

  const cancelButton = (
    <Button variant="ghost" disabled={busy} onClick={() => void cancel()}>
      <T>Cancel</T>
    </Button>
  );
  const actions = ((): ReactNode => {
    if (end !== undefined && !isWorking) {
      return end.outcome === "refused" ? (
        <Button variant="outline" onClick={onClose}>
          {gt({ context: "button, closes the dialog" })`Close`}
        </Button>
      ) : (
        <Button onClick={() => toAutomation(end.id)}>
          <T>See the automation</T>
        </Button>
      );
    }
    if (isWorking && !asks) {
      return (
        <>
          {cancelButton}
          <Button variant="outline" onClick={onClose}>
            <T>See it when it is ready</T>
          </Button>
        </>
      );
    }
    if (live === undefined || asks) {
      return (
        <>
          {cancelButton}
          <Button type="submit" form={SKILL_CHAT_FORM}>
            <T>Send</T>
          </Button>
        </>
      );
    }
    return (
      <>
        {cancelButton}
        {live.isNew ? (
          <>
            <Button variant="outline" onClick={() => review(live.id)}>
              <T>Open in the canvas</T>
            </Button>
            <Button
              // What is turned on is what is drawn here.
              disabled={busy || proposal?.stamp !== live.stamp}
              onClick={() => setIsTurningOn(true)}
            >
              <T>Turn on</T>
            </Button>
          </>
        ) : (
          // A change to an automation is applied where what it changes shows.
          <Button onClick={() => review(live.id)}>
            {gt({ context: "verb, reads what a bot proposes" })`Review`}
          </Button>
        )}
      </>
    );
  })();

  return (
    <Dialog
      open
      onOpenChange={(isOpen, { reason }) => {
        if (isOpen) return;
        // Escape closes the step before the window.
        if (reason === "escape-key" && open !== null) setSelected(null);
        else onClose();
      }}
    >
      <DialogPopup className="h-[calc(100dvh-4rem)] sm:max-w-[1280px]">
        <DialogHeader>
          <DialogTitle>{gt`Create with ${{ name }}`}</DialogTitle>
        </DialogHeader>
        {/* Not a DialogPanel: its scroll area has no height for the canvas to fill. */}
        <div className="relative flex min-h-0 flex-1 flex-col gap-4 px-6 pt-1 pb-1 lg:flex-row lg:gap-6">
          {/* Stacked, an open step takes the room of both. */}
          <div
            className={cn(
              "flex min-h-0 flex-1 flex-col lg:w-96 lg:flex-none",
              open !== null && "max-lg:hidden",
            )}
          >
            <SimpleThread
              environmentId={environmentId}
              threadRef={threadRef}
              bot={bot}
              reply
              nothingMade={live === undefined && end === undefined}
              working={
                live !== undefined && proposal?.lastTry === null
                  ? gt`Drawing the steps…`
                  : gt`Working on it…`
              }
            />
          </div>
          <section
            aria-label={gt`The automation`}
            className={cn(
              "flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-2xl border bg-background",
              proposal === null && "max-lg:hidden",
            )}
          >
            {proposal === null ? (
              <EmptyCanvas failed={failed} onRetry={retry} />
            ) : (
              <>
                <TryLine
                  proposal={proposal}
                  nameServices={services}
                  bots={bots}
                  said={
                    end === undefined
                      ? null
                      : end.outcome === "refused"
                        ? gt`It was thrown away.`
                        : end.outcome === "kept"
                          ? gt`It is your draft now: ${{ name }} no longer changes it.`
                          : gt`It was applied.`
                  }
                />
                <div
                  className={cn(
                    "flex min-h-0 flex-1",
                    open !== null &&
                      "max-lg:[&>aside]:w-full max-lg:[&>aside]:border-l-0 max-lg:[&>:first-child]:hidden",
                  )}
                >
                  <ProposalCanvas
                    // Drawn again whole as steps come and are tried: they are all in view.
                    key={`${proposal.id} ${proposal.graph.steps.length} ${proposal.lastTry?.at ?? ""}`}
                    environmentId={environmentId}
                    proposal={proposal}
                    services={services}
                    bots={bots}
                    selected={open}
                    trial={proposal.lastTry?.result ?? null}
                    onSelect={setSelected}
                    isSmallOnPhone
                  />
                  {open === null ? null : (
                    <ProposalStepPanel
                      environmentId={environmentId}
                      proposal={proposal}
                      services={services}
                      bots={bots}
                      selected={open}
                      onClose={() => setSelected(null)}
                    />
                  )}
                </div>
              </>
            )}
          </section>
        </div>
        <DialogFooter variant="bare" className="items-center">
          {problem === null ? null : (
            <p role="alert" className="me-auto text-sm text-destructive-foreground">
              {problem}
            </p>
          )}
          {actions}
        </DialogFooter>
        {isTurningOn ? (
          <TurnOnDialog
            environmentId={environmentId}
            proposal={live === undefined ? null : proposal}
            services={services}
            bots={bots}
            onClose={() => setIsTurningOn(false)}
            onDone={toAutomation}
          />
        ) : null}
      </DialogPopup>
    </Dialog>
  );
}

/** Before anything is drawn. */
function EmptyCanvas(props: { readonly failed: boolean; readonly onRetry: () => void }) {
  return (
    <div
      className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center text-sm text-muted-foreground"
      style={{
        backgroundImage: "radial-gradient(var(--color-border) 1px, transparent 1px)",
        backgroundSize: "20px 20px",
      }}
    >
      {props.failed ? (
        <>
          <p role="alert">
            <T>What it drew could not be read.</T>
          </p>
          <Button size="sm" variant="outline" onClick={props.onRetry}>
            <T>Try again</T>
          </Button>
        </>
      ) : (
        <p>
          <T>The automation is drawn here.</T>
        </p>
      )}
    </div>
  );
}

/** Over the canvas: the bot's try, or how the draft ended. */
function TryLine(props: {
  readonly proposal: AutomationProposal;
  readonly nameServices: Parameters<typeof useProposalText>[1];
  readonly bots: Parameters<typeof useProposalText>[2];
  readonly said: string | null;
}) {
  const { proposal } = props;
  const { nameOf } = useProposalText(proposal, props.nameServices, props.bots);
  const line = useTriedLine(nameOf)(proposal.lastTry?.result ?? null);
  return (
    <p
      role="status"
      className={cn(
        "border-b px-5 py-3 text-sm",
        props.said === null && line.warns ? "text-warning-foreground" : "text-muted-foreground",
      )}
    >
      {props.said ?? line.text}
    </p>
  );
}
