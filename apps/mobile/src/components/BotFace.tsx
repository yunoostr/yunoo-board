import type { BotMood } from "@yunoo/client-runtime/state/botStatus";
import type { Bot, EnvironmentId } from "@yunoo/contracts";
import { View } from "react-native";

import { useAssetUrlState } from "../state/assets";
import { Bouille } from "./Bouille";

/**
 * A bot's face: its bouille, or its photo, or an empty disc while the photo loads. At rest unless
 * `still` is false; a list passes `visible` per row so a row scrolled away stops animating.
 */
export function BotFace(props: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
  readonly mood: BotMood;
  readonly size: number;
  readonly still?: boolean;
  readonly visible?: boolean;
  /** A tap makes it jump; for a large face on a bot's page. */
  readonly tappable?: boolean;
}) {
  const { bot, mood, size, still = true, visible, tappable } = props;
  const motion = {
    still,
    ...(visible === undefined ? {} : { visible }),
    ...(tappable === undefined ? {} : { tappable }),
  };
  const { picture } = bot;
  const photo = useAssetUrlState(
    props.environmentId,
    picture.kind === "image" ? { _tag: "bot-avatar", botId: bot.id } : null,
    bot.updatedAt,
  );
  if (picture.kind === "yunoo") {
    return (
      <Bouille
        color={picture.color}
        accessory={picture.accessory}
        identity={bot.id}
        state={mood}
        size={size}
        {...motion}
      />
    );
  }
  return photo._tag === "Success" ? (
    <Bouille
      color="#000000"
      accessory="glasses"
      identity={bot.id}
      state={mood}
      size={size}
      imageUri={photo.url}
      {...motion}
    />
  ) : (
    <View
      className="rounded-full bg-subtle"
      style={{ width: size, height: size }}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    />
  );
}
