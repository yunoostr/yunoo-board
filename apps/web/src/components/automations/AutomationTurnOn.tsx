import { useNavigate } from "@tanstack/react-router";
import { squashAtomCommandFailure } from "@yunoo/client-runtime/state/runtime";
import {
  type Automation,
  AutomationConflictError,
  type AutomationGraph,
  AutomationGraphError,
  type AutomationId,
  AutomationNotFoundError,
  type AutomationProposal,
  EMPTY_AUTOMATION_GRAPH,
  type EnvironmentId,
} from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { T, useGT } from "gt-react";
import { useState } from "react";

import { automationEnvironment } from "~/state/automations";
import { useEnvironmentQuery } from "~/state/query";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { ownRightsIn, type StepBots } from "./AutomationBotStep";
import { useProposalText } from "./AutomationProposalCanvas";
import { type ToldChain, type ToldPath, wholeAutomation } from "./automationReview.logic";
import {
  Changes,
  EmptyInfos,
  Section,
  useProposalBotName,
  useProposalNeeds,
} from "./AutomationReviewPanel";
import { useProblemText, useRefusalText } from "./AutomationStepPanel";
import { servicePresentation } from "./automationStepText";

const isConflict = Schema.is(AutomationConflictError);
const isGone = Schema.is(AutomationNotFoundError);
const isRefusedGraph = Schema.is(AutomationGraphError);

/** Opens what a bot prepared on its canvas, where it is reviewed whole. */
export function useOpenReview(environmentId: EnvironmentId) {
  const navigate = useNavigate();
  return (automationId: AutomationId) =>
    void navigate({
      to: "/automations/$environmentId/$automationId/proposal",
      params: { environmentId, automationId },
    });
}

type RowsProps = Omit<Parameters<typeof Changes>[0], "changes">;

/** Steps in the order they run, with those of each answer under it. */
function Chain(
  props: RowsProps & { readonly chain: ToldChain; readonly nameOf: (id: string) => string },
) {
  const gt = useGT();
  const { chain, nameOf, ...rows } = props;
  const nextOf = (path: ToldPath) =>
    path.kind === "chain" ? (
      <Chain {...rows} nameOf={nameOf} chain={path.chain} />
    ) : (
      <p className="py-1 text-sm text-muted-foreground">
        {path.kind === "joins"
          ? gt`Goes on with “${{ name: nameOf(path.step.id) }}”`
          : gt`It stops there.`}
      </p>
    );
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <Changes {...rows} changes={chain.rows} />
      {chain.next.map((path) => {
        const { branch, from } = path.place;
        if (branch === undefined) return <div key="next">{nextOf(path)}</div>;
        const name = nameOf(from);
        const title =
          branch === "yes" ? gt`After a “Yes” to “${{ name }}”` : gt`After a “No” to “${{ name }}”`;
        return (
          <section key={branch} aria-label={title} className="border-s-2 ps-4">
            <h4 className="text-sm font-medium wrap-anywhere">{title}</h4>
            {nextOf(path)}
          </section>
        );
      })}
    </div>
  );
}

/** Everything a new automation does, where no canvas shows it. */
function WholeAutomation(
  props: Omit<RowsProps, "before" | "after" | "shown" | "onSelect"> & {
    readonly graph: AutomationGraph;
    readonly nameOf: (id: string) => string;
  },
) {
  const { bots, graph, nameOf, services } = props;
  const { chain, loose, whole } = wholeAutomation(graph, ownRightsIn(bots));
  const rows: RowsProps = {
    before: EMPTY_AUTOMATION_GRAPH,
    after: graph,
    shown: EMPTY_AUTOMATION_GRAPH,
    services,
    bots,
    onSelect: null,
    isWhole: true,
  };
  return (
    <>
      <Chain {...rows} nameOf={nameOf} chain={chain} />
      {loose.length === 0 ? null : (
        <div className="flex flex-col gap-2 border-t pt-3">
          <p className="text-sm font-medium text-warning-foreground">
            <T>Nothing leads to these steps yet</T>
          </p>
          {loose.map((each) => (
            <Chain key={loose.indexOf(each)} {...rows} nameOf={nameOf} chain={each} />
          ))}
        </div>
      )}
      {whole.length === 0 ? null : <Changes {...rows} changes={whole} />}
    </>
  );
}

/**
 * Before a new automation is turned on away from its canvas: what starts it, what each step does,
 * where, and what its bots may do. What was read here is what is turned on, or nothing is.
 */
export function TurnOnDialog(props: {
  readonly environmentId: EnvironmentId;
  /** The draft as it is now; null once it was decided. */
  readonly proposal: AutomationProposal | null;
  readonly services: Automation["services"];
  readonly bots: StepBots;
  readonly onClose: () => void;
  readonly onDone: (id: AutomationId) => void;
}) {
  const [read, setRead] = useState(props.proposal);
  if (read === null) return null;
  return (
    <TurnOn
      key={read.stamp}
      {...props}
      read={read}
      // The next one is read before it can be turned on.
      onReadAgain={() => setRead(props.proposal)}
    />
  );
}

function TurnOn(
  props: Parameters<typeof TurnOnDialog>[0] & {
    readonly read: AutomationProposal;
    readonly onReadAgain: () => void;
  },
) {
  const gt = useGT();
  const { bots, environmentId, read, services } = props;
  const apply = useAtomCommand(automationEnvironment.applyProposal, { reportFailure: false });
  const setEnabled = useAtomCommand(automationEnvironment.setEnabled, { reportFailure: false });
  // How the automations are, told where its owner decided on this one: read again as it moves.
  const { refresh: readList } = useEnvironmentQuery(
    automationEnvironment.list({ environmentId, input: {} }),
  );
  const review = useOpenReview(environmentId);
  const problemText = useProblemText();
  const refusalText = useRefusalText();
  const name = useProposalBotName(bots, read.botId);
  const { nameOf } = useProposalText(read, services, bots);
  const { accounts, problems } = useProposalNeeds(environmentId, read, services);
  const [busy, setBusy] = useState(false);
  /** Applied from here: only turning it on is left. */
  const [applied, setApplied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const missing = [
    ...accounts
      .filter(({ connection }) => connection === "disconnected")
      .map(
        ({ service }) =>
          gt`${{ service: servicePresentation(service).providerName }} is not connected`,
      ),
    ...problems.map((problem) =>
      problem.step === ""
        ? problemText(problem)
        : gt`${{ name: nameOf(problem.step) }}: ${{ problem: problemText(problem) }}`,
    ),
  ];
  const isChecking = accounts.some(({ connection }) => connection === "checking");
  const isEnded = props.proposal === null && !applied && !busy;
  const hasMoved = props.proposal !== null && props.proposal.stamp !== read.stamp;

  const turnOn = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    if (!applied) {
      const done = await apply({ environmentId, input: { id: read.id, stamp: read.stamp } });
      if (done._tag !== "Success") {
        setBusy(false);
        const failure = squashAtomCommandFailure(done);
        return setError(
          isConflict(failure) || isGone(failure)
            ? gt`It changed meanwhile: nothing was done.`
            : isRefusedGraph(failure) && failure.problems.length > 0
              ? refusalText(read.graph, failure.problems, nameOf)
              : gt`It could not be applied.`,
        );
      }
      setApplied(true);
      readList();
    }
    const on = await setEnabled({ environmentId, input: { id: read.id, enabled: true } });
    readList();
    // Still busy: its page opens, and there is nothing left to do here.
    if (on._tag === "Success") return props.onDone(read.id);
    setBusy(false);
    setError(gt`Everything is saved, but it could not be turned on.`);
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && props.onClose()}>
      <DialogPopup className="sm:max-w-[560px]">
        <DialogHeader>
          <DialogTitle className="wrap-anywhere">{gt`Turn on “${{ name: read.name }}”?`}</DialogTitle>
          <DialogDescription>
            <T>From then on, it runs by itself. You can pause it at any time.</T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="flex flex-col gap-6">
            <EmptyInfos graph={read.graph} nameOf={nameOf} />
            <Section title={gt`What it will do`}>
              <WholeAutomation graph={read.graph} services={services} bots={bots} nameOf={nameOf} />
            </Section>
            {missing.length === 0 || applied ? null : (
              <Section title={gt`What it needs`}>
                <ul className="flex flex-col gap-1.5 text-sm text-warning-foreground">
                  {missing.map((each) => (
                    <li key={each} className="wrap-anywhere">
                      {each}
                    </li>
                  ))}
                </ul>
              </Section>
            )}
          </div>
        </DialogPanel>
        <DialogFooter variant="bare" className="items-center">
          <div className="me-auto min-w-0 text-sm">
            {error !== null ? (
              <p
                role="alert"
                className="max-h-40 overflow-y-auto whitespace-pre-line text-destructive-foreground wrap-anywhere"
              >
                {error}
              </p>
            ) : hasMoved ? (
              <p role="status">{gt`${{ name }} changed this draft since you opened it.`}</p>
            ) : isEnded ? (
              <p role="status">
                <T>It was decided elsewhere: there is nothing left to turn on here.</T>
              </p>
            ) : null}
          </div>
          <Button variant="ghost" disabled={busy} onClick={props.onClose}>
            {isEnded || (applied && !busy)
              ? gt({ context: "button, closes the dialog" })`Close`
              : gt`Cancel`}
          </Button>
          {isEnded ? null : hasMoved ? (
            <Button onClick={props.onReadAgain}>
              <T>See the new one</T>
            </Button>
          ) : missing.length > 0 && !applied ? (
            <Button onClick={() => review(read.id)}>
              {gt({ context: "verb, reads what a bot proposes" })`Review`}
            </Button>
          ) : (
            <Button disabled={busy || (isChecking && !applied)} onClick={() => void turnOn()}>
              {applied && !busy ? gt`Turn it on again` : gt`Turn on`}
            </Button>
          )}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
