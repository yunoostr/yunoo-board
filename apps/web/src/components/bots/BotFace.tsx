import type { Bot, EnvironmentId } from "@yunoo/contracts";

import { useVisibleThreadShells } from "~/state/entities";
import { botThreads } from "@yunoo/client-runtime/state/botStatus";
import { botLookOf } from "@yunoo/shared/botLook";
import { useBotMood } from "../sidebar/useBotMood";
import { BotAvatar } from "./BotAvatar";
import { BadgedPicture, Bouille, type BouilleState } from "./Bouille";

/** The bouille of a "yunoo" picture, the uploaded photo otherwise; `state` is its mood. */
export function BotFace(props: {
  environmentId: EnvironmentId | null;
  bot: Bot;
  size: number;
  state?: BouilleState;
}) {
  const { picture } = props.bot;
  return picture.kind === "yunoo" ? (
    <Bouille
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

/** `BotFace` showing the bot's real mood, from its threads on this server. */
export function BotMoodFace(props: {
  environmentId: EnvironmentId | null;
  bot: Bot;
  size: number;
}) {
  const threads = botThreads(useVisibleThreadShells(), props.environmentId, props.bot.id);
  return <BotFace {...props} state={useBotMood(threads)} />;
}
