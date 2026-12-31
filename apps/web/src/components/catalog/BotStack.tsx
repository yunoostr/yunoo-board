import type { Bot, EnvironmentId } from "@yunoo/contracts";
import { T, useGT } from "gt-react";
import { use } from "react";

import { StillBotAvatar } from "../bots/BotAvatar";
import { ShelfFaces, ShelvesContext } from "../new-design/atelier/Shelf";

const SHOWN = 4;

/**
 * The bots that have something, in a column of fixed width so every row ends on the same edge:
 * four faces at most, "+N" on their left.
 */
export function BotStack(props: {
  readonly environmentId: EnvironmentId | null;
  readonly bots: ReadonlyArray<Bot>;
}) {
  const gt = useGT();
  const onShelf = use(ShelvesContext);
  const shown = props.bots.slice(0, SHOWN);
  const rest = props.bots.length - shown.length;
  const names = props.bots.map((bot) => bot.name).join(", ");
  if (onShelf) return <ShelfFaces {...props} names={gt`Bots: ${{ names }}`} />;
  return (
    <span className="flex w-[116px] shrink-0 items-center justify-end">
      {props.bots.length === 0 ? (
        <span className="text-xs text-muted-foreground">
          <T>No bot</T>
        </span>
      ) : (
        <span role="img" aria-label={gt`Bots: ${{ names }}`} className="flex items-center">
          {rest > 0 ? (
            <span className="me-1.5 text-xs text-muted-foreground tabular-nums">+{rest}</span>
          ) : null}
          <span className="flex -space-x-1">
            {shown.map((bot) => (
              <span
                key={bot.id}
                className="flex size-5 rounded-full bg-background ring-2 ring-background [&>*]:size-full"
              >
                <StillBotAvatar environmentId={props.environmentId} bot={bot} size={20} />
              </span>
            ))}
          </span>
        </span>
      )}
    </span>
  );
}
