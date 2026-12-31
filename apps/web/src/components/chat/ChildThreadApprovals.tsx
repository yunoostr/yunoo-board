import { useAtomValue } from "@effect/atom-react";
import {
  AuthOrchestrationOperateScope,
  type ProviderApprovalDecision,
  type RuntimeRequestId,
  type ScopedThreadRef,
} from "@yunoo/contracts";
import type { ChildThreadApproval } from "@yunoo/client-runtime/state/thread-requests";
import {
  fullAccessOverrideExplanation,
  PUSH_HOOKS_APPROVAL_QUESTION,
} from "@yunoo/client-runtime/state/thread-requests";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@yunoo/client-runtime/state/runtime";
import { T, useGT, useMessages, Var } from "gt-react";
import { type ReactNode, useState } from "react";
import { cn } from "~/lib/utils";
import { useEnvironmentScope } from "../../state/session";
import { childThreadApprovalsAtom, threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { ThreadApproval } from "../new-design/requests/ThreadApproval";
import { AppCallCard } from "./AppCallCard";
import { ApprovalText } from "./ApprovalText";
import { ComposerBanner } from "./ComposerBanner";
import { ComposerPendingApprovalActions } from "./ComposerPendingApprovalActions";
import { PushHooksApprovalDetails } from "./PushHooksApprovalDetails";
import { useApprovalTextGuard } from "./useApprovalTextGuard";
import { useNewComposerLayout } from "./useNewComposerLayout";

export function ChildApproval({
  entry,
  askedIn,
  asCard = false,
  position,
}: {
  entry: ChildThreadApproval;
  /** The thread the owner reads, for the new design's card. */
  askedIn?: ScopedThreadRef | undefined;
  /** Drawn as the new design's card. */
  asCard?: boolean;
  /** "1 of 2", when several children ask. */
  position?: ReactNode;
}) {
  const canRespond = useEnvironmentScope(entry.thread.environmentId, AuthOrchestrationOperateScope);
  const respond = useAtomCommand(threadEnvironment.respondToApproval, { reportFailure: false });
  const gt = useGT();
  const messages = useMessages();
  const [responding, setResponding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { approval } = entry;
  const isMeant = useApprovalTextGuard(approval);
  const answer = async (requestId: RuntimeRequestId, decision: ProviderApprovalDecision) => {
    if (!canRespond || responding || !isMeant(decision)) return;
    setResponding(true);
    setError(null);
    const result = await respond({
      environmentId: entry.thread.environmentId,
      input: { threadId: entry.thread.threadId, requestId, decision },
    });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const failure = squashAtomCommandFailure(result);
      setError(
        failure instanceof Error ? failure.message : gt`Failed to submit approval decision.`,
      );
    }
    setResponding(false);
    return result;
  };
  if (asCard) {
    return (
      <ThreadApproval
        threadRef={entry.thread}
        askedIn={askedIn}
        approval={approval}
        subAgent={entry.title}
        position={position}
        disabled={!canRespond || responding}
        error={error}
        onAnswer={async (decision) =>
          (await answer(approval.requestId, decision))?._tag === "Success"
        }
      />
    );
  }
  if (approval.appCall) {
    return (
      <section aria-label={gt`Approval from ${{ title: entry.title }}`}>
        <p className="mb-2 text-xs font-medium">
          <T>
            Approval needed from <Var>{entry.title}</Var>
          </T>
        </p>
        <AppCallCard
          appCall={approval.appCall}
          environmentId={entry.thread.environmentId}
          disabled={!canRespond || responding}
          onAnswer={(decision) => void answer(approval.requestId, decision)}
          closed={
            approval.responseCapability === "live" ? undefined : (
              <T>Provider process is gone. Interrupt or restart the child thread to respond.</T>
            )
          }
          error={error}
        />
      </section>
    );
  }
  return (
    <section
      aria-label={gt`Approval from ${{ title: entry.title }}`}
      className="rounded-lg border border-border bg-background p-3 text-xs"
    >
      <p className="mb-2 font-medium">
        <T>
          Approval needed from <Var>{entry.title}</Var>
        </T>
      </p>
      {approval.pushHooks ? (
        <>
          <p className="mb-1">{messages(PUSH_HOOKS_APPROVAL_QUESTION)}</p>
          <PushHooksApprovalDetails pushHooks={approval.pushHooks} />
        </>
      ) : approval.detailPending ? (
        <p>
          <T>The text of this request has not arrived yet.</T>
        </p>
      ) : (
        <ApprovalText text={approval.detail || approval.requestKind} />
      )}
      {approval.appName ? <p className="mt-2 text-muted-foreground">{approval.appName}</p> : null}
      {approval.responseCapability !== "live" ? (
        <p className="mt-2 text-warning">
          <T>Provider process is gone. Interrupt or restart the child thread to respond.</T>
        </p>
      ) : null}
      {approval.reason ? <p className="mt-2 text-muted-foreground">{approval.reason}</p> : null}
      {approval.fullAccessOverride ? (
        <p className="mt-2 text-muted-foreground">
          {fullAccessOverrideExplanation(approval.fullAccessOverride, messages)}
        </p>
      ) : null}
      <div className="mt-2 flex flex-wrap gap-2">
        <ComposerPendingApprovalActions
          requestId={approval.requestId}
          isResponding={responding}
          canRespond={approval.responseCapability === "live"}
          disabled={!canRespond}
          refuseOnly={approval.detailPending === true}
          options={approval.options}
          onRespondToApproval={answer}
        />
      </div>
      {error !== null ? (
        <p role="alert" className="mt-2 text-destructive">
          {error}
        </p>
      ) : null}
    </section>
  );
}

const childApprovalKey = (entry: ChildThreadApproval) =>
  JSON.stringify([entry.thread.environmentId, entry.thread.threadId, entry.approval.requestId]);

export function ChildThreadApprovals({
  threadRef,
  comesAfterOwn = false,
}: {
  threadRef: ScopedThreadRef | null;
  /** The thread itself waits for an answer: the new design asks for that one first. */
  comesAfterOwn?: boolean;
}) {
  const gt = useGT();
  const newLayout = useNewComposerLayout();
  const approvals = useAtomValue(childThreadApprovalsAtom(threadRef));
  if (approvals.length === 0) return null;
  if (newLayout) {
    // One at a time, and one nothing can answer any more never holds the others back.
    const entry =
      approvals.find(({ approval }) => approval.responseCapability === "live") ?? approvals[0];
    if (comesAfterOwn || entry === undefined) return null;
    return (
      <ComposerBanner.Attachment className="mx-auto max-w-(--chat-content-max-width)">
        <ChildApproval
          key={childApprovalKey(entry)}
          entry={entry}
          askedIn={threadRef ?? undefined}
          asCard
          position={
            approvals.length > 1 ? gt`${{ step: 1 }} of ${{ total: approvals.length }}` : undefined
          }
        />
      </ComposerBanner.Attachment>
    );
  }
  return (
    <div
      className={cn(
        "mb-2 flex flex-col gap-2 overflow-auto",
        // What an app is sent is read before it is allowed: it gets the room it needs.
        approvals.some(({ approval }) => approval.appCall) ? "max-h-[60vh]" : "max-h-80",
      )}
    >
      {approvals.map((entry) => (
        <ChildApproval key={childApprovalKey(entry)} entry={entry} />
      ))}
    </div>
  );
}
