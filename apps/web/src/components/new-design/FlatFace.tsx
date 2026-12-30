import type { BotMood } from "@yunoo/client-runtime/state/botStatus";
import type { Bot, EnvironmentId } from "@yunoo/contracts";
import { botLookOf } from "@yunoo/shared/botLook";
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
  /** Null for a face that belongs to no bot. */
  readonly environmentId: EnvironmentId | null;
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
  const look = botLookOf(picture);
  return (
    <span
      className="flex shrink-0 [&_[data-part=gleam]]:hidden [&_[data-part=shadow]]:fill-(--nd-face) [&_[data-part=shadow]]:stroke-0"
      style={{ "--nd-face": look.color } as CSSProperties}
    >
      <Bouille {...look} state={mood} size={size} still={still} {...count} />
    </span>
  );
}
