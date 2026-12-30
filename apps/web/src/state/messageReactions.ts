import { useAtomValue } from "@effect/atom-react";
import {
  createMessageReactionAtoms,
  NO_MESSAGE_REACTIONS,
  type ShownMessageReactions,
} from "@yunoo/client-runtime/state/message-reactions";
import { runAtomCommand } from "@yunoo/client-runtime/state/runtime";
import type { MessageId, MessageReactionKind, ScopedThreadRef } from "@yunoo/contracts";
import { Atom } from "effect/reactivity";

import { appAtomRegistry } from "~/rpc/atomRegistry";
import { environmentThreadDetails, threadEnvironment } from "./threads";

const messageReactions = createMessageReactionAtoms({
  messageReactionsAtom: environmentThreadDetails.messageReactionsAtom,
  send: (registry, request) =>
    runAtomCommand(registry, threadEnvironment.setMessageReaction, request, {
      reportFailure: false,
    }),
});

const NO_MESSAGE_REACTIONS_ATOM = Atom.make(NO_MESSAGE_REACTIONS);

export function useMessageReactions(
  ref: ScopedThreadRef | null,
  messageId: MessageId,
): ShownMessageReactions {
  return useAtomValue(
    ref === null
      ? NO_MESSAGE_REACTIONS_ATOM
      : messageReactions.shownAtom({
          environmentId: ref.environmentId,
          threadId: ref.threadId,
          messageId,
        }),
  );
}

export const setMessageReaction = (
  ref: ScopedThreadRef,
  messageId: MessageId,
  kind: MessageReactionKind,
  reacted: boolean,
) => messageReactions.set(appAtomRegistry, ref, messageId, kind, reacted);
