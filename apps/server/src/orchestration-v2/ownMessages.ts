import { BOT_ANSWERED_IN_PLACE_PREFIX } from "@yunoo/contracts";

/**
 * How the ids of the messages Yunoo writes itself start, by what it writes. The tools agents call
 * start theirs with "message:mcp:" or "mcp:", whatever key the caller gives, so an agent cannot
 * make one of these.
 */
export const OWN_MESSAGE = {
  /** A person's answer to a question the turn went on without. */
  answer: "async-answer:",
  /** What a person wrote with their decision on an approval. */
  approvalFeedback: "approval-feedback:",
  idleCompaction: "idle-compact:",
  /** The turn goes on once a usage limit ends. */
  limitResume: "limit-resume:",
  /** Yunoo merged the thread's pull request alone. */
  merged: "inbox-merged:",
  /** A person gave the bot an issue, or decided on its plan. */
  issueTask: "issue-task:",
  /** Tells a bot that its mail to another bot was never delivered. */
  mailUndelivered: "mail-undelivered:",
  /** Wakes a bot whose task went quiet, at the owner's click. */
  silentRelaunch: "silent-relaunch:",
  /** The owner tells a bot to go on without the answer of another that went quiet. */
  continueWithout: "continue-without:",
  /** Tells a bot that the owner answered a question put to it, in its place. */
  answeredInPlace: BOT_ANSWERED_IN_PLACE_PREFIX,
  /** The owner's decision on bots that write to each other, which older versions asked for. */
  ownerDecision: "owner:",
  /** The thread goes on in the worktree its own agent moved it to. */
  worktreeContinuation: "worktree-continuation:",
} as const;
