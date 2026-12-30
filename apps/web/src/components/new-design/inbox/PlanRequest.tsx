import type { EnvironmentId, InboxIssuePlanItem } from "@yunoo/contracts";
import { T, useGT } from "gt-react";
import { type Ref, useContext } from "react";

import ChatMarkdown from "../../ChatMarkdown";
import { InboxActionsHeld } from "../../inbox/InboxActions";
import { useIssuePlanDecision } from "../../inbox/InboxIssuePlanDetail";
import { AnswerField, type AnswerFieldHandle } from "../requests/AnswerField";
import {
  AnswerButton,
  RequestCard,
  RequestError,
  RequestFooter,
  RequestFooterSpace,
} from "../requests/RequestCard";

/** An issue's plan, whole, under its author's name. */
export function PlanCard(props: {
  readonly item: InboxIssuePlanItem;
  readonly environmentId: EnvironmentId;
  readonly botName: string | null;
}) {
  const { item, botName } = props;
  const gt = useGT();
  return item.plan.trim() === "" ? null : (
    <RequestCard className="mt-4">
      <header className="flex items-center gap-2.5 px-3.5 py-2.5">
        <span className="shrink-0 rounded-md bg-nd-control px-1.5 text-xs leading-5 text-nd-text-muted">
          {item.failed === true ? <T>Last message</T> : <T context="a bot's plan">Plan</T>}
        </span>
        <h3 className="min-w-0 flex-1 truncate font-medium">{item.identifier}</h3>
        {botName === null ? null : (
          <span className="shrink-0 text-xs text-nd-text-faint">
            {gt`Written by ${{ name: botName }}`}
          </span>
        )}
      </header>
      <ChatMarkdown
        text={item.plan}
        cwd={undefined}
        environmentId={props.environmentId}
        parseRawHtml={false}
        className="px-3.5 py-3 text-nd-body"
      />
    </RequestCard>
  );
}

/** The answers to a plan: go ahead, or say what to change. */
export function PlanAnswers(props: {
  readonly item: InboxIssuePlanItem;
  readonly environmentId: EnvironmentId;
  /** False for a plan this version does not know how to accept. */
  readonly canAccept: boolean;
  readonly fieldRef: Ref<AnswerFieldHandle>;
  readonly onSent: () => void;
}) {
  // Apart from the rest: the compiler takes everything read beside a ref for the ref itself.
  const { fieldRef, ...request } = props;
  const { item, environmentId } = request;
  const gt = useGT();
  const held = useContext(InboxActionsHeld);
  const plan = useIssuePlanDecision(item, environmentId, request.onSent);
  const disabled = plan.disabled || held;
  return (
    <>
      {request.canAccept ? (
        <RequestFooter>
          <RequestFooterSpace />
          <AnswerButton variant="default" disabled={disabled} onAnswer={plan.accept}>
            {item.failed === true ? <T>Ask for a plan again</T> : <T>Accept the plan</T>}
          </AnswerButton>
        </RequestFooter>
      ) : null}
      <div className="h-2" />
      <AnswerField
        ref={fieldRef}
        environmentId={environmentId}
        ownerKey={`inbox-plan:${environmentId}:${item.id}`}
        placeholder={gt`Or say what to change`}
        initialText={plan.restored}
        disabled={disabled}
        onSend={plan.requestChanges}
      />
      <RequestError>{plan.error}</RequestError>
    </>
  );
}
