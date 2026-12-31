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

/** What the owner decides of an exchange two bots wait on. */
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
