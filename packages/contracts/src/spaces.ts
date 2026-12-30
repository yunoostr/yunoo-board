import * as Schema from "effect/Schema";

import { IsoDateTime, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { BotId, SpaceId } from "./bots.ts";

/** The colors the form offers. A space may hold another one, from a newer version. */
export const SPACE_COLORS = [
  "#c8643c",
  "#a8842c",
  "#4f7d4a",
  "#2f8078",
  "#3f6f8f",
  "#5a5fb0",
  "#86569c",
  "#b04c72",
  "#6b6b6b",
] as const;

/** The icons the form offers. One an app does not know shows as the first letter of the name. */
export const SPACE_ICONS = [
  "house",
  "briefcase",
  "book",
  "sprout",
  "camera",
  "graduation",
  "heart",
  "music",
  "palette",
  "plane",
] as const;

export const SPACES_MAX = 100;
const SPACE_BOTS_MAX = 1000;
export const SPACE_IMAGE_MAX_BYTES = 2 * 1024 * 1024;
/** Pixels on its long side. */
export const SPACE_IMAGE_MAX_EDGE = 1024;

const SpaceName = TrimmedNonEmptyString.check(Schema.isMaxLength(64));
const SpaceColor = Schema.String.check(Schema.isPattern(/^#[0-9a-f]{6}$/));
/** Null: the first letter of the name. */
const SpaceIcon = Schema.NullOr(
  Schema.String.check(Schema.isPattern(/^[a-z][a-z-]*$/), Schema.isMaxLength(32)),
);

/**
 * Names a picture by what is in it: another picture has another name. Any ending, so that a format
 * of a newer server does not hide its spaces.
 */
export const SpaceImage = Schema.String.check(
  Schema.isPattern(/^[0-9a-f]{64}\.[a-z0-9]{1,8}$/),
).pipe(Schema.brand("SpaceImage"));
export type SpaceImage = typeof SpaceImage.Type;
/** A PNG, JPEG or WebP as a base64 data URL. The server checks the bytes, not the declared type. */
const SpaceImageData = Schema.String.check(Schema.isMaxLength(3_000_000));

/** Bots, and all that is theirs, kept apart from the rest. A bot is in one space. */
export const Space = Schema.Struct({
  id: SpaceId,
  /** Null: the name of the server, whatever it becomes. Only the default space has none. */
  name: Schema.NullOr(SpaceName),
  color: SpaceColor,
  icon: SpaceIcon,
  /** Shown instead of the color and the icon, and loaded as the `space-image` asset. */
  image: Schema.optionalKey(SpaceImage),
  /**
   * The version of the picture, apart from that of the name. With no `image`, someone took it away
   * then. Missing: this server was never told of one, which says nothing about the others.
   */
  imageUpdatedAt: Schema.optionalKey(IsoDateTime),
  /** Holds what no other space does. A server has exactly one, which cannot be deleted. */
  isDefault: Schema.Boolean,
  createdAt: IsoDateTime,
  /**
   * The version of its name and look, which only goes forward, whatever the server's clock says.
   * Between two servers that hold the same space, the latest one is right.
   */
  updatedAt: IsoDateTime,
});
export type Space = typeof Space.Type;

/**
 * Every space of a server, in the owner's order. What names no space, or one that is not listed,
 * belongs to the default one. `@yunoo/client-runtime/state/spaces` tells the space of anything.
 */
export const SpaceList = Schema.Struct({
  spaces: Schema.Array(Space),
  /**
   * The bots outside the default space. It keeps naming a deleted bot, whose threads stay where
   * they were: count the bots of a space from the list of bots.
   */
  bots: Schema.Array(Schema.Struct({ botId: BotId, spaceId: SpaceId })),
  /** The deleted ones, for a server that was away and still holds its part of one. */
  deleted: Schema.optionalKey(Schema.Array(Schema.Struct({ id: SpaceId, deletedAt: IsoDateTime }))),
});
export type SpaceList = typeof SpaceList.Type;

/** A version this server compares with its own. */
const SpaceVersion = Schema.String.check(
  Schema.isPattern(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/),
);
/** The latest version of the space on the other servers that hold it: this change comes after. */
const SpaceVersionBefore = Schema.optionalKey(SpaceVersion);

const SpaceBots = Schema.Array(BotId).check(Schema.isMaxLength(SPACE_BOTS_MAX));

export const SpaceCreateInput = Schema.Struct({
  name: SpaceName,
  color: SpaceColor,
  icon: SpaceIcon,
  image: Schema.optionalKey(SpaceImageData),
  /** Bots to move there. One that no longer exists is left out. */
  addBots: Schema.optionalKey(SpaceBots),
  /**
   * The space is another server's, and this one starts holding a part of it: the same id, under
   * which an app shows both as one. A part that is already there only gets the bots.
   */
  shared: Schema.optionalKey(Schema.Struct({ id: SpaceId, updatedAt: SpaceVersion })),
});
export type SpaceCreateInput = typeof SpaceCreateInput.Type;

/** Only what changes, so two devices never undo each other. */
export const SpaceUpdateInput = Schema.Struct({
  id: SpaceId,
  /** Null gives the default space the name of the server again. */
  name: Schema.optionalKey(Schema.NullOr(SpaceName)),
  color: Schema.optionalKey(SpaceColor),
  icon: Schema.optionalKey(SpaceIcon),
  /** Null takes the picture away: the space has its icon and its color again. */
  image: Schema.optionalKey(Schema.NullOr(SpaceImageData)),
  /** Bots to move there from wherever they are. One that no longer exists is left out. */
  addBots: Schema.optionalKey(SpaceBots),
  /** Bots to move from there to the default space. One that is elsewhere by now stays there. */
  removeBots: Schema.optionalKey(SpaceBots),
  after: SpaceVersionBefore,
  /**
   * The name and look are a copy of this version, from another server that holds the space. Not
   * taken when this server has a later one.
   */
  copyOf: Schema.optionalKey(SpaceVersion),
  /** The same for `image`, which then comes alone. */
  imageCopyOf: Schema.optionalKey(SpaceVersion),
});
export type SpaceUpdateInput = typeof SpaceUpdateInput.Type;

/** The spaces in their new order. One left out comes after them, where it was among the others. */
export const SpaceReorderInput = Schema.Struct({
  ids: Schema.Array(SpaceId).check(Schema.isMaxLength(SPACES_MAX)),
});
export type SpaceReorderInput = typeof SpaceReorderInput.Type;

export const SpaceDeleteInput = Schema.Struct({
  id: SpaceId,
  after: SpaceVersionBefore,
  /** It was deleted then on another server that held it. Kept when it was changed here since. */
  deletedAt: Schema.optionalKey(SpaceVersion),
});
export type SpaceDeleteInput = typeof SpaceDeleteInput.Type;

/**
 * Deletes no bot, no thread and no automation: they are in the default space from then on, where
 * its bots can write to these.
 */
export const SpaceDeleteResult = Schema.Struct({ movedBots: Schema.Array(BotId) });
export type SpaceDeleteResult = typeof SpaceDeleteResult.Type;

export class SpaceNotFoundError extends Schema.TaggedError<SpaceNotFoundError>()(
  "SpaceNotFoundError",
  { id: SpaceId },
) {
  override get message(): string {
    return "This space no longer exists.";
  }
}

export class SpaceRejectedError extends Schema.TaggedError<SpaceRejectedError>()(
  "SpaceRejectedError",
  {
    /**
     * `name-taken`: another space has this name, upper and lower case alike. `name-missing`: only
     * the default space goes without one. `default`: the default space cannot be deleted.
     */
    reason: Schema.Literals([
      "name-taken",
      "name-missing",
      "default",
      "too-many",
      "image-too-large",
      "image-unreadable",
    ]),
  },
) {
  override get message(): string {
    switch (this.reason) {
      case "name-taken":
        return "Another space already has this name.";
      case "name-missing":
        return "Give this space a name.";
      case "default":
        return "The first space of a server cannot be deleted.";
      case "too-many":
        return `A server holds ${SPACES_MAX} spaces at most.`;
      case "image-too-large":
        return "This image is too large.";
      case "image-unreadable":
        return "This image can't be opened. Try a PNG, a JPEG or a WebP.";
    }
  }
}

export class SpaceStorageError extends Schema.TaggedError<SpaceStorageError>()(
  "SpaceStorageError",
  { operation: Schema.Literals(["read", "write"]), cause: Schema.Defect() },
) {
  override get message(): string {
    return `Could not ${this.operation} the spaces.`;
  }
}

export const SpaceError = Schema.Union([SpaceNotFoundError, SpaceRejectedError, SpaceStorageError]);
export type SpaceError = typeof SpaceError.Type;
