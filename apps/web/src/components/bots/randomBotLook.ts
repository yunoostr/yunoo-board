import { type BotLook, EVERY_BOT_LOOK_PART, randomBotLook as draw } from "@yunoo/shared/botLook";

/** Another look, drawn at random; its color is one no bot in `taken` wears while there is one. */
export const randomBotLook = (
  current: BotLook,
  taken: ReadonlyArray<BotLook["color"]> = [],
): BotLook => draw({ current, taken, parts: EVERY_BOT_LOOK_PART, random: Math.random });
