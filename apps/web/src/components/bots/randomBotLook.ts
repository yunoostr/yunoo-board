import { BOT_COLORS, BOT_SHAPES } from "@yunoo/contracts";
import { type BotLook, RANDOM_BOT_ACCESSORIES } from "@yunoo/shared/botLook";

const pick = <Value>(values: ReadonlyArray<Value>): Value =>
  values[Math.floor(Math.random() * values.length)]!;

/**
 * Another look, drawn at random: shape, color and accessory all change. The color is one no bot in
 * `taken` wears, as long as there is one left.
 */
export const randomBotLook = (
  current: BotLook,
  taken: ReadonlyArray<BotLook["color"]> = [],
): BotLook => {
  const colors = BOT_COLORS.filter((color) => color !== current.color);
  const free = colors.filter((color) => !taken.includes(color));
  return {
    shape: pick(BOT_SHAPES.filter((shape) => shape !== current.shape)),
    color: pick(free.length === 0 ? colors : free),
    accessory: pick(RANDOM_BOT_ACCESSORIES.filter((accessory) => accessory !== current.accessory)),
  };
};
