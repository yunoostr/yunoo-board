import { inboxAskText, inboxDecisionText } from "@yunoo/client-runtime/state/inbox";
import {
  type EnvironmentId,
  type InboxItemId,
  isInboxUpdate,
  type ThreadId,
} from "@yunoo/contracts";
import { markdownExcerpt } from "@yunoo/shared/markdownExcerpt";
import { useGT, useMessages } from "gt-react-native";

import { formatInboxTime } from "../../features/inbox/inbox-time";
import { useMarkInboxItemRead } from "../../features/inbox/useMarkInboxItemRead";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import { useInboxBotName, useInboxItem } from "../../state/inbox";
import { SettledPanel } from "../requests/AnswersPanel";

/** The conversation of a thread was opened on one of its requests: it no longer reads as unread. */
export function OpenedInboxItem(props: {
  readonly environmentId: EnvironmentId;
  readonly itemId: InboxItemId;
}) {
  useMarkInboxItemRead(props.environmentId, props.itemId);
  return null;
}

/** Over the message field, when the request the conversation was opened on is already settled. */
export function SettledInboxItem(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly itemId: InboxItemId;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  const { environmentId, itemId, threadId } = props;
  const item = useInboxItem(environmentId, itemId)?.item;
  const botName = useInboxBotName(environmentId);
  if (item === undefined || item.doneAt === null) return null;
  // The conversation went on to another thread, or the item never asked anything.
  if (item.threadId !== threadId || isInboxUpdate(item)) return null;
  const question = markdownExcerpt(inboxAskText(item, botName, m).question) || item.title;
  return (
    <SettledPanel about={`${formatInboxTime(item.doneAt, locale)} · ${question}`}>
      {inboxDecisionText(item, botName, m) ?? gt`This request no longer waits for you.`}
    </SettledPanel>
  );
}
