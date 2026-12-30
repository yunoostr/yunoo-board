import { scopeThreadRef } from "@yunoo/client-runtime/environment";
import type { EnvironmentId, PullRequestLinkedThreadsResult } from "@yunoo/contracts";
import { Link } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { MessageSquareIcon } from "lucide-react";

import { useEnvironmentBots } from "~/state/bots";
import { useQuietThreadShell } from "~/state/entities";
import { buildThreadRouteParams } from "~/threadRoutes";
import { StillBotAvatar } from "../../bots/BotAvatar";
import { Button } from "../../ui/button";
import {
  TICKET_CARD_ROW_CLASS,
  TICKET_ROW_LINK_CLASS,
  TicketCard,
  TicketSection,
} from "../ticket/TicketLayout";

type LinkedThread = PullRequestLinkedThreadsResult["threads"][number];

function ThreadRow({
  environmentId,
  thread,
}: {
  readonly environmentId: EnvironmentId;
  readonly thread: LinkedThread;
}) {
  const threadRef = scopeThreadRef(environmentId, thread.id);
  const botId = useQuietThreadShell(threadRef)?.source.botId;
  const bot = useEnvironmentBots().entries.find(
    (entry) => entry.environmentId === environmentId && entry.bot.id === botId,
  )?.bot;
  return (
    <li className={`relative hover:bg-nd-hover ${TICKET_CARD_ROW_CLASS}`}>
      {bot === undefined ? (
        <MessageSquareIcon aria-hidden className="size-4 text-nd-text-muted" />
      ) : (
        <StillBotAvatar environmentId={environmentId} bot={bot} size={20} />
      )}
      <Link
        to="/$environmentId/$threadId"
        params={buildThreadRouteParams(threadRef)}
        className={TICKET_ROW_LINK_CLASS}
      >
        {thread.title}
      </Link>
    </li>
  );
}

/** The threads that work on a pull request. */
export function ReviewThreads({
  environmentId,
  threads,
  onSearch,
}: {
  readonly environmentId: EnvironmentId;
  readonly threads: ReadonlyArray<LinkedThread>;
  /** Set when the list could not be read again: some may be missing from it. */
  readonly onSearch: (() => void) | null;
}) {
  const gt = useGT();
  return (
    <TicketSection title={gt`Linked threads`}>
      <TicketCard>
        {threads.map((thread) => (
          <ThreadRow key={thread.id} environmentId={environmentId} thread={thread} />
        ))}
        {onSearch === null ? null : (
          <li className={`${TICKET_CARD_ROW_CLASS} flex-wrap text-nd-text-muted`}>
            <span className="min-w-0 flex-1">
              <T>Could not read the linked threads</T>
            </span>
            <Button size="xs" variant="outline" onClick={onSearch}>
              <T context="verb, button">Search</T>
            </Button>
          </li>
        )}
      </TicketCard>
    </TicketSection>
  );
}
