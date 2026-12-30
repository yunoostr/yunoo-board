import { inboxAskText, inboxDecisionText } from "@yunoo/client-runtime/state/inbox";
import {
  type EnvironmentId,
  type InboxItemId,
  isInboxUpdate,
  type ThreadId,
} from "@yunoo/contracts";
import { markdownExcerpt } from "@yunoo/shared/markdownExcerpt";
import { useGT, useMessages } from "gt-react-native";
import { View } from "react-native";

import { AppBar } from "../../components/ui/AppBar";
import { inboxTicketLine } from "../../features/inbox/inbox-ticket";
import { formatInboxTime } from "../../features/inbox/inbox-time";
import { InboxBotExchange } from "../../features/inbox/InboxBotExchange";
import { useMarkInboxItemRead } from "../../features/inbox/useMarkInboxItemRead";
import { useWorkspaceBackNavigation } from "../../features/layout/workspace/useAndroidWorkspaceNavigation";
import { ThreadScreenFallback } from "../../features/threads/ThreadScreenHost";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import { useInboxBotName, useInboxItem } from "../../state/inbox";
import { SettledPanel } from "../requests/AnswersPanel";
import { RowFormSurface } from "../rows/RowFormSurface";
import { RequestPage } from "./RequestPage";

/** The conversation of a thread was opened on one of its requests: it no longer reads as unread. */
export function OpenedInboxItem(props: {
  readonly environmentId: EnvironmentId;
  readonly itemId: InboxItemId;
}) {
  useMarkInboxItemRead(props.environmentId, props.itemId);
  return null;
}

interface OpenedOn {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly itemId: InboxItemId;
}

/** The request a conversation was opened on, once it is settled. */
export function useSettledRequest(opened: {
  readonly [Key in keyof OpenedOn]: OpenedOn[Key] | null;
}) {
  const item = useInboxItem(opened.environmentId, opened.itemId)?.item;
  if (item === undefined || item.doneAt === null) return null;
  // The conversation went on to another thread, or the item never asked anything.
  return item.threadId !== opened.threadId || isInboxUpdate(item) ? null : item;
}

/** The same request, in words. */
function useSettledItem(opened: OpenedOn) {
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  const item = useSettledRequest(opened);
  const botName = useInboxBotName(opened.environmentId);
  if (item === null || item.doneAt === null) return null;
  return {
    item,
    asker: botName(item.botId) ?? inboxTicketLine(item),
    decision: inboxDecisionText(item, botName, m) ?? gt`This request no longer waits for you.`,
    time: formatInboxTime(item.doneAt, locale),
    question: markdownExcerpt(inboxAskText(item, botName, m).question) || item.title,
  };
}

/** Over the message field, when the request the conversation was opened on is already settled. */
export function SettledInboxItem(props: OpenedOn) {
  const settled = useSettledItem(props);
  if (settled === null) return null;
  return (
    <SettledPanel about={`${settled.time} · ${settled.question}`}>{settled.decision}</SettledPanel>
  );
}

/** What two bots wrote to each other, when the settled request was about it: no feed holds it. */
export function SettledInboxExchange(props: OpenedOn) {
  const item = useSettledItem(props)?.item;
  if (item?.kind !== "between-bots") return null;
  return (
    <View className="mt-6">
      <InboxBotExchange environmentId={props.environmentId} item={item} />
    </View>
  );
}

/** Where the conversation would be, once its thread is deleted: what was decided can still be read. */
export function InboxItemWithoutThread(props: OpenedOn) {
  const { environmentId } = props;
  const goBack = useWorkspaceBackNavigation();
  const settled = useSettledItem(props);
  if (settled === null) return null;
  const { asker, decision, item, question, time } = settled;
  return (
    <ThreadScreenFallback header={<AppBar title={asker} onBackToList={goBack} hideBottomBorder />}>
      <RowFormSurface>
        <RequestPage
          entry={{ source: "thread", environmentId, item }}
          decided
          question={question}
          note={`${decision} · ${time}`}
          text={
            item.kind === "between-bots" ? (
              <InboxBotExchange environmentId={environmentId} item={item} />
            ) : undefined
          }
        />
      </RowFormSurface>
    </ThreadScreenFallback>
  );
}
