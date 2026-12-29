import type { BOT_ACCESSORIES } from "@yunoo/contracts";
import { useGT } from "gt-react";

/** The name of each accessory: the object itself, never a role. */
export function useAccessoryNames(): Record<(typeof BOT_ACCESSORIES)[number], string> {
  const gt = useGT();
  return {
    headphones: gt`Headphones`,
    glasses: gt`Glasses`,
    hardhat: gt`Hard hat`,
    beret: gt`Beret`,
    magnifier: gt`Magnifier`,
    flask: gt({ context: "accessory a bot wears" })`Flask`,
    tag: gt({ context: "accessory a bot wears: a price tag" })`Tag`,
    pencil: gt({ context: "accessory a bot wears" })`Pencil`,
    cap: gt({ context: "accessory a bot wears: a captain's cap" })`Cap`,
    none: gt({ context: "accessory a bot wears" })`None`,
  };
}
