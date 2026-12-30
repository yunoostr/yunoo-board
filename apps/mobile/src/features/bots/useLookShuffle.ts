import type { ShownBot } from "@yunoo/client-runtime/state/shown-bots";
import { type BotLook, botLookOf, type BotLookParts, randomBotLook } from "@yunoo/shared/botLook";
import { AccessibilityInfo } from "react-native";

import { useAccessoryNames } from "./accessoryNames";
import { useColorNames, useShapeNames } from "./lookNames";

/** Gives the bot another face at random, and says which one to those who do not see it. */
export function useLookShuffle(props: {
  readonly look: BotLook;
  readonly parts: BotLookParts;
  /** The other bots of the environment: their colors come last. */
  readonly team: ReadonlyArray<Pick<ShownBot, "picture">>;
  readonly onLookChange: (part: Partial<BotLook>) => void;
}): () => void {
  const shapeNames = useShapeNames();
  const colorNames = useColorNames();
  const accessoryNames = useAccessoryNames();
  const { look, parts, team, onLookChange } = props;
  return () => {
    const next = randomBotLook({
      current: look,
      taken: team.flatMap(({ picture }) =>
        picture.kind === "yunoo" ? [botLookOf(picture).color] : [],
      ),
      parts,
      random: Math.random,
    });
    onLookChange(next);
    AccessibilityInfo.announceForAccessibility(
      [
        ...(parts.shapes.length > 1 ? [shapeNames[next.shape]] : []),
        colorNames[next.color],
        accessoryNames[next.accessory],
      ].join(", "),
    );
  };
}
