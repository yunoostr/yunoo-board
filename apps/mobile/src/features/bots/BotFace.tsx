import type { EnvironmentId } from "@yunoo/contracts";
import { View } from "react-native";

import { Bouille } from "../../components/Bouille";
import { useAssetUrlState } from "../../state/assets";
import type { DirectoryBot } from "../../state/bot-directory.logic";

/**
 * A bot's face in the state it is in: its drawing, or its photo in a circle, with the status badge.
 * `visible` is false for a row the list has scrolled away, so it stops animating.
 */
export function BotFace(props: {
  readonly environmentId: EnvironmentId;
  readonly entry: DirectoryBot;
  readonly size: number;
  readonly still?: boolean;
  readonly visible?: boolean;
}) {
  const { bot, mood } = props.entry;
  const { picture } = bot;
  const { size, still, visible } = props;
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
        state={mood}
        size={size}
        {...(still === undefined ? {} : { still })}
        {...(visible === undefined ? {} : { visible })}
      />
    );
  }
  return photo._tag === "Success" ? (
    <Bouille
      color="#000000"
      accessory="glasses"
      state={mood}
      size={size}
      imageUri={photo.url}
      {...(still === undefined ? {} : { still })}
      {...(visible === undefined ? {} : { visible })}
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
