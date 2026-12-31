import { scopedThreadKey } from "@yunoo/client-runtime/environment";
import type { ScopedThreadRef } from "@yunoo/contracts";
import { T, Var } from "gt-react";
import { ArrowDownIcon, ArrowUpIcon } from "lucide-react";
import type { ReactNode } from "react";

import { useBotsOf } from "../../state/bots";
import { BotFace } from "../bots/BotFace";
import { BotName, WaitsForYou } from "../new-design/requests/ConversationCard";
import { ComposerBanner } from "./ComposerBanner";
import { useThreadAsks } from "./conversationAsks";

/**
 * Over the message field while the open question of the conversation is out of sight: who waits, and
 * the way back to it. It takes the place of `children`, what the field shows there otherwise.
 */
export function QuestionWayBack({
  threadRef,
  detached,
  children,
}: {
  readonly threadRef: ScopedThreadRef;
  /** On its own over other cards, instead of joined to the message field. */
  readonly detached: boolean;
  readonly children: ReactNode;
}) {
  const away = useThreadAsks(scopedThreadKey(threadRef), (asks) => asks.away ?? null);
  const { bots } = useBotsOf(away === null ? null : threadRef.environmentId);
  if (away === null) return children;
  const { ask, side, reveal } = away;
  const bot = bots.find(({ id }) => id === ask.botId);
  const name = bot?.name ?? ask.botId;
  const Arrow = side === "above" ? ArrowUpIcon : ArrowDownIcon;
  return (
    <ComposerBanner.Attachment data-question-way-back="" className={detached ? "mb-2" : undefined}>
      <ComposerBanner.Root detached={detached} className="text-sm">
        <button
          type="button"
          onClick={reveal}
          className="flex min-h-8 w-full cursor-pointer items-center gap-2.5 rounded-xl px-2 text-start hover:bg-foreground/5 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
        >
          {bot === undefined ? null : (
            <BotFace environmentId={threadRef.environmentId} bot={bot} size={18} state="waiting" />
          )}
          <span className="min-w-0 flex-1 truncate font-medium text-foreground">
            {ask.kind === "question" ? (
              <WaitsForYou name={name} />
            ) : (
              <T>
                <Var>
                  <BotName>{name ?? ""}</BotName>
                </Var>{" "}
                asks for an approval
              </T>
            )}
          </span>
          <span className="flex shrink-0 items-center gap-1 text-muted-foreground">
            {ask.kind === "question" ? <T>See the question</T> : <T>See the request</T>}
            <Arrow aria-hidden className="size-3.5" />
          </span>
        </button>
      </ComposerBanner.Root>
    </ComposerBanner.Attachment>
  );
}
