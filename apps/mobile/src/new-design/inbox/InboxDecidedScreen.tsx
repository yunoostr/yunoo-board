import { useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { NdEmptyState } from "../NdEmptyState";
import { inboxEntryKey, useOpenInboxEntry } from "./InboxList";
import { InboxNotices } from "./InboxNotices";
import { DecidedEntryRow } from "./InboxRows";
import { useInboxEntries } from "./useInboxEntries";

/** What the owner decided, the latest first. The current design shows it as a tab of the Inbox. */
export function InboxDecidedScreen() {
  const gt = useGT();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const open = useOpenInboxEntry();
  const inbox = useInboxEntries();
  const { decided, loaded } = inbox;
  return (
    <View className="flex-1 bg-nd-canvas">
      <AppBar
        title={gt({ context: "list of the decisions already taken" })`Already decided`}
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
        <InboxNotices inbox={inbox} decided />
        {decided.map((entry) => (
          <DecidedEntryRow key={inboxEntryKey(entry)} entry={entry} onPress={() => open(entry)} />
        ))}
        {decided.length > 0 ? null : loaded ? (
          <NdEmptyState>{gt`No decision taken yet.`}</NdEmptyState>
        ) : (
          <View className="flex-1 justify-center">
            <AppActivityIndicator />
          </View>
        )}
      </ScreenScrollView>
    </View>
  );
}
