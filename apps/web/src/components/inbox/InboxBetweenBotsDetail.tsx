import {
  AuthOrchestrationOperateScope,
  BOT_CHAIN_MESSAGE_LIMIT,
  BOT_EXCHANGE_MESSAGE_LIMIT,
  type BotExchangeDecisionInput,
  type EnvironmentId,
  type InboxBetweenBotsItem,
} from "@yunoo/contracts";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@yunoo/client-runtime/state/runtime";
import { T, useGT } from "gt-react";
import { useState } from "react";

import { inboxEnvironment, inboxDecision } from "~/state/inbox";
import { useEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import { Textarea } from "../ui/textarea";
import { InboxBotExchange } from "./InboxBotExchange";

/** The whole exchange, oldest first, folded. */
function InboxBetweenBotsMessages(props: {
  item: InboxBetweenBotsItem;
  environmentId: EnvironmentId;
}) {
  return <InboxBotExchange {...props} />;
}

export function InboxBetweenBotsDetail(props: {
  item: InboxBetweenBotsItem;
  environmentId: EnvironmentId;
  onSent: () => void;
}) {
  const { item, environmentId } = props;
  const gt = useGT();
  const canDecide = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const decide = useAtomCommand(inboxEnvironment.decideBetweenBots, { reportFailure: false });
  const decision$ = inboxDecision(environmentId, item);
  const [text, setText] = useState(decision$.restored()?.text ?? "");
  const [deciding, setDeciding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const send = async (input: BotExchangeDecisionInput) => {
    if (!canDecide || deciding) return;
    setDeciding(true);
    setError(null);
    decision$.begin(
      input.decision === "continue"
        ? "continued"
        : input.decision === "stop"
          ? "stopped"
          : "answered",
      { text },
    );
    props.onSent();
    const result = await decide({ environmentId, input });
    if (result._tag === "Success") return;
    setDeciding(false);
    const failure = isAtomCommandInterrupted(result) ? null : squashAtomCommandFailure(result);
    const message =
      failure instanceof Error ? failure.message : gt`The exchange couldn't be updated.`;
    decision$.rollback(gt`The answer was not sent`, message);
    if (failure !== null) setError(message);
  };

  const disabled = !canDecide || deciding;
  const answer = text.trim();
  return (
    <div className="flex flex-col gap-5">
      <InboxBetweenBotsMessages item={item} environmentId={environmentId} />
      <section className="flex flex-col gap-2">
        <Textarea
          aria-label={gt`Your answer`}
          placeholder={gt`Answer both bots yourself`}
          value={text}
          disabled={disabled}
          onChange={(event) => setText(event.target.value)}
        />
        <div className="flex flex-wrap gap-2">
          <Button
            disabled={disabled || answer === ""}
            onClick={() =>
              void send({ exchangeId: item.exchangeId, decision: "answer", text: answer })
            }
          >
            <T>Answer myself</T>
          </Button>
          <Button
            variant="outline"
            disabled={disabled}
            onClick={() => void send({ exchangeId: item.exchangeId, decision: "continue" })}
          >
            {gt`Continue (${{
              count:
                item.chainMessageCount === undefined
                  ? BOT_EXCHANGE_MESSAGE_LIMIT
                  : BOT_CHAIN_MESSAGE_LIMIT,
            }} more)`}
          </Button>
          <Button
            variant="outline"
            disabled={disabled}
            onClick={() => void send({ exchangeId: item.exchangeId, decision: "stop" })}
          >
            {gt({ context: "verb, ends an exchange between two bots" })`Stop`}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          <T>
            Your answer goes to both bots and resumes their tasks. Stop closes the exchange and
            every bot task it led to, and tells both bots.
          </T>
        </p>
      </section>
      {error === null ? null : (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
