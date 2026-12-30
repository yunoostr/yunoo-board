import type { BotMood } from "@yunoo/client-runtime/state/botStatus";
import type { ShownBot } from "@yunoo/client-runtime/state/shown-bots";
import type { EnvironmentId } from "@yunoo/contracts";
import { botLookOf } from "@yunoo/shared/botLook";
import { View } from "react-native";

import { useBotPhotoUrl } from "../state/assets";
import { BadgedPhoto, Bouille } from "./Bouille";

/**
 * A bot's face: its bouille, or its photo, or an empty disc while the photo loads. At rest unless
 * `still` is false; a list passes `visible` per row so a row scrolled away stops animating.
 */
export function BotFace(props: {
  readonly environmentId: EnvironmentId;
  readonly bot: ShownBot;
  readonly mood: BotMood;
  readonly size: number;
  readonly still?: boolean;
  readonly visible?: boolean;
  /** A tap makes it jump; for a large face on a bot's page. */
  readonly tappable?: boolean;
  /** The new design's faces, whose badge is small at every size. */
  readonly smallBadge?: boolean;
  /** How many decisions wait, in the badge in place of its question mark. */
  readonly count?: number;
}) {
  const { bot, mood, size, still = true, visible, tappable, smallBadge, count } = props;
  const { picture } = bot;
  const photo = useBotPhotoUrl(props.environmentId, bot);
  if (picture.kind === "yunoo") {
    return (
      <Bouille
        {...botLookOf(picture)}
        identity={bot.id}
        state={mood}
        size={size}
        still={still}
        {...(smallBadge === undefined ? {} : { smallBadge })}
        {...(count === undefined ? {} : { count })}
        {...(visible === undefined ? {} : { visible })}
        {...(tappable === undefined ? {} : { tappable })}
      />
    );
  }
  return photo !== null ? (
    <BadgedPhoto
      uri={photo}
      identity={bot.id}
      state={mood}
      size={size}
      {...(smallBadge === undefined ? {} : { smallBadge })}
      {...(count === undefined ? {} : { count })}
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
