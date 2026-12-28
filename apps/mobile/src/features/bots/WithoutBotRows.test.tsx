import { presentThreadShell } from "@yunoo/client-runtime/state/shell";
import { EnvironmentId, ThreadId } from "@yunoo/contracts";
import { act } from "react";
import type { ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import type { ThreadRowBodyInput } from "../threads/thread-row-body-input";

interface PressEvent {
  readonly nativeEvent: { readonly identifier?: number };
  readonly persist: () => void;
}
interface RowPress {
  readonly accessibilityRole: string;
  readonly onPress: (event: PressEvent) => void;
  readonly onTouchStart?: (event: PressEvent) => void;
}
interface NativeMenu {
  readonly onMenuInteractionStart: () => void;
  readonly onOpenMenu: () => void;
  readonly onCloseMenu: () => void;
}

const native = vi.hoisted(() => ({
  row: { current: null as RowPress | null },
  menu: { current: null as NativeMenu | null },
  selecting: { current: false },
  openThread: vi.fn(),
  toggle: vi.fn(),
}));

vi.mock("gt-react-native", async (importOriginal) => {
  const gt = await importOriginal<typeof import("gt-react-native")>();
  const sourceGT = await gt.getGT();
  return { ...gt, useGT: () => sourceGT };
});
vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Pressable: (props: RowPress & { children: ReactNode }) => {
    native.row.current = props;
    return <div>{props.children}</div>;
  },
}));
vi.mock("@react-native-menu/menu", () => ({
  MenuView: (props: NativeMenu & { children: ReactNode }) => {
    native.menu.current = props;
    return <div>{props.children}</div>;
  },
}));
vi.mock("uniwind", () => ({ withUniwind: (component: object) => component }));
vi.mock("../settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ themeAppearance: "light" }),
}));
vi.mock("../development/perf-probe-hooks", () => ({ perfProbe: null }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ThreadDot", () => ({
  ThreadDot: () => null,
  useThreadDot: () => ({ state: { dot: "replied" }, label: "Replied" }),
}));
vi.mock("../../components/BotFace", () => ({ BotFace: () => null }));
vi.mock("./BotRows", () => ({ EnvironmentBadge: () => null }));
vi.mock("../../state/entities", () => ({ useProjects: () => [] }));
vi.mock("../../state/presentation", () => ({ threadListEnvironmentsAtom: null }));
vi.mock("../../state/use-thread-pr", () => ({ useThreadPr: () => null }));
vi.mock("../threads/thread-search-match", () => ({ ThreadSearchMatchExcerpt: () => null }));
vi.mock("./useWithoutBotRows", () => ({
  useThreadRowActions: () => ({ openThread: native.openThread }),
}));
// The thread list's own row, down to its menu: what surrounds the face under test.
vi.mock("../threads/thread-list-v2-items", () => ({ ThreadListV2PendingRow: () => null }));
vi.mock("./ThreadGestureRow", async () => {
  const { Menu } = await import("../../components/ui/Menu");
  const { threadRowBodyInput } = await import("../threads/thread-row-body-input");
  return {
    TitleLineSlot: ({ children }: { children: ReactNode }) => <div>{children}</div>,
    SelectionCheckbox: () => null,
    useTitleLine: () => ({ dotSize: 18, largeText: false }),
    useTimeText: () => "",
    ThreadGestureRow: (props: {
      thread: object;
      onSelectThread: (thread: object) => void;
      renderBody: (input: ThreadRowBodyInput, info: object) => React.ReactElement;
    }) => (
      <Menu actions={[]} shouldOpenOnLongPress>
        {props.renderBody(
          threadRowBodyInput({
            accessibilityLabel: "Cart",
            selectionHint: "",
            swipeHint: "",
            selectionMode: native.selecting.current,
            multiSelected: false,
            selected: false,
            accessibilityActions: [],
            onAccessibilityAction: () => undefined,
            onPress: () =>
              native.selecting.current ? native.toggle() : props.onSelectThread(props.thread),
          }),
          { time: "", projectTitle: null, environmentLabel: null, snoozed: false, settled: false },
        )}
      </Menu>
    ),
  };
});

import { makeRawThreadShell } from "../../test-fixtures";
import { WithoutBotThreadRow } from "./WithoutBotRows";

const touch: PressEvent = { nativeEvent: { identifier: 1 }, persist: () => undefined };
const thread = presentThreadShell(
  EnvironmentId.make("atelier"),
  makeRawThreadShell({ id: ThreadId.make("cart") }),
);
let root: Root;
const render = () =>
  act(() =>
    root.render(
      <WithoutBotThreadRow
        thread={thread}
        now={0}
        showEnvironment={false}
        selected={false}
        bot={null}
        match={null}
        searchQuery=""
      />,
    ),
  );

beforeEach(() => {
  vi.clearAllMocks();
  native.selecting.current = false;
  root = createRoot(document.createElement("div"));
});
afterEach(() => act(() => root.unmount()));

it("does not open the thread when a long press opened its menu", async () => {
  await render();
  native.row.current!.onTouchStart?.(touch);
  native.menu.current!.onMenuInteractionStart();
  native.menu.current!.onOpenMenu();
  native.row.current!.onPress(touch);
  native.menu.current!.onCloseMenu();
  expect(native.openThread).not.toHaveBeenCalled();

  // The next tap is a new touch.
  native.row.current!.onTouchStart?.(touch);
  native.row.current!.onPress(touch);
  expect(native.openThread).toHaveBeenCalledTimes(1);
});

it("opens the thread on a tap and from a screen reader", async () => {
  await render();
  native.row.current!.onTouchStart?.(touch);
  native.row.current!.onPress(touch);
  native.row.current!.onPress({ ...touch, nativeEvent: {} });
  expect(native.openThread).toHaveBeenCalledTimes(2);
});

it("ticks the thread on a tap while threads are being selected", async () => {
  native.selecting.current = true;
  await render();
  expect(native.row.current!.accessibilityRole).toBe("checkbox");
  native.row.current!.onTouchStart?.(touch);
  native.row.current!.onPress(touch);
  expect(native.toggle).toHaveBeenCalledTimes(1);
  expect(native.openThread).not.toHaveBeenCalled();
});
