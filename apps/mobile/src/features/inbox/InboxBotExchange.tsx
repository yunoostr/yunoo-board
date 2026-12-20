import type { BotMessage, EnvironmentId, InboxBetweenBotsItem } from "@yunoo/contracts";
import { part, plural, useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { useInboxBotName } from "../../state/inbox";
import { SelectableMarkdownText } from "../../native/SelectableMarkdownText";
import { useMarkdownPreviewStyles } from "../files/FileMarkdownPreview";
import { exchangeMessageTitle, exchangeParticipantIds, joinNames } from "./inbox-exchange";

function ExchangeMessage(props: {
  readonly environmentId: EnvironmentId;
  readonly message: BotMessage;
}) {
  const { environmentId, message } = props;
  const styles = useMarkdownPreviewStyles();
  const [open, setOpen] = useState(false);
  const botName = useInboxBotName(environmentId);
  const from = botName(message.fromBotId) ?? message.fromBotId;
  const to = botName(message.toBotId) ?? message.toBotId;
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${from} → ${to} · ${exchangeMessageTitle(message)}`}
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
        className="flex-row items-center gap-2 py-2 active:opacity-60"
      >
        <SymbolView name="envelope.badge" size={16} tintColorClassName="accent-icon-muted" />
        <Text textRole="caption" numberOfLines={1} className="min-w-0 flex-1 text-foreground">
          {from} → {to} · {exchangeMessageTitle(message)}
        </Text>
      </Pressable>
      {open ? (
        <View className="mb-2 ml-6">
          <SelectableMarkdownText markdown={message.body} textStyle={styles.nativeTextStyle} />
        </View>
      ) : null}
    </View>
  );
}

/** The exchange under a rule, folded to one grey line; each message opens as Markdown. */
export function InboxBotExchange(props: {
  readonly environmentId: EnvironmentId;
  readonly item: InboxBetweenBotsItem;
}) {
  const { environmentId, item } = props;
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const botName = useInboxBotName(environmentId);
  const participants = exchangeParticipantIds(item.messages).map((id) => botName(id) ?? id);
  const names = joinNames(participants, gt({ context: "joins the last of a list of names" })`and`);
  const count = item.messages.length;
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
        className="min-h-12 flex-row items-center justify-between gap-3 active:opacity-60"
      >
        <Text textRole="body" className="min-w-0 flex-1 text-foreground-muted">
          {gt`${plural(
            { count },
            {
              one: part`${{ count }} message between ${{ names }}`,
              other: part`${{ count }} messages between ${{ names }}`,
            },
          )}`}
        </Text>
        <SymbolView
          name={open ? "chevron.down" : "chevron.right"}
          size={14}
          tintColorClassName="accent-chevron"
        />
      </Pressable>
      {open ? (
        <View className="pb-2">
          {item.messages.map((message) => (
            <ExchangeMessage key={message.id} environmentId={environmentId} message={message} />
          ))}
        </View>
      ) : null}
    </View>
  );
}
