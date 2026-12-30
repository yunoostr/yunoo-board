import type {
  EnvironmentId,
  MessageId,
  MessageReaction,
  MessageReactionKind,
  ScopedThreadRef,
  ThreadId,
} from "@yunoo/contracts";
import { Atom, type AtomRegistry } from "effect/reactivity";
import { msg } from "gt-i18n";

import { threadKey } from "./entities.ts";
import type { AtomCommandResult } from "./runtime.ts";
import type { createEnvironmentThreadDetailAtoms } from "./threadDetail.ts";
import { waitForAtomValue } from "./waitForAtomValue.ts";

/** In the order the picker offers them, which a message's own reactions keep. */
export const MESSAGE_REACTIONS: ReadonlyArray<{
  readonly kind: MessageReactionKind;
  readonly emoji: string;
  readonly label: string;
}> = [
  { kind: "thumbs_up", emoji: "👍", label: msg("Thumbs up") },
  { kind: "heart", emoji: "❤️", label: msg("Heart") },
  { kind: "party", emoji: "🎉", label: msg("Party") },
  { kind: "laugh", emoji: "😂", label: msg("Laugh") },
  { kind: "thinking", emoji: "🤔", label: msg("Thinking") },
];

export interface ShownMessageReactions {
  /** Every reaction on the message, whoever left it. */
  readonly shown: ReadonlySet<MessageReactionKind>;
  /** The ones picked here or on another of your devices. */
  readonly own: ReadonlySet<MessageReactionKind>;
}

/** What was just picked on a message, shown until the server's own list says the same. */
type PendingReactions = Readonly<
  Partial<Record<MessageReactionKind, { readonly reacted: boolean }>>
>;

const NO_KINDS: ReadonlySet<MessageReactionKind> = new Set();
/** One value for every message without reactions, so none of them renders again for another's. */
export const NO_MESSAGE_REACTIONS: ShownMessageReactions = { shown: NO_KINDS, own: NO_KINDS };

/** How long a pick outlives its accepted command when the server's list never shows it. */
const SETTLE_TIMEOUT_MS = 10_000;

const messageKey = (ref: ScopedThreadRef, messageId: MessageId) =>
  `${threadKey(ref)}\u0000${messageId}`;

const holds = (reactions: ReadonlyArray<MessageReaction> | undefined, kind: MessageReactionKind) =>
  reactions?.some((held) => held.kind === kind && held.author.type === "user") === true;

function shownMessageReactions(
  reactions: ReadonlyArray<MessageReaction>,
  pending: PendingReactions | undefined,
): ShownMessageReactions {
  if (reactions.length === 0 && pending === undefined) return NO_MESSAGE_REACTIONS;
  const own = new Set(
    reactions.flatMap((held) => (held.author.type === "user" ? [held.kind] : [])),
  );
  for (const { kind } of MESSAGE_REACTIONS) {
    const pick = pending?.[kind];
    if (pick?.reacted === true) own.add(kind);
    else if (pick?.reacted === false) own.delete(kind);
  }
  const shown = new Set(own);
  for (const held of reactions) if (held.author.type === "bot") shown.add(held.kind);
  return { shown, own };
}

/** The server takes reactions, on a thread this device may write to and that is not leaving. */
export function threadTakesReactions(input: {
  readonly canOperateThread: boolean;
  readonly supported: boolean | undefined;
  readonly isProviderSubagent: boolean;
  readonly handoffState: string | undefined;
}): boolean {
  return (
    input.canOperateThread &&
    input.supported === true &&
    !input.isProviderSubagent &&
    input.handoffState !== "departing" &&
    input.handoffState !== "departed"
  );
}

export function createMessageReactionAtoms<E>(input: {
  readonly messageReactionsAtom: ReturnType<
    typeof createEnvironmentThreadDetailAtoms
  >["messageReactionsAtom"];
  readonly send: (
    registry: AtomRegistry.AtomRegistry,
    request: {
      readonly environmentId: EnvironmentId;
      readonly input: {
        readonly threadId: ThreadId;
        readonly messageId: MessageId;
        readonly kind: MessageReactionKind;
        readonly reacted: boolean;
      };
    },
  ) => Promise<AtomCommandResult<unknown, E>>;
}) {
  const pendingAtom = Atom.make<Readonly<Record<string, PendingReactions>>>({}).pipe(
    Atom.keepAlive,
    Atom.withLabel("message-reactions:pending"),
  );

  /**
   * Shows the reaction at once and sends it. It names the wanted result, so a second click before
   * the server answers takes the reaction off again. A refusal takes the pick back, unless a later
   * one replaced it.
   */
  const set = async (
    registry: AtomRegistry.AtomRegistry,
    ref: ScopedThreadRef,
    messageId: MessageId,
    kind: MessageReactionKind,
    reacted: boolean,
  ) => {
    const key = messageKey(ref, messageId);
    const pick = { reacted };
    registry.update(pendingAtom, (pending) => ({
      ...pending,
      [key]: { ...pending[key], [kind]: pick },
    }));
    const drop = () =>
      registry.update(pendingAtom, (pending) => {
        const { [key]: held, ...others } = pending;
        if (held?.[kind] !== pick) return pending;
        const { [kind]: _dropped, ...rest } = held;
        return Object.keys(rest).length === 0 ? others : { ...others, [key]: rest };
      });
    const result = await input.send(registry, {
      environmentId: ref.environmentId,
      input: { threadId: ref.threadId, messageId, kind, reacted },
    });
    if (result._tag === "Failure") {
      drop();
      return result;
    }
    await waitForAtomValue({
      registry,
      atom: input.messageReactionsAtom(ref),
      predicate: (byMessage) => holds(byMessage.get(messageId), kind) === reacted,
      timeoutMs: SETTLE_TIMEOUT_MS,
    });
    drop();
    return result;
  };

  /** What a message shows: the server's list, with the picks still on their way. */
  const shownAtom = Atom.family(
    ({
      environmentId,
      threadId,
      messageId,
    }: ScopedThreadRef & { readonly messageId: MessageId }) => {
      const ref = { environmentId, threadId };
      const key = messageKey(ref, messageId);
      // Read apart, so a pick on one message builds nothing new for the others.
      const reactionsAtom = Atom.map(
        input.messageReactionsAtom(ref),
        (byMessage) => byMessage.get(messageId) ?? NO_REACTIONS,
      );
      const ownPendingAtom = Atom.map(pendingAtom, (pending) => pending[key]);
      return Atom.make((get) =>
        shownMessageReactions(get(reactionsAtom), get(ownPendingAtom)),
      ).pipe(Atom.withLabel(`message-reactions:shown:${key}`));
    },
  );

  return { shownAtom, set };
}

const NO_REACTIONS: ReadonlyArray<MessageReaction> = [];
