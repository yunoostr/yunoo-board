import * as Schema from "effect/Schema";

import { IsoDateTime, ProjectId, TrimmedNonEmptyString, TrimmedString } from "./baseSchemas.ts";
import { ProviderInstanceId } from "./providerInstance.ts";
import { RuntimeMode } from "./providerPolicy.ts";

export const YUNOO_COLORS = [
  "#5b7cf6",
  "#3fb8a1",
  "#f08a3c",
  "#e05a9c",
  "#8b5cf6",
  "#6cbf5c",
  "#e5534b",
  "#e9e4da",
] as const;

export const YUNOO_ACCESSORIES = ["glasses", "headphones", "hardhat", "magnifier"] as const;
export type YunooAccessory = (typeof YUNOO_ACCESSORIES)[number];

export const BOT_AVATAR_FILES = ["avatar.png", "avatar.jpg", "avatar.webp"] as const;

export const BOT_PICTURE_MAX_BYTES = 2 * 1024 * 1024;

// The id names the bot's folder, so it must stay a plain slug: no separators, dots or spaces.
export const BotId = TrimmedNonEmptyString.check(
  Schema.isMaxLength(64),
  Schema.isPattern(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
).pipe(Schema.brand("BotId"));
export type BotId = typeof BotId.Type;

const BotName = TrimmedNonEmptyString.check(Schema.isMaxLength(64));
const BotRole = TrimmedString.check(Schema.isMaxLength(120));

export const BotYunooPicture = Schema.Struct({
  kind: Schema.Literal("yunoo"),
  color: Schema.Literals(YUNOO_COLORS),
  accessory: Schema.Literals(YUNOO_ACCESSORIES),
});
export type BotYunooPicture = typeof BotYunooPicture.Type;

export const BotPicture = Schema.Union([
  BotYunooPicture,
  Schema.Struct({
    kind: Schema.Literal("image"),
    file: Schema.Literals(BOT_AVATAR_FILES),
  }),
]);
export type BotPicture = typeof BotPicture.Type;

/**
 * A Claude or Codex model for now: those are the providers that take a bot's prompt, skills and
 * memory folder, and a task with another one is refused. `effort` must be one of its effort levels.
 */
export const BotModel = Schema.Struct({
  instanceId: ProviderInstanceId,
  model: TrimmedNonEmptyString,
});

/** The contents of `bot.json`. */
export const Bot = Schema.Struct({
  id: BotId,
  name: BotName,
  role: BotRole,
  picture: BotPicture,
  projects: Schema.Array(ProjectId),
  model: Schema.NullOr(BotModel),
  effort: Schema.NullOr(TrimmedNonEmptyString),
  permissions: RuntimeMode,
  skills: Schema.Array(TrimmedNonEmptyString),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type Bot = typeof Bot.Type;

/** A bot with its instructions from `SOUL.md` and the absolute path of its folder. */
export const BotDetails = Schema.Struct({
  ...Bot.fields,
  instructions: Schema.String,
  folder: Schema.String,
});
export type BotDetails = typeof BotDetails.Type;

/** A bot folder whose `bot.json` is missing or does not decode. */
export const BrokenBot = Schema.Struct({ id: Schema.String });
export type BrokenBot = typeof BrokenBot.Type;

export const BotList = Schema.Struct({
  bots: Schema.Array(Bot),
  broken: Schema.Array(BrokenBot),
});
export type BotList = typeof BotList.Type;

export const BotCreateInput = Schema.Struct({
  name: BotName,
  role: Schema.optionalKey(BotRole),
  picture: Schema.optionalKey(BotYunooPicture),
  instructions: Schema.optionalKey(Schema.String),
  projects: Schema.optionalKey(Schema.Array(ProjectId)),
  model: Schema.optionalKey(Schema.NullOr(BotModel)),
  effort: Schema.optionalKey(Schema.NullOr(TrimmedNonEmptyString)),
  permissions: Schema.optionalKey(RuntimeMode),
  skills: Schema.optionalKey(Schema.Array(TrimmedNonEmptyString)),
});
export type BotCreateInput = typeof BotCreateInput.Type;

export const BotUpdateInput = Schema.Struct({
  id: BotId,
  name: Schema.optionalKey(BotName),
  role: Schema.optionalKey(BotRole),
  instructions: Schema.optionalKey(Schema.String),
  projects: Schema.optionalKey(Schema.Array(ProjectId)),
  model: Schema.optionalKey(Schema.NullOr(BotModel)),
  effort: Schema.optionalKey(Schema.NullOr(TrimmedNonEmptyString)),
  permissions: Schema.optionalKey(RuntimeMode),
  skills: Schema.optionalKey(Schema.Array(TrimmedNonEmptyString)),
});
export type BotUpdateInput = typeof BotUpdateInput.Type;

export const BotSetPictureInput = Schema.Struct({
  id: BotId,
  picture: Schema.Union([
    BotYunooPicture,
    // A base64 data URL; the server checks the bytes, not the declared type.
    Schema.Struct({
      kind: Schema.Literal("image"),
      dataUrl: Schema.String.check(Schema.isMaxLength(3_000_000)),
    }),
  ]),
});
export type BotSetPictureInput = typeof BotSetPictureInput.Type;

export const BotIdInput = Schema.Struct({ id: BotId });
export type BotIdInput = typeof BotIdInput.Type;

export const BOT_MEMORY_MAX_CHARS = 256_000;

/** The index or one note of the bot's memory: `memory/` is the only folder a read can reach. */
export const BotMemoryPath = Schema.String.check(
  Schema.isPattern(/^(?:MEMORY\.md|memory\/[A-Za-z0-9][A-Za-z0-9._-]*)$/),
).pipe(Schema.brand("BotMemoryPath"));
export type BotMemoryPath = typeof BotMemoryPath.Type;

export const BotReadMemoryInput = Schema.Struct({ id: BotId, path: BotMemoryPath });
export type BotReadMemoryInput = typeof BotReadMemoryInput.Type;

/** The first event is the whole list; later ones are single changes. */
export const BotEvent = Schema.Union([
  Schema.Struct({ type: Schema.Literal("snapshot"), list: BotList }),
  Schema.Struct({ type: Schema.Literal("upserted"), bot: Bot }),
  Schema.Struct({ type: Schema.Literal("removed"), id: BotId }),
]);
export type BotEvent = typeof BotEvent.Type;

export class BotNotFoundError extends Schema.TaggedError<BotNotFoundError>()("BotNotFoundError", {
  id: Schema.String,
}) {
  override get message(): string {
    return `Bot ${this.id} does not exist.`;
  }
}

export class BotFileInvalidError extends Schema.TaggedError<BotFileInvalidError>()(
  "BotFileInvalidError",
  { id: Schema.String, cause: Schema.Defect() },
) {
  override get message(): string {
    return `The bot.json of bot ${this.id} is not valid.`;
  }
}

export class BotPictureRejectedError extends Schema.TaggedError<BotPictureRejectedError>()(
  "BotPictureRejectedError",
  { reason: Schema.Literals(["too-large", "unsupported-format"]) },
) {
  override get message(): string {
    return this.reason === "too-large"
      ? "The picture is larger than 2 MB."
      : "The picture must be a PNG, JPEG or WebP image.";
  }
}

export class BotStorageError extends Schema.TaggedError<BotStorageError>()("BotStorageError", {
  id: Schema.optional(Schema.String),
  operation: Schema.Literals(["list", "read", "write", "delete"]),
  cause: Schema.Defect(),
}) {
  override get message(): string {
    return this.id === undefined
      ? `Could not ${this.operation} the bots folder.`
      : `Could not ${this.operation} bot ${this.id}.`;
  }
}

export const BotError = Schema.Union([
  BotNotFoundError,
  BotFileInvalidError,
  BotPictureRejectedError,
  BotStorageError,
]);
export type BotError = typeof BotError.Type;
