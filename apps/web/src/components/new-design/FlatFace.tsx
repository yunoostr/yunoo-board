import type { Bot, EnvironmentId } from "@yunoo/contracts";
import { botLookOf } from "@yunoo/shared/botLook";
import type { CSSProperties } from "react";

import { BotAvatar } from "../bots/BotAvatar";
import { BadgedPicture, Bouille, type BouilleState } from "../bots/Bouille";

/** A bot's face in one flat color, with its state. */
export function FlatFace(props: {
  /** Null for a face that belongs to no bot. */
  readonly environmentId: EnvironmentId | null;
  readonly bot: Pick<Bot, "id" | "picture" | "updatedAt">;
  readonly mood: BouilleState;
  readonly decisions: number;
  /** Edge in px. */
  readonly size: number;
}) {
  const { picture } = props.bot;
  // One question is a question mark; several say how many.
  const count = props.decisions > 1 ? { count: props.decisions } : {};
  if (picture.kind !== "yunoo") {
    return (
      <BadgedPicture state={props.mood} size={props.size} {...count}>
        <BotAvatar
          environmentId={props.environmentId}
          bot={props.bot}
          className="size-full bg-nd-control"
        />
      </BadgedPicture>
    );
  }
  const look = botLookOf(picture);
  return (
    <span
      className="flex [&_[data-part=gleam]]:hidden [&_[data-part=shadow]]:fill-(--nd-face) [&_[data-part=shadow]]:stroke-0"
      style={{ "--nd-face": look.color } as CSSProperties}
    >
      <Bouille {...look} state={props.mood} size={props.size} {...count} />
    </span>
  );
}
