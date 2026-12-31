import { useNavigation } from "@react-navigation/native";
import type { EnvironmentId } from "@yunoo/contracts";
import type { CreatedBotReference } from "@yunoo/shared/toolOutput";
import { useGT, useMessages } from "gt-react-native";
import { Pressable, View } from "react-native";

import { BotFace } from "../../components/BotFace";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { useBotLookup } from "../../state/bot-directory";
import { botEnvironment } from "../../state/bots";
import { useEnvironmentQuery } from "../../state/query";
import { RUNTIME_MODE_CHOICES } from "./thread-settings-options";

const CARD =
  "mb-2 min-h-20 flex-row items-center gap-3 rounded-2xl border border-border bg-card px-3 py-2";

/** The bot this one just made, as it is now: its face, name, role and permissions. Opens it. */
export function CreatedBotCard({
  created,
  environmentId,
}: {
  readonly created: CreatedBotReference;
  readonly environmentId: EnvironmentId;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const lookup = useBotLookup(environmentId, created.botId);
  // The list of bots is also a saved one, which does not say what each may do.
  const permissions = useEnvironmentQuery(
    lookup.status === "found"
      ? botEnvironment.details({ environmentId, input: { id: created.botId } })
      : null,
  ).data?.permissions;
  if (lookup.status !== "found") {
    return (
      <View className={CARD}>
        <View className="min-w-0 flex-1">
          <Text className="font-yunoo-medium text-base text-foreground" numberOfLines={1}>
            {created.name}
          </Text>
          {lookup.status === "missing" ? (
            <Text className="text-sm text-foreground-muted">{gt`This bot was deleted`}</Text>
          ) : null}
        </View>
      </View>
    );
  }
  const { bot } = lookup.entry;
  const label = RUNTIME_MODE_CHOICES.find(({ mode }) => mode === permissions)?.label;
  const mode = label === undefined ? "" : m(label);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[bot.name, bot.role, mode].filter(Boolean).join(", ")}
      onPress={() =>
        navigation.navigate("BotSheet", {
          environmentId: String(environmentId),
          botId: String(bot.id),
        })
      }
      className={`${CARD} active:opacity-60`}
    >
      <BotFace environmentId={environmentId} bot={bot} mood="idle" size={36} smallBadge />
      <View className="min-w-0 flex-1">
        <Text className="font-yunoo-medium text-base text-foreground" numberOfLines={1}>
          {bot.name}
        </Text>
        {bot.role === "" ? null : (
          <Text className="text-sm text-foreground-muted" numberOfLines={1}>
            {bot.role}
          </Text>
        )}
        {mode === "" ? null : <Text className="text-sm text-foreground-muted">{mode}</Text>}
      </View>
      <SymbolView
        name="chevron.right"
        size={12}
        tintColorClassName="accent-foreground-muted"
        type="monochrome"
      />
    </Pressable>
  );
}
