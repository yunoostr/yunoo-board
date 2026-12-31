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
import { T, useGT, useMessages, Var } from "gt-react";
import { useState } from "react";

import { inboxDecision } from "~/state/inbox";
import { useEnvironmentScope } from "~/state/session";
import { threadEnvironment } from "~/state/threads";
import { useAtomCommand } from "~/state/use-atom-command";
import { AppCallCard } from "../chat/AppCallCard";
import { ApprovalText } from "../chat/ApprovalText";
import { useApprovalTextGuard } from "../chat/useApprovalTextGuard";
import { runtimeModeConfig } from "../chat/runtimeModeConfig";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";
import { InboxActions } from "./InboxActions";

function Field(props: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <dt className="text-xs font-medium text-muted-foreground">{props.label}</dt>
      <dd className="min-w-0 text-sm">{props.children}</dd>
    </div>
  );
}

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

/** An approval's answer: who may give it, and what becomes of it. Both designs use it. */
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

export function InboxApprovalDetail(props: {
  item: InboxApprovalItem;
  environmentId: EnvironmentId;
  answered: boolean;
  primaryLabel: string | null;
  onSent: () => void;
}) {
  const { item, environmentId } = props;
  const gt = useGT();
  const m = useMessages();
  const detailPending = item.detailPending === true;
  const canAccept = props.primaryLabel !== null && !detailPending;
  const isMeant = useApprovalTextGuard(item);
  const {
    answer: send,
    answered,
    confirming,
    disabled,
    error,
    projectRules,
    setConfirming,
  } = useInboxApproval({ ...props, canAccept });
  const answer = async (decision: ProviderApprovalDecision) => {
    if (isMeant(decision)) await send(decision);
  };
  if (item.appCall !== undefined) {
    return (
      <AppCallCard
        appCall={item.appCall}
        environmentId={environmentId}
        disabled={disabled}
        canAllow={canAccept}
        onAnswer={(decision) => void answer(decision)}
        closed={answered ? <T>No longer waiting</T> : undefined}
        error={error}
      />
    );
  }
  return (
    <div className="flex flex-col gap-5">
      <section className="flex flex-col gap-2">
        <h3 className="text-sm font-medium">
          <T>Command</T>
        </h3>
        {detailPending ? (
          <p className="text-sm">
            <T>The text of this request has not arrived yet.</T>
          </p>
        ) : (
          <ApprovalText
            text={item.command ?? item.requestKind}
            className="rounded-lg border bg-muted/40 px-3 py-2"
          />
        )}
      </section>
      <dl className="grid gap-4 sm:grid-cols-2">
        {detailPending ? null : (
          <Field label={gt`Why`}>
            {item.reason ?? (
              <span className="text-muted-foreground">
                <T>The agent gave no reason.</T>
              </span>
            )}
          </Field>
        )}
        <Field label={gt`Permission mode`}>{m(runtimeModeConfig[item.runtimeMode].label)}</Field>
        <Field label={gt`Worktree`}>
          {item.worktreePath === null ? (
            <T>Project folder</T>
          ) : (
            <code className="break-all font-mono text-xs">{item.worktreePath}</code>
          )}
        </Field>
      </dl>
      {answered ? (
        <p role="status" className="rounded-lg border bg-muted/40 px-3 py-2 text-sm">
          <T>No longer waiting</T>
        </p>
      ) : (
        <InboxActions
          shown={JSON.stringify([
            item.requestId,
            item.requestKind,
            item.command,
            item.reason,
            item.projectRules,
            item.worktreePath,
            item.runtimeMode,
          ])}
          primary={
            props.primaryLabel === null || detailPending
              ? null
              : { label: props.primaryLabel, onPress: () => void answer("accept") }
          }
          secondary={
            projectRules === null
              ? null
              : { label: gt`Always allow in this project`, onPress: () => setConfirming(true) }
          }
          stop={{ label: gt`Deny`, onPress: () => void answer("decline") }}
          disabled={disabled}
          error={error}
        />
      )}
      {projectRules === null ? null : (
        <AlertDialog open={confirming && !disabled} onOpenChange={setConfirming}>
          <AlertDialogPopup>
            <ProjectRulesText projectRules={projectRules} />
            <AlertDialogFooter>
              <AlertDialogClose render={<Button variant="outline" />}>
                <T>Cancel</T>
              </AlertDialogClose>
              <Button onClick={() => void answer("acceptAlways")}>
                <T>Save and approve</T>
              </Button>
            </AlertDialogFooter>
          </AlertDialogPopup>
        </AlertDialog>
      )}
    </div>
  );
}
