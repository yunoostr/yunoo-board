import { appCallCard } from "@yunoo/client-runtime/state/app-call-approval";
import {
  FULL_ACCESS_OVERRIDE_QUESTION,
  fullAccessOverrideExplanation,
  PUSH_HOOKS_APPROVAL_QUESTION,
  pushHooksApprovalRows,
} from "@yunoo/client-runtime/state/thread-requests";
import type {
  ProviderApprovalDecision,
  ProviderApprovalFullAccessOverride,
  ProviderApprovalOption,
  ScopedThreadRef,
} from "@yunoo/contracts";
import { T, useGT, useMessages } from "gt-react";
import { type ReactNode, useState } from "react";

import type { PendingApproval } from "~/session-logic";
import { useBotsOf } from "~/state/bots";
import { useThreadShell } from "~/state/entities";
import { DEFAULT_APPROVAL_OPTIONS } from "../../chat/ComposerPendingApprovalActions";
import { Popover, PopoverPopup, PopoverTrigger } from "../../ui/popover";
import { AppCallDetails } from "./AppCallDetails";
import { ApprovalAnswers } from "./ApprovalAnswers";
import { ApprovalFacts } from "./ApprovalFacts";
import { useApprovalWords } from "./approvalWords";
import { ASK_FOOTER_CLASS, AskCard } from "./AskCard";
import { ExactText } from "./ExactText";
import {
  AnswerButton,
  REQUEST_LINK_CLASS,
  RequestError,
  RequestFact,
  RequestFacts,
  RequestFooter,
  RequestFooterSpace,
  RequestNote,
} from "./RequestCard";

/** Why an agent with full access still stops to ask. */
function WhyAsked({ override }: { readonly override: ProviderApprovalFullAccessOverride }) {
  const m = useMessages();
  return (
    <Popover>
      <PopoverTrigger openOnHover render={<button type="button" className={REQUEST_LINK_CLASS} />}>
        {m(FULL_ACCESS_OVERRIDE_QUESTION)}
      </PopoverTrigger>
      <PopoverPopup
        side="top"
        align="start"
        aria-label={m(FULL_ACCESS_OVERRIDE_QUESTION)}
        className="w-80"
      >
        <p className="text-nd-body text-nd-text-muted">
          {fullAccessOverrideExplanation(override, m)}
        </p>
      </PopoverPopup>
    </Popover>
  );
}

/**
 * An approval in its thread, over the message field: all it would do, where, who wrote it, and the
 * answers its provider offers. Give it the request as key: its answers start anew with each one.
 */
export function ThreadApproval({
  threadRef,
  askedIn = threadRef,
  approval,
  subAgent,
  position,
  disabled,
  error = null,
  onAnswer,
  onStop,
}: {
  /** The thread that asks: a sub-agent's own thread for its request. */
  readonly threadRef: ScopedThreadRef;
  /** The thread the owner reads, whose bot gave a sub-agent its part: a sub-agent's names none. */
  readonly askedIn?: ScopedThreadRef | undefined;
  readonly approval: PendingApproval;
  /** The title of the sub-agent that asks, when it is not the thread's own agent. */
  readonly subAgent?: string | undefined;
  readonly position?: ReactNode;
  readonly disabled: boolean;
  readonly error?: string | null;
  /** Resolves true once the answer is taken: it is then never sent again. */
  readonly onAnswer: (decision: ProviderApprovalDecision) => Promise<boolean>;
  /** Stops the run of a request nothing can answer any more. */
  readonly onStop?: (() => void) | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const [sent, setSent] = useState(false);
  const shell = useThreadShell(threadRef);
  const botId = useThreadShell(askedIn)?.source.botId ?? null;
  const { bots } = useBotsOf(botId === null ? null : askedIn.environmentId);
  const bot = bots.find((candidate) => candidate.id === botId);
  const name = subAgent === undefined ? (bot?.name ?? null) : gt`“${{ title: subAgent }}”`;
  const words = useApprovalWords(approval.requestKind, name);
  const { pushHooks } = approval;
  // Nobody allows what they cannot read yet.
  const detailPending = approval.detailPending === true;
  const card = approval.appCall === undefined ? null : appCallCard(approval.appCall, m);
  const title =
    card?.title ?? (pushHooks === undefined ? words.title : m(PUSH_HOOKS_APPROVAL_QUESTION));
  const said =
    card === null
      ? approval.reason
      : card.askers
          .flatMap((asker) => asker.said)
          .join(" ")
          .trim();
  const options: ReadonlyArray<ProviderApprovalOption> =
    approval.options ??
    DEFAULT_APPROVAL_OPTIONS.map((option) => ({ ...option, label: m(option.label) }));
  const optionOf = (decision: "accept" | "decline") =>
    options.find((option) => option.decision === decision);
  const allow = detailPending ? undefined : optionOf("accept");
  const refuse = optionOf("decline");
  const answerable = approval.responseCapability === "live";
  const answer = async (decision: ProviderApprovalDecision) => {
    if (sent) return;
    setSent(true);
    if (!(await onAnswer(decision))) setSent(false);
  };
  return (
    <AskCard
      label={title}
      bot={bot ?? null}
      environmentId={askedIn.environmentId}
      waiting={answerable}
      title={title}
      note={
        <>
          {subAgent === undefined ? null : bot === undefined ? (
            <p>
              <T>A sub-agent of this thread asks.</T>
            </p>
          ) : (
            <p>{gt`${{ name: bot.name }} gave this part to a sub-agent.`}</p>
          )}
          {said ? <p className="whitespace-pre-line select-text">{said}</p> : null}
        </>
      }
      position={position}
      footer={
        answerable ? (
          <ApprovalAnswers
            className={ASK_FOOTER_CLASS}
            shown={JSON.stringify([
              approval.requestId,
              approval.requestKind,
              approval.detail,
              approval.reason,
              approval.appName,
              approval.appCall,
              approval.pushHooks,
              approval.fullAccessOverride,
              approval.options,
            ])}
            allow={
              allow === undefined
                ? null
                : { label: card?.allow ?? gt`Allow`, warning: allow.warning }
            }
            refuse={
              refuse === undefined
                ? null
                : { label: card?.refuse ?? gt`Refuse`, warning: refuse.warning }
            }
            // An app is allowed one call at a time.
            more={
              card === null && !detailPending
                ? options.filter(({ decision }) => decision !== "accept" && decision !== "decline")
                : []
            }
            disabled={disabled || sent}
            error={null}
            start={
              card !== null ? (
                <span className="text-nd-text-muted">{card.once}</span>
              ) : approval.fullAccessOverride === undefined ? null : (
                <WhyAsked override={approval.fullAccessOverride} />
              )
            }
            onAnswer={(decision) => void answer(decision)}
          />
        ) : (
          <RequestFooter className={ASK_FOOTER_CLASS}>
            <span className="min-w-0 flex-1 text-nd-text-muted">
              <T>The agent has stopped: this request can no longer be answered.</T>
            </span>
            <RequestFooterSpace />
            {onStop === undefined ? null : (
              <AnswerButton disabled={disabled} onAnswer={onStop}>
                <T>Close this run</T>
              </AnswerButton>
            )}
          </RequestFooter>
        )
      }
    >
      {card === null ? (
        <>
          {shell === null ? null : (
            <ApprovalFacts
              environmentId={threadRef.environmentId}
              projectId={shell.projectId}
              worktreePath={shell.worktreePath}
              runtimeMode={shell.runtimeMode}
            >
              {approval.appName ? (
                <RequestFact label={gt({ context: "an app or a tool" })`App`}>
                  {approval.appName}
                </RequestFact>
              ) : null}
            </ApprovalFacts>
          )}
          {pushHooks !== undefined ? (
            <RequestFacts>
              {pushHooksApprovalRows(pushHooks, m).map((row, index) => (
                // oxlint-disable-next-line react/no-array-index-key -- rows never reorder and two hooks may read alike
                <RequestFact key={index} label={row.label}>
                  {row.name === undefined ? null : <span className="me-2">{row.name}</span>}
                  <code className="font-mono text-xs">{row.code}</code>
                </RequestFact>
              ))}
            </RequestFacts>
          ) : approval.detail ? (
            <ExactText text={approval.detail} kind={words.kind} author={words.author} />
          ) : (
            <RequestNote>
              {detailPending ? (
                <T>The text of this request has not arrived yet.</T>
              ) : (
                <T>The agent does not say more about this request.</T>
              )}
            </RequestNote>
          )}
        </>
      ) : (
        <AppCallDetails card={card} writer={name} />
      )}
      {error === null ? null : (
        <div className="px-3.5 pb-2.5">
          <RequestError>{error}</RequestError>
        </div>
      )}
    </AskCard>
  );
}
