import type { Bot, EnvironmentId } from "@yunoo/contracts";
import { MessageSquareIcon } from "lucide-react";

import { useRelativeTimeState } from "~/hooks/useRelativeTimeState";
import { cn } from "~/lib/utils";
import { BotAvatar } from "../bots/BotAvatar";

export function InboxItemAvatar(props: {
  environmentId: EnvironmentId | null;
  bot: Bot | undefined;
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
  ) : (
    <BotAvatar
      environmentId={props.environmentId}
      bot={props.bot}
      className={cn("bg-muted", props.className)}
    />
  );
}

/** "5m", "2h", "3d". */
export function InboxAge({ createdAt }: { readonly createdAt: string }) {
  const age = useRelativeTimeState(createdAt);
  return <>{age.status === "relative" ? age.value : null}</>;
}
