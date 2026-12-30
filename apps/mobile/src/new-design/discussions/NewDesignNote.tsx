import { useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { Pressable, View } from "react-native";

import { openSettings } from "../../features/settings/settings-navigation";
import { cn } from "../../lib/cn";
import { saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import { ND } from "../metrics";
import { NdText } from "../NdText";

function NoteButton(props: {
  readonly label: string;
  readonly filled?: boolean;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={props.onPress}
      className={cn(
        "items-center justify-center rounded-full active:opacity-55",
        props.filled && "bg-nd-fill",
      )}
      style={{ minHeight: ND.touch, paddingHorizontal: 18 }}
    >
      <NdText
        size="secondary"
        weight="semibold"
        className={props.filled ? "text-nd-fill-text" : "text-nd-muted"}
      >
        {props.label}
      </NdText>
    </Pressable>
  );
}

/** Said once after the update that turned the new design on: where things went, and the way back. */
export function NewDesignNote() {
  const gt = useGT();
  const navigation = useNavigation();
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const lines = [
    gt`Touch a bot's name at the top of a conversation to see its threads.`,
    gt`Press and hold a bot, a thread or a message for everything you can do with it.`,
    gt`To search, pull this list down.`,
    gt`To go back to the previous design, open Settings, then Labs.`,
  ];
  return (
    <View
      className="bg-nd-bubble"
      style={{
        marginHorizontal: ND.bubbleGutter,
        marginBottom: 12,
        padding: 16,
        gap: 8,
        borderRadius: ND.bubbleRadius,
      }}
    >
      <NdText accessibilityRole="header" weight="semibold">
        {gt`Yunoo has a new design`}
      </NdText>
      {lines.map((line) => (
        <NdText key={line} size="secondary" className="text-nd-muted">
          {line}
        </NdText>
      ))}
      <View className="flex-row flex-wrap" style={{ gap: 4, marginTop: 4 }}>
        <NoteButton
          filled
          label={gt`Got it`}
          onPress={() => void savePreferences({ newDesignNoticeSeen: true })}
        />
        <NoteButton label={gt`Settings`} onPress={() => openSettings(navigation, "SettingsLabs")} />
      </View>
    </View>
  );
}
