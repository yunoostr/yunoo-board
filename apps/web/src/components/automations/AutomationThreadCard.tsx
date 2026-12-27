import { Link, useNavigate } from "@tanstack/react-router";
import { scopeThreadRef } from "@yunoo/client-runtime/environment";
import { threadRuntimeIsActive } from "@yunoo/client-runtime/state/models";
import {
  AUTOMATION_TRIGGER_ID,
  type AutomationListResult,
  type AutomationProposalEnd,
  type AutomationProposalSummary,
  AuthOrchestrationOperateScope,
  type EnvironmentId,
} from "@yunoo/contracts";
import { part, plural, T, useGT } from "gt-react";
import { CircleCheckIcon, CircleDashedIcon, TriangleAlertIcon, WorkflowIcon } from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";

import { cn } from "~/lib/utils";
import { useQuietThreadShell } from "~/state/entities";
import { automationEnvironment, type ThreadProposals } from "~/state/automations";
import { useEnvironmentQuery } from "~/state/query";
import { useEnvironmentScopeDenied } from "~/state/session";
import { Button } from "../ui/button";
import { type StepBots, useStepBots } from "./AutomationBotStep";
import { type CanvasNode, canvasTree } from "./automationCanvas.logic";
import { useLiveProposal, useProposalText } from "./AutomationProposalCanvas";
import { trunkOf } from "./automationReview.logic";
import { ProposalBot, useProposalBotName } from "./AutomationReviewPanel";
import { TurnOnDialog, useOpenReview } from "./AutomationTurnOn";
import { useTriedCard, useTriedLine } from "./automationTryText";

const STEPS_SHOWN = 6;

/** A step and those drawn under it. */
const stepsUnder = (node: CanvasNode): number =>
  node.paths.reduce(
    (count, path) => (path.kind === "step" ? count + stepsUnder(path.node) : count),
    1,
  );

/**
 * The automations as they are since the last of `ended`: what was decided comes live, their list
 * a while later. Null until it was read after that.
 */
function useListSince(environmentId: EnvironmentId, ended: ReadonlyArray<AutomationProposalEnd>) {
  const list = useEnvironmentQuery(automationEnvironment.list({ environmentId, input: {} }));
  const key = ended.map(({ at, id }) => `${id}@${at}`).join(" ");
  const [decided, setDecided] = useState(() => ({ key, seenAt: Date.now() }));
  if (decided.key !== key) setDecided(() => ({ key, seenAt: Date.now() }));
  const readAgain = useEffectEvent(list.refresh);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- reads the list from its server each time something is decided
  useEffect(() => {
    if (key !== "") readAgain();
  }, [key]);
  return list.dataUpdatedAt >= decided.seenAt ? list.data : null;
}

/** What a bot prepared in its thread, at the end of it: what waits for its owner, then what was decided. */
export function AutomationThreadCards(props: {
  readonly environmentId: EnvironmentId;
  readonly proposals: ThreadProposals;
}) {
  const { environmentId, proposals } = props;
  const list = useListSince(environmentId, proposals.ended);
  const cards = [
    ...proposals.waiting.map((live) => ({ id: live.id, live, end: undefined })),
    ...proposals.ended.map((end) => ({ id: end.id, live: undefined, end })),
  ];
  return (
    <div className="flex flex-col gap-2 pb-3">
      {/* One and the same as it is decided: turning it on goes on, and says how that went. */}
      {cards.map(({ end, id, live }) => (
        <ThreadCard key={id} environmentId={environmentId} live={live} end={end} list={list} />
      ))}
    </div>
  );
}

function ThreadCard(props: {
  readonly environmentId: EnvironmentId;
  readonly live: AutomationProposalSummary | undefined;
  readonly end: AutomationProposalEnd | undefined;
  readonly list: AutomationListResult | null;
}) {
  const navigate = useNavigate();
  const { end, environmentId, list, live } = props;
  const read = useLiveProposal(environmentId, live);
  const services = useEnvironmentQuery(automationEnvironment.list({ environmentId, input: {} }))
    .data?.services;
  const bots = useStepBots(environmentId, false);
  const [isTurningOn, setIsTurningOn] = useState(false);
  return (
    <>
      {live !== undefined ? (
        <WaitingCard
          environmentId={environmentId}
          live={live}
          read={read}
          services={services}
          bots={bots}
          onTurnOn={() => setIsTurningOn(true)}
        />
      ) : end !== undefined && list !== null ? (
        <EndedLine environmentId={environmentId} end={end} list={list} bots={bots} />
      ) : null}
      {isTurningOn ? (
        <TurnOnDialog
          environmentId={environmentId}
          proposal={live === undefined ? null : read.proposal}
          services={services}
          bots={bots}
          onClose={() => setIsTurningOn(false)}
          onDone={(automationId) =>
            void navigate({
              to: "/automations/$environmentId/$automationId",
              params: { environmentId, automationId },
            })
          }
        />
      ) : null}
    </>
  );
}

function WaitingCard(props: {
  readonly environmentId: EnvironmentId;
  readonly live: AutomationProposalSummary;
  readonly read: ReturnType<typeof useLiveProposal>;
  readonly services: Parameters<typeof useProposalText>[1];
  readonly bots: StepBots;
  readonly onTurnOn: () => void;
}) {
  const gt = useGT();
  const { bots, environmentId, live, services } = props;
  const { failed, proposal, retry } = props.read;
  const name = useProposalBotName(bots, live.botId);
  const mayWrite = !useEnvironmentScopeDenied(environmentId, AuthOrchestrationOperateScope);
  const review = useOpenReview(environmentId);
  const shell = useQuietThreadShell(
    live.threadId === null ? null : scopeThreadRef(environmentId, live.threadId),
  );
  // Half drawn, it is not one to turn on yet.
  const isWorking = threadRuntimeIsActive(shell?.runtime);
  return (
    <section
      aria-label={gt`Automation prepared by ${{ name }}`}
      className="flex min-w-0 flex-col gap-3 rounded-xl border border-border/60 bg-card p-4"
    >
      <div className="flex min-w-0 items-center gap-3">
        <ProposalBot bots={bots} botId={live.botId} size={32} />
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-medium wrap-anywhere">{live.name}</h3>
          <p className="text-xs text-muted-foreground">
            {live.isStale
              ? gt`You changed this automation since ${{ name }} prepared this. It has to be made again before it can be applied.`
              : isWorking
                ? gt`${{ name }} is working on it`
                : live.isNew
                  ? gt`New automation, not turned on`
                  : gt`A change to an automation, not applied`}
          </p>
        </div>
      </div>
      {proposal !== null ? (
        <CardSteps proposal={proposal} services={services} bots={bots} />
      ) : failed ? (
        <p role="alert" className="flex items-center gap-3 text-xs text-muted-foreground">
          <T>This proposal could not be read.</T>
          <Button size="xs" variant="outline" onClick={retry}>
            <T>Try again</T>
          </Button>
        </p>
      ) : null}
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button
          size="sm"
          variant={live.isNew && mayWrite ? "outline" : "default"}
          onClick={() => review(live.id)}
        >
          {gt({ context: "verb, reads what a bot proposes" })`Review`}
        </Button>
        {live.isNew && mayWrite ? (
          <Button
            size="sm"
            // What is turned on is what the card shows.
            disabled={isWorking || proposal?.stamp !== live.stamp}
            onClick={props.onTurnOn}
          >
            <T>Turn on</T>
          </Button>
        ) : null}
      </div>
    </section>
  );
}

/**
 * Its start and its steps in the order they run, with what the try did in each, down to the first
 * question: what comes after an answer is said to, and read whole in the review.
 */
function CardSteps(props: {
  readonly proposal: Parameters<typeof useProposalText>[0] &
    Pick<NonNullable<ReturnType<typeof useLiveProposal>["proposal"]>, "lastTry">;
  readonly services: Parameters<typeof useProposalText>[1];
  readonly bots: Parameters<typeof useProposalText>[2];
}) {
  const gt = useGT();
  const { graph, lastTry } = props.proposal;
  const { nameOf, partOf } = useProposalText(props.proposal, props.services, props.bots);
  const triedCard = useTriedCard(nameOf);
  const line = useTriedLine(nameOf)(lastTry?.result ?? null);
  const { loose, root } = canvasTree(graph);
  const trunk = trunkOf(root);
  const hidden = trunk.length > STEPS_SHOWN + 1 ? trunk.length - STEPS_SHOWN : 0;
  const answered = stepsUnder(root) - trunk.length;
  const unled = loose.reduce((count, node) => count + stepsUnder(node), 0);
  return (
    <>
      <ol className="flex flex-col gap-1.5">
        {trunk.slice(0, trunk.length - hidden).map(({ step }) => {
          const { Icon, line: does, logo, name } = partOf(step);
          const id = step?.id ?? AUTOMATION_TRIGGER_ID;
          const tried =
            lastTry === null ? null : triedCard(lastTry.result)({ id, step, paths: [] });
          const did = tried?.step ?? null;
          return (
            <li
              key={id}
              className={cn(
                "flex min-w-0 items-center gap-2 text-sm",
                tried !== null && did === null && "opacity-50",
              )}
            >
              <span
                aria-hidden
                className={cn("flex shrink-0 [&_svg]:size-4", !logo && "text-muted-foreground")}
              >
                <Icon />
              </span>
              <span className="min-w-0 truncate">
                {name}
                <span className="ms-2 text-xs text-muted-foreground">{tried?.line ?? does}</span>
              </span>
              {did === null ? null : did.outcome === "failed" ? (
                <TriangleAlertIcon
                  role="img"
                  aria-label={gt`The try stopped here`}
                  className="ms-auto size-4 shrink-0 text-destructive-foreground"
                />
              ) : did.needs !== undefined ? (
                <CircleDashedIcon
                  role="img"
                  aria-label={gt`Not known in advance`}
                  className="ms-auto size-4 shrink-0 text-muted-foreground"
                />
              ) : (
                <CircleCheckIcon
                  role="img"
                  aria-label={gt`The try went through it`}
                  className="ms-auto size-4 shrink-0 text-success"
                />
              )}
            </li>
          );
        })}
        {hidden === 0 ? null : (
          <li className="text-xs text-muted-foreground">
            {gt`${plural(
              { count: hidden },
              {
                one: part`${{ count: hidden }} more step`,
                other: part`${{ count: hidden }} more steps`,
              },
            )}`}
          </li>
        )}
        {answered === 0 ? null : (
          <li className="text-xs text-muted-foreground">
            {gt`${plural(
              { count: answered },
              {
                one: part`Then ${{ count: answered }} step that depends on the answer: see it in the review`,
                other: part`Then ${{ count: answered }} steps that depend on the answer: see them in the review`,
              },
            )}`}
          </li>
        )}
        {unled === 0 ? null : (
          <li className="text-xs text-warning-foreground">
            {gt`${plural(
              { count: unled },
              {
                one: part`Nothing leads to ${{ count: unled }} step yet`,
                other: part`Nothing leads to ${{ count: unled }} steps yet`,
              },
            )}`}
          </li>
        )}
      </ol>
      <p
        className={cn("text-xs", line.warns ? "text-warning-foreground" : "text-muted-foreground")}
      >
        {line.text}
      </p>
    </>
  );
}

/** One line for what was decided: how the automation is now, not how it was then. */
function EndedLine(props: {
  readonly environmentId: EnvironmentId;
  readonly end: AutomationProposalEnd;
  /** Read since it was decided. */
  readonly list: AutomationListResult;
  readonly bots: StepBots;
}) {
  const gt = useGT();
  const { bots, end, environmentId, list } = props;
  const bot = useProposalBotName(bots, end.botId);
  const automation = list.automations.find((each) => each.id === end.id);
  const said = ((): string => {
    if (automation === undefined) {
      return end.outcome === "refused"
        ? gt`The automation ${{ name: bot }} prepared was thrown away.`
        : gt`The automation ${{ name: bot }} prepared was deleted since.`;
    }
    const { name } = automation;
    if (end.outcome === "refused") return gt`The change to “${{ name }}” was refused.`;
    if (automation.publishedVersion === null) {
      return gt`“${{ name }}” is your draft now. It is not turned on.`;
    }
    if (!automation.enabled) return gt`“${{ name }}” is paused.`;
    return automation.cannotStart === undefined
      ? gt`“${{ name }}” is on.`
      : gt`“${{ name }}” is on, but cannot start.`;
  })();
  return (
    <p role="status" className="flex min-w-0 items-center gap-2 px-1 text-xs text-muted-foreground">
      <WorkflowIcon aria-hidden className="size-3.5 shrink-0" />
      <span className="min-w-0 wrap-anywhere">{said}</span>
      {automation === undefined ? null : (
        <Link
          to="/automations/$environmentId/$automationId"
          params={{ environmentId, automationId: automation.id }}
          className="shrink-0 underline hover:text-foreground"
        >
          <T>See</T>
        </Link>
      )}
    </p>
  );
}
