import type { BotMood } from "@yunoo/client-runtime/state/botStatus";
import type { Bot, EnvironmentId } from "@yunoo/contracts";
import { type BotLook, botLookOf } from "@yunoo/shared/botLook";
import type { CSSProperties } from "react";

import { BotAvatar } from "../bots/BotAvatar";
import { BadgedPicture, Bouille } from "../bots/Bouille";

/** A bot's face in one flat color, with its state; its photo when it has one. */
export function FlatFace({
  environmentId,
  bot,
  mood,
  size,
  decisions = 0,
  still = false,
}: {
  readonly environmentId: EnvironmentId;
  readonly bot: Pick<Bot, "id" | "picture" | "updatedAt">;
  readonly mood: BotMood;
  readonly size: number;
  /** One question is a question mark; several say how many. */
  readonly decisions?: number;
  readonly still?: boolean;
}) {
  const { picture } = bot;
  const count = decisions > 1 ? { count: decisions } : {};
  if (picture.kind !== "yunoo") {
    return (
      <BadgedPicture state={mood} size={size} {...count}>
        <BotAvatar environmentId={environmentId} bot={bot} className="size-full bg-nd-control" />
      </BadgedPicture>
    );
  }
  return <FlatLook look={botLookOf(picture)} mood={mood} size={size} still={still} {...count} />;
}

/** The face of a bot being composed. */
export function FlatDraftFace(props: {
  readonly draft: BotLook & { readonly photo: string | null };
  readonly mood: BotMood;
  readonly size: number;
}) {
  const { photo, ...look } = props.draft;
  if (photo === null) return <FlatLook look={look} mood={props.mood} size={props.size} />;
  return (
    <BadgedPicture state={props.mood} size={props.size}>
      <img src={photo} alt="" className="size-full shrink-0 rounded-full object-cover" />
    </BadgedPicture>
  );
}

/** A drawn face in one flat color. */
export function FlatLook({
  look,
  mood,
  size,
  still = false,
  count,
}: {
  readonly look: BotLook;
  readonly mood: BotMood;
  readonly size: number;
  readonly still?: boolean;
  readonly count?: number;
}) {
  return (
    <span
      className="flex shrink-0 [&_[data-part=gleam]]:hidden [&_[data-part=shadow]]:fill-(--nd-face) [&_[data-part=shadow]]:stroke-0"
      style={{ "--nd-face": look.color } as CSSProperties}
    >
      <Bouille
        shape={look.shape}
        color={look.color}
        accessory={look.accessory}
        state={mood}
        size={size}
        still={still}
        {...(count === undefined ? {} : { count })}
      />
    </span>
  );
}
