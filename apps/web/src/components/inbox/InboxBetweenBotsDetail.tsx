import {
  AuthOrchestrationOperateScope,
  BOT_CHAIN_MESSAGE_LIMIT,
  BOT_EXCHANGE_MESSAGE_LIMIT,
  type BotExchangeDecisionInput,
  type BotMessage,
  type EnvironmentId,
  type InboxBetweenBotsItem,
} from "@yunoo/contracts";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@yunoo/client-runtime/state/runtime";
import { T, useGT } from "gt-react";
import { useState } from "react";

import { useEnvironmentBots } from "~/state/bots";
import { inboxEnvironment } from "~/state/inbox";
import { useEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { cn } from "~/lib/utils";
import { findEnvironmentBot } from "../bots/botAddress.logic";
import { Button } from "../ui/button";
import { Textarea } from "../ui/textarea";
import { InboxAge, InboxItemAvatar } from "./InboxItemParts";
import { inboxBouilleState } from "./inboxKind";

function useMessageTypeLabel() {
  const gt = useGT();
  return (type: BotMessage["type"]) => {
    switch (type) {
      case "question":
        return gt({ context: "type of a message between bots" })`Question`;
      case "handoff":
        return gt({ context: "type of a message between bots: a task passed on" })`Handoff`;
      case "reply":
        return gt({ context: "type of a message between bots" })`Reply`;
    }
  };
}

/** The whole exchange, oldest first; a held message shows it was not delivered. */
export function InboxBetweenBotsMessages(props: {
  item: InboxBetweenBotsItem;
  environmentId: EnvironmentId;
}) {
  const { item, environmentId } = props;
  const typeLabel = useMessageTypeLabel();
  const { entries } = useEnvironmentBots();
  const botFor = (id: BotMessage["fromBotId"]) =>
    findEnvironmentBot(entries, environmentId, id)?.bot;
  const nameOf = (id: BotMessage["fromBotId"]) => botFor(id)?.name ?? id;
  return (
    <ol className="flex flex-col gap-3">
      {item.messages.map((message) => {
        const held = message.status === "held";
        return (
          <li
            key={message.id}
            className={cn(
              "flex gap-3 rounded-xl border bg-card px-4 py-3 text-sm",
              held && "border-dashed",
            )}
          >
            <InboxItemAvatar
              environmentId={environmentId}
              bot={botFor(message.fromBotId)}
              state={inboxBouilleState(item)}
              size={32}
              className="size-8"
            />
            <div className="min-w-0 flex-1">
              <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                <span className="font-medium text-foreground">{nameOf(message.fromBotId)}</span>
                <span>→ {nameOf(message.toBotId)}</span>
                <span>{typeLabel(message.type)}</span>
                <InboxAge createdAt={message.createdAt} />
                {held ? (
                  <span className="rounded-sm bg-warning/8 px-1.5 py-0.5 font-medium text-warning-foreground dark:bg-warning/16">
                    <T>Not delivered</T>
                  </span>
                ) : null}
              </p>
              {message.subject === item.title ? null : (
                <p className="mt-1 font-medium">{message.subject}</p>
              )}
              <p className="mt-1 whitespace-pre-wrap break-words">{message.body}</p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export function InboxBetweenBotsDetail(props: {
  item: InboxBetweenBotsItem;
  environmentId: EnvironmentId;
  onSent: () => void;
}) {
  const { item, environmentId } = props;
  const gt = useGT();
  const { entries } = useEnvironmentBots();
  const canDecide = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const decide = useAtomCommand(inboxEnvironment.decideBetweenBots, { reportFailure: false });
  const [text, setText] = useState("");
  const [deciding, setDeciding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const nameOf = (id: BotMessage["fromBotId"]) =>
    findEnvironmentBot(entries, environmentId, id)?.bot.name ?? id;
  const first = item.messages[0];
  const sent = item.messages.filter((message) => message.status !== "held").length;

  const send = async (input: BotExchangeDecisionInput) => {
    if (!canDecide || deciding) return;
    setDeciding(true);
    setError(null);
    const result = await decide({ environmentId, input });
    if (result._tag === "Success") return props.onSent();
    setDeciding(false);
    if (isAtomCommandInterrupted(result)) return;
    const failure = squashAtomCommandFailure(result);
    setError(failure instanceof Error ? failure.message : gt`The exchange couldn't be updated.`);
  };

  const disabled = !canDecide || deciding;
  const answer = text.trim();
  return (
    <div className="flex flex-col gap-5">
      {item.chainMessageCount !== undefined ? (
        <p className="text-sm text-muted-foreground">
          {gt`Bots opened tasks for one another by mail and sent ${{ count: item.chainMessageCount }} messages in this chain. The next one waits for you.`}
        </p>
      ) : first === undefined ? null : (
        <p className="text-sm text-muted-foreground">
          {gt`${{ first: nameOf(first.fromBotId) }} and ${{ second: nameOf(first.toBotId) }} sent ${{ count: sent }} messages on this subject. The next one waits for you.`}
        </p>
      )}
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
