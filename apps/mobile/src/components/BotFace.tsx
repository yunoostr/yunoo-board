import type { BotMood } from "@yunoo/client-runtime/state/botStatus";
import type { Bot, EnvironmentId } from "@yunoo/contracts";
import { View } from "react-native";

import { useAssetUrlState } from "../state/assets";
import { Bouille } from "./Bouille";

/** A bot's face at rest: its bouille, or its photo, or an empty disc while the photo loads. */
export function BotFace(props: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
  readonly mood: BotMood;
  readonly size: number;
}) {
  const { bot, mood, size } = props;
  const { picture } = bot;
  const photo = useAssetUrlState(
    props.environmentId,
    picture.kind === "image" ? { _tag: "bot-avatar", botId: bot.id } : null,
    bot.updatedAt,
  );
  if (picture.kind === "yunoo") {
    return (
      <Bouille color={picture.color} accessory={picture.accessory} state={mood} size={size} still />
    );
  }
  return photo._tag === "Success" ? (
    <Bouille
      color="#000000"
      accessory="glasses"
      state={mood}
      size={size}
      imageUri={photo.url}
      still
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
