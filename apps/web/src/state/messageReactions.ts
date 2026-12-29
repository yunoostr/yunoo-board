import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey } from "@yunoo/client-runtime/environment";
import { runAtomCommand } from "@yunoo/client-runtime/state/runtime";
import type {
  MessageId,
  MessageReaction,
  MessageReactionKind,
  ScopedThreadRef,
} from "@yunoo/contracts";
import { Atom } from "effect/reactivity";
import { create } from "zustand";

import { appAtomRegistry } from "~/rpc/atomRegistry";
import { environmentThreadDetails, threadEnvironment } from "./threads";
import { waitForAtomValue } from "./waitForAtomValue";

/** What was just picked on a message, shown until the server's own list says the same. */
type PendingReactions = Readonly<
  Partial<Record<MessageReactionKind, { readonly reacted: boolean }>>
>;

const usePendingReactionsStore = create<{
  readonly pending: Readonly<Record<string, PendingReactions>>;
}>(() => ({ pending: {} }));

const NO_REACTIONS: ReadonlyArray<MessageReaction> = [];
const NO_PENDING: PendingReactions = {};
const NO_MESSAGE_REACTIONS_ATOM = Atom.make(
  new Map<MessageId, ReadonlyArray<MessageReaction>>() as ReadonlyMap<
    MessageId,
    ReadonlyArray<MessageReaction>
  >,
);
/** How long a pick outlives its accepted command when the server's list never shows it. */
const SETTLE_TIMEOUT_MS = 10_000;

const messageKey = (ref: ScopedThreadRef, messageId: MessageId) =>
  `${scopedThreadKey(ref)}\u0000${messageId}`;

const holds = (reactions: ReadonlyArray<MessageReaction> | undefined, kind: MessageReactionKind) =>
  reactions?.some((held) => held.kind === kind && held.author.type === "user") === true;

export interface ShownMessageReactions {
  /** Every reaction on the message, whoever left it. */
  readonly shown: ReadonlySet<MessageReactionKind>;
  /** The ones picked here or on another of your devices. */
  readonly own: ReadonlySet<MessageReactionKind>;
}

export function shownMessageReactions(
  reactions: ReadonlyArray<MessageReaction>,
  pending: PendingReactions,
): ShownMessageReactions {
  const own = new Set(
    reactions.flatMap((held) => (held.author.type === "user" ? [held.kind] : [])),
  );
  for (const [kind, pick] of Object.entries(pending) as ReadonlyArray<
    [MessageReactionKind, { readonly reacted: boolean }]
  >) {
    if (pick.reacted) own.add(kind);
    else own.delete(kind);
  }
  const shown = new Set(own);
  for (const held of reactions) if (held.author.type === "bot") shown.add(held.kind);
  return { shown, own };
}

export function useMessageReactions(
  ref: ScopedThreadRef | null,
  messageId: MessageId,
): ShownMessageReactions {
  const reactions = useAtomValue(
    ref === null ? NO_MESSAGE_REACTIONS_ATOM : environmentThreadDetails.messageReactionsAtom(ref),
    (byMessage) => byMessage.get(messageId) ?? NO_REACTIONS,
  );
  const pending = usePendingReactionsStore((state) =>
    ref === null ? NO_PENDING : (state.pending[messageKey(ref, messageId)] ?? NO_PENDING),
  );
  return shownMessageReactions(reactions, pending);
}

/**
 * Shows the reaction at once and sends it. It names the wanted result, so a second click before the
 * server answers takes the reaction off again. A refusal takes the pick back, unless a later one
 * replaced it.
 */
export async function setMessageReaction(
  ref: ScopedThreadRef,
  messageId: MessageId,
  kind: MessageReactionKind,
  reacted: boolean,
) {
  const key = messageKey(ref, messageId);
  const pick = { reacted };
  usePendingReactionsStore.setState(({ pending }) => ({
    pending: { ...pending, [key]: { ...pending[key], [kind]: pick } },
  }));
  const drop = () =>
    usePendingReactionsStore.setState((state) => {
      const { [key]: held, ...others } = state.pending;
      if (held?.[kind] !== pick) return state;
      const { [kind]: _dropped, ...rest } = held;
      return {
        pending: Object.keys(rest).length === 0 ? others : { ...others, [key]: rest },
      };
    });
  const result = await runAtomCommand(
    appAtomRegistry,
    threadEnvironment.setMessageReaction,
    {
      environmentId: ref.environmentId,
      input: { threadId: ref.threadId, messageId, kind, reacted },
    },
    { reportFailure: false },
  );
  if (result._tag === "Failure") {
    drop();
    return result;
  }
  await waitForAtomValue({
    registry: appAtomRegistry,
    atom: environmentThreadDetails.messageReactionsAtom(ref),
    predicate: (byMessage) => holds(byMessage.get(messageId), kind) === reacted,
    timeoutMs: SETTLE_TIMEOUT_MS,
  });
  drop();
  return result;
}
