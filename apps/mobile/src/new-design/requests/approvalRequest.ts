import type { PendingApproval } from "@yunoo/client-runtime/work-log/thread-feed";
import type {
  BotId,
  EnvironmentId,
  ProviderApprovalDecision,
  ProviderApprovalProjectRules,
  RuntimeRequestId,
} from "@yunoo/contracts";

/**
 * All that is shown of a request. The text can arrive after the request does, under the same id:
 * nobody is asked to allow one text for having read another.
 */
export const shownOf = (request: ApprovalRequest): string =>
  JSON.stringify([request.approval, request.subAgent, request.folder, request.machine]);

/** This person may not answer from here, or the machine is not there to hear it. */
export type AnswerBlock = "denied" | "offline";

/** An approval that waits in a thread, whoever asks: its own agent or one of its sub-agents. */
export interface ApprovalRequest {
  readonly approval: PendingApproval;
  readonly environmentId: EnvironmentId;
  readonly botId: BotId | null;
  /** The title of the sub-agent that asks. Null for the thread's own agent. */
  readonly subAgent: string | null;
  /** The folder it would act in. */
  readonly folder: string | null;
  readonly machine: string | null;
  /** What « this project » would save, when its provider can. */
  readonly projectRules: ProviderApprovalProjectRules | null;
  /** Why it cannot be answered from here, null when it can. */
  readonly blocked: AnswerBlock | null;
  /** Resolves true once the answer is taken. */
  readonly respond: (
    requestId: RuntimeRequestId,
    decision: ProviderApprovalDecision,
  ) => Promise<boolean>;
}
