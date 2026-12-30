import type { BotId, ScopedThreadRef } from "@yunoo/contracts";
import { createContext, type ReactNode, type RefCallback } from "react";

import type { DraftId } from "~/composerDraftStore";

/** What Design needs of the thread it is open beside, to ask for a drawing. */
export interface DesignConversation {
  readonly draftTarget: ScopedThreadRef | DraftId;
  readonly botId: BotId | null;
  /**
   * Shows the thread's composer in the element that takes this ref. Null while the conversation is
   * in sight beside the panel, with its composer, and in a thread without one.
   */
  readonly composerSlot: RefCallback<HTMLElement> | null;
  /** Someone is at that composer or in one of its menus. */
  readonly isComposerInUse: () => boolean;
  /** The composer holds something to send: a text, a file, an answer to a question. */
  readonly hasUnsent: boolean;
  /** What was sent has neither arrived nor been refused. */
  readonly isSending: boolean;
  /** False where no request can be written: a read-only device, a closed thread. */
  readonly canAsk: boolean;
  /** False until the thread is there, so nothing is offered that a moment later goes away. */
  readonly isKnown: boolean;
  /** `none`: no run yet. A thread is there a moment before the run of its first message. */
  readonly work: "none" | "under-way" | "ended";
  /** The thread's errors, which the panel would cover. */
  readonly banners: ReactNode;
  /**
   * Puts the start of a request in the composer, with the caret after it, and sends nothing. It
   * takes the place of `replaces` when the composer holds just that, and else goes after the text.
   */
  readonly onStart: (
    text: string,
    options: { readonly replaces: string | null; readonly files: ReadonlyArray<File> },
  ) => void;
}

export const DesignConversationContext = createContext<DesignConversation | null>(null);
