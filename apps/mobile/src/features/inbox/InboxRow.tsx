import { inboxAskText, inboxDecisionText, inboxRowText } from "@yunoo/client-runtime/state/inbox";
import type { EnvironmentId, InboxItem } from "@yunoo/contracts";
import { useGT, useMessages } from "gt-react-native";
import type { ReactNode } from "react";
import { Pressable, View } from "react-native";

import { BotFace } from "../../components/BotFace";
import { cn } from "../../lib/cn";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import { useBot } from "../../state/bot-directory";
import { useInboxBotName } from "../../state/inbox";
import { formatInboxTime } from "./inbox-time";
import { inboxTicketLine } from "./inbox-ticket";

const FACE_SIZE = 36;
// The second face of an exchange between bots covers a third of the first.
const overlapOf = (size: number) => size / 3;

function InboxFace(props: {
  readonly environmentId: EnvironmentId;
  readonly botId: NonNullable<InboxItem["botId"]>;
  readonly done: boolean;
  readonly size: number;
  readonly smallBadge?: boolean;
}) {
  const entry = useBot(props.environmentId, props.botId);
  return entry === null ? (
    <View
      className="rounded-full bg-subtle"
      style={{ width: props.size, height: props.size }}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    />
  ) : (
    <BotFace
      environmentId={props.environmentId}
      bot={entry.bot}
      mood={props.done ? "done" : "waiting"}
      size={props.size}
      {...(props.smallBadge ? { smallBadge: true } : {})}
    />
  );
}

/** The bots an item is about: one face, two overlapping for an exchange between bots, a bubble for none. */
export function InboxFaces(props: {
  readonly environmentId: EnvironmentId;
  readonly item: InboxItem;
  readonly done: boolean;
  readonly size?: number;
  /** The new design's faces, whose badge is small at every size. */
  readonly smallBadge?: boolean;
}) {
  const { item, environmentId, done, size = FACE_SIZE } = props;
  const overlap = overlapOf(size);
  const botIds =
    item.ask?.type === "let-continue"
      ? [item.ask.fromBotId, item.ask.toBotId]
      : item.botId === null
        ? []
        : [item.botId];
  const width = size + (botIds.length > 1 ? size - overlap : 0);
  return (
    <View
      className="flex-row items-center"
      style={{ width, height: size }}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {botIds.length === 0 ? (
        <View
          className="items-center justify-center rounded-full bg-subtle"
          style={{ width: size, height: size }}
        >
          <SymbolView
            name="bubble.left"
            size={size / 2}
            tintColorClassName="accent-icon-muted"
            type="monochrome"
          />
        </View>
      ) : (
        botIds.map((botId, index) => (
          <View
            key={botId}
            style={index === 0 ? undefined : { marginLeft: -overlap, zIndex: index }}
          >
            <InboxFace
              environmentId={environmentId}
              botId={botId}
              done={done}
              size={size}
              {...(props.smallBadge ? { smallBadge: true } : {})}
            />
          </View>
        ))
      )}
    </View>
  );
}

/** A line of the inbox, whoever asks. */
export function InboxRowLayout(props: {
  readonly leading: ReactNode;
  /** What it is about, over its title. */
  readonly about: string;
  readonly date: string;
  readonly title: string;
  /** Who wrote the title, when not the owner nor the app. */
  readonly origin?: string | undefined;
  readonly excerpt: string;
  readonly hasDot: boolean;
  readonly selected?: boolean | undefined;
  readonly accessibilityLabel: string;
  readonly onPress: () => void;
}) {
  const locale = useFormattingLocale();
  const { excerpt, origin, selected } = props;
  const muted = selected ? "text-thread-selected-foreground-muted" : "text-foreground-muted";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel}
      accessibilityState={{ selected: selected === true }}
      onPress={props.onPress}
      className={cn(
        "-mx-2 flex-row items-start gap-3 rounded-xl px-2 py-3 active:opacity-60",
        selected && "bg-thread-selected",
      )}
    >
      <View className="mt-3.5 w-2 items-center">
        {props.hasDot ? <View className="size-2 rounded-full bg-primary" /> : null}
      </View>
      {props.leading}
      <View className="min-w-0 flex-1 gap-0.5">
        <View className="flex-row items-baseline justify-between gap-2">
          <Text textRole="caption" numberOfLines={1} className={cn("min-w-0 flex-1", muted)}>
            {props.about}
          </Text>
          <Text textRole="caption" className={muted}>
            {formatInboxTime(props.date, locale)}
          </Text>
        </View>
        <Text
          textRole="body"
          numberOfLines={2}
          className={cn("font-yunoo-semibold", selected && "text-thread-selected-foreground")}
        >
          {props.title}
        </Text>
        {origin === undefined ? null : (
          <Text textRole="caption" className={muted}>
            {origin}
          </Text>
        )}
        {excerpt === "" ? null : (
          <Text textRole="caption" numberOfLines={2} className={muted}>
            {excerpt}
          </Text>
        )}
      </View>
    </Pressable>
  );
}

/** One item of the inbox: who, which ticket, and the question, or what was decided. */
export function InboxRow(props: {
  readonly environmentId: EnvironmentId;
  readonly item: InboxItem;
  readonly done: boolean;
  /** The item open next to the list, on a split window. */
  readonly selected?: boolean;
  readonly onPress: () => void;
}) {
  const { environmentId, item, done } = props;
  const gt = useGT();
  const m = useMessages();
  const botName = useInboxBotName(environmentId);
  const question = inboxAskText(item, botName, m).question;
  const row = inboxRowText(item, (done ? inboxDecisionText(item, botName, m) : null) ?? question);
  const text = row.title;
  const unread = !done && item.readAt === null;
  const ticketLine = inboxTicketLine(item);
  return (
    <InboxRowLayout
      leading={<InboxFaces environmentId={environmentId} item={item} done={done} />}
      about={ticketLine}
      date={done ? (item.doneAt ?? item.createdAt) : item.createdAt}
      title={text}
      excerpt={row.excerpt}
      hasDot={unread}
      selected={props.selected}
      accessibilityLabel={
        unread ? gt`Unread, ${{ ticket: ticketLine }}: ${{ text }}` : `${ticketLine}: ${text}`
      }
      onPress={props.onPress}
    />
  );
}
