import type { Bot, EnvironmentId } from "@yunoo/contracts";

import { yunooCharacterUrl } from "~/assets/yunooCharacters";
import { useAssetUrlState } from "~/assets/assetUrls";
import { cn } from "~/lib/utils";
import { Bouille, type BouilleState } from "./Bouille";

const AVATAR_CLASS = "shrink-0 rounded-full object-cover";

function BotImageAvatar(props: { environmentId: EnvironmentId; bot: Bot; className: string }) {
  const state = useAssetUrlState(
    props.environmentId,
    { _tag: "bot-avatar", botId: props.bot.id },
    props.bot.updatedAt,
  );
  return state._tag === "Success" ? (
    <img src={state.url} alt="" className={props.className} />
  ) : (
    <span aria-hidden className={props.className} />
  );
}

export function BotAvatar(props: {
  environmentId: EnvironmentId | null;
  bot: Bot;
  /** Size, and the colour shown while a picture loads. */
  className: string;
}) {
  const { picture } = props.bot;
  const className = cn(AVATAR_CLASS, props.className);
  if (picture.kind === "image") {
    return props.environmentId === null ? (
      <span aria-hidden className={className} />
    ) : (
      <BotImageAvatar environmentId={props.environmentId} bot={props.bot} className={className} />
    );
  }
  return <img src={yunooCharacterUrl(picture)} alt="" className={className} />;
}

/** The bot's picture for lists and menus: a still bouille for a built-in character, the image otherwise. */
export function StillBotAvatar(props: {
  environmentId: EnvironmentId | null;
  bot: Bot;
  /** Edge in px. */
  size: number;
  state?: BouilleState;
}) {
  const { picture } = props.bot;
  return picture.kind === "yunoo" ? (
    <Bouille
      still
      color={picture.color}
      accessory={picture.accessory}
      state={props.state ?? "idle"}
      size={props.size}
      className="shrink-0"
    />
  ) : (
    <span className="flex shrink-0" style={{ width: props.size, height: props.size }}>
      <BotAvatar
        environmentId={props.environmentId}
        bot={props.bot}
        className="size-full bg-muted"
      />
    </span>
  );
}
