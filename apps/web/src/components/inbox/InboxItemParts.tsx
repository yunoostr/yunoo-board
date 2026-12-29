import type { Bot, EnvironmentId } from "@yunoo/contracts";
import { botLookOf } from "@yunoo/shared/botLook";
import { MessageSquareIcon } from "lucide-react";

import { useRelativeTimeState } from "~/hooks/useRelativeTimeState";
import { cn } from "~/lib/utils";
import { BotAvatar } from "../bots/BotAvatar";
import { BadgedPicture, Bouille, type BouilleState } from "../bots/Bouille";

export function InboxItemAvatar(props: {
  environmentId: EnvironmentId | null;
  bot: Bot | undefined;
  /** Where the bot stands for this row: waiting on a decision, or done. */
  state: BouilleState;
  /** Pixel size of the bouille; imported pictures keep `className`. */
  size: number;
  className: string;
}) {
  return props.bot === undefined ? (
    <span
      aria-hidden
      className={cn(
        "flex shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground",
        props.className,
      )}
    >
      <MessageSquareIcon className="size-1/2" />
    </span>
  ) : props.bot.picture.kind === "yunoo" ? (
    <Bouille
      {...botLookOf(props.bot.picture)}
      state={props.state}
      size={props.size}
      className="shrink-0"
    />
  ) : (
    <BadgedPicture state={props.state} size={props.size}>
      <BotAvatar
        environmentId={props.environmentId}
        bot={props.bot}
        className={cn("bg-muted", props.className)}
      />
    </BadgedPicture>
  );
}

/** "5m", "2h", "3d". */
export function InboxAge({ createdAt }: { readonly createdAt: string }) {
  const age = useRelativeTimeState(createdAt);
  return <>{age.status === "relative" ? age.value : null}</>;
}
