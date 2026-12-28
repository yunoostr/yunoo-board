import {
  AUTOMATION_TRIGGER_ID,
  type Automation,
  automationEmptyInfos,
  type AutomationProposal,
  type AutomationProposalSummary,
  type AutomationStep,
  type AutomationTryResult,
  type EnvironmentId,
} from "@yunoo/contracts";
import { T } from "gt-react";
import { useEffect, useEffectEvent, useState } from "react";

import { automationEnvironment } from "~/state/automations";
import { useConnectedEnvironmentIds } from "~/state/environments";
import { useAtomCommand } from "~/state/use-atom-command";
import type { StepBots } from "./AutomationBotStep";
import { type CardMark, CanvasView, NodeView } from "./AutomationCanvas";
import { type CanvasNode, canvasTree } from "./automationCanvas.logic";
import { AutomationStepPanel } from "./AutomationStepPanel";
import { useStepText } from "./automationStepText";
import { useTriedCard } from "./automationTryText";

type Services = Automation["services"];

/** How each part of a proposal is named and shown. */
export function useProposalText(
  { graph }: Pick<AutomationProposal, "graph">,
  services: Services,
  bots: StepBots,
) {
  const text = useStepText(services === undefined ? {} : { services }, graph, bots);
  const partOf = (step: AutomationStep | null) =>
    step === null ? text.trigger(graph.trigger) : text.step(step);
  const nameOf = (id: string) => partOf(graph.steps.find((each) => each.id === id) ?? null).name;
  return { partOf, nameOf };
}

interface ProposalViewProps {
  readonly environmentId: EnvironmentId;
  readonly proposal: AutomationProposal;
  readonly services: Services;
  readonly bots: StepBots;
}

/** What a bot drew, to look at: nothing is added, moved or typed there. */
export function ProposalCanvas(
  props: ProposalViewProps & {
    readonly selected: string | null;
    readonly marks?: ReadonlyMap<string, CardMark>;
    /** Shows what each step did in it. */
    readonly trial?: AutomationTryResult | null;
    readonly onSelect: (id: string) => void;
    readonly isSmallOnPhone?: boolean;
  },
) {
  const { bots, isSmallOnPhone = false, proposal, trial = null } = props;
  const { partOf, nameOf } = useProposalText(proposal, props.services, bots);
  const triedCard = useTriedCard(nameOf);
  const { root, loose } = canvasTree(proposal.graph);
  const canvasProps = {
    selected: props.selected,
    problems: new Set(proposal.problems.map(({ step }) => step)),
    empty: new Set(automationEmptyInfos(proposal.graph).map(({ step }) => step)),
    readOnly: true,
    afterName: () => "",
    ...(props.marks === undefined ? {} : { marks: props.marks }),
    ...(trial === null ? {} : { tried: triedCard(trial) }),
    choices: [],
    bots,
    runOf: () => null,
    textOf: ({ step }: CanvasNode) => partOf(step),
    nameOf: (step: AutomationStep) => partOf(step).name,
    onSelect: props.onSelect,
    onAdd: () => {},
  };
  return (
    <CanvasView tools={null} opensWhole isSmallOnPhone={isSmallOnPhone}>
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
}

/** One step of a proposal, or its start, with every setting: to read, not to change. */
export function ProposalStepPanel(
  props: ProposalViewProps & { readonly selected: string; readonly onClose: () => void },
) {
  const { bots, environmentId, proposal, selected, services } = props;
  const { nameOf } = useProposalText(proposal, services, bots);
  return (
    <AutomationStepPanel
      key={selected}
      environmentId={environmentId}
      called={null}
      bots={bots}
      run={null}
      {...(services === undefined ? {} : { services })}
      graph={proposal.graph}
      selected={selected}
      title={nameOf(selected)}
      problems={proposal.problems}
      readOnly
      examples={undefined}
      trial={proposal.lastTry?.result ?? null}
      trying={false}
      onTry={() => {}}
      onChangeTrigger={() => {}}
      onChangeStep={() => {}}
      onRemove={() => {}}
      onClose={props.onClose}
    />
  );
}

/** The step or the start of a proposal under `id`; null for one it does not have, or no more. */
export const openStep = ({ graph }: AutomationProposal, id: string | null) =>
  id === AUTOMATION_TRIGGER_ID || graph.steps.some((step) => step.id === id) ? id : null;

/**
 * A proposal as it is now, read again each time its bot or its owner moves it. The one read last
 * stays until the next one is there, and once it was decided.
 */
export function useLiveProposal(
  environmentId: EnvironmentId,
  live: AutomationProposalSummary | undefined,
) {
  const read = useAtomCommand(automationEnvironment.readProposal, { reportFailure: false });
  const connected = useConnectedEnvironmentIds().includes(environmentId);
  const [proposal, setProposal] = useState<AutomationProposal | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const fetchIt = useEffectEvent(() =>
    live === undefined ? null : read({ environmentId, input: { id: live.id } }),
  );
  const key =
    live === undefined
      ? null
      : `${live.id} ${live.stamp} ${live.updatedAt} ${String(live.isStale)} ${attempt}`;
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- reads the proposal from its server each time its bot or its owner moves it
  useEffect(() => {
    if (!connected || key === null) return;
    // An answer that comes after the next question is about what it was.
    let isPast = false;
    void fetchIt()?.then((result) => {
      if (isPast) return;
      setFailed(result._tag !== "Success");
      if (result._tag === "Success") setProposal(result.value);
    });
    return () => {
      isPast = true;
    };
  }, [connected, key]);
  return {
    proposal,
    failed: failed && live !== undefined,
    retry: () => setAttempt((now) => now + 1),
  };
}
