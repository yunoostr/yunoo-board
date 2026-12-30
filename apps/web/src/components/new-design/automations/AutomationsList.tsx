import { Link, useParams, useRouterState } from "@tanstack/react-router";
import type { EnvironmentAutomation } from "@yunoo/client-runtime/state/automations";
import {
  type AutomationCall,
  automationBots,
  automationCall,
  automationHold,
  callsOnce,
  codeWorkflowCalls,
  findBot,
} from "@yunoo/client-runtime/state/automations-by-bot";
import { threadDotLabel } from "@yunoo/client-runtime/state/thread-dot";
import { T, useGT, useMessages } from "gt-react";
import { CodeIcon } from "lucide-react";
import type { ReactNode } from "react";

import type { EnvironmentProposal, WaitingApproval } from "~/state/automations";
import { useAutomationWaits } from "~/state/automations";
import { useKnownBots } from "~/state/bots";
import { StillBotAvatar } from "../../bots/BotAvatar";
import { useStepBots } from "../../automations/AutomationBotStep";
import { warning } from "../../automations/automationLine";
import { ProposalBot, useProposalBotName } from "../../automations/AutomationReviewPanel";
import {
  keyOf,
  TriggerGlyph,
  useAutomationLine,
  useHoldText,
} from "../../automations/AutomationsPage";
import { isPaused, useListedAutomations } from "../../automations/automationsListed";
import { WorkflowFilesRow } from "../../automations/CodeWorkflowRows";
import { useCodeWorkflowLine } from "../../automations/codeWorkflowText";
import { ThreadDot } from "../../ThreadDot";
import { ListRow } from "../ListRow";
import { PageListHeading } from "../PageList";
import { useAutomationsView } from "./automationsView";

type Listed = ReturnType<typeof useListedAutomations>;

/** The automations as the owner asked to see them. */
export function useShownAutomations(): Listed {
  const { machines, query, show } = useAutomationsView();
  return useListedAutomations({ show, machines, query: query ?? "", only: null });
}

/** The groups of the list, in the order they show. */
export const groupsOf = (shown: ReadonlyArray<EnvironmentAutomation>) => ({
  active: shown.filter(({ automation }) => automation.enabled),
  paused: shown.filter(({ automation }) => isPaused(automation)),
  drafts: shown.filter(({ automation }) => !automation.enabled && !isPaused(automation)),
});

/** An icon as wide as the face of a bot. */
export function RowTile(props: { readonly children: ReactNode }) {
  return (
    <span
      aria-hidden
      className="grid size-6 shrink-0 place-items-center rounded-nd-control border border-nd-line text-nd-text-muted [&_svg]:size-3.5"
    >
      {props.children}
    </span>
  );
}

/** What it calls its owner for, as the dot of a thread says it. */
function CallDot(props: { readonly call: AutomationCall }) {
  const state = { dot: props.call, detail: null, connection: null };
  return <ThreadDot state={state} label={threadDotLabel(state, useMessages())} />;
}

const onMachine = (machine: string | undefined, line: ReactNode) =>
  machine === undefined ? (
    line
  ) : (
    <>
      {machine} · {line}
    </>
  );

function AutomationListRow(props: {
  readonly entry: EnvironmentAutomation;
  readonly approval: WaitingApproval | undefined;
  readonly machine: string | undefined;
  readonly isOpen: boolean;
}) {
  const { entry } = props;
  const { automation, environmentId } = entry;
  const line = useAutomationLine();
  const holdText = useHoldText(entry);
  const waits = useAutomationWaits();
  const known = useKnownBots();
  const hold = automationHold(entry, waits);
  const call = automationCall(entry, waits);
  const [first] = automationBots(entry) ?? [];
  const found = first === undefined ? null : findBot(known, first);
  return (
    <ListRow
      render={
        <Link
          to="/automations/$environmentId/$automationId"
          params={{ environmentId, automationId: automation.id }}
        />
      }
      selected={props.isOpen}
      icon={
        found?.state === "known" ? (
          <span className="flex size-6 shrink-0">
            <StillBotAvatar environmentId={found.environmentId} bot={found.bot} size={24} />
          </span>
        ) : (
          <RowTile>
            <TriggerGlyph trigger={automation.trigger} service={automation.triggerService} />
          </RowTile>
        )
      }
      label={automation.name}
      description={onMachine(
        props.machine,
        line(
          automation,
          props.approval,
          hold === null || hold.by === "approval" ? null : holdText(hold),
          true,
        ),
      )}
      end={call === null ? undefined : <CallDot call={call} />}
    />
  );
}

function ProposalListRow(props: {
  readonly entry: EnvironmentProposal;
  readonly machine: string | undefined;
  readonly isOpen: boolean;
}) {
  const gt = useGT();
  const { environmentId, proposal } = props.entry;
  const bots = useStepBots(environmentId, null);
  const name = useProposalBotName(bots, proposal.botId);
  return (
    <ListRow
      render={
        <Link
          to="/automations/$environmentId/$automationId/proposal"
          params={{ environmentId, automationId: proposal.id }}
        />
      }
      selected={props.isOpen}
      icon={
        <span className="flex size-6 shrink-0">
          <ProposalBot bots={bots} botId={proposal.botId} size={24} />
        </span>
      }
      label={proposal.name}
      description={onMachine(
        props.machine,
        proposal.isStale
          ? gt`${{ name }} has to make it again`
          : proposal.isNew
            ? gt`Proposed by ${{ name }}`
            : gt`Change proposed by ${{ name }}`,
      )}
      end={
        <span className="block h-4 min-w-4 rounded-full bg-nd-badge px-1 text-center text-2xs leading-4 font-bold text-nd-badge-text">
          <span aria-hidden>1</span>
          <span className="sr-only">{gt`Waits for your answer`}</span>
        </span>
      }
    />
  );
}

function CodeListRow(props: {
  readonly entry: Listed["code"][number];
  readonly machine: string | undefined;
  readonly isOpen: boolean;
}) {
  const { code, environmentId, hasLatestRuns } = props.entry;
  const { isWarning, text } = useCodeWorkflowLine()(code, hasLatestRuns);
  const [call] = callsOnce(codeWorkflowCalls(code));
  const run = (code.needsYou ?? code.latest)?.run.runId;
  return (
    <ListRow
      render={
        <Link
          to="/automations/$environmentId/code"
          params={{ environmentId }}
          search={{ workflow: code.workflow.name, run, history: true }}
        />
      }
      selected={props.isOpen}
      icon={
        <RowTile>
          <CodeIcon />
        </RowTile>
      }
      label={<span className="font-mono text-xs">{code.workflow.name}</span>}
      description={onMachine(props.machine, isWarning ? warning(text) : text)}
      end={call === undefined ? undefined : <CallDot call={call} />}
    />
  );
}

/** Every automation by what it is at: to review, on, paused, never published, written in code. */
export function AutomationsList(props: { readonly listed: Listed }) {
  const { code, isSeveral, labelOf, shown, toReview, waiting, withFiles } = props.listed;
  const { automationId, environmentId } = useParams({ strict: false });
  const { isProposal, workflow, isFiles } = useRouterState({
    select: ({ location: { pathname, search } }) => ({
      isProposal: pathname.endsWith("/proposal"),
      workflow: "workflow" in search ? search.workflow : undefined,
      isFiles: "files" in search && search.files === true,
    }),
    structuralSharing: true,
  });
  const machineOf = (id: Parameters<typeof labelOf>[0]) => (isSeveral ? labelOf(id) : undefined);
  const { active, drafts, paused } = groupsOf(shown);
  const rows = (entries: typeof shown) =>
    entries.map((entry) => (
      <AutomationListRow
        key={keyOf(entry)}
        entry={entry}
        approval={waiting.get(keyOf(entry))}
        machine={machineOf(entry.environmentId)}
        isOpen={
          !isProposal &&
          entry.automation.id === automationId &&
          entry.environmentId === environmentId
        }
      />
    ));
  return (
    <>
      {toReview.length === 0 ? null : (
        <section>
          <PageListHeading>
            <T context="heading of what bots propose, for their owner to accept or refuse">
              To approve
            </T>
          </PageListHeading>
          {toReview.map((entry) => (
            <ProposalListRow
              key={`${entry.environmentId}/${entry.proposal.id}`}
              entry={entry}
              machine={machineOf(entry.environmentId)}
              isOpen={
                isProposal &&
                entry.proposal.id === automationId &&
                entry.environmentId === environmentId
              }
            />
          ))}
        </section>
      )}
      {active.length === 0 ? null : (
        <section>
          <PageListHeading>
            <T context="automations that are on">Active</T>
          </PageListHeading>
          {rows(active)}
        </section>
      )}
      {paused.length === 0 ? null : (
        <section>
          <PageListHeading>
            <T context="automations that are paused">Paused</T>
          </PageListHeading>
          {rows(paused)}
        </section>
      )}
      {drafts.length === 0 ? null : (
        <section>
          <PageListHeading>
            <T context="automations never published">Drafts</T>
          </PageListHeading>
          {rows(drafts)}
        </section>
      )}
      {code.length + withFiles.length === 0 ? null : (
        // Its files may turn out to be nothing: then it has no heading either.
        <section className="not-has-[[data-slot=nd-list-row]]:hidden">
          <PageListHeading>
            <T>Written in code</T>
          </PageListHeading>
          {code.map((entry) => (
            <CodeListRow
              key={`${entry.environmentId}/${entry.code.workflow.name}`}
              entry={entry}
              machine={machineOf(entry.environmentId)}
              isOpen={
                entry.environmentId === environmentId && entry.code.workflow.name === workflow
              }
            />
          ))}
          {withFiles.map((each) => (
            <WorkflowFilesRow
              key={each.environmentId}
              {...each}
              label={labelOf(each.environmentId)}
              machine={machineOf(each.environmentId)}
              inList={{ isOpen: isFiles && each.environmentId === environmentId }}
            />
          ))}
        </section>
      )}
    </>
  );
}
