import { type StaticScreenProps, useNavigation } from "@react-navigation/native";
import {
  BOT_THREADS_AT_ONCE_DEFAULT,
  type BotDetails,
  BotId,
  EnvironmentId,
} from "@yunoo/contracts";
import { useGT, useMessages } from "gt-react-native";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { RUNTIME_MODE_CHOICES } from "../../features/threads/thread-settings-options";
import { botEnvironment } from "../../state/bots";
import { useEnvironmentServerConfig } from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { ND } from "../metrics";
import { NdEmptyState } from "../NdEmptyState";
import { NdRow } from "../NdRow";
import { NdText } from "../NdText";
import { botModelText, folderName } from "./bot-settings.logic";

type BotSettingsParams = {
  readonly environmentId: string;
  readonly botId: string;
};

function BotSettingsRows(props: {
  readonly environmentId: EnvironmentId;
  readonly bot: BotDetails;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const navigation = useNavigation();
  const { bot, environmentId } = props;
  const config = useEnvironmentServerConfig(environmentId);
  const providers = config?.providers ?? [];
  const library = useEnvironmentQuery(
    botEnvironment.skillLibrary({ environmentId, input: {} }),
  ).data;
  const skills = library?.filter((skill) => skill.botIds.includes(bot.id)).length;
  const permissions = RUNTIME_MODE_CHOICES.find((choice) => choice.mode === bot.permissions);
  const none = gt`None`;
  return (
    <>
      <NdRow title={gt`Model`} trailing={botModelText(bot, providers) ?? gt`Default`} />
      <NdRow
        title={gt`Permissions`}
        trailing={permissions === undefined ? bot.permissions : resolve(permissions.label)}
      />
      <NdRow
        title={gt`Threads at once`}
        trailing={bot.threadsAtOnce ?? BOT_THREADS_AT_ONCE_DEFAULT}
      />
      <NdRow
        title={gt({
          context: "bot setting, whether it merges pull requests by itself",
        })`Merges alone`}
        trailing={bot.mergesAlone ? gt`Yes` : gt`No`}
      />
      {config?.environment.capabilities.botsCreateBots === true ? (
        <NdRow title={gt`Can create bots`} trailing={bot.createsBots === true ? gt`Yes` : gt`No`} />
      ) : null}
      <NdRow
        title={gt`Projects`}
        trailing={bot.projects.length === 0 ? none : bot.projects.length}
        {...(bot.projects.length === 0
          ? {}
          : {
              chevron: true,
              onPress: () =>
                navigation.navigate("BotProjects", {
                  environmentId: String(environmentId),
                  botId: String(bot.id),
                }),
            })}
      />
      <NdRow
        title={gt`Skills`}
        {...(skills === undefined ? {} : { trailing: skills === 0 ? none : skills })}
      />
      <NdRow title={gt`Folder`} trailing={folderName(bot.folder)} />
      <NdText
        size="secondary"
        className="text-nd-muted"
        style={{ paddingHorizontal: ND.gutter, paddingTop: 12 }}
      >
        {gt`These settings are changed on the desktop.`}
      </NdText>
    </>
  );
}

/** Every setting of a bot with its value, one row each; the desktop is where they change. */
export function BotSettingsScreen({ route }: StaticScreenProps<BotSettingsParams>) {
  const gt = useGT();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const environmentId = EnvironmentId.make(route.params.environmentId);
  const details = useEnvironmentQuery(
    botEnvironment.details({ environmentId, input: { id: BotId.make(route.params.botId) } }),
  );
  return (
    <View className="flex-1 bg-nd-canvas">
      <AppBar
        title={gt`Settings`}
        subtitle={details.data?.name ?? null}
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
        {details.data !== null ? (
          <BotSettingsRows environmentId={environmentId} bot={details.data} />
        ) : details.error !== null ? (
          <NdEmptyState>{details.error}</NdEmptyState>
        ) : (
          <View className="flex-1 justify-center">
            <AppActivityIndicator colorClassName="accent-nd-muted" />
          </View>
        )}
      </ScreenScrollView>
    </View>
  );
}
