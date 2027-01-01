import * as Schema from "effect/Schema";

import { IsoDateTime } from "./baseSchemas.ts";
import { BotId } from "./bots.ts";

// The keys the owner keeps for bots. A value goes to the server and never comes back: no answer,
// error or event here has a place for one.

export const BotSecretId = Schema.String.pipe(Schema.brand("BotSecretId"));
export type BotSecretId = typeof BotSecretId.Type;

/** What a key is for, in the owner's words. The form stops there. @public */
export const BOT_SECRET_DESCRIPTION_MAX_CHARS = 500;
const BotSecretDescription = Schema.String.check(
  Schema.isMaxLength(BOT_SECRET_DESCRIPTION_MAX_CHARS),
);

/** `since` is the bot's `createdAt`: one made again under the same id has none of its keys. */
export const BotSecretHolder = Schema.Struct({ id: BotId, since: IsoDateTime });
export type BotSecretHolder = typeof BotSecretHolder.Type;

/**
 * Who gets a key. From the server, `some` names at least one bot that still exists: once its last
 * one is deleted, a key is `none`. A bot whose file cannot be read stays in it, and gets nothing
 * until it can.
 */
export const BotSecretAccess = Schema.Union([
  /** Every bot, those made later too. */
  Schema.Struct({ type: Schema.Literal("all") }),
  Schema.Struct({ type: Schema.Literal("some"), bots: Schema.Array(BotSecretHolder) }),
  Schema.Struct({ type: Schema.Literal("none") }),
]);
export type BotSecretAccess = typeof BotSecretAccess.Type;

export const BotSecret = Schema.Struct({
  id: BotSecretId,
  /**
   * The variable a bot finds it under. Names that differ only in case count as the same one. A bot
   * named in a key's access gets that one rather than the key of the same name for all.
   */
  name: Schema.String,
  /** Empty when the owner wrote nothing. */
  description: Schema.String,
  access: BotSecretAccess,
  /** Goes up at each change the owner makes. Sent back with a change, see `BotSecretChangedError`. */
  version: Schema.Int,
  createdAt: IsoDateTime,
  valueChangedAt: IsoDateTime,
  /** `missing` or `unreadable`: no bot gets this key until its value is entered again. */
  value: Schema.Literals(["kept", "missing", "unreadable"]),
  /**
   * The bots with access whose provider already sets a variable of this name: they get the
   * provider's. It looks at the provider of the bot's model, or of the default one. None while
   * protection is on: a protected bot gets none of its provider's variables.
   */
  overriddenFor: Schema.Array(BotId),
});
export type BotSecret = typeof BotSecret.Type;

/** `unreadable`: the server could not read its list. It is not an empty one. */
export const BotSecretList = Schema.Union([
  /** By name. */
  Schema.TaggedStruct("ready", { secrets: Schema.Array(BotSecret) }),
  Schema.TaggedStruct("unreadable", {}),
]);
export type BotSecretList = typeof BotSecretList.Type;

/**
 * What a change does, by bot. `removed`: the bot had the key under this name and no longer does,
 * so its background work that uses it stops. `added` and `replaced` (another value under a name
 * the bot already had) wait for that work to end.
 */
export const BotSecretEffects = Schema.Struct({
  added: Schema.Array(BotId),
  replaced: Schema.Array(BotId),
  removed: Schema.Array(BotId),
});
export type BotSecretEffects = typeof BotSecretEffects.Type;

// Names come as plain text, so the server refuses a wrong one with an error of its own.
export const BotSecretCreateInput = Schema.Struct({
  name: Schema.String,
  description: BotSecretDescription,
  value: Schema.RedactedFromValue(Schema.String),
  access: BotSecretAccess,
});
export type BotSecretCreateInput = typeof BotSecretCreateInput.Type;

export const BotSecretCreateResult = Schema.Struct({
  secret: BotSecret,
  effects: BotSecretEffects,
});
export type BotSecretCreateResult = typeof BotSecretCreateResult.Type;

/** What is left out stays as it is. */
export const BotSecretUpdateInput = Schema.Struct({
  id: BotSecretId,
  /** The version the person saw. */
  version: Schema.Int,
  name: Schema.optionalKey(Schema.String),
  description: Schema.optionalKey(BotSecretDescription),
  value: Schema.optionalKey(Schema.RedactedFromValue(Schema.String)),
  access: Schema.optionalKey(BotSecretAccess),
  /** The bots the person agreed take the key away from, as a `confirm` answer listed them. */
  confirmedRemoving: Schema.Array(BotId),
});
export type BotSecretUpdateInput = typeof BotSecretUpdateInput.Type;

export const BotSecretUpdateResult = Schema.Union([
  Schema.TaggedStruct("saved", { secret: BotSecret, effects: BotSecretEffects }),
  /** Nothing is saved: this takes the key away from `removing`. A new name does, as a lost access. */
  Schema.TaggedStruct("confirm", { removing: Schema.Array(BotId) }),
]);
export type BotSecretUpdateResult = typeof BotSecretUpdateResult.Type;

/** Deletes the key and its value. The screen asks first. */
export const BotSecretDeleteInput = Schema.Struct({
  id: BotSecretId,
  /** The version the person saw. */
  version: Schema.Int,
});
export type BotSecretDeleteInput = typeof BotSecretDeleteInput.Type;

export const BotSecretDeleteResult = Schema.Struct({ effects: BotSecretEffects });
export type BotSecretDeleteResult = typeof BotSecretDeleteResult.Type;

// None of these errors repeats what was typed: a value can be pasted in the wrong field.

/** Not a variable name: letters, digits and `_`, no digit first, 128 characters at most. */
export class BotSecretNameInvalidError extends Schema.TaggedError<BotSecretNameInvalidError>()(
  "BotSecretNameInvalidError",
  {},
) {
  override get message(): string {
    return "This is not a valid name for a key.";
  }
}

export class BotSecretNameReservedError extends Schema.TaggedError<BotSecretNameReservedError>()(
  "BotSecretNameReservedError",
  {
    /** `system`: programs or Yunoo rely on it. `account`: it signs an agent, AWS or GitHub in. */
    kind: Schema.Literals(["system", "account"]),
  },
) {
  override get message(): string {
    return "This name is reserved.";
  }
}

/** Another key of this name already goes to the same bot, the same way. */
export class BotSecretNameTakenError extends Schema.TaggedError<BotSecretNameTakenError>()(
  "BotSecretNameTakenError",
  {
    /** The key that has the name, to open it. */
    secretId: BotSecretId,
    /** The first bot both name. Null when both are for all bots. */
    botId: Schema.NullOr(BotId),
  },
) {
  override get message(): string {
    return "A key with this name already goes to the same bot.";
  }
}

/** @public */
export const BOT_SECRET_VALUE_MIN_CHARS = 8;

/** Also several lines that are all under the minimum. */
export class BotSecretValueTooShortError extends Schema.TaggedError<BotSecretValueTooShortError>()(
  "BotSecretValueTooShortError",
  {},
) {
  override get message(): string {
    return `A key's value has at least ${BOT_SECRET_VALUE_MIN_CHARS} characters.`;
  }
}

export const BOT_SECRET_VALUE_MAX_CHARS = 16_384;

/** A value no variable can hold. */
export class BotSecretValueInvalidError extends Schema.TaggedError<BotSecretValueInvalidError>()(
  "BotSecretValueInvalidError",
  { reason: Schema.Literals(["too-long", "control-character"]) },
) {
  override get message(): string {
    switch (this.reason) {
      case "too-long":
        return `A key's value has at most ${BOT_SECRET_VALUE_MAX_CHARS} characters.`;
      case "control-character":
        return "A key's value cannot hold control characters.";
    }
  }
}

/** The key was deleted. */
export class BotSecretNotFoundError extends Schema.TaggedError<BotSecretNotFoundError>()(
  "BotSecretNotFoundError",
  {},
) {
  override get message(): string {
    return "This key no longer exists.";
  }
}

/** The key changed since the version the person saw. Nothing is saved. */
export class BotSecretChangedError extends Schema.TaggedError<BotSecretChangedError>()(
  "BotSecretChangedError",
  {},
) {
  override get message(): string {
    return "This key changed in the meantime.";
  }
}

/** A chosen bot was deleted or made again since, or cannot be read now. Nothing is saved. */
export class BotSecretBotUnavailableError extends Schema.TaggedError<BotSecretBotUnavailableError>()(
  "BotSecretBotUnavailableError",
  { botId: BotId, reason: Schema.Literals(["gone", "unreadable"]) },
) {
  override get message(): string {
    return this.reason === "gone"
      ? "A chosen bot no longer exists."
      : "A chosen bot cannot be read right now.";
  }
}

export class BotSecretStorageError extends Schema.TaggedError<BotSecretStorageError>()(
  "BotSecretStorageError",
  {
    /** `busy`: another program holds the file, trying again can work. */
    reason: Schema.Literals(["busy", "unavailable"]),
  },
) {
  override get message(): string {
    return this.reason === "busy"
      ? "Another program holds the file of the keys."
      : "The server could not read or write its keys.";
  }
}

export const BotSecretCreateError = Schema.Union([
  BotSecretNameInvalidError,
  BotSecretNameReservedError,
  BotSecretNameTakenError,
  BotSecretValueTooShortError,
  BotSecretValueInvalidError,
  BotSecretBotUnavailableError,
  BotSecretStorageError,
]);
export type BotSecretCreateError = typeof BotSecretCreateError.Type;

export const BotSecretUpdateError = Schema.Union([
  ...BotSecretCreateError.members,
  BotSecretNotFoundError,
  BotSecretChangedError,
]);
export type BotSecretUpdateError = typeof BotSecretUpdateError.Type;

export const BotSecretDeleteError = Schema.Union([
  BotSecretNotFoundError,
  BotSecretChangedError,
  BotSecretStorageError,
]);
export type BotSecretDeleteError = typeof BotSecretDeleteError.Type;
