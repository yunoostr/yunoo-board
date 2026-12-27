import { Pressable } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";

/** A way out of an inbox item's page: its chat, its automation. */
export function InboxLinkRow(props: {
  readonly label: string;
  readonly isLink?: boolean;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole={props.isLink === true ? "link" : "button"}
      onPress={props.onPress}
      className="min-h-12 flex-row items-center justify-between gap-3 active:opacity-60"
    >
      <Text textRole="body" numberOfLines={1} className="min-w-0 flex-1 text-foreground-muted">
        {props.label}
      </Text>
      <SymbolView name="chevron.right" size={14} tintColorClassName="accent-chevron" />
    </Pressable>
  );
}
