import { useNavigation } from "@react-navigation/native";
import type { EnvironmentThreadShell } from "@yunoo/client-runtime/state/shell";
import type { BotId } from "@yunoo/contracts";
import { part, plural, useGT } from "gt-react-native";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { useBotHomeContent } from "./bot-home";

/**
 * Above the composer of a bot's chat: how many of the bot's other threads are at work and how many
 * wait for you. It opens the bot's sheet; a thread that is not the bot's chat shows nothing.
 */
export function BotHomeWorkRow(props: { readonly thread: EnvironmentThreadShell }) {
  const { botId } = props.thread.source;
  return botId === undefined ? null : <BotHomeWorkRowOf thread={props.thread} botId={botId} />;
}

function BotHomeWorkRowOf(props: {
  readonly thread: EnvironmentThreadShell;
  readonly botId: BotId;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const { environmentId } = props.thread;
  const { isHome, atWork, waiting } = useBotHomeContent(
    environmentId,
    props.botId,
    String(props.thread.id),
  );
  if (!isHome || (atWork === 0 && waiting === 0)) return null;
  const waitingText = gt`${plural(
    { count: waiting },
    {
      one: part`${{ count: waiting }} waiting for you`,
      other: part`${{ count: waiting }} waiting for you`,
    },
  )}`;
  const threads = gt`${plural(
    { count: atWork },
    {
      one: part`${{ count: atWork }} thread`,
      other: part`${{ count: atWork }} threads`,
    },
  )}`;
  // Only the parts that count: "1 waiting for you" alone when no other thread is at work.
  const label =
    atWork === 0
      ? waitingText
      : waiting === 0
        ? threads
        : gt({ context: "how many threads the bot runs, then how many decisions wait for you" })`${{
            threads,
          }} · ${{ waiting: waitingText }}`;
  return (
    <View className="shrink-0 px-3 pb-2">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityHint={gt`Opens the bot's threads, what waits for you and its issues`}
        onPress={() =>
          navigation.navigate("BotSheet", {
            environmentId: String(environmentId),
            botId: String(props.botId),
          })
        }
        className="min-h-11 flex-row items-center gap-3 rounded-3xl bg-subtle py-2 pl-4 pr-3 active:opacity-70"
      >
        <View
          className={
            waiting === 0
              ? "h-2.5 w-2.5 rounded-full bg-adaptive-emerald-600-400"
              : "h-2.5 w-2.5 rounded-full bg-amber-400"
          }
        />
        <AppText numberOfLines={1} className="min-w-0 flex-1 font-yunoo-medium text-base">
          {label}
        </AppText>
        <SymbolView
          name="chevron.right"
          size={14}
          tintColorClassName="accent-icon-muted"
          type="monochrome"
        />
      </Pressable>
    </View>
  );
}
