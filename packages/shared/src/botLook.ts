import {
  BOT_ACCESSORIES,
  BOT_COLORS,
  BOT_SHAPES,
  type BotPicture,
  BotYunooPicture,
} from "@yunoo/contracts";
import * as Schema from "effect/Schema";

/** What a new bot may be given at random; going without one is a choice. */
export const RANDOM_BOT_ACCESSORIES = BOT_ACCESSORIES.filter((accessory) => accessory !== "none");

export type BotLook = {
  readonly shape: (typeof BOT_SHAPES)[number];
  readonly color: (typeof BOT_COLORS)[number];
  readonly accessory: (typeof BOT_ACCESSORIES)[number];
};

const decodePicture = Schema.decodeSync(BotYunooPicture);

/** The picture of a look: what every version knows, and beside it the shape and any newer value. */
export const botPictureOf = ({
  shape,
  color,
  accessory,
}: Pick<BotLook, "color" | "accessory"> & { readonly shape?: BotLook["shape"] }) =>
  decodePicture({
    kind: "yunoo",
    color,
    accessory,
    ...(shape === undefined ? {} : { look: { shape } }),
  });

/** The bot's real shape, color and accessory; a value this version does not know falls back. */
export const botLookOf = ({ color, accessory, look }: BotYunooPicture): BotLook => ({
  shape: BOT_SHAPES.find((known) => known === look?.shape) ?? "round",
  color: BOT_COLORS.find((known) => known === look?.color) ?? color,
  accessory: BOT_ACCESSORIES.find((known) => known === look?.accessory) ?? accessory,
});

/**
 * The picture to save when a person picks `next`. What its `look` leaves out stays: an older app
 * sends back the nearest color and accessory it was shown, and only a different one is a choice.
 */
export const keepBotLook = (current: BotPicture, next: BotYunooPicture): BotYunooPicture => {
  if (current.kind !== "yunoo" || current.look === undefined) return next;
  const { color, accessory, ...rest } = current.look;
  return {
    ...next,
    look: {
      ...rest,
      ...(color === undefined || next.color !== current.color ? {} : { color }),
      ...(accessory === undefined || next.accessory !== current.accessory ? {} : { accessory }),
      ...next.look,
    },
  };
};

/**
 * What to save when a person changes parts of the look of `current`. Only those are named: the
 * others, one this version cannot draw included, stay as they are.
 */
export const changeBotLook = (
  current: BotYunooPicture,
  change: Partial<BotLook>,
): BotYunooPicture => ({
  ...botPictureOf({
    color: change.color ?? current.color,
    accessory: change.accessory ?? current.accessory,
  }),
  look: change,
});
