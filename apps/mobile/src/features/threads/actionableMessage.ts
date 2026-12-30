import type { MessageId, OrchestrationV2ProjectedTurnItem } from "@yunoo/contracts";

/** A message as its menu needs it. */
export interface ActionableMessage {
  readonly messageId: MessageId;
  /** Undefined until the server has the message. */
  readonly projectedItem: OrchestrationV2ProjectedTurnItem | undefined;
  readonly role: "user" | "assistant";
  /** What the message says, as plain words: its copy in the menu, and its quote in a reply. */
  readonly words: () => string;
  /** Your own words; a message Yunoo sent for you is not one to answer. */
  readonly takesReply: boolean;
  /** Undefined when the message holds no text. */
  readonly copy: (() => Promise<void>) | undefined;
  /** What the new design offers in the menu instead of under the message. */
  readonly more?: MessageMenuExtras;
}

export interface MessageMenuExtras {
  readonly at: string;
  /** The whole message as it is written, to share, to read aloud, or for a prompt link. */
  readonly text: string;
  /** The passage chosen in it can be quoted. */
  readonly quotable: boolean;
  readonly readAloudId: string | null;
  /** The title of the thread a fork would come from; null where a fork makes no sense. */
  readonly forkTitle: string | null;
}
