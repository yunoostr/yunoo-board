import {
  AuthOrchestrationOperateScope,
  type BotExchangeDecisionInput,
  type EnvironmentId,
  type InboxBetweenBotsItem,
} from "@yunoo/contracts";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@yunoo/client-runtime/state/runtime";
import { useGT } from "gt-react";
import { useState } from "react";

import { inboxEnvironment, inboxDecision } from "~/state/inbox";
import { useEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { InboxActions } from "./InboxActions";
import { InboxBotExchange } from "./InboxBotExchange";

/** The whole exchange, oldest first, folded. */
function InboxBetweenBotsMessages(props: {
  item: InboxBetweenBotsItem;
  environmentId: EnvironmentId;
}) {
  return <InboxBotExchange {...props} />;
}

/** What the owner decides of an exchange two bots wait on. Both designs use it. */
export function useInboxBetweenBots(props: {
  readonly item: InboxBetweenBotsItem;
  readonly environmentId: EnvironmentId;
  readonly onSent: () => void;
}) {
  const { item, environmentId } = props;
  const gt = useGT();
  const canDecide = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const decide = useAtomCommand(inboxEnvironment.decideBetweenBots, { reportFailure: false });
  const decision$ = inboxDecision(environmentId, item);
  const [deciding, setDeciding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const send = async (input: BotExchangeDecisionInput) => {
    if (!canDecide || deciding) return false;
    setDeciding(true);
    setError(null);
    decision$.begin(
      input.decision === "continue"
        ? "continued"
        : input.decision === "stop"
          ? "stopped"
          : "answered",
      input.decision === "answer" ? { text: input.text } : undefined,
    );
    props.onSent();
    const result = await decide({ environmentId, input });
    if (result._tag === "Success") return true;
    setDeciding(false);
    const failure = isAtomCommandInterrupted(result) ? null : squashAtomCommandFailure(result);
    const message =
      failure instanceof Error ? failure.message : gt`The exchange couldn't be updated.`;
    decision$.rollback(gt`The answer was not sent`, message);
    if (failure !== null) setError(message);
    return false;
  };

  return {
    disabled: !canDecide || deciding,
    error,
    restoredText: decision$.restored()?.text,
    send,
  };
}

export function InboxBetweenBotsDetail(props: {
  item: InboxBetweenBotsItem;
  environmentId: EnvironmentId;
  primaryLabel: string | null;
  replyPlaceholder: string;
  onSent: () => void;
}) {
  const { item, environmentId } = props;
  const gt = useGT();
  const { disabled, error, restoredText, send } = useInboxBetweenBots(props);

  const exchangeId = item.exchangeId;
  return (
    <div className="flex flex-col gap-5">
      <InboxBetweenBotsMessages item={item} environmentId={environmentId} />
      <InboxActions
        primary={
          props.primaryLabel === null
            ? null
            : {
                label: props.primaryLabel,
                onPress: () => void send({ exchangeId, decision: "continue" }),
              }
        }
        reply={{
          placeholder: props.replyPlaceholder,
          restored: restoredText,
          onSend: (text) => send({ exchangeId, decision: "answer", text }),
        }}
        stop={{
          label: gt({ context: "verb, ends an exchange between two bots" })`Stop`,
          onPress: () => void send({ exchangeId, decision: "stop" }),
        }}
        disabled={disabled}
        error={error}
      />
    </div>
  );
}
