import { type StaticScreenProps, useNavigation } from "@react-navigation/native";
import { BotId, BotMemoryPath, EnvironmentId } from "@yunoo/contracts";
import { useGT } from "gt-react-native";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import { tryOpenWebLink } from "../../lib/openExternalUrl";
import { SelectableMarkdownText } from "../../native/SelectableMarkdownText";
import { useBotLookup } from "../../state/bot-directory";
import { useProjects } from "../../state/entities";
import { botEnvironment } from "../../state/bots";
import { useEnvironmentQuery } from "../../state/query";
import { useMarkdownPreviewStyles } from "../files/FileMarkdownPreview";
import type { BotPageParams } from "./BotPageScreen";

const MEMORY_INDEX = BotMemoryPath.make("MEMORY.md");

function Sheet(props: {
  readonly title: string;
  readonly closeLabel: string;
  readonly children: React.ReactNode;
}) {
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  return (
    <View collapsable={false} className="flex-1 bg-sheet">
      <AppBar
        title={props.title}
        hideBottomBorder
        onClose={() => navigation.goBack()}
        closeAccessibilityLabel={props.closeLabel}
      />
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        contentContainerClassName="gap-1 px-5 pt-3"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 16) + 16 }}
      >
        {props.children}
      </ScrollView>
    </View>
  );
}

/** The projects the bot works on, as the desktop lists them; read-only. */
export function BotProjectsSheet({ route }: StaticScreenProps<BotPageParams>) {
  const gt = useGT();
  const environmentId = EnvironmentId.make(route.params.environmentId);
  const lookup = useBotLookup(environmentId, BotId.make(route.params.botId));
  const projects = useProjects();
  const ids = lookup.status === "found" ? lookup.entry.bot.projects : [];
  const names = ids.map(
    (id) =>
      projects.find((project) => project.environmentId === environmentId && project.id === id)
        ?.title ?? null,
  );
  return (
    <Sheet title={gt`Projects`} closeLabel={gt`Close projects`}>
      {lookup.status === "loading" ? (
        <AppActivityIndicator colorClassName="accent-icon-muted" />
      ) : names.length === 0 ? (
        <Text className="py-2 text-base text-foreground-muted">{gt`No project`}</Text>
      ) : (
        names.map((name, index) => (
          <Text key={ids[index]} className="py-2 text-lg text-foreground">
            {name ?? gt`Unknown project`}
          </Text>
        ))
      )}
    </Sheet>
  );
}

/** What the bot is told about its work, as the desktop has it; read-only. */
export function BotInstructionsSheet({ route }: StaticScreenProps<BotPageParams>) {
  const gt = useGT();
  const styles = useMarkdownPreviewStyles();
  const details = useEnvironmentQuery(
    botEnvironment.details({
      environmentId: EnvironmentId.make(route.params.environmentId),
      input: { id: BotId.make(route.params.botId) },
    }),
  );
  const text = details.data?.instructions.trim() ?? null;
  return (
    <Sheet
      title={gt({ context: "what a bot is told about its work, on its page" })`Instructions`}
      closeLabel={gt`Close instructions`}
    >
      {text === null ? (
        details.error === null ? (
          <AppActivityIndicator colorClassName="accent-icon-muted" />
        ) : (
          <Text className="py-2 text-base text-foreground-muted">{details.error}</Text>
        )
      ) : text === "" ? (
        <Text className="py-2 text-base text-foreground-muted">
          {gt`This bot has no instructions yet.`}
        </Text>
      ) : (
        <SelectableMarkdownText
          markdown={text}
          textStyle={styles.nativeTextStyle}
          onLinkPress={(href) => void tryOpenWebLink(href)}
        />
      )}
    </Sheet>
  );
}

/** `MEMORY.md` of the bot, read on every visit and never written from here. */
export function BotMemorySheet({ route }: StaticScreenProps<BotPageParams>) {
  const gt = useGT();
  const styles = useMarkdownPreviewStyles();
  const environmentId = EnvironmentId.make(route.params.environmentId);
  const memory = useEnvironmentQuery(
    botEnvironment.memory({
      environmentId,
      input: { id: BotId.make(route.params.botId), path: MEMORY_INDEX },
    }),
  );
  const text = memory.data?.trim() ?? null;
  return (
    <Sheet title={gt`Memory`} closeLabel={gt`Close memory`}>
      {text === null ? (
        memory.error === null ? (
          <AppActivityIndicator colorClassName="accent-icon-muted" />
        ) : (
          <Text className="py-2 text-base text-foreground-muted">{memory.error}</Text>
        )
      ) : text === "" ? (
        <Text className="py-2 text-base text-foreground-muted">
          {gt`This bot has no memory yet.`}
        </Text>
      ) : (
        <SelectableMarkdownText
          markdown={text}
          textStyle={styles.nativeTextStyle}
          onLinkPress={(href) => void tryOpenWebLink(href)}
        />
      )}
    </Sheet>
  );
}
