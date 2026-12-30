import { thrownErrorMessage } from "@yunoo/client-runtime/errors";
import { isInheritedMessage, responseContextRecord } from "@yunoo/client-runtime/message-reply";
import {
  MESSAGE_REACTIONS,
  type ShownMessageReactions,
} from "@yunoo/client-runtime/state/message-reactions";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@yunoo/client-runtime/state/runtime";
import type {
  BotId,
  MessageId,
  MessageReactionKind,
  ResponseContextRecord,
  ScopedThreadRef,
} from "@yunoo/contracts";
import { createMessageOpeningSelector } from "@yunoo/shared/assistantCitations";
import { BlurView } from "expo-blur";
import * as Haptics from "expo-haptics";
import { T, useGT, useMessages } from "gt-react-native";
import {
  createContext,
  use,
  useEffect,
  useRef,
  useState,
  type ComponentRef,
  type ComponentType,
  type ReactNode,
  type RefObject,
} from "react";
import {
  AccessibilityInfo,
  Keyboard,
  Platform,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import Animated, { FadeIn } from "react-native-reanimated";

import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { useScreenReaderEnabled } from "../../lib/appState";
import { useHardwareBack } from "../../lib/backHandler";
import { cn } from "../../lib/cn";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { MessageTextPressContext } from "../../native/messageTextPress";
import { readResponseSubagents } from "../../state/entities";
import { setMessageReaction, useMessageReactions } from "../../state/messageReactions";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { useChatDesign } from "../../new-design/chat/chatContext";
import type { ChatMessageSheetProps } from "../../new-design/chat/ChatMessageSheet";
import type { ActionableMessage } from "./actionableMessage";
import { messageMenuTop } from "./messageMenuPlacement";

export type { ActionableMessage } from "./actionableMessage";

type ViewInstance = ComponentRef<typeof View>;

const MENU_GAP = 10;
const PREVIEW_LINES = 6;

interface OpenMenu {
  readonly message: ActionableMessage;
  readonly words: string;
  readonly threadKey: string;
  readonly frame: { readonly x: number; readonly y: number; readonly width: number };
}

interface MessageActionsState {
  readonly threadRef: ScopedThreadRef | null;
  readonly canReact: boolean;
  /** The message whose text can be selected, until its reader is done with it. */
  readonly selectingId: MessageId | null;
  readonly open: (message: ActionableMessage, view: ViewInstance | null) => void;
  readonly endSelection: () => void;
  /** A touch on a message with a menu selects no text, which the feed would otherwise hold still for. */
  readonly noteTouch: () => void;
}

const MessageActionsContext = createContext<MessageActionsState | null>(null);

/**
 * Holds the thread's one open message menu and draws it over the feed and the composer, under the
 * header. `children` is the thread's screen.
 */
export function MessageActionsProvider(props: {
  readonly threadRef: ScopedThreadRef | null;
  readonly canReact: boolean;
  readonly canReplyToResponses: boolean;
  readonly canReplyToOwnMessages: boolean;
  readonly onReply: (record: ResponseContextRecord) => void;
  /** True while the touch that just started is on a message with a menu. */
  readonly touchedRef: RefObject<boolean>;
  /** The header's height over the feed, and the room the system keeps at the bottom. */
  readonly topInset: number;
  readonly bottomInset: number;
  /** The thread's bot, whose name the menu of a reply takes in the new design. */
  readonly botId?: BotId | null;
  /** The new design's menu, which takes the place of the one beside the message. */
  readonly ChatMenu?: ComponentType<ChatMessageSheetProps> | undefined;
  readonly children: ReactNode;
}) {
  const { threadRef, touchedRef } = props;
  const threadKey =
    threadRef === null ? "" : scopedThreadKey(threadRef.environmentId, threadRef.threadId);
  const [openMenu, setOpenMenu] = useState<OpenMenu | null>(null);
  const [selection, setSelection] = useState<{
    readonly threadKey: string;
    readonly messageId: MessageId;
  } | null>(null);
  // Another thread can take this screen's place; what was open belonged to the one before.
  const menu = openMenu?.threadKey === threadKey ? openMenu : null;
  const close = () => setOpenMenu(null);
  const { ChatMenu } = props;
  const canReplyTo = (message: ActionableMessage) =>
    message.takesReply &&
    (message.role === "user" ? props.canReplyToOwnMessages : props.canReplyToResponses);

  const open = (message: ActionableMessage, view: ViewInstance | null) => {
    if (view === null) return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    // The keyboard would cover the menu; a reply opens it again.
    Keyboard.dismiss();
    view.measureInWindow((x, y, width) => {
      setSelection(null);
      setOpenMenu({ message, words: message.words().trim(), threadKey, frame: { x, y, width } });
    });
  };

  return (
    <MessageActionsContext
      value={{
        threadRef,
        canReact: props.canReact,
        selectingId: selection?.threadKey === threadKey ? selection.messageId : null,
        open,
        endSelection: () => setSelection(null),
        noteTouch: () => {
          touchedRef.current = true;
        },
      }}
    >
      <View
        className="flex-1"
        importantForAccessibility={menu === null ? "auto" : "no-hide-descendants"}
      >
        {props.children}
      </View>
      {menu === null ? null : ChatMenu ? (
        <NewDesignMenu
          key={menu.message.messageId}
          ChatMenu={ChatMenu}
          menu={menu}
          threadRef={threadRef}
          botId={props.botId ?? null}
          canReply={canReplyTo(menu.message)}
          onReply={props.onReply}
          onSelectText={() => setSelection({ threadKey, messageId: menu.message.messageId })}
          onClose={close}
        />
      ) : (
        <MessageMenu
          key={menu.message.messageId}
          menu={menu}
          threadRef={threadRef}
          canReply={canReplyTo(menu.message)}
          topInset={props.topInset}
          bottomInset={props.bottomInset}
          onReply={props.onReply}
          onSelectText={() => setSelection({ threadKey, messageId: menu.message.messageId })}
          onClose={close}
        />
      )}
    </MessageActionsContext>
  );
}

/** What this device may do to a message's reactions, and the ones it has. */
function useReactionTarget({
  messageId,
  projectedItem,
}: Pick<ActionableMessage, "messageId" | "projectedItem">) {
  const actions = use(MessageActionsContext);
  const threadRef = actions?.threadRef ?? null;
  const reactions = useMessageReactions(threadRef, messageId);
  return {
    // The server takes a reaction once it has the message, in the thread the message is from.
    offered:
      actions?.canReact === true &&
      threadRef !== null &&
      projectedItem !== undefined &&
      !isInheritedMessage(projectedItem, threadRef.threadId),
    reactions,
  };
}

/** The message as a reply quotes it; null for one that cannot be quoted. */
function replyRecord(
  message: ActionableMessage,
  words: string,
  threadRef: ScopedThreadRef | null,
): (() => ResponseContextRecord) | null {
  const opening = createMessageOpeningSelector(words);
  const { projectedItem } = message;
  if (threadRef === null || projectedItem === undefined || opening === null) return null;
  const isOwn = message.role === "user";
  return () =>
    responseContextRecord({
      citation: {
        version: 1,
        environmentId: threadRef.environmentId,
        threadId: threadRef.threadId,
        messageId: message.messageId,
        ...opening,
      },
      itemId: projectedItem.sourceItemId,
      ...(isOwn ? { role: "user" as const } : {}),
      subagents: isOwn ? [] : readResponseSubagents(threadRef, projectedItem.sourceItemId),
    });
}

/** The same menu in the new design: a sheet from the bottom, with what stood under the message. */
function NewDesignMenu(props: {
  readonly ChatMenu: ComponentType<ChatMessageSheetProps>;
  readonly menu: OpenMenu;
  readonly threadRef: ScopedThreadRef | null;
  readonly botId: BotId | null;
  readonly canReply: boolean;
  readonly onReply: (record: ResponseContextRecord) => void;
  readonly onSelectText: () => void;
  readonly onClose: () => void;
}) {
  const { ChatMenu, threadRef } = props;
  const { message, words } = props.menu;
  const gt = useGT();
  const m = useMessages();
  const { offered, reactions } = useReactionTarget(message);
  const answer = props.canReply ? replyRecord(message, words, threadRef) : null;
  return (
    <ChatMenu
      message={message}
      environmentId={threadRef?.environmentId ?? null}
      botId={props.botId}
      onReply={answer === null ? null : () => props.onReply(answer())}
      reactions={offered ? reactions.own : null}
      onReact={(kind) => {
        if (threadRef === null) return;
        void Haptics.selectionAsync();
        void react(threadRef, message.messageId, kind, !reactions.own.has(kind), (error) => ({
          title: gt`Could not change the reaction`,
          detail: thrownErrorMessage(error, m) ?? gt`An error occurred.`,
        }));
      }}
      onSelectText={props.onSelectText}
      onClosed={props.onClose}
    />
  );
}

async function react(
  threadRef: ScopedThreadRef,
  messageId: MessageId,
  kind: MessageReactionKind,
  reacted: boolean,
  failure: (error: unknown) => { readonly title: string; readonly detail: string },
) {
  const result = await setMessageReaction(threadRef, messageId, kind, reacted);
  if (result._tag === "Success" || isAtomCommandInterrupted(result)) return;
  const { title, detail } = failure(squashAtomCommandFailure(result));
  Dialog.alert(title, detail);
}

function MessageMenu(props: {
  readonly menu: OpenMenu;
  readonly threadRef: ScopedThreadRef | null;
  readonly canReply: boolean;
  readonly topInset: number;
  readonly bottomInset: number;
  readonly onReply: (record: ResponseContextRecord) => void;
  readonly onSelectText: () => void;
  readonly onClose: () => void;
}) {
  const { menu, threadRef, onClose } = props;
  const { message, words } = menu;
  const gt = useGT();
  const m = useMessages();
  const { themeAppearance } = useAppearancePreferences();
  const { width: windowWidth } = useWindowDimensions();
  const { offered, reactions } = useReactionTarget(message);
  const overlayRef = useRef<ViewInstance>(null);
  const firstActionRef = useRef<ViewInstance>(null);
  const [overlay, setOverlay] = useState<{ x: number; y: number; height: number } | null>(null);
  const [menuHeight, setMenuHeight] = useState<number | null>(null);
  const [aboveMessage, setAboveMessage] = useState<number | null>(null);
  useHardwareBack(true, () => {
    onClose();
    return true;
  });
  const placed = overlay !== null && menuHeight !== null && aboveMessage !== null;
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- hands the screen reader's focus to the menu once it is on screen
  useEffect(() => {
    if (!placed || firstActionRef.current === null) return;
    // TalkBack ignores a focus event while it has focus elsewhere; it always follows a hover.
    AccessibilityInfo.sendAccessibilityEvent(
      firstActionRef.current,
      Platform.OS === "android" ? "viewHoverEnter" : "focus",
    );
  }, [placed]);

  const isOwn = message.role === "user";
  const answer = replyRecord(message, words, threadRef);
  const reply =
    props.canReply && answer !== null
      ? () => {
          onClose();
          props.onReply(answer());
        }
      : null;
  const copy = message.copy;
  const entries: Array<{ label: string; icon: AppSymbolName; onPress: () => void }> = [];
  if (reply) {
    entries.push({
      label: gt({ context: "verb, answer this message" })`Reply`,
      icon: "arrowshape.turn.up.left",
      onPress: reply,
    });
  }
  if (copy) {
    entries.push(
      {
        label: gt({ context: "verb" })`Copy`,
        icon: "doc.on.doc",
        onPress: () => {
          onClose();
          copy().catch(() => Dialog.alert(gt`Could not copy`, gt`Try again.`));
        },
      },
      {
        label: gt`Select text`,
        icon: "character.cursor.ibeam",
        onPress: () => {
          onClose();
          props.onSelectText();
        },
      },
    );
  }

  const top = placed
    ? messageMenuTop({
        messageTop: menu.frame.y - overlay.y,
        aboveMessage,
        menuHeight,
        areaTop: props.topInset + MENU_GAP,
        areaBottom: overlay.height - props.bottomInset - MENU_GAP,
      })
    : 0;

  return (
    <Animated.View
      ref={overlayRef}
      entering={FadeIn.duration(140)}
      className="absolute inset-0"
      accessibilityViewIsModal
      onAccessibilityEscape={onClose}
      onLayout={() =>
        overlayRef.current?.measureInWindow((x, y, _width, height) => setOverlay({ x, y, height }))
      }
    >
      {Platform.OS === "ios" ? (
        <BlurView
          pointerEvents="none"
          intensity={40}
          tint={themeAppearance === "dark" ? "dark" : "light"}
          style={StyleSheet.absoluteFill}
        />
      ) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`Close`}
        className="absolute inset-0 bg-screen/75 android:bg-screen/90"
        onPress={onClose}
      />
      <View
        pointerEvents="box-none"
        className={cn("absolute", isOwn ? "items-end" : "items-start")}
        style={{
          top,
          left: menu.frame.x - (overlay?.x ?? 0),
          width: menu.frame.width,
          gap: MENU_GAP,
          opacity: placed ? 1 : 0,
        }}
        onLayout={(event) => setMenuHeight(event.nativeEvent.layout.height)}
      >
        {offered && threadRef !== null ? (
          <View
            accessibilityRole="toolbar"
            accessibilityLabel={gt`React to this message`}
            className="flex-row gap-1 rounded-full border border-border bg-card p-1"
          >
            {MESSAGE_REACTIONS.map(({ kind, emoji, label }, index) => (
              <Pressable
                key={kind}
                ref={index === 0 ? firstActionRef : undefined}
                accessibilityRole="button"
                accessibilityLabel={m(label)}
                accessibilityState={{ selected: reactions.own.has(kind) }}
                className={cn(
                  "size-11 items-center justify-center rounded-full active:bg-foreground/10",
                  reactions.own.has(kind) && "bg-foreground/15",
                )}
                onPress={() => {
                  onClose();
                  void Haptics.selectionAsync();
                  void react(
                    threadRef,
                    message.messageId,
                    kind,
                    !reactions.own.has(kind),
                    (error) => ({
                      title: gt`Could not change the reaction`,
                      detail: thrownErrorMessage(error, m) ?? gt`An error occurred.`,
                    }),
                  );
                }}
              >
                <Text allowFontScaling={false} className="text-2xl">
                  {emoji}
                </Text>
              </Pressable>
            ))}
          </View>
        ) : null}
        {words.length > 0 ? (
          <View
            onLayout={(event) => setAboveMessage(event.nativeEvent.layout.y)}
            className={cn(
              "max-w-full rounded-[20px] border border-border px-3.5 py-2.5",
              isOwn ? "bg-user-bubble" : "w-full bg-card",
            )}
          >
            <Text
              numberOfLines={PREVIEW_LINES}
              className={cn("text-base", isOwn && "text-user-bubble-foreground")}
            >
              {words}
            </Text>
          </View>
        ) : (
          <View onLayout={(event) => setAboveMessage(event.nativeEvent.layout.y)} />
        )}
        {entries.length > 0 ? (
          <View
            accessibilityRole="menu"
            className="overflow-hidden rounded-[20px] border border-border bg-card"
            style={{ minWidth: Math.min(windowWidth * 0.58, 260), maxWidth: "100%" }}
          >
            {entries.map((entry, index) => (
              <Pressable
                key={entry.label}
                ref={index === 0 && !offered ? firstActionRef : undefined}
                accessibilityRole="menuitem"
                accessibilityLabel={entry.label}
                onPress={entry.onPress}
                className={cn(
                  "min-h-12 flex-row items-center justify-between gap-6 px-4 py-2 active:bg-foreground/10",
                  index > 0 && "border-t border-border",
                )}
              >
                <Text className="shrink text-base">{entry.label}</Text>
                <SymbolView
                  name={entry.icon}
                  size={18}
                  tintColorClassName="accent-foreground-muted"
                  type="monochrome"
                />
              </Pressable>
            ))}
          </View>
        ) : null}
      </View>
    </Animated.View>
  );
}

/**
 * The body of a message. A long press opens the message's menu; with `message` null, as while a
 * reply is still being written, the text keeps the platform's own long press.
 */
export function MessageActions(props: {
  readonly message: ActionableMessage | null;
  readonly children: ReactNode;
  /** What stands under the message; its reactions open the same menu. */
  readonly footer?: ReactNode;
}) {
  const { message } = props;
  const gt = useGT();
  const actions = use(MessageActionsContext);
  const screenReader = useScreenReaderEnabled();
  const bodyRef = useRef<ViewInstance>(null);
  const linkMenuOpenedRef = useRef(false);
  const selecting = message !== null && actions?.selectingId === message.messageId;
  const hasMenu = actions !== null && message !== null && !selecting;
  const openMenu = () => {
    if (hasMenu) actions.open(message, bodyRef.current);
  };
  const onLongPress = () => {
    if (!linkMenuOpenedRef.current) openMenu();
  };
  const onLinkMenu = () => {
    linkMenuOpenedRef.current = true;
  };
  return (
    <MessageTextPressContext value={hasMenu ? { onLongPress, openMenu, onLinkMenu } : null}>
      <Pressable
        ref={bodyRef}
        // Its text, links and files are each read on their own; the menu has its own button below.
        accessible={false}
        disabled={!hasMenu}
        onLongPress={onLongPress}
        onTouchStart={() => {
          linkMenuOpenedRef.current = false;
          if (hasMenu) actions.noteTouch();
        }}
        className={message?.role === "user" ? "items-end self-stretch" : undefined}
      >
        {props.children}
      </Pressable>
      {selecting ? (
        <View className="mt-1 flex-row flex-wrap items-center gap-2 self-stretch">
          <Text className="min-w-0 shrink grow text-xs text-foreground-muted">
            <T>Touch and hold the text to select it.</T>
          </Text>
          <Button
            label={gt({ context: "ends the text selection" })`Done`}
            size="compact"
            onPress={() => actions?.endSelection()}
          />
        </View>
      ) : null}
      {screenReader && hasMenu ? (
        <Button label={gt`Message actions`} size="compact" tone="text" onPress={openMenu} />
      ) : null}
      {props.footer}
    </MessageTextPressContext>
  );
}

function ReactionEmojis({ shown }: { readonly shown: ShownMessageReactions["shown"] }) {
  return MESSAGE_REACTIONS.flatMap(({ kind, emoji }) =>
    shown.has(kind)
      ? [
          <Text key={kind} allowFontScaling={false} className="text-xs">
            {emoji}
          </Text>,
        ]
      : [],
  );
}

/** The reactions a message has. A tap opens its menu where this device can change them. */
export function MessageReactionPill(props: { readonly message: ActionableMessage }) {
  const gt = useGT();
  const m = useMessages();
  const messagePress = use(MessageTextPressContext);
  const { offered, reactions } = useReactionTarget(props.message);
  const { shown } = reactions;
  const inChatDesign = useChatDesign() !== null;
  const openMenu = offered ? messagePress?.openMenu : undefined;
  if (shown.size === 0) return null;
  const names = MESSAGE_REACTIONS.flatMap(({ kind, label }) => (shown.has(kind) ? [m(label)] : []));
  return (
    <Pressable
      accessibilityRole={openMenu ? "button" : "image"}
      accessibilityLabel={gt`Reactions: ${{ names: names.join(", ") }}`}
      disabled={openMenu === undefined}
      hitSlop={8}
      onPress={openMenu}
      // The negative margin keeps the row's height, so a reaction never moves the messages.
      className={cn(
        "min-h-6 flex-row items-center justify-center gap-0.5 rounded-full border px-1.5 active:opacity-70",
        inChatDesign ? "-my-3 border-nd-fill bg-nd-canvas" : "-my-1.5 border-border bg-card",
      )}
    >
      <ReactionEmojis shown={shown} />
    </Pressable>
  );
}
