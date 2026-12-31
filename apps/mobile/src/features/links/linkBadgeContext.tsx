import type { EnvironmentId, ThreadId } from "@yunoo/contracts";
import { createContext, use, useState, type ReactNode } from "react";

import { useProjects, useQuietThreadShell } from "../../state/entities";
import type { LinkBadgePlace } from "./badgeTarget";
import { LinkBadgeFeed } from "./linkBadgeFeed";
import { LinkBadgeSheet } from "./LinkBadgeSheet";

export interface MessageLinks {
  readonly feed: LinkBadgeFeed;
  readonly place: LinkBadgePlace;
  /** The message's row in its list. */
  readonly row: string;
  /** The message is still being written. */
  readonly isWriting: boolean;
}

const FeedContext = createContext<Pick<MessageLinks, "feed" | "place"> | null>(null);
const MessageContext = createContext<MessageLinks | null>(null);

/** Around a conversation: holds how its links were drawn and shows the sheet of the one pressed. */
export function ConversationLinks(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly children: ReactNode;
}) {
  const { environmentId, threadId } = props;
  const projectId = useQuietThreadShell({ environmentId, threadId })?.projectId ?? null;
  const [feed] = useState(() => new LinkBadgeFeed());
  const projects = useProjects();
  return (
    <FeedContext value={{ feed, place: { environmentId, projectId, projects } }}>
      {props.children}
      <LinkBadgeSheet feed={feed} />
    </FeedContext>
  );
}

/** Around a message: its links are drawn as badges. Elsewhere they stay as they were. */
export function MessageLinks(props: {
  readonly row: string;
  readonly isWriting: boolean;
  readonly children: ReactNode;
}) {
  const conversation = use(FeedContext);
  const { row, isWriting } = props;
  return (
    <MessageContext value={conversation === null ? null : { ...conversation, row, isWriting }}>
      {props.children}
    </MessageContext>
  );
}

export const useMessageLinks = () => use(MessageContext);
