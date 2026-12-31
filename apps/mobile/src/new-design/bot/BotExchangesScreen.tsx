import { useAtomValue } from "@effect/atom-react";
import { type StaticScreenProps, useIsFocused, useNavigation } from "@react-navigation/native";
import type { BotMood } from "@yunoo/client-runtime/state/botStatus";
import type { ShownBot } from "@yunoo/client-runtime/state/shown-bots";
import { BotId, EnvironmentId } from "@yunoo/contracts";
import { part, plural, useGT } from "gt-react-native";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { BotFace } from "../../components/BotFace";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import type { EditBotParams } from "../../features/bots/EditBotScreen";
import { useMissingBotText } from "../../features/bots/useEditBotForm";
import { exchangeMessageTitle } from "../../features/inbox/inbox-exchange";
import { useOpenWorkspaceDetail } from "../../features/layout/useOpenWorkspaceDetail";
import { useBotLookup, useEnvironmentBots } from "../../state/bot-directory";
import type { BotLookup, DirectoryBot } from "../../state/bot-directory.logic";
import { botMailEnvironment } from "../../state/bot-mail";
import { useEnvironmentQuery } from "../../state/query";
import { environmentThreadShells } from "../../state/threads";
import { ND } from "../metrics";
import { NdEmptyState } from "../NdEmptyState";
import { NdRow } from "../NdRow";
import { type BotExchange, botExchanges } from "./bot-exchanges.logic";

const MOODS: Readonly<Record<BotExchange["state"], BotMood>> = {
  open: "working",
  done: "done",
  undelivered: "error",
};

function ExchangeRow(props: {
  readonly environmentId: EnvironmentId;
  readonly exchange: BotExchange;
  /** Undefined once the bot is deleted. */
  readonly other: ShownBot | undefined;
  /** Undefined when neither thread of the exchange is left. */
  readonly onPress: (() => void) | undefined;
}) {
  const gt = useGT();
  const focused = useIsFocused();
  const { exchange, other, onPress } = props;
  const { count } = exchange;
  const title = exchangeMessageTitle(exchange.head);
  const stateText = {
    open: gt({ context: "an exchange of messages between two bots" })`In progress`,
    done: gt`${plural(
      { count },
      {
        one: part`Finished, ${{ count }} message`,
        other: part`Finished, ${{ count }} messages`,
      },
    )}`,
    undelivered: gt({ context: "a message between two bots" })`Not delivered`,
  }[exchange.state];
  return (
    <NdRow
      leading={
        other === undefined ? (
          <View
            className="rounded-full bg-nd-fill"
            style={{ width: ND.headerFace, height: ND.headerFace }}
          />
        ) : (
          <BotFace
            environmentId={props.environmentId}
            bot={other}
            mood={MOODS[exchange.state]}
            size={ND.headerFace}
            visible={focused}
            smallBadge
          />
        )
      }
      title={title}
      subtitle={stateText}
      accessibilityLabel={[other?.name ?? gt`Deleted bot`, title, stateText].join(", ")}
      chevron={onPress !== undefined}
      {...(onPress === undefined ? {} : { onPress })}
    />
  );
}

function Exchanges({ entry }: { readonly entry: DirectoryBot }) {
  const gt = useGT();
  const { bot, environmentId } = entry;
  const openDetail = useOpenWorkspaceDetail();
  const mail = useEnvironmentQuery(botMailEnvironment.list({ environmentId, input: {} }));
  const team = useEnvironmentBots(environmentId);
  const shells = useAtomValue(environmentThreadShells.visibleThreadShellsAtom);
  const unreachable = useMissingBotText({ status: "unreachable", label: entry.environmentLabel });
  if (mail.data === null) {
    const reason = mail.error ?? (entry.offline ? unreachable : null);
    return reason === null ? (
      <View className="flex-1 justify-center">
        <AppActivityIndicator colorClassName="accent-nd-muted" />
      </View>
    ) : (
      <NdEmptyState>{reason}</NdEmptyState>
    );
  }
  const exchanges = botExchanges(mail.data, bot.id);
  if (exchanges.length === 0) {
    return (
      <NdEmptyState
        face={
          <BotFace
            environmentId={environmentId}
            bot={bot}
            mood="idle"
            size={ND.emptyFace}
            smallBadge
          />
        }
      >
        {gt`What ${{ name: bot.name }} asks the other bots, and what they ask back, appears here.`}
      </NdEmptyState>
    );
  }
  const threads = new Set(
    shells.flatMap((shell) => (shell.environmentId === environmentId ? [shell.id] : [])),
  );
  return exchanges.map((exchange) => {
    // Where the work was done, else where it was asked for.
    const threadId = [exchange.head.toThreadId, exchange.head.fromThreadId].find(
      (id) => id !== null && threads.has(id),
    );
    return (
      <ExchangeRow
        key={exchange.id}
        environmentId={environmentId}
        exchange={exchange}
        other={team.find((candidate) => candidate.id === exchange.otherBotId)}
        onPress={
          threadId
            ? () => openDetail({ name: "Thread", params: { environmentId, threadId } })
            : undefined
        }
      />
    );
  });
}

function MissingBot(props: { readonly lookup: Exclude<BotLookup, { status: "found" }> }) {
  const text = useMissingBotText(props.lookup);
  return text === null ? (
    <View className="flex-1 justify-center">
      <AppActivityIndicator colorClassName="accent-nd-muted" />
    </View>
  ) : (
    <NdEmptyState>{text}</NdEmptyState>
  );
}

/** What a bot and the others ask of one another, one row per exchange, which opens its thread. */
export function BotExchangesScreen({ route }: StaticScreenProps<EditBotParams>) {
  const gt = useGT();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const lookup = useBotLookup(
    EnvironmentId.make(route.params.environmentId),
    BotId.make(route.params.botId),
  );
  return (
    <View className="flex-1 bg-nd-canvas">
      <AppBar
        title={gt`Messages between bots`}
        subtitle={lookup.status === "found" ? lookup.entry.bot.name : null}
        onBack={() => navigation.goBack()}
      />
      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1 bg-nd-canvas"
        contentContainerStyle={{
          flexGrow: 1,
          paddingTop: 8,
          paddingBottom: Math.max(insets.bottom, 10) + 8,
        }}
      >
        {lookup.status === "found" ? (
          <Exchanges entry={lookup.entry} />
        ) : (
          <MissingBot lookup={lookup} />
        )}
      </ScreenScrollView>
    </View>
  );
}
