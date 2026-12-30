import {
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type InboxIssuePlanItem,
  type YunooIssuePlanDecisionInput,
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
import ChatMarkdown from "../ChatMarkdown";
import { InboxActions } from "./InboxActions";

function InboxIssuePlan(props: { item: InboxIssuePlanItem }) {
  return (
    <div className="rounded-xl border bg-card px-4 py-3 text-sm">
      <p className="text-xs font-medium text-muted-foreground">{props.item.identifier}</p>
      <ChatMarkdown text={props.item.plan} cwd={undefined} parseRawHtml={false} />
    </div>
  );
}

// The server wants a text to plan again; a failed run has no change to ask for.
const PLAN_AGAIN = "Plan again.";

/** What the owner decides of an issue's plan. Both designs use it. */
export function useInboxIssuePlan(props: {
  readonly item: InboxIssuePlanItem;
  readonly environmentId: EnvironmentId;
  readonly onSent: () => void;
}) {
  const { item, environmentId } = props;
  const gt = useGT();
  const canDecide = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const decide = useAtomCommand(inboxEnvironment.decideIssuePlan, { reportFailure: false });
  const decision$ = inboxDecision(environmentId, item);
  const [deciding, setDeciding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const send = async (input: YunooIssuePlanDecisionInput) => {
    if (!canDecide || deciding) return false;
    setDeciding(true);
    setError(null);
    decision$.begin(
      input.decision === "approve" ? "approved" : "changes-requested",
      input.decision === "approve" ? undefined : { text: input.text },
    );
    props.onSent();
    const result = await decide({ environmentId, input });
    if (result._tag === "Success") return true;
    setDeciding(false);
    const failure = isAtomCommandInterrupted(result) ? null : squashAtomCommandFailure(result);
    const message = failure instanceof Error ? failure.message : gt`The plan couldn't be answered.`;
    decision$.rollback(gt`The answer was not sent`, message);
    if (failure !== null) setError(message);
    return false;
  };

  /** Approves the plan, or asks for a new one when the planning run failed. */
  const accept = () =>
    send(
      item.failed === true
        ? { id: item.issueId, decision: "request-changes", text: PLAN_AGAIN }
        : { id: item.issueId, decision: "approve" },
    );
  const requestChanges = (text: string) =>
    send({ id: item.issueId, decision: "request-changes", text });

  return {
    accept,
    disabled: !canDecide || deciding,
    error,
    requestChanges,
    restoredText: decision$.restored()?.text,
  };
}

export function InboxIssuePlanDetail(props: {
  item: InboxIssuePlanItem;
  environmentId: EnvironmentId;
  primaryLabel: string | null;
  replyPlaceholder: string;
  /** Off outside the inbox: no `Y` or `R` on an issue page. */
  shortcuts?: boolean;
  onSent: () => void;
}) {
  const { item } = props;
  const { accept, disabled, error, requestChanges, restoredText } = useInboxIssuePlan(props);

  return (
    <div className="flex flex-col gap-5">
      <InboxIssuePlan item={item} />
      <InboxActions
        primary={
          props.primaryLabel === null
            ? null
            : {
                label: props.primaryLabel,
                onPress: () => void accept(),
              }
        }
        reply={{
          placeholder: props.replyPlaceholder,
          restored: restoredText,
          onSend: requestChanges,
        }}
        disabled={disabled}
        error={error}
        shortcuts={props.shortcuts !== false}
      />
    </div>
  );
}
