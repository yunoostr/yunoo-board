import type { EnvironmentThreadShell } from "@yunoo/client-runtime/state/models";
import { isInOpenSpace } from "@yunoo/client-runtime/state/open-space";
import { useNavigate } from "@tanstack/react-router";
import { part, plural, useGT } from "gt-react";

import { useEnvironmentBots } from "~/state/bots";
import { useEnvironmentInbox } from "~/state/inbox";
import { useVisibleThreadShells } from "~/state/entities";
import { spaceRefOfShell, useSpaceView } from "~/state/spaces";
import { findEnvironmentBot } from "../../bots/botAddress.logic";
import { InboxAge, InboxItemAvatar } from "../../inbox/InboxItemParts";
import { Popover, PopoverPopup, PopoverTrigger } from "../../ui/popover";
import { ListRow } from "../ListRow";
import { movingTopics } from "./movingTopics";

function Topic(props: { readonly thread: EnvironmentThreadShell }) {
  const { thread } = props;
  const gt = useGT();
  const navigate = useNavigate();
  const { entries } = useEnvironmentBots();
  const { botId } = thread.source;
  const bot =
    botId === undefined ? undefined : findEnvironmentBot(entries, thread.environmentId, botId)?.bot;
  const title = thread.title || gt`Untitled thread`;
  return (
    <ListRow
      icon={
        <InboxItemAvatar
          environmentId={thread.environmentId}
          bot={bot}
          state="idle"
          size={28}
          className="size-7"
        />
      }
      label={bot?.name ?? title}
      description={bot === undefined ? undefined : title}
      end={<InboxAge createdAt={thread.updatedAt} />}
      onClick={() =>
        void navigate({
          to: "/$environmentId/$threadId",
          params: { environmentId: thread.environmentId, threadId: thread.id },
        })
      }
    />
  );
}

/** How many topics of the open space move on without the owner, and which. */
export function MovingTopics() {
  const gt = useGT();
  const { items, hidden } = useEnvironmentInbox();
  const view = useSpaceView();
  const threads = useVisibleThreadShells().filter((thread) =>
    isInOpenSpace(view, spaceRefOfShell(view, thread)),
  );
  const topics = movingTopics(threads, [...items, ...hidden]);
  const count = topics.length;
  if (count === 0) return null;
  return (
    <Popover>
      <PopoverTrigger
        render={
          <button
            type="button"
            className="mt-2 w-full shrink-0 cursor-pointer rounded-nd-row px-2.5 py-1.75 text-start text-nd-control text-nd-text-muted outline-none hover:bg-nd-hover hover:text-nd-text focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          />
        }
      >
        {gt`${plural(
          { count },
          {
            one: part`${{ count }} other topic moves on without you`,
            other: part`${{ count }} other topics move on without you`,
          },
        )}`}
      </PopoverTrigger>
      <PopoverPopup side="top" align="start" className="w-72">
        <div className="-m-2 flex max-h-80 flex-col gap-0.5 overflow-y-auto">
          {topics.map((thread) => (
            <Topic key={`${thread.environmentId}/${thread.id}`} thread={thread} />
          ))}
        </div>
      </PopoverPopup>
    </Popover>
  );
}
