import type { EnvironmentId } from "@yunoo/contracts";
import { Platform, Pressable, View } from "react-native";

import { Bouille } from "../../components/Bouille";
import { AppText } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import type { DirectoryBot } from "../../state/bot-directory.logic";
import { useAssetUrlState } from "../../state/assets";

const FACE_SIZE = 32;
// Two lines have to fit the bar at the largest text size, which the system sets above this.
const MAX_FONT_SCALE = 1.2;

function BotFace(props: { readonly environmentId: EnvironmentId; readonly entry: DirectoryBot }) {
  const { bot, mood } = props.entry;
  const { picture } = bot;
  const photo = useAssetUrlState(
    props.environmentId,
    picture.kind === "image" ? { _tag: "bot-avatar", botId: bot.id } : null,
    bot.updatedAt,
  );
  if (picture.kind === "yunoo") {
    return (
      <Bouille
        color={picture.color}
        accessory={picture.accessory}
        state={mood}
        size={FACE_SIZE}
        still
      />
    );
  }
  return photo._tag === "Success" ? (
    <Bouille
      color="#000000"
      accessory="glasses"
      state={mood}
      size={FACE_SIZE}
      imageUri={photo.url}
      still
    />
  ) : (
    <View
      className="rounded-full bg-subtle"
      style={{ width: FACE_SIZE, height: FACE_SIZE }}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    />
  );
}

function ThreadBubble() {
  return (
    <View
      className="items-center justify-center rounded-full bg-subtle"
      style={{ width: FACE_SIZE, height: FACE_SIZE }}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <SymbolView
        name="bubble.left"
        size={16}
        tintColorClassName="accent-icon-muted"
        type="monochrome"
      />
    </View>
  );
}

export interface ThreadHeaderBot {
  readonly environmentId: EnvironmentId;
  readonly entry: DirectoryBot;
}

/**
 * The title of a chat header: who the chat is with (a bot's face, or a bubble for a thread no bot
 * owns), its name and one line under it. Both platforms draw it in place of the plain title.
 */
export function ThreadHeaderTitle(props: {
  readonly bot: ThreadHeaderBot | null;
  readonly title: string;
  readonly subtitle: string | null;
  readonly subtitleAccent?: boolean;
  /** The bot's page, once there is one: the face and the name open it. */
  readonly onOpenBot?: () => void;
  /** The room the bar leaves the title. The iOS bar clips a title that runs under its buttons. */
  readonly width: number;
}) {
  // The iOS bar sizes a custom title from its content and ignores maxWidth, so the width is fixed.
  const fixedWidth = Platform.OS === "ios" ? props.width : undefined;
  const content = (
    <View className="flex-row items-center justify-center gap-2" style={{ width: fixedWidth }}>
      {props.bot ? <BotFace {...props.bot} /> : <ThreadBubble />}
      <View className="shrink items-center">
        <AppText
          accessibilityRole="header"
          maxFontSizeMultiplier={MAX_FONT_SCALE}
          numberOfLines={1}
          className="text-base font-yunoo-semibold"
        >
          {props.title}
        </AppText>
        {props.subtitle ? (
          <AppText
            maxFontSizeMultiplier={MAX_FONT_SCALE}
            numberOfLines={1}
            className={
              props.subtitleAccent ? "text-xs text-primary-text" : "text-xs text-foreground-muted"
            }
          >
            {props.subtitle}
          </AppText>
        ) : null}
      </View>
    </View>
  );
  return props.bot && props.onOpenBot ? (
    <Pressable accessibilityRole="button" hitSlop={8} onPress={props.onOpenBot}>
      {content}
    </Pressable>
  ) : (
    content
  );
}
