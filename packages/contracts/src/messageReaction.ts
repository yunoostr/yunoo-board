import * as Schema from "effect/Schema";

import { IsoDateTime, MessageId, RunAttemptId } from "./baseSchemas.ts";
import { BotId } from "./bots.ts";

/** The five reactions a message can get. The wire carries the name; a client draws the emoji. */
export const MessageReactionKind = Schema.Literals([
  "thumbs_up",
  "heart",
  "party",
  "laugh",
  "thinking",
]);
export type MessageReactionKind = typeof MessageReactionKind.Type;

/** Only people react today. A bot has its place already, so older clients will read its reactions. */
const MessageReactionAuthor = Schema.Union([
  Schema.Struct({ type: Schema.Literal("user") }),
  Schema.Struct({ type: Schema.Literal("bot"), botId: BotId }),
]);

/** One author holds each kind at most once on a message. */
export const MessageReaction = Schema.Struct({
  kind: MessageReactionKind,
  author: MessageReactionAuthor,
  reactedAt: IsoDateTime,
  /**
   * The run attempt whose prompt told the agent of it. That prompt can still be lost: the provider
   * drops it, or a rewind erases its turn. The state of the turn says so, not this field.
   */
  told: Schema.optional(RunAttemptId),
});
export type MessageReaction = typeof MessageReaction.Type;

/** What one event changes in a message's reactions; the rest of the message stays as it is. */
export const MessageReactionChange = Schema.Struct({
  messageId: MessageId,
  change: Schema.Union([
    Schema.Struct({
      type: Schema.Literal("added"),
      kind: MessageReactionKind,
      author: MessageReactionAuthor,
      reactedAt: IsoDateTime,
    }),
    Schema.Struct({
      type: Schema.Literal("removed"),
      kind: MessageReactionKind,
      author: MessageReactionAuthor,
    }),
    /** The agent was told of exactly these. One taken off and put back since then is new to it. */
    Schema.Struct({
      type: Schema.Literal("told"),
      attemptId: RunAttemptId,
      reactions: Schema.Array(MessageReaction),
    }),
  ]),
});
export type MessageReactionChange = typeof MessageReactionChange.Type;

type ReactionIdentity = Pick<MessageReaction, "kind" | "author">;

export const isSameMessageReaction = (left: ReactionIdentity, right: ReactionIdentity): boolean =>
  left.kind === right.kind &&
  (left.author.type === "bot"
    ? right.author.type === "bot" && left.author.botId === right.author.botId
    : right.author.type === "user");

/** The server's store and every client apply a change with this, so they hold the same list. */
export function applyMessageReactionChange(
  reactions: ReadonlyArray<MessageReaction>,
  { change }: MessageReactionChange,
): ReadonlyArray<MessageReaction> {
  switch (change.type) {
    case "added": {
      const { kind, author, reactedAt } = change;
      return reactions.some((held) => isSameMessageReaction(held, change))
        ? reactions
        : [...reactions, { kind, author, reactedAt }];
    }
    case "removed":
      return reactions.filter((held) => !isSameMessageReaction(held, change));
    case "told":
      return reactions.map((held) =>
        change.reactions.some(
          (told) => isSameMessageReaction(told, held) && told.reactedAt === held.reactedAt,
        )
          ? { ...held, told: change.attemptId }
          : held,
      );
  }
}
