import { useGT } from "gt-react-native";
import { Pressable, View } from "react-native";

import { BotFace } from "../../components/BotFace";
import type { ThreadHeaderBot } from "../../features/threads/ThreadHeaderTitle";
import { ND } from "../metrics";
import { TITLE_MAX_SCALE } from "../NdHeader";
import { NdText } from "../NdText";
import { useLargeText } from "../useLargeText";

/** Whom a conversation is with, in its header. Touching it shows the bot's threads. */
export function BotChatTitle(props: {
  readonly bot: ThreadHeaderBot;
  readonly title: string;
  readonly subtitle: string | null;
  readonly subtitleAccent?: boolean;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const lines = useLargeText() ? 2 : 1;
  const { entry, environmentId } = props.bot;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[props.title, props.subtitle].filter(Boolean).join(", ")}
      accessibilityHint={gt({
        context: "read by a screen reader on the bot's name above a conversation",
      })`Shows its threads`}
      onPress={props.onPress}
      className="w-full flex-row items-center active:opacity-55"
      style={{ minHeight: 52, gap: 12 }}
    >
      <BotFace
        environmentId={environmentId}
        bot={entry.bot}
        mood={entry.mood}
        size={ND.headerFace}
        smallBadge
      />
      <View className="min-w-0 flex-1">
        <NdText weight="semibold" maxFontSizeMultiplier={TITLE_MAX_SCALE} numberOfLines={lines}>
          {props.title}
        </NdText>
        {props.subtitle ? (
          <NdText
            size="caption"
            className={props.subtitleAccent ? "text-primary-text" : "text-nd-muted"}
            maxFontSizeMultiplier={TITLE_MAX_SCALE}
            numberOfLines={lines}
          >
            {props.subtitle}
          </NdText>
        ) : null}
      </View>
    </Pressable>
  );
}
