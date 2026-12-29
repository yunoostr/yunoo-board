import { useAtomValue } from "@effect/atom-react";
import type { Bot, EnvironmentId } from "@yunoo/contracts";
import { botLookOf } from "@yunoo/shared/botLook";

import { cn } from "~/lib/utils";
import { botPhotoUrlAtom } from "~/state/assets";
import { BadgedPicture, Bouille, type BouilleState } from "./Bouille";

/** What a picture needs of a bot: a list may know no more of it. */
type PicturedBot = Pick<Bot, "id" | "picture" | "updatedAt">;

const AVATAR_CLASS = "shrink-0 rounded-full object-cover";

function BotImageAvatar(props: {
  environmentId: EnvironmentId;
  bot: PicturedBot;
  className: string;
}) {
  const url = useAtomValue(
    botPhotoUrlAtom({
      environmentId: props.environmentId,
      botId: props.bot.id,
      updatedAt: props.bot.updatedAt,
    }),
  );
  return url === null ? (
    <span aria-hidden className={props.className} />
  ) : (
    <img src={url} alt="" className={props.className} />
  );
}

export function BotAvatar(props: {
  environmentId: EnvironmentId | null;
  bot: PicturedBot;
  /** Size, and the colour shown while a picture loads. */
  className: string;
}) {
  const { picture } = props.bot;
  const className = cn(AVATAR_CLASS, props.className);
  return picture.kind === "image" && props.environmentId !== null ? (
    <BotImageAvatar environmentId={props.environmentId} bot={props.bot} className={className} />
  ) : (
    <span aria-hidden className={className} />
  );
}

/** The bot's picture for lists and menus: a still bouille for a built-in character, the image otherwise. */
export function StillBotAvatar(props: {
  environmentId: EnvironmentId | null;
  bot: PicturedBot;
  /** Edge in px. */
  size: number;
  state?: BouilleState;
}) {
  const { picture } = props.bot;
  return picture.kind === "yunoo" ? (
    <Bouille
      still
      {...botLookOf(picture)}
      state={props.state ?? "idle"}
      size={props.size}
      className="shrink-0"
    />
  ) : (
    <BadgedPicture state={props.state ?? "idle"} size={props.size}>
      <BotAvatar
        environmentId={props.environmentId}
        bot={props.bot}
        className="size-full bg-muted"
      />
    </BadgedPicture>
  );
}
