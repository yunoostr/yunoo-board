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

/** The parts a look can be made of. */
export type BotLookParts = {
  readonly shapes: ReadonlyArray<BotLook["shape"]>;
  readonly colors: ReadonlyArray<BotLook["color"]>;
  readonly accessories: ReadonlyArray<BotLook["accessory"]>;
};

export const EVERY_BOT_LOOK_PART: BotLookParts = {
  shapes: BOT_SHAPES,
  colors: BOT_COLORS,
  accessories: BOT_ACCESSORIES,
};

/**
 * Another look, drawn at random from `parts`: each part changes, unless there is only one. The
 * color is one no bot in `taken` wears, as long as there is one left. `random` is `Math.random`.
 */
export const randomBotLook = (input: {
  readonly current: BotLook;
  readonly taken: ReadonlyArray<BotLook["color"]>;
  readonly parts: BotLookParts;
  readonly random: () => number;
}): BotLook => {
  const { current, taken, parts, random } = input;
  const pick = <Value>(values: ReadonlyArray<Value>, fallback: Value): Value =>
    values[Math.floor(random() * values.length)] ?? fallback;
  const colors = parts.colors.filter((color) => color !== current.color);
  const free = colors.filter((color) => !taken.includes(color));
  return {
    shape: pick(
      parts.shapes.filter((shape) => shape !== current.shape),
      current.shape,
    ),
    color: pick(free.length === 0 ? colors : free, current.color),
    accessory: pick(
      parts.accessories.filter(
        (accessory) => accessory !== current.accessory && accessory !== "none",
      ),
      current.accessory,
    ),
  };
};
