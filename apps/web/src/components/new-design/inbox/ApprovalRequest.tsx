import { appCallCard } from "@yunoo/client-runtime/state/app-call-approval";
import type { EnvironmentId, InboxApprovalItem } from "@yunoo/contracts";
import { T, useGT, useMessages } from "gt-react";
import { useContext } from "react";

import { InboxActionsHeld } from "../../inbox/InboxActions";
import { useInboxApproval } from "../../inbox/InboxApprovalDetail";
import { AppCallDetails } from "../requests/AppCallDetails";
import { ApprovalAnswers } from "../requests/ApprovalAnswers";
import { ApprovalFacts } from "../requests/ApprovalFacts";
import { ExactText } from "../requests/ExactText";
import { RequestCard, RequestNote, RequestOutcome } from "../requests/RequestCard";
import { useApprovalWords } from "../requests/approvalWords";
import { RequestTitle } from "./RequestPage";

/** What an agent asks to do, whole, and the answers to it. Once decided, only what it was. */
export function ApprovalRequest(props: {
  readonly item: InboxApprovalItem;
  readonly environmentId: EnvironmentId;
  readonly botName: string | null;
  /** False for a request this version does not know how to accept: it can only be refused here. */
  readonly canAccept: boolean;
  /** Answered somewhere else while on screen. */
  readonly answered: boolean;
  /** What was decided, for a request already done. */
  readonly decided: string | null;
  readonly onSent: () => void;
}) {
  const { item, environmentId, botName, decided } = props;
  const gt = useGT();
  const m = useMessages();
  const held = useContext(InboxActionsHeld);
  const detailPending = item.detailPending === true;
  // Nobody allows what they cannot read yet.
  const canAccept = props.canAccept && !detailPending;
  const { answer, answered, disabled, error, projectRules } = useInboxApproval({
    ...props,
    canAccept,
  });
  const words = useApprovalWords(item.requestKind, botName);
  const card = item.appCall === undefined ? null : appCallCard(item.appCall, m);
  const reason =
    card === null
      ? item.reason
      : card.askers
          .flatMap(({ said }) => said)
          .join(" ")
          .trim() || null;
  const optionOf = (decision: "accept" | "decline") =>
    item.options.find((option) => option.decision === decision);
  return (
    <>
      <RequestTitle>{card?.title ?? words.title}</RequestTitle>
      {reason === null ? (
        card === null && !detailPending ? (
          <p className="mt-1 text-nd-text-muted">
            <T>The agent gave no reason.</T>
          </p>
        ) : null
      ) : (
        <p className="mt-1 whitespace-pre-line text-nd-text-muted wrap-anywhere">{reason}</p>
      )}
      <RequestCard className="mt-4">
        {card === null ? (
          <>
            <ApprovalFacts
              environmentId={environmentId}
              projectId={item.projectId}
              worktreePath={item.worktreePath}
              runtimeMode={item.runtimeMode}
            />
            {item.command ? (
              <ExactText
                text={item.command}
                kind={words.kind}
                author={words.author}
                boxClassName="max-h-[max(160px,calc(100vh-520px))]"
              />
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
          <AppCallDetails card={card} writer={botName} />
        )}
      </RequestCard>
      {decided !== null ? (
        <RequestOutcome refused={item.outcome === "denied" || item.outcome === "stopped"}>
          {decided}
        </RequestOutcome>
      ) : answered ? (
        <RequestOutcome>
          <T>No longer waiting</T>
        </RequestOutcome>
      ) : (
        <ApprovalAnswers
          shown={JSON.stringify([
            item.requestId,
            item.requestKind,
            item.command,
            item.reason,
            item.appCall,
            item.options,
            item.projectRules,
            item.worktreePath,
            item.runtimeMode,
          ])}
          allow={
            canAccept
              ? { label: card?.allow ?? gt`Allow`, warning: optionOf("accept")?.warning }
              : null
          }
          refuse={{ label: card?.refuse ?? gt`Refuse`, warning: optionOf("decline")?.warning }}
          // An app is allowed one call at a time.
          more={
            card === null && canAccept
              ? item.options.filter(
                  ({ decision }) => decision === "acceptForSession" || decision === "cancel",
                )
              : []
          }
          projectRules={projectRules}
          disabled={disabled || held}
          error={error}
          start={card === null ? null : <span className="text-nd-text-muted">{card.once}</span>}
          onAnswer={(decision) => void answer(decision)}
        />
      )}
    </>
  );
}
