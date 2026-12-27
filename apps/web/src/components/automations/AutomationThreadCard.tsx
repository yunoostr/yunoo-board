import { Link, useNavigate } from "@tanstack/react-router";
import { scopeThreadRef } from "@yunoo/client-runtime/environment";
import { threadRuntimeIsActive } from "@yunoo/client-runtime/state/models";
import {
  AUTOMATION_TRIGGER_ID,
  type AutomationProposalEnd,
  type AutomationProposalSummary,
  AuthOrchestrationOperateScope,
  type EnvironmentId,
} from "@yunoo/contracts";
import { part, plural, T, useGT } from "gt-react";
import { CircleCheckIcon, CircleDashedIcon, TriangleAlertIcon, WorkflowIcon } from "lucide-react";
import { useState } from "react";

import { cn } from "~/lib/utils";
import { useQuietThreadShell } from "~/state/entities";
import { automationEnvironment, type ThreadProposals } from "~/state/automations";
import { useEnvironmentQuery } from "~/state/query";
import { useEnvironmentScopeDenied } from "~/state/session";
import { Button } from "../ui/button";
import { useStepBots } from "./AutomationBotStep";
import { useLiveProposal, useProposalText } from "./AutomationProposalCanvas";
import { ProposalBot, useProposalBotName } from "./AutomationReviewPanel";
import { TurnOnDialog, useOpenReview } from "./AutomationTurnOn";
import { useTriedCard, useTriedLine } from "./automationTryText";

const STEPS_SHOWN = 6;

/** What a bot prepared in its thread, at the end of it: what waits for its owner, then what was decided. */
export function AutomationThreadCards(props: {
  readonly environmentId: EnvironmentId;
  readonly proposals: ThreadProposals;
}) {
  const { environmentId, proposals } = props;
  return (
    <div className="flex flex-col gap-2 pb-3">
      {proposals.waiting.map((live) => (
        <WaitingCard key={live.id} environmentId={environmentId} live={live} />
      ))}
      {proposals.ended.map((end) => (
        <EndedLine key={end.id} environmentId={environmentId} end={end} />
      ))}
    </div>
  );
}

function WaitingCard(props: {
  readonly environmentId: EnvironmentId;
  readonly live: AutomationProposalSummary;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const { environmentId, live } = props;
  const { failed, proposal, retry } = useLiveProposal(environmentId, live);
  const services = useEnvironmentQuery(automationEnvironment.list({ environmentId, input: {} }))
    .data?.services;
  const bots = useStepBots(environmentId, false);
  const name = useProposalBotName(bots, live.botId);
  const mayWrite = !useEnvironmentScopeDenied(environmentId, AuthOrchestrationOperateScope);
  const review = useOpenReview(environmentId);
  const shell = useQuietThreadShell(
    live.threadId === null ? null : scopeThreadRef(environmentId, live.threadId),
  );
  // Half drawn, it is not one to turn on yet.
  const isWorking = threadRuntimeIsActive(shell?.runtime);
  const [isTurningOn, setIsTurningOn] = useState(false);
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
            onClick={() => setIsTurningOn(true)}
          >
            <T>Turn on</T>
          </Button>
        ) : null}
      </div>
      {isTurningOn ? (
        <TurnOnDialog
          environmentId={environmentId}
          proposal={proposal}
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
    </section>
  );
}

/** Its start and its steps in the order they are drawn, with what the try did in each. */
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
  const parts = [null, ...graph.steps];
  const hidden = parts.length > STEPS_SHOWN + 1 ? parts.length - STEPS_SHOWN : 0;
  return (
    <>
      <ol className="flex flex-col gap-1.5">
        {parts.slice(0, parts.length - hidden).map((step) => {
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
}) {
  const gt = useGT();
  const { end, environmentId } = props;
  const list = useEnvironmentQuery(automationEnvironment.list({ environmentId, input: {} })).data;
  const bots = useStepBots(environmentId, false);
  const bot = useProposalBotName(bots, end.botId);
  if (list === null) return null;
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
