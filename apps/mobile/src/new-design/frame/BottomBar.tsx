import type { Icon } from "@tabler/icons-react-native/types";
import IconEdit from "@tabler/icons-react-native/IconEdit";
import IconInbox from "@tabler/icons-react-native/IconInbox";
import IconLayoutGrid from "@tabler/icons-react-native/IconLayoutGrid";
import IconMessageCircle from "@tabler/icons-react-native/IconMessageCircle";
import IconMessageCircleFilled from "@tabler/icons-react-native/IconMessageCircleFilled";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, View, type AccessibilityRole } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useResolveClassNames } from "uniwind";

import { inboxBadgeLabel } from "../../features/inbox/inbox-badge";
import { useSelectWorkspaceTab } from "../../features/layout/workspace/useSelectWorkspaceTab";
import { cn } from "../../lib/cn";
import { useStartNewMessage } from "../new-message/useStartNewMessage";
import { useOpenSpaceWaiting } from "../spaces/space-inbox";
import { lineStroke } from "./line-stroke";
import { PagesSheet } from "./PagesSheet";
import { scrollFrameListToTop } from "./scroll-to-top";

const BUTTON = 56;
const ICON = 26;

function BarButton(props: {
  readonly label: string;
  readonly icon: Icon;
  readonly role: AccessibilityRole;
  readonly current?: boolean;
  /** Something waits there: an orange dot, whose text is only spoken. */
  readonly waiting?: string | null;
  readonly filled?: boolean;
  readonly onPress: () => void;
}) {
  const { color } = useResolveClassNames(
    props.filled ? "text-nd-fill-text" : props.current ? "text-nd-text" : "text-nd-faint",
  );
  return (
    <Pressable
      accessibilityRole={props.role}
      accessibilityLabel={props.label}
      accessibilityState={props.role === "tab" ? { selected: props.current === true } : undefined}
      accessibilityValue={props.waiting ? { text: props.waiting } : undefined}
      onPress={props.onPress}
      className={cn(
        "items-center justify-center rounded-full active:opacity-55",
        props.filled && "bg-nd-fill",
      )}
      style={{ width: BUTTON, height: BUTTON }}
    >
      <props.icon size={ICON} color={color} strokeWidth={lineStroke(ICON)} />
      {props.waiting ? (
        <View
          className="absolute rounded-full border-nd-canvas bg-nd-attention"
          style={{ top: 9, right: 8, width: 16, height: 16, borderWidth: 3 }}
        />
      ) : null}
    </Pressable>
  );
}

/** Discussions, the Inbox, the other pages, and writing to a bot: icons on the page itself. */
export function BottomBar(props: { readonly selected: "bots" | "inbox" }) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const selectTab = useSelectWorkspaceTab();
  const startNewMessage = useStartNewMessage();
  const waiting = inboxBadgeLabel(useOpenSpaceWaiting());
  const [pagesOpen, setPagesOpen] = useState(false);
  // Its counts read whole lists, so they load with the first opening and then stay ready.
  const [pagesOpened, setPagesOpened] = useState(false);
  const press = (tab: "bots" | "inbox") => {
    if (tab === props.selected) scrollFrameListToTop();
    else selectTab(tab);
  };
  return (
    <View
      className="flex-row items-center justify-between bg-nd-canvas"
      style={{
        paddingLeft: insets.left + 24,
        paddingRight: insets.right + 24,
        paddingBottom: Math.max(insets.bottom, 10),
        paddingTop: 4,
      }}
    >
      <BarButton
        role="tab"
        label={gt({ context: "screen title, list of conversations with bots" })`Chats`}
        icon={props.selected === "bots" ? IconMessageCircleFilled : IconMessageCircle}
        current={props.selected === "bots"}
        onPress={() => press("bots")}
      />
      <BarButton
        role="tab"
        label={gt`Inbox`}
        icon={IconInbox}
        current={props.selected === "inbox"}
        waiting={waiting}
        onPress={() => press("inbox")}
      />
      <BarButton
        role="button"
        label={gt({ context: "button that lists the app's other pages" })`Pages`}
        icon={IconLayoutGrid}
        onPress={() => {
          setPagesOpened(true);
          setPagesOpen(true);
        }}
      />
      <BarButton
        role="button"
        label={gt`New message`}
        icon={IconEdit}
        filled
        onPress={startNewMessage}
      />
      {pagesOpened ? <PagesSheet open={pagesOpen} onClose={() => setPagesOpen(false)} /> : null}
    </View>
  );
}
