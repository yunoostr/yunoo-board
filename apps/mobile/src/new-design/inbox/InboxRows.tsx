import { inboxAskText, inboxDecisionText, inboxRowText } from "@yunoo/client-runtime/state/inbox";
import { readWorkflowQuestion } from "@yunoo/client-runtime/workflows";
import type { InboxItem } from "@yunoo/contracts";
import { markdownExcerpt } from "@yunoo/shared/markdownExcerpt";
import { useGT, useMessages } from "gt-react-native";

import { RelativeTime } from "../../components/RelativeTime";
import { daysAgo } from "../../features/automations/automationRun.logic";
import { useConjunction } from "../../features/automations/automationText";
import { useNamedBot } from "../../features/inbox/AutomationAnswersAhead";
import {
  useItemTitle,
  useOriginText,
  useOutcomeText,
} from "../../features/inbox/automationRequestText";
import { inboxTicketLine } from "../../features/inbox/inbox-ticket";
import { formatInboxTime } from "../../features/inbox/inbox-time";
import { askedIn } from "../../features/inbox/questionBlocks";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import { useNowMinuteMs } from "../../lib/clock";
import { useInboxBotName } from "../../state/inbox";
import { ND } from "../metrics";
import { NdBotRow, NdRow } from "../NdRow";
import { NdText } from "../NdText";
import { InboxFace } from "./InboxFace";
import type { InboxEntry } from "./useInboxEntries";

type EntryOf<Source extends InboxEntry["source"]> = Extract<InboxEntry, { source: Source }>;

type RowProps<Entry> = { readonly entry: Entry; readonly onPress: () => void };

function useSpeaker(environmentId: InboxEntry["environmentId"], item: InboxItem) {
  const list = useConjunction();
  const botName = useInboxBotName(environmentId);
  const botIds =
    item.ask?.type === "let-continue" ? [item.ask.fromBotId, item.ask.toBotId] : [item.botId];
  const names = botIds.flatMap((botId) => botName(botId) ?? []);
  // A thread without a bot goes by its ticket or its title.
  return names.length === 0 ? inboxTicketLine(item) : list(names);
}

function WaitingRow(props: {
  readonly entry: InboxEntry;
  readonly name: string;
  readonly line: string;
  readonly note?: string | undefined;
  readonly unread?: boolean;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const { entry, name, line, note } = props;
  return (
    <NdBotRow
      waiting
      face={<InboxFace entry={entry} decided={false} size={ND.botFace} />}
      name={name}
      line={line}
      note={note}
      time={<RelativeTime timestamp={entry.item.createdAt} />}
      accessibilityLabel={[
        props.unread ? gt`Unread, ${{ ticket: name }}: ${{ text: line }}` : `${name}: ${line}`,
        ...(note === undefined ? [] : [note]),
      ].join(". ")}
      onPress={props.onPress}
    />
  );
}

function ThreadWaiting({ entry, onPress }: RowProps<EntryOf<"thread">>) {
  const m = useMessages();
  const { environmentId, item } = entry;
  const botName = useInboxBotName(environmentId);
  const line = inboxRowText(item, inboxAskText(item, botName, m).question).title;
  return (
    <WaitingRow
      entry={entry}
      name={useSpeaker(environmentId, item)}
      line={line}
      unread={item.readAt === null}
      onPress={onPress}
    />
  );
}

/** Who wrote the title of what an automation asks, when it is not the owner nor the app. */
function useTitleOrigin({ item }: EntryOf<"automation">) {
  const originText = useOriginText();
  const from = item.kind === "approval" ? askedIn(item).titleFrom : undefined;
  return from === undefined ? undefined : originText(from, true);
}

function AutomationWaiting({ entry, onPress }: RowProps<EntryOf<"automation">>) {
  const { environmentId, item } = entry;
  const asker = useNamedBot(environmentId, item.kind === "approval" ? item.bot : undefined);
  return (
    <WaitingRow
      entry={entry}
      name={asker?.bot.name ?? item.automationName}
      line={useItemTitle({ environmentId, item })}
      note={useTitleOrigin(entry)}
      onPress={onPress}
    />
  );
}

/** What waits for the owner: who asks, how long ago, and the question. */
export function WaitingEntryRow({ entry, onPress }: RowProps<InboxEntry>) {
  switch (entry.source) {
    case "thread":
      return <ThreadWaiting entry={entry} onPress={onPress} />;
    case "automation":
      return <AutomationWaiting entry={entry} onPress={onPress} />;
    case "workflow":
      return (
        <WaitingRow
          entry={entry}
          name={entry.item.run.workflow}
          line={readWorkflowQuestion(entry.item.question).title}
          onPress={onPress}
        />
      );
  }
}

/** "15:42" today, "Yesterday", then the date. */
function useDecidedDay(iso: string) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const now = useNowMinuteMs();
  return daysAgo(iso, now) === 1
    ? gt({ context: "the day before today, in a list" })`Yesterday`
    : formatInboxTime(iso, locale, new Date(now));
}

function DecidedRow(props: {
  readonly entry: EntryOf<"thread"> | EntryOf<"automation">;
  readonly decision: string | null;
  readonly question: string;
  readonly onPress: () => void;
}) {
  const { entry, decision, question } = props;
  const day = useDecidedDay(entry.item.doneAt ?? entry.item.createdAt);
  return (
    <NdRow
      tall
      leading={<InboxFace entry={entry} decided size={ND.rowFace} />}
      title={decision ?? question}
      subtitle={
        decision === null ? undefined : (
          <NdText size="secondary" className="mt-px text-nd-muted" numberOfLines={2}>
            {question}
          </NdText>
        )
      }
      trailing={day}
      onPress={props.onPress}
    />
  );
}

function ThreadDecided({ entry, onPress }: RowProps<EntryOf<"thread">>) {
  const m = useMessages();
  const { environmentId, item } = entry;
  const botName = useInboxBotName(environmentId);
  return (
    <DecidedRow
      entry={entry}
      decision={inboxDecisionText(item, botName, m)}
      question={markdownExcerpt(inboxAskText(item, botName, m).question) || item.title}
      onPress={onPress}
    />
  );
}

function AutomationDecided({ entry, onPress }: RowProps<EntryOf<"automation">>) {
  const title = useItemTitle(entry);
  const origin = useTitleOrigin(entry);
  return (
    <DecidedRow
      entry={entry}
      decision={useOutcomeText(entry.item)}
      question={origin === undefined ? title : `${title} · ${origin}`}
      onPress={onPress}
    />
  );
}

/** What the owner decided: the decision, then the question it settled. */
export function DecidedEntryRow({ entry, onPress }: RowProps<InboxEntry>) {
  switch (entry.source) {
    case "thread":
      return <ThreadDecided entry={entry} onPress={onPress} />;
    case "automation":
      return <AutomationDecided entry={entry} onPress={onPress} />;
    // A workflow's run keeps what it was answered.
    case "workflow":
      return null;
  }
}
