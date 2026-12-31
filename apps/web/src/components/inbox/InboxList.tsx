import { type EnvironmentInboxItem, inboxRowText } from "@yunoo/client-runtime/state/inbox";
import { scopeProjectRef } from "@yunoo/client-runtime/environment";
import type { Bot, EnvironmentId, ProjectId } from "@yunoo/contracts";

import { cn } from "~/lib/utils";
import { useProject } from "~/state/entities";
import { ProjectFavicon } from "../ProjectFavicon";
import { InboxAge, InboxItemAvatar } from "./InboxItemParts";
import { environmentKey } from "./inbox.logic";
import { useInboxAskText } from "./inboxAsk";
import { inboxBouilleState } from "./inboxKind";

/** The icon of the project the item's thread works on, before its name; none for no project. */
function InboxThreadProjectIcon(props: { environmentId: EnvironmentId; projectId: ProjectId }) {
  const project = useProject(scopeProjectRef(props.environmentId, props.projectId));
  if (project === null || project.isScratch) return null;
  return (
    <span aria-hidden className="flex shrink-0 self-center">
      <ProjectFavicon project={project} className="size-3.5 shrink-0" />
    </span>
  );
}

function InboxRow(props: { entry: EnvironmentInboxItem; bot: Bot; onOpen: () => void }) {
  const { environmentId, item } = props.entry;
  const ask = useInboxAskText(item, () => props.bot.name);
  const unread = item.readAt === null;
  const text = inboxRowText(item, ask.question);
  const ticket = item.ticket;
  return (
    <li>
      <button
        type="button"
        data-testid={`inbox-item-${item.id}`}
        onClick={props.onOpen}
        className="flex w-full cursor-pointer items-start gap-2 rounded-lg px-2 py-2.5 text-left text-sm hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70"
      >
        <span aria-hidden className="flex h-6 w-2 shrink-0 items-center justify-center">
          {unread ? <span className="size-2 rounded-full bg-info" /> : null}
        </span>
        <InboxItemAvatar
          environmentId={environmentId}
          bot={props.bot}
          state={inboxBouilleState(item)}
          size={24}
          className="size-6"
        />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-2 text-xs text-muted-foreground">
            <span className="flex min-w-0 items-baseline gap-1.5">
              {/* Before the thread's name only: an issue or a pull request names itself. */}
              {ticket === undefined || ticket.source === "thread" ? (
                <InboxThreadProjectIcon environmentId={environmentId} projectId={item.projectId} />
              ) : null}
              <span className="min-w-0 truncate">
                {ticket === undefined || ticket.label === null
                  ? (ticket?.title ?? item.title)
                  : `${ticket.label} · ${ticket.title}`}
              </span>
            </span>
            <span className="shrink-0">
              <InboxAge createdAt={item.createdAt} />
            </span>
          </span>
          <span className={cn("line-clamp-2", unread && "font-semibold")}>{text.title}</span>
          {text.excerpt === "" ? null : (
            <span className="line-clamp-2 text-xs text-muted-foreground">{text.excerpt}</span>
          )}
        </span>
      </button>
    </li>
  );
}

/** What waits in a bot's own threads, in the bot's panel. */
export function InboxList(props: {
  entries: ReadonlyArray<EnvironmentInboxItem>;
  bot: Bot;
  onOpen: (entry: EnvironmentInboxItem) => void;
}) {
  return (
    <div className="p-2">
      <ul className="flex flex-col gap-px">
        {props.entries.map((entry) => (
          <InboxRow
            key={environmentKey(entry.environmentId, entry.item.id)}
            entry={entry}
            bot={props.bot}
            onOpen={() => props.onOpen(entry)}
          />
        ))}
      </ul>
    </div>
  );
}
