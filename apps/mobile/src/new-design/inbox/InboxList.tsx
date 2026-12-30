import { useNavigation } from "@react-navigation/native";
import { part, plural, useGT } from "gt-react-native";
import { useRef } from "react";
import { View, type ScrollViewInstance } from "react-native";

import { BotFace } from "../../components/BotFace";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { inboxItemThread } from "../../features/inbox/inbox-item-route";
import { useSelectWorkspaceDetail } from "../../features/layout/workspace/useSelectWorkspaceDetail";
import { useWorkspaceTabControls } from "../../features/layout/workspace/WorkspaceTabsContext";
import { PushPermissionRow } from "../../features/push/PushPermissionRow";
import { useKnownBots } from "../../state/bot-directory";
import { useFrameScrollToTop } from "../frame/scroll-to-top";
import { ND } from "../metrics";
import { NdEmptyState } from "../NdEmptyState";
import { NdRow } from "../NdRow";
import { NdText } from "../NdText";
import { InboxNotices } from "./InboxNotices";
import { WaitingEntryRow } from "./InboxRows";
import { useInboxEntries, type InboxEntry } from "./useInboxEntries";

export const inboxEntryKey = (entry: InboxEntry) => `${entry.environmentId}/${entry.item.id}`;

/** Opens the conversation an entry belongs to, or its own page when it has none. */
export function useOpenInboxEntry() {
  const selectDetail = useSelectWorkspaceDetail();
  return (entry: InboxEntry) =>
    selectDetail(
      entry.source === "thread"
        ? inboxItemThread(entry.environmentId, entry.item)
        : {
            name: "InboxItem",
            params: { environmentId: entry.environmentId, itemId: entry.item.id },
          },
    );
}

function NothingWaiting(props: { readonly someOffline: boolean }) {
  const gt = useGT();
  const first = useKnownBots().entries[0];
  return (
    <NdEmptyState
      face={
        first ? (
          <BotFace
            environmentId={first.environmentId}
            bot={first.bot}
            mood="done"
            size={ND.emptyFace}
          />
        ) : undefined
      }
    >
      {props.someOffline
        ? gt`Nothing is waiting on the machines that can be reached.`
        : gt`Nothing is waiting for you.`}
    </NdEmptyState>
  );
}

/** The Inbox: what waits for the owner, newest first, then the way to what they decided. */
export function InboxList() {
  const gt = useGT();
  const navigation = useNavigation();
  const workspace = useWorkspaceTabControls();
  const open = useOpenInboxEntry();
  const inbox = useInboxEntries();
  const { waiting, decided, loaded, othersCount } = inbox;
  const scrollRef = useRef<ScrollViewInstance>(null);
  useFrameScrollToTop(() => scrollRef.current?.scrollTo({ y: 0, animated: true }));
  return (
    <ScreenScrollView
      ref={scrollRef}
      contentInsetAdjustmentBehavior="automatic"
      showsVerticalScrollIndicator={false}
      className="flex-1 bg-nd-canvas"
      contentContainerStyle={{
        flexGrow: 1,
        paddingTop: 6,
        paddingBottom: workspace?.bottomClearance ?? 16,
      }}
    >
      <View style={{ paddingHorizontal: ND.gutter }}>
        <PushPermissionRow />
      </View>
      <InboxNotices inbox={inbox} />
      {waiting.map((entry) => (
        <WaitingEntryRow key={inboxEntryKey(entry)} entry={entry} onPress={() => open(entry)} />
      ))}
      <View className="flex-1 justify-center" style={{ minHeight: 16 }}>
        {waiting.length > 0 ? null : loaded ? (
          <NothingWaiting someOffline={inbox.offline.length > 0} />
        ) : (
          <AppActivityIndicator />
        )}
      </View>
      <NdRow
        icon="checkmark"
        title={gt({ context: "list of the decisions already taken" })`Already decided`}
        muted
        trailing={decided.length === 0 ? undefined : decided.length}
        onPress={() => navigation.navigate("ListInboxDecided")}
      />
      {othersCount > 0 ? (
        <NdText
          size="secondary"
          className="text-nd-faint"
          style={{ paddingHorizontal: ND.gutter, paddingTop: 2 }}
        >
          {gt`${plural(
            { count: othersCount },
            {
              one: part`${{ count: othersCount }} other topic is moving without you`,
              other: part`${{ count: othersCount }} other topics are moving without you`,
            },
          )}`}
        </NdText>
      ) : null}
    </ScreenScrollView>
  );
}
