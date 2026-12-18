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
import { T, useGT } from "gt-react";
import { useState } from "react";

import { inboxEnvironment, inboxDecision } from "~/state/inbox";
import { useEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import ChatMarkdown from "../ChatMarkdown";
import { Button } from "../ui/button";
import { Textarea } from "../ui/textarea";

function InboxIssuePlan(props: { item: InboxIssuePlanItem }) {
  return (
    <div className="rounded-xl border bg-card px-4 py-3 text-sm">
      <p className="text-xs font-medium text-muted-foreground">{props.item.identifier}</p>
      <ChatMarkdown text={props.item.plan} cwd={undefined} parseRawHtml={false} />
    </div>
  );
}

export function InboxIssuePlanDetail(props: {
  item: InboxIssuePlanItem;
  environmentId: EnvironmentId;
  onSent: () => void;
}) {
  const { item, environmentId } = props;
  const gt = useGT();
  const canDecide = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const decide = useAtomCommand(inboxEnvironment.decideIssuePlan, { reportFailure: false });
  const decision$ = inboxDecision(environmentId, item);
  const [text, setText] = useState(decision$.restored()?.text ?? "");
  const [deciding, setDeciding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const send = async (input: YunooIssuePlanDecisionInput) => {
    if (!canDecide || deciding) return;
    setDeciding(true);
    setError(null);
    decision$.begin(input.decision === "approve" ? "approved" : "changes-requested", { text });
    props.onSent();
    const result = await decide({ environmentId, input });
    if (result._tag === "Success") return;
    setDeciding(false);
    const failure = isAtomCommandInterrupted(result) ? null : squashAtomCommandFailure(result);
    const message = failure instanceof Error ? failure.message : gt`The plan couldn't be answered.`;
    decision$.rollback(gt`The answer was not sent`, message);
    if (failure !== null) setError(message);
  };

  const disabled = !canDecide || deciding;
  const failed = item.failed === true;
  const changes = text.trim();
  return (
    <div className="flex flex-col gap-5">
      <p className="text-sm text-muted-foreground">
        {failed
          ? gt`The bot's planning run on ${{ identifier: item.identifier }} ended without a plan. Ask for changes to have it plan again.`
          : gt`The bot posted this plan on ${{ identifier: item.identifier }} and waits for your go-ahead before it changes anything.`}
      </p>
      <InboxIssuePlan item={item} />
      <section className="flex flex-col gap-2">
        <Textarea
          aria-label={gt`Changes to ask for`}
          placeholder={gt`What should change in the plan?`}
          value={text}
          disabled={disabled}
          onChange={(event) => setText(event.target.value)}
        />
        <div className="flex flex-wrap gap-2">
          <Button
            disabled={disabled || failed}
            onClick={() => void send({ id: item.issueId, decision: "approve" })}
          >
            <T>Approve plan</T>
          </Button>
          <Button
            variant="outline"
            disabled={disabled || changes === ""}
            onClick={() =>
              void send({ id: item.issueId, decision: "request-changes", text: changes })
            }
          >
            <T>Request changes</T>
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          <T>
            Approve resumes the bot's task: it moves the issue to In Progress, then to In Review
            with its pull request. Your changes go to the bot as a comment on the issue, and it
            posts a new plan.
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
