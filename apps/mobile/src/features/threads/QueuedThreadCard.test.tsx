import { isThreadHeldInQueue } from "@yunoo/client-runtime/state/queued-thread";
import { presentThreadShell } from "@yunoo/client-runtime/state/shell";
import {
  EnvironmentId,
  type OrchestrationV2ThreadQueueHold,
  type OrchestrationV2ThreadShell,
  ThreadId,
} from "@yunoo/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult, Atom } from "effect/reactivity";
import { act, type ReactElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

type NativeProps = {
  children?: ReactNode;
  accessibilityLabel?: string;
  accessibilityState?: { checked?: boolean };
  disabled?: boolean;
  onPress?: () => void;
};

const app = vi.hoisted(() => ({
  shells: [] as Array<unknown>,
  startQueued: vi.fn(),
  updateQueue: vi.fn(),
  alert: vi.fn(),
  open: vi.fn(),
  navigate: vi.fn(),
  goBack: vi.fn(),
  submitSearch: undefined as (() => void) | undefined,
}));

vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  useWindowDimensions: () => ({ fontScale: 1 }),
  View: ({ children }: NativeProps) => <div>{children}</div>,
  ScrollView: ({ children }: NativeProps) => <div>{children}</div>,
  Pressable: ({
    children,
    accessibilityLabel,
    accessibilityState,
    disabled,
    onPress,
  }: NativeProps) => (
    <button
      type="button"
      aria-label={accessibilityLabel}
      aria-pressed={accessibilityState?.checked}
      disabled={disabled}
      onClick={onPress}
    >
      {children}
    </button>
  ),
}));
vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({ navigate: app.navigate, goBack: app.goBack, isFocused: () => true }),
}));
vi.mock("expo-haptics", () => ({ selectionAsync: async () => {} }));
vi.mock("../../components/ThreadDot", () => ({
  ThreadDot: () => null,
  useThreadDot: () => ({ state: null, label: "" }),
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: NativeProps) => <span>{children}</span>,
}));
vi.mock("../../components/ui/Dialog", () => ({ alert: app.alert }));
vi.mock("../../components/ui/Notice", () => ({
  Notice: ({ message }: { message: string }) => <p role="alert">{message}</p>,
}));
vi.mock("../../components/ui/ScreenContent", () => ({
  ScreenContent: ({ children }: NativeProps) => <div>{children}</div>,
}));
vi.mock("../../components/ui/SheetScrollView", () => ({
  SheetScrollView: ({ children }: NativeProps) => <div>{children}</div>,
}));
vi.mock("../../components/ui/SearchField", () => ({
  SearchField: ({ onSubmit }: { onSubmit?: () => void }) => {
    app.submitSearch = onSubmit;
    return <input type="search" />;
  },
}));
vi.mock("../../components/ui/SheetHeader", () => ({
  SheetHeader: ({ confirm }: { confirm: { label: string; onPress: () => void } }) => (
    <button type="button" aria-label={confirm.label} onClick={confirm.onPress} />
  ),
}));
vi.mock("../../state/bot-directory", () => ({ useEnvironmentBots: () => [] }));
vi.mock("../../state/entities", () => ({
  useProjects: () => [],
  useQuietThreadShell: ({ threadId }: { threadId: string }) =>
    (app.shells as Array<{ id: string }>).find((shell) => shell.id === threadId) ?? null,
}));
vi.mock("../../state/session", () => ({ useEnvironmentScopeDenied: () => false }));
vi.mock("../../state/threads", () => ({
  environmentThreadShells: { quietThreadShellsAtom: Atom.make(() => app.shells) },
  threadEnvironment: { startQueued: "startQueued", updateQueue: "updateQueue" },
}));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: (command: "startQueued" | "updateQueue") => app[command],
}));
vi.mock("../../state/use-composer-drafts", () => ({
  useComposerDraft: () => ({ text: "", attachments: [] }),
}));
vi.mock("./useOpenLinkedThread", () => ({ useOpenLinkedThread: () => app.open }));

import { RegistryProvider } from "@effect/atom-react";
import { makeRawThreadShell } from "../../test-fixtures";
import { QueuedThreadCard } from "./QueuedThreadCard";
import { QueuedThreadSheet } from "./QueuedThreadSheet";

const environmentId = EnvironmentId.make("home");
const id = (name: string) => ThreadId.make(name);
const shell = (name: string, fields: Partial<OrchestrationV2ThreadShell> = {}) =>
  presentThreadShell(environmentId, makeRawThreadShell({ id: id(name), title: name, ...fields }));
const queued = (name: string, waitsFor: string, hold?: OrchestrationV2ThreadQueueHold) =>
  shell(name, {
    queue: {
      queuedAt: "2026-12-28T10:00:00.000Z",
      waitsFor: [{ threadId: id(waitsFor), title: waitsFor }],
      hold: hold ?? { type: "threads", threadIds: [id(waitsFor)] },
    },
  });

let container: HTMLElement;
let unmount = () => {};
const show = (element: ReactElement) => {
  container = document.createElement("div");
  const root = createRoot(container);
  act(() => root.render(<RegistryProvider>{element}</RegistryProvider>));
  unmount = () => act(() => root.unmount());
};
const button = (label: string) => {
  const found = container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  if (found === null) throw new Error(`No button "${label}" in: ${container.innerHTML}`);
  return found;
};
const press = (label: string) => act(async () => button(label).click());

beforeEach(() => vi.clearAllMocks());
afterEach(() => unmount());

it("starts the thread once for two taps, and says when the answer was lost", async () => {
  const cart = shell("Cart");
  const address = queued("Address", "Cart");
  app.shells = [cart, address];
  let answer = (_result: AsyncResult.AsyncResult<unknown, Error>) => {};
  app.startQueued.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
  show(<QueuedThreadCard thread={address} maxHeight={500} />);

  await act(async () => {
    const start = button("Start now");
    start.click();
    start.click();
  });
  expect(app.startQueued).toHaveBeenCalledExactlyOnceWith({
    environmentId,
    input: { threadId: address.id },
  });

  // Closing the socket interrupts the request: the server may have started the thread.
  await act(async () => answer(AsyncResult.failure(Cause.interrupt())));
  expect(app.alert).toHaveBeenCalledExactlyOnceWith(
    "The thread may not have started",
    expect.stringContaining("Nothing is sent again by itself"),
  );
  expect(app.startQueued).toHaveBeenCalledTimes(1);

  await press("Start now");
  await act(async () =>
    answer(AsyncResult.failure(Cause.fail(new Error("Home is not connected.")))),
  );
  expect(app.alert).toHaveBeenLastCalledWith(
    "Could not start the thread",
    "Home is not connected.",
  );
});

it("leads to the failure that holds it back, and to each thread beside it", async () => {
  const cart = shell("Cart");
  const address = queued("Address", "Cart", {
    type: "blocked",
    blockers: [{ threadId: id("Cart"), reason: "failed" }],
  });
  app.shells = [cart, address, queued("Order", "Address")];
  show(<QueuedThreadCard thread={address} maxHeight={500} />);

  await press("See the failure");
  await press("Order, Queued");
  expect(app.open.mock.calls).toEqual([
    [{ environmentId: "home", threadId: "Cart" }],
    [{ environmentId: "home", threadId: "Order" }],
  ]);
});

it("shows nothing for a thread of a server without a queue", () => {
  const plain = shell("Cart");
  app.shells = [plain];
  show(<QueuedThreadCard thread={plain} maxHeight={500} />);
  expect(container.innerHTML).toBe("");
  expect(isThreadHeldInQueue(plain)).toBe(false);
});

it("refuses a loop and keeps the choice, then saves it once the loop is gone", async () => {
  const others = Array.from({ length: 9 }, (_, index) => shell(`Other ${index}`));
  app.shells = [queued("Address", "Other 0"), queued("Order", "Address"), ...others];
  app.updateQueue.mockResolvedValue(AsyncResult.success(null));
  show(<QueuedThreadSheet route={{ params: { environmentId, threadId: id("Address") } }} />);

  // Return in the search only closes the keyboard.
  expect(container.querySelector("input[type=search]")).not.toBeNull();
  expect(app.submitSearch).toBeUndefined();

  await press("Order");
  await press("Save");
  expect(container.querySelector("[role=alert]")?.textContent).toBe(
    "These threads would wait for each other: “Address” → “Order” → “Address”.",
  );
  expect(button("Order").getAttribute("aria-pressed")).toBe("true");
  expect(app.updateQueue).not.toHaveBeenCalled();

  await press("Order");
  await press("Save");
  expect(app.updateQueue).toHaveBeenCalledExactlyOnceWith({
    environmentId,
    input: { threadId: id("Address"), waitsFor: [id("Other 0")] },
  });
  expect(app.goBack).toHaveBeenCalledTimes(1);
});
