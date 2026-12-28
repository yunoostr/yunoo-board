import { presentThreadShell } from "@yunoo/client-runtime/state/shell";
import { BotId, EnvironmentId, ThreadId } from "@yunoo/contracts";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

vi.mock("gt-react-native", async (importOriginal) => {
  const gt = await importOriginal<typeof import("gt-react-native")>();
  const sourceGT = await gt.getGT();
  const sourceMessages = await gt.getMessages();
  return { ...gt, useGT: () => sourceGT, useMessages: () => sourceMessages };
});
vi.mock("react-native", () => ({
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Pressable: (props: {
    children: ReactNode;
    accessibilityLabel: string;
    accessibilityState: { expanded: boolean };
    accessibilityActions?: ReadonlyArray<{ name: string; label: string }>;
    onAccessibilityAction: (event: { nativeEvent: { actionName: string } }) => void;
    onPress: () => void;
  }) => (
    <div>
      <button
        aria-label={props.accessibilityLabel}
        aria-expanded={props.accessibilityState.expanded}
        onClick={props.onPress}
      >
        {props.children}
      </button>
      {props.accessibilityActions?.map(({ name, label }) => (
        <button
          key={name}
          data-action={name}
          onClick={() => props.onAccessibilityAction({ nativeEvent: { actionName: name } })}
        >
          {label}
        </button>
      ))}
    </div>
  ),
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ThreadDot", () => ({
  ThreadDot: ({ state }: { state: { dot: string } }) => <i data-dot={state.dot} />,
}));
vi.mock("../../components/ui/Menu", () => ({
  Menu: ({ children }: { children: ReactNode }) => <div data-menu="">{children}</div>,
}));
vi.mock("./ThreadGestureRow", () => ({
  useTitleLine: () => ({ dotSize: 15, largeText: false }),
}));

import { makeRawThreadShell } from "../../test-fixtures";
import { botPageTasks, botTaskList } from "./bot-page.logic";
import { BotTaskGroups } from "./BotTaskGroups";

const atelier = EnvironmentId.make("atelier");
const basile = BotId.make("basile");
const pay = { id: "pay", name: "Payment" };
const thread = (id: string, waiting = false) => ({
  ...presentThreadShell(atelier, makeRawThreadShell({ id: ThreadId.make(id), botId: basile })),
  group: pay,
  hasPendingUserInput: waiting,
  settledAt: waiting ? null : "2026-12-19T09:00:00.000Z",
});
const actions = {
  groups: [pay],
  changeThread: vi.fn(),
  renameGroup: vi.fn(),
  dissolveGroup: vi.fn(),
};
const onSetOpen = vi.fn();

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.clearAllMocks();
  container = document.createElement("div");
  root = createRoot(container);
});
afterEach(() => act(() => root.unmount()));

const render = (open: boolean, groupActions: typeof actions | null = actions) => {
  const { groups } = botTaskList({
    tasks: botPageTasks([thread("a"), thread("b", true)], atelier, basile, false, undefined),
    waitsOnBot: () => false,
    keyOf: (id) => id,
    openGroups: { pay: open },
    limit: 50,
  });
  return act(() =>
    root.render(
      <BotTaskGroups
        groups={groups}
        actions={groupActions}
        onSetOpen={onSetOpen}
        renderTask={(task) => <p>{task.thread.id}</p>}
      />,
    ),
  );
};
const heading = () => container.querySelector<HTMLButtonElement>("button[aria-expanded]")!;
const rows = () => Array.from(container.querySelectorAll("p"), (row) => row.textContent);
const dots = () =>
  Array.from(container.querySelectorAll<HTMLElement>("[data-dot]"), (dot) => dot.dataset.dot);

it("folded, says and shows the question under it, and no thread", async () => {
  await render(false);
  expect(heading().getAttribute("aria-label")).toBe(
    "Payment, Waiting for your answer, 1 of 2 threads done",
  );
  expect(heading().getAttribute("aria-expanded")).toBe("false");
  expect(dots()).toEqual(["input"]);
  expect(rows()).toEqual([]);
  await act(() => heading().click());
  expect(onSetOpen).toHaveBeenCalledWith("pay", true);
});

it("open, shows all its threads, done ones included, whose rows carry the dots", async () => {
  await render(true);
  expect(heading().getAttribute("aria-label")).toBe("Payment, 1 of 2 threads done");
  expect(heading().getAttribute("aria-expanded")).toBe("true");
  expect(dots()).toEqual([]);
  expect(rows().toSorted()).toEqual(["a", "b"]);
  await act(() => heading().click());
  expect(onSetOpen).toHaveBeenCalledWith("pay", false);
});

it("renames and ungroups from a screen reader's actions, and offers neither when it may only read", async () => {
  await render(false);
  const action = (name: string) =>
    container.querySelector<HTMLButtonElement>(`[data-action="${name}"]`);
  await act(() => action("rename")!.click());
  expect(actions.renameGroup).toHaveBeenCalledWith(pay);
  await act(() => action("dissolve")!.click());
  expect(actions.dissolveGroup).toHaveBeenCalledWith(pay);
  await render(false, null);
  expect(action("rename")).toBeNull();
  expect(container.querySelector("[data-menu]")).toBeNull();
});
