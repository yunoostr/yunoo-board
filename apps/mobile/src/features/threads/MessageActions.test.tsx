import type { ReactNode, Ref } from "react";
import { act, useImperativeHandle } from "react";
import { createRoot } from "react-dom/client";
import { EnvironmentId, MessageId, ThreadId, TurnItemId } from "@yunoo/contracts";
import { AsyncResult } from "effect/reactivity";
import * as Cause from "effect/Cause";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

interface HostProps {
  readonly children?: ReactNode;
  readonly ref?: Ref<object>;
  readonly accessibilityLabel?: string;
  readonly accessibilityRole?: string;
  readonly disabled?: boolean;
  readonly onPress?: () => void;
  readonly onLongPress?: () => void;
  readonly onLayout?: (event: object) => void;
}

const harness = vi.hoisted(() => ({
  own: new Set<string>(),
  set: vi.fn(),
  alert: vi.fn(),
  screenReader: false,
}));

vi.mock("react-native", () => {
  const Host = (props: HostProps) => {
    useImperativeHandle(props.ref, () => ({
      measureInWindow: (measured: (x: number, y: number, width: number, height: number) => void) =>
        measured(16, 200, 358, 40),
    }));
    return (
      <div
        role={props.accessibilityRole}
        aria-label={props.accessibilityLabel}
        ref={(node) => {
          if (node === null) return;
          node.onclick = (event) => {
            if (props.disabled || !props.onPress) return;
            event.stopPropagation();
            props.onPress();
          };
          node.oncontextmenu = () => {
            if (!props.disabled) props.onLongPress?.();
          };
        }}
      >
        {props.children}
      </div>
    );
  };
  return {
    AccessibilityInfo: { sendAccessibilityEvent: () => {} },
    Keyboard: { dismiss: () => {} },
    Platform: { OS: "ios" },
    Pressable: Host,
    StyleSheet: { absoluteFill: {} },
    useWindowDimensions: () => ({ width: 390, height: 844 }),
    View: Host,
  };
});
vi.mock("react-native-reanimated", async () => ({
  default: { View: (await import("react-native")).View },
  FadeIn: { duration: () => undefined },
}));
vi.mock("expo-blur", () => ({ BlurView: () => null }));
vi.mock("expo-haptics", () => ({
  impactAsync: async () => {},
  selectionAsync: async () => {},
  ImpactFeedbackStyle: { Medium: "medium" },
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
}));
vi.mock("../../components/ui/Button", () => ({
  Button: ({ label, onPress }: { label: string; onPress: () => void }) => (
    <button type="button" onClick={onPress}>
      {label}
    </button>
  ),
}));
vi.mock("../../components/ui/Dialog", () => ({ alert: harness.alert }));
vi.mock("../../lib/appState", () => ({ useScreenReaderEnabled: () => harness.screenReader }));
vi.mock("../../lib/backHandler", () => ({ useHardwareBack: () => {} }));
vi.mock("../../state/entities", () => ({ readResponseSubagents: () => [] }));
vi.mock("../../state/messageReactions", () => ({
  setMessageReaction: harness.set,
  useMessageReactions: () => ({ shown: harness.own, own: harness.own }),
}));
vi.mock("../settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ themeAppearance: "dark" }),
}));

import {
  MessageActions,
  MessageActionsProvider,
  MessageReactionPill,
  type ActionableMessage,
} from "./MessageActions";

const threadRef = {
  environmentId: EnvironmentId.make("environment-1"),
  threadId: ThreadId.make("thread-1"),
};
const copy = vi.fn(async () => {});
const message = (fields: Partial<ActionableMessage> = {}): ActionableMessage => ({
  messageId: MessageId.make("message-1"),
  projectedItem: {
    visibility: "local",
    sourceThreadId: threadRef.threadId,
    sourceItemId: TurnItemId.make("item-1"),
  } as never,
  role: "assistant",
  words: () => "Seven sign-ups cover it.",
  takesReply: true,
  copy,
  ...fields,
});

const onReply = vi.fn();
let container: HTMLElement;
let root: ReturnType<typeof createRoot>;

async function show(
  shown: ActionableMessage | null,
  access: { canReact?: boolean; canReply?: boolean; canReplyToOwn?: boolean } = {},
) {
  await act(async () =>
    root.render(
      <MessageActionsProvider
        threadRef={threadRef}
        canReact={access.canReact ?? true}
        canReplyToResponses={access.canReply ?? true}
        canReplyToOwnMessages={access.canReplyToOwn ?? true}
        onReply={onReply}
        touchedRef={{ current: false }}
        topInset={100}
        bottomInset={34}
      >
        <MessageActions
          message={shown}
          footer={shown ? <MessageReactionPill message={shown} /> : null}
        >
          <p>the message</p>
        </MessageActions>
      </MessageActionsProvider>,
    ),
  );
}
const labelled = (label: string) => container.querySelector<HTMLElement>(`[aria-label="${label}"]`);
const press = (label: string) => act(async () => labelled(label)!.click());
const hold = () =>
  act(async () => {
    container.querySelector("p")!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
  });
const entries = () =>
  [...container.querySelectorAll('[role="menuitem"]')].map((entry) =>
    entry.getAttribute("aria-label"),
  );

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  harness.own = new Set();
  harness.screenReader = false;
  harness.set.mockReset().mockResolvedValue(AsyncResult.success(null));
  harness.alert.mockReset();
  onReply.mockReset();
  copy.mockClear();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

it("opens on a long press, with the five reactions and what can be done with the message", async () => {
  await show(message());
  expect(entries()).toEqual([]);
  await hold();
  expect(entries()).toEqual(["Reply", "Copy", "Select text"]);
  for (const label of ["Thumbs up", "Heart", "Party", "Laugh", "Thinking"])
    expect(labelled(label)).not.toBeNull();

  await press("Copy");
  expect(copy).toHaveBeenCalledOnce();
  expect(entries()).toEqual([]);
});

it("adds a reaction, then takes it off", async () => {
  await show(message());
  await hold();
  await press("Heart");
  expect(harness.set).toHaveBeenLastCalledWith(threadRef, "message-1", "heart", true);
  expect(entries()).toEqual([]);

  harness.own = new Set(["heart"]);
  await show(message({}));
  // The reactions on the message open the same menu.
  await press("Reactions: Heart");
  await press("Heart");
  expect(harness.set).toHaveBeenLastCalledWith(threadRef, "message-1", "heart", false);
});

it("offers no menu from the reactions while the text is being selected", async () => {
  harness.own = new Set(["heart"]);
  await show(message());
  await hold();
  await press("Select text");
  expect(labelled("Reactions: Heart")?.getAttribute("role")).toBe("image");
});

it("says so when the server refuses a reaction", async () => {
  harness.set.mockResolvedValue(AsyncResult.failure(Cause.fail(new Error("Too many."))));
  await show(message());
  await hold();
  await press("Party");
  expect(harness.alert).toHaveBeenCalledWith("Could not change the reaction", "Too many.");
});

it("replies with the start of the message and who wrote it", async () => {
  await show(message({ role: "user", words: () => "How many sign-ups?" }));
  await hold();
  await press("Reply");
  expect(onReply.mock.calls[0]![0]).toMatchObject({
    role: "user",
    itemId: "item-1",
    citation: { ...threadRef, messageId: "message-1", text: "How many sign-ups?" },
  });
});

it("keeps reactions in view without a way to change them on a read-only device", async () => {
  harness.own = new Set(["heart"]);
  await show(message(), { canReact: false, canReply: false });
  expect(labelled("Reactions: Heart")?.getAttribute("role")).toBe("image");
  await press("Reactions: Heart");
  expect(entries()).toEqual([]);
  await hold();
  expect(entries()).toEqual(["Copy", "Select text"]);
  expect(labelled("Heart")).toBeNull();
});

it("offers neither reaction nor reply before the server has the message", async () => {
  await show(message({ role: "user", projectedItem: undefined }));
  await hold();
  expect(entries()).toEqual(["Copy", "Select text"]);
  expect(labelled("Heart")).toBeNull();
});

it("offers no reaction on a message a fork shows from its parent", async () => {
  await show(
    message({
      projectedItem: {
        visibility: "inherited",
        sourceThreadId: ThreadId.make("thread-0"),
        sourceItemId: TurnItemId.make("item-1"),
      } as never,
    }),
  );
  await hold();
  expect(labelled("Heart")).toBeNull();
  expect(entries()).toContain("Reply");
});

it("needs the server's support to answer your own message", async () => {
  await show(message({ role: "user" }), { canReplyToOwn: false });
  await hold();
  expect(entries()).toEqual(["Copy", "Select text"]);
});

it("leaves the long press to the text while it is being selected, until Done", async () => {
  await show(message());
  await hold();
  await press("Select text");
  await hold();
  expect(entries()).toEqual([]);

  const done = [...container.querySelectorAll("button")].find((b) => b.textContent === "Done")!;
  await act(async () => done.click());
  await hold();
  expect(entries()).toHaveLength(3);
});

it("leaves the long press to the text of a reply still being written", async () => {
  await show(null);
  await hold();
  expect(entries()).toEqual([]);
});

it("gives a screen reader a button for the menu", async () => {
  harness.screenReader = true;
  await show(message());
  const button = [...container.querySelectorAll("button")].find(
    (b) => b.textContent === "Message actions",
  )!;
  await act(async () => button.click());
  expect(entries()).toEqual(["Reply", "Copy", "Select text"]);
});
