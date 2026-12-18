import type { BotMessage, EnvironmentId, InboxBetweenBotsItem } from "@yunoo/contracts";
import { ChevronDownIcon, ChevronRightIcon, MailIcon } from "lucide-react";
import { part, plural, useGT, useLocale } from "gt-react";
import { useState } from "react";

import { useEnvironmentBots } from "~/state/bots";
import { cn } from "~/lib/utils";
import { findEnvironmentBot } from "../bots/botAddress.logic";
import ChatMarkdown from "../ChatMarkdown";
import { InboxItemAvatar } from "./InboxItemParts";
import { inboxBouilleState } from "./inboxKind";

/** The subject, or the first line of the body when there is none. */
function messageTitle(message: BotMessage) {
  return message.subject.trim() || (message.body.trim().split("\n")[0] ?? "");
}

/** The exchange under a rule, folded to one grey line; each message opens as Markdown. */
export function InboxBotExchange(props: {
  item: InboxBetweenBotsItem;
  environmentId: EnvironmentId;
}) {
  const { item, environmentId } = props;
  const gt = useGT();
  const locale = useLocale();
  const { entries } = useEnvironmentBots();
  const [open, setOpen] = useState(false);
  const [openIds, setOpenIds] = useState<ReadonlySet<string>>(new Set());
  const botFor = (id: BotMessage["fromBotId"]) =>
    findEnvironmentBot(entries, environmentId, id)?.bot;
  const nameOf = (id: BotMessage["fromBotId"]) => botFor(id)?.name ?? id;
  const participants = [
    ...new Set(item.messages.flatMap((message) => [message.fromBotId, message.toBotId])),
  ].map(nameOf);
  const names = new Intl.ListFormat(locale, { type: "conjunction" }).format(participants);
  const count = item.messages.length;
  const Chevron = open ? ChevronDownIcon : ChevronRightIcon;

  const toggleMessage = (id: string) =>
    setOpenIds((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  return (
    <div className="flex flex-col gap-2 border-t pt-2">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex items-center gap-1.5 rounded-md text-left text-sm text-muted-foreground hover:text-foreground"
      >
        <span>
          {gt`${plural(
            { count },
            {
              one: part`${{ count }} message between ${{ names }}`,
              other: part`${{ count }} messages between ${{ names }}`,
            },
          )}`}
        </span>
        <Chevron aria-hidden className="size-4 shrink-0" />
      </button>
      {open ? (
        <ol className="flex flex-col gap-1">
          {item.messages.map((message) => {
            const expanded = openIds.has(message.id);
            return (
              <li key={message.id} className="flex flex-col">
                <button
                  type="button"
                  aria-expanded={expanded}
                  onClick={() => toggleMessage(message.id)}
                  className={cn(
                    "flex min-w-0 items-center gap-2 rounded-md px-1 py-1 text-left text-sm hover:bg-accent",
                    expanded && "bg-accent/50",
                  )}
                >
                  <MailIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                  <InboxItemAvatar
                    environmentId={environmentId}
                    bot={botFor(message.fromBotId)}
                    state={inboxBouilleState(item)}
                    size={20}
                    className="size-5"
                  />
                  <span className="min-w-0 truncate">
                    {nameOf(message.fromBotId)} → {nameOf(message.toBotId)} ·{" "}
                    {messageTitle(message)}
                  </span>
                </button>
                {expanded ? (
                  <div className="ml-7 mt-1 mb-2 min-w-0 text-sm">
                    <ChatMarkdown text={message.body} cwd={undefined} parseRawHtml={false} />
                  </div>
                ) : null}
              </li>
            );
          })}
        </ol>
      ) : null}
    </div>
  );
}
