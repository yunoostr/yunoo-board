import type { BotLook } from "@yunoo/shared/botLook";
import { useGT } from "gt-react-native";

/** The name of each shape a bot can have. */
export function useShapeNames(): Record<BotLook["shape"], string> {
  const gt = useGT();
  return {
    round: gt({ context: "shape of a bot" })`Round`,
    drop: gt({ context: "shape of a bot: a water drop" })`Drop`,
    ears: gt({ context: "shape of a bot: a head with two pointed ears" })`Ears`,
    hand: gt({ context: "shape of a bot: an open hand" })`Hand`,
    pigtails: gt({ context: "shape of a bot: a head with two pigtails" })`Pigtails`,
    flower: gt({ context: "shape of a bot" })`Flower`,
    cushion: gt({ context: "shape of a bot: a soft square" })`Cushion`,
    thumb: gt({ context: "shape of a bot: a raised thumb" })`Thumb`,
  };
}

/** The name of each color a bot can have. */
export function useColorNames(): Record<BotLook["color"], string> {
  const gt = useGT();
  return {
    "#38a8f5": gt({ context: "color of a bot: sky blue" })`Sky`,
    "#3fb8a1": gt({ context: "color of a bot: blue green" })`Lagoon`,
    "#f08a3c": gt({ context: "color of a bot: orange" })`Tangerine`,
    "#e05a9c": gt({ context: "color of a bot" })`Pink`,
    "#8b5cf6": gt({ context: "color of a bot" })`Violet`,
    "#6cbf5c": gt({ context: "color of a bot: grass green" })`Meadow`,
    "#e5534b": gt({ context: "color of a bot: soft red" })`Coral`,
    "#e9e4da": gt({ context: "color of a bot: off-white" })`Chalk`,
    "#f3cb3e": gt({ context: "color of a bot: yellow" })`Lemon`,
    "#b9d94a": gt({ context: "color of a bot: yellow green" })`Anise`,
    "#a4e6d2": gt({ context: "color of a bot: pale green" })`Mint`,
    "#c9b5f8": gt({ context: "color of a bot: pale violet" })`Lilac`,
    "#ffb19c": gt({ context: "color of a bot: pale orange" })`Peach`,
    "#b67a56": gt({ context: "color of a bot: brown" })`Earth`,
    "#5a78ea": gt({ context: "color of a bot: deep blue" })`Indigo`,
    "#8c9ab0": gt({ context: "color of a bot: blue gray" })`Slate`,
  };
}
