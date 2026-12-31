import {
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type InboxApprovalItem,
  type ProviderApprovalDecision,
  type ProviderApprovalProjectRules,
} from "@yunoo/contracts";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@yunoo/client-runtime/state/runtime";
import { T, useGT, Var } from "gt-react";
import { useState } from "react";

import { inboxDecision } from "~/state/inbox";
import { useEnvironmentScope } from "~/state/session";
import { threadEnvironment } from "~/state/threads";
import { useAtomCommand } from "~/state/use-atom-command";
import { AlertDialogDescription, AlertDialogHeader, AlertDialogTitle } from "../ui/alert-dialog";

/** What allowing always in a project saves, and where: the whole of its confirmation. */
export function ProjectRulesText({
  projectRules,
}: {
  readonly projectRules: ProviderApprovalProjectRules;
}) {
  return (
    <>
      <AlertDialogHeader>
        <AlertDialogTitle>
          <T>Always allow in this project?</T>
        </AlertDialogTitle>
        <AlertDialogDescription>
          <T>
            This approves the request and saves the rules below to Claude Code's local settings for
            this project. What they match will no longer ask in any thread of this project.
          </T>
        </AlertDialogDescription>
      </AlertDialogHeader>
      <div className="mx-6 mb-6 flex flex-col gap-3 text-sm">
        <ul className="flex flex-col gap-1 rounded-lg border bg-muted/40 px-3 py-2">
          {projectRules.rules.map((rule) => (
            <li key={rule}>
              <code className="break-all font-mono">{rule}</code>
            </li>
          ))}
        </ul>
        <p className="wrap-anywhere text-muted-foreground">
          <T>
            Saved in{" "}
            <Var>
              <code className="font-mono text-xs">{projectRules.file}</code>
            </Var>
            . To take a rule back, remove it from that file.
          </T>
        </p>
      </div>
    </>
  );
}

/** An approval's answer: who may give it, and what becomes of it. */
export function useInboxApproval(props: {
  readonly item: InboxApprovalItem;
  readonly environmentId: EnvironmentId;
  readonly answered: boolean;
  /** False for a request this version does not know how to accept: it can only be refused. */
  readonly canAccept: boolean;
  readonly onSent: () => void;
}) {
  const { item, environmentId } = props;
  // Nobody allows what they cannot read yet.
  const canAccept = props.canAccept && item.detailPending !== true;
  const gt = useGT();
  const canRespond = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const respond = useAtomCommand(threadEnvironment.respondToApproval, { reportFailure: false });
  const decision$ = inboxDecision(environmentId, item);
  const [responding, setResponding] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // While our own answer is in flight, the item leaving the inbox is that answer, not another one.
  const answered = props.answered && !responding;

  const answer = async (decision: ProviderApprovalDecision) => {
    if (!canRespond || responding || answered) return;
    if (!canAccept && decision !== "decline" && decision !== "cancel") return;
    setConfirming(false);
    setResponding(true);
    setError(null);
    decision$.begin(decision === "decline" || decision === "cancel" ? "denied" : "approved");
    props.onSent();
    const result = await respond({
      environmentId,
      input: { threadId: item.threadId, requestId: item.requestId, decision },
    });
    if (result._tag === "Success") return;
    setResponding(false);
    const failure = isAtomCommandInterrupted(result) ? null : squashAtomCommandFailure(result);
    const message =
      failure instanceof Error ? failure.message : gt`Failed to submit approval decision.`;
    decision$.rollback(gt`The answer was not sent`, message);
    if (failure !== null) setError(message);
  };

  const disabled = !canRespond || responding || answered;
  return {
    answer,
    answered,
    confirming,
    disabled,
    error,
    /** What always allowing it here would save, or null when it is not offered. */
    projectRules: canAccept && item.appCall === undefined ? item.projectRules : null,
    setConfirming,
  };
}
