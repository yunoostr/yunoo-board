import { useNavigation } from "@react-navigation/native";
import { BotId, EnvironmentId } from "@yunoo/contracts";
import type { ReactNode } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { botLaunchProjects } from "../../features/bots/bot-page.logic";
import { useMarkdownPreviewStyles } from "../../features/files/FileMarkdownPreview";
import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { SelectableMarkdownText } from "../../native/SelectableMarkdownText";
import { useOpenPullRequest } from "../../native/useOpenPullRequest";
import type { NativeMarkdownTextStyle } from "../../native/SelectableMarkdownText.types";
import { useBotLookup } from "../../state/bot-directory";
import { useProjects } from "../../state/entities";
import { getNewDesignColors } from "../colors";
import { ND } from "../metrics";
import { NdEmptyState } from "../NdEmptyState";
import { useNewDesignTextStyle } from "../NdText";

export type BotReadingParams = {
  readonly environmentId: string;
  readonly botId: string;
};

/** A page that reads one text of a bot, under the bot's name. */
export function BotReadingPage(props: {
  readonly params: BotReadingParams;
  readonly title: string;
  /** Null until it is read. */
  readonly text: string | null;
  readonly error: string | null;
  /** What the page says when the text is empty. */
  readonly empty: string;
  readonly children: (text: string) => ReactNode;
}) {
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const { params } = props;
  const lookup = useBotLookup(EnvironmentId.make(params.environmentId), BotId.make(params.botId));
  const text = props.text?.trim() ?? null;
  return (
    <View className="flex-1 bg-nd-canvas">
      <AppBar
        title={props.title}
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
        {text !== null ? (
          text === "" ? (
            <NdEmptyState>{props.empty}</NdEmptyState>
          ) : (
            props.children(text)
          )
        ) : props.error !== null ? (
          <NdEmptyState>{props.error}</NdEmptyState>
        ) : (
          <View className="flex-1 justify-center">
            <AppActivityIndicator colorClassName="accent-nd-muted" />
          </View>
        )}
      </ScreenScrollView>
    </View>
  );
}

/** A text on the page itself: links are underlined in the color of the text, never blue. */
function useReadingStyle(): NativeMarkdownTextStyle {
  const { nativeTextStyle } = useMarkdownPreviewStyles();
  const { themeId, themeAppearance, themeVariables } = useAppearancePreferences();
  const colors = getNewDesignColors(themeId, themeAppearance, themeVariables);
  const body = useNewDesignTextStyle("body");
  const title = useNewDesignTextStyle("title");
  const fontSize = body.fontSize ?? nativeTextStyle.fontSize;
  const titleSize = title.fontSize ?? fontSize;
  const text = colors["--color-nd-text"];
  const bubble = colors["--color-nd-bubble"];
  const fill = colors["--color-nd-fill"];
  return {
    ...nativeTextStyle,
    color: text,
    strongColor: text,
    mutedColor: colors["--color-nd-muted"],
    linkColor: text,
    linkUnderline: true,
    inlineCodeColor: text,
    codeColor: text,
    codeBackgroundColor: bubble,
    codeBlockBackgroundColor: bubble,
    fileTextColor: text,
    quoteMarkerColor: fill,
    dividerColor: fill,
    fontSize,
    lineHeight: body.lineHeight ?? nativeTextStyle.lineHeight,
    headingFontSizes: [
      titleSize,
      Math.round((titleSize + fontSize) / 2),
      fontSize,
      fontSize,
      fontSize,
      fontSize,
    ],
  };
}

export function BotReadingText(props: {
  readonly params: BotReadingParams;
  readonly children: string;
}) {
  const textStyle = useReadingStyle();
  const environmentId = EnvironmentId.make(props.params.environmentId);
  const lookup = useBotLookup(environmentId, BotId.make(props.params.botId));
  // Any project of the machine will do: the link is looked for in all of them. A new bot has none.
  const project = botLaunchProjects({
    environmentId,
    botProjects: lookup.status === "found" ? lookup.entry.bot.projects : [],
    projects: useProjects(),
  })[0];
  // A pull request opens in the app, any other link in the browser.
  const openLink = useOpenPullRequest(
    project === undefined ? undefined : { context: { environmentId, projectId: project.id } },
  );
  return (
    <View style={{ paddingHorizontal: ND.gutter }}>
      <SelectableMarkdownText
        markdown={props.children}
        textStyle={textStyle}
        onLinkPress={(href) => void openLink(href)}
      />
    </View>
  );
}
