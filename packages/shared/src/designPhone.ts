/**
 * What the mobile app and its drawing say to each other. The drawing is the web editor's own, alone in
 * a page without a network: all it shows comes from the app, and each side reads the other's words
 * through these schemas.
 */
import { DesignAssetId, DesignElement, NonNegativeInt, PositiveInt } from "@yunoo/contracts";
import * as Schema from "effect/Schema";

/** From the app to the drawing. */
export const DesignPhoneCommand = Schema.Union([
  /**
   * What changed since the last one, in one or several parts, shown with the last. The first part of a
   * whole drawing says so (`isWhole`), and drops what was there.
   */
  Schema.Struct({
    type: Schema.Literal("drawing"),
    isWhole: Schema.Boolean,
    isLast: Schema.Boolean,
    elements: Schema.Array(DesignElement),
    deleted: Schema.Array(Schema.String),
  }),
  /** Goes to a page, and to one of its screens. Null for the first. */
  Schema.Struct({
    type: Schema.Literal("show"),
    pageId: Schema.NullOr(Schema.String),
    screenId: Schema.NullOr(Schema.String),
  }),
  /** Trying shows one screen as large as the phone, and nothing around it. */
  Schema.Struct({ type: Schema.Literal("try"), isTrying: Schema.Boolean }),
  /** A part of a file that the drawing wanted, in base64. The parts come in order. */
  Schema.Struct({
    type: Schema.Literal("file"),
    asset: DesignAssetId,
    part: NonNegativeInt,
    parts: PositiveInt,
    data: Schema.String,
  }),
]);
export type DesignPhoneCommand = typeof DesignPhoneCommand.Type;

export const DesignPhoneScreen = Schema.Struct({
  id: Schema.String,
  /** Null for one without a name. */
  name: Schema.NullOr(Schema.String),
});
export type DesignPhoneScreen = typeof DesignPhoneScreen.Type;

/** From the drawing to the app. */
export const DesignPhoneNews = Schema.Union([
  /** It is there, with nothing in it: the app says everything from the start. */
  Schema.Struct({ type: Schema.Literal("started") }),
  /** What is on the phone's screen now, and what else the page has. */
  Schema.Struct({
    type: Schema.Literal("shown"),
    pageId: Schema.NullOr(Schema.String),
    screens: Schema.Array(DesignPhoneScreen),
    screenId: Schema.NullOr(Schema.String),
  }),
  /** The images and the fonts of what is shown that it does not have. */
  Schema.Struct({ type: Schema.Literal("wants"), assets: Schema.Array(DesignAssetId) }),
  /** A press that moved nothing. */
  Schema.Struct({ type: Schema.Literal("pressed") }),
  /** `isOver` when nothing can be shown any more. */
  Schema.Struct({
    type: Schema.Literal("failed"),
    isOver: Schema.Boolean,
    reason: Schema.String,
  }),
]);
export type DesignPhoneNews = typeof DesignPhoneNews.Type;

export const decodeDesignPhoneCommand = Schema.decodeOption(
  Schema.fromJsonString(DesignPhoneCommand),
);
export const decodeDesignPhoneNews = Schema.decodeOption(Schema.fromJsonString(DesignPhoneNews));
