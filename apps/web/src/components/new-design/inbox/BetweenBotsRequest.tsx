import type { EnvironmentId, InboxBetweenBotsItem } from "@yunoo/contracts";
import { useGT } from "gt-react";
import { type Ref, useContext } from "react";

import { InboxActionsHeld } from "../../inbox/InboxActions";
import { useInboxBetweenBots } from "../../inbox/InboxBetweenBotsDetail";
import { AnswerField, type AnswerFieldHandle } from "../requests/AnswerField";
import {
  AnswerButton,
  RequestError,
  RequestFooter,
  RequestFooterSpace,
} from "../requests/RequestCard";

/** The answers to a message held between two bots: let it through, stop, or write to both. */
export function BetweenBotsAnswers(props: {
  readonly item: InboxBetweenBotsItem;
  readonly environmentId: EnvironmentId;
  /** Null for a request this version does not know how to let through. */
  readonly primaryLabel: string | null;
  readonly replyPlaceholder: string;
  readonly fieldRef: Ref<AnswerFieldHandle>;
  readonly onSent: () => void;
}) {
  // Apart from the rest: the compiler takes everything read beside a ref for the ref itself.
  const { fieldRef, ...request } = props;
  const { item, environmentId, primaryLabel } = request;
  const { exchangeId } = item;
  const gt = useGT();
  const held = useContext(InboxActionsHeld);
  const exchange = useInboxBetweenBots(request);
  const disabled = exchange.disabled || held;
  return (
    <>
      <RequestFooter>
        <RequestFooterSpace />
        <AnswerButton
          disabled={disabled}
          onAnswer={() => void exchange.send({ exchangeId, decision: "stop" })}
        >
          {gt({ context: "verb, ends an exchange between two bots" })`Stop`}
        </AnswerButton>
        {primaryLabel === null ? null : (
          <AnswerButton
            variant="default"
            disabled={disabled}
            onAnswer={() => void exchange.send({ exchangeId, decision: "continue" })}
          >
            {primaryLabel}
          </AnswerButton>
        )}
      </RequestFooter>
      <div className="h-2" />
      <AnswerField
        ref={fieldRef}
        environmentId={environmentId}
        ownerKey={`inbox-exchange:${environmentId}:${item.id}`}
        placeholder={request.replyPlaceholder}
        initialText={exchange.restoredText}
        disabled={disabled}
        onSend={(text) => exchange.send({ exchangeId, decision: "answer", text })}
      />
      <RequestError>{exchange.error}</RequestError>
    </>
  );
}
