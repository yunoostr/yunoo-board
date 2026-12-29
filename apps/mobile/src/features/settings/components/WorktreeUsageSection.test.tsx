import {
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  ThreadId,
  type WorktreeUsage,
} from "@yunoo/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

import { ConnectedWorktreeUsage } from "./WorktreeUsageSection";

const mocks = vi.hoisted(() => ({
  usage: null as WorktreeUsage | null,
  command: vi.fn(),
  openThread: vi.fn(),
  alert: vi.fn(),
}));
vi.mock("@effect/atom-react", () => ({ useAtomValue: () => AsyncResult.success(mocks.usage) }));
vi.mock("react-native", () => ({
  View: (props: { children?: ReactNode }) => <div>{props.children}</div>,
}));
vi.mock("../../../state/server", () => ({
  serverEnvironment: { worktreeUsage: () => null, updateSettings: {}, measureWorktrees: {} },
}));
vi.mock("../../../state/use-atom-command", () => ({ useAtomCommand: () => mocks.command }));
vi.mock("../../../components/ui/Dialog", () => ({ alert: mocks.alert }));
vi.mock("../../../lib/clock", () => ({
  useNowMinuteMs: () => Date.parse("2026-12-22T11:00:00Z"),
}));
vi.mock("../../threads/thread-inspector-navigation", () => ({
  useOpenThread: () => mocks.openThread,
}));
vi.mock("../../../components/ui/AppActivityIndicator", () => ({
  AppActivityIndicator: () => null,
}));
interface RowProps {
  readonly label: string;
  readonly description?: string;
  onPress?(): void;
}
vi.mock("../../../components/ui/ListRowLayout", () => ({
  ListRowLayout: ({ label, description }: RowProps) => (
    <p>
      {label}: {description}
    </p>
  ),
}));
vi.mock("../../../components/ui/ListRow", () => ({
  ListRow: ({ label, description, onPress }: RowProps) => (
    <button onClick={onPress}>
      {label}: {description}
    </button>
  ),
}));
vi.mock("../../../components/ui/ListActionRow", () => ({
  ListActionRow: ({ label, onPress }: RowProps) => <button onClick={onPress}>{label}</button>,
}));
vi.mock("./SettingsSection", () => ({
  SettingsSection: (props: { title: string; footer?: string; children?: ReactNode }) => (
    <section>
      <h2>{props.title}</h2>
      {props.children}
      {props.footer}
    </section>
  ),
}));

const GB = 1024 ** 3;

async function mount(usage: Partial<WorktreeUsage>, worktreeOnMerge: boolean) {
  mocks.usage = {
    status: "ready",
    cleaning: false,
    count: 12,
    measuredCount: 12,
    bytes: 38 * GB,
    reclaimable: null,
    kept: [],
    lastCleanup: null,
    ...usage,
  };
  for (const mock of [mocks.command, mocks.openThread, mocks.alert]) mock.mockReset();
  mocks.command.mockResolvedValue(AsyncResult.success(undefined));
  await using cleanup = new AsyncDisposableStack();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  cleanup.defer(() => {
    vi.unstubAllGlobals();
  });
  const container = document.createElement("div");
  const root = createRoot(container);
  cleanup.defer(() => act(async () => root.unmount()));
  const target = {
    environmentId: EnvironmentId.make("studio"),
    label: "studio",
    serverConfig: {
      settings: {
        ...DEFAULT_SERVER_SETTINGS,
        storageCleanup: { ...DEFAULT_SERVER_SETTINGS.storageCleanup, worktreeOnMerge },
      },
    },
  } as Parameters<typeof ConnectedWorktreeUsage>[0]["target"];
  await act(async () => root.render(<ConnectedWorktreeUsage target={target} isNamed canWrite />));
  const owned = cleanup.move();
  return {
    container,
    press: (label: string) =>
      act(async () =>
        [...container.querySelectorAll("button")]
          .find((button) => button.textContent.startsWith(label))!
          .click(),
      ),
    [Symbol.asyncDispose]: () => owned.disposeAsync(),
  };
}

it("says why a copy was kept and opens its thread", async () => {
  await using screen = await mount(
    {
      kept: [
        {
          threadId: ThreadId.make("invoices"),
          threadTitle: "Fix invoice sorting",
          projectTitle: "Billing",
          reason: "unsent-work",
          bytes: 3 * GB,
        },
      ],
      lastCleanup: { finishedAt: "2026-12-22T09:00:00.000Z", removed: 6, bytesFreed: 11 * GB },
    },
    true,
  );
  const text = screen.container.textContent;
  expect(text).toContain("Disk space on studio");
  expect(text).toContain("They take 38.0 GB.");
  expect(text).toContain("6 working copies deleted, 11.0 GB freed, 2h ago.");
  expect(text).toContain(
    "Has work that was never sent. Push it or merge it to free this space.\nBilling · 3.0 GB",
  );
  await screen.press("Fix invoice sorting");
  expect(mocks.openThread).toHaveBeenCalledExactlyOnceWith({
    environmentId: "studio",
    threadId: "invoices",
  });
});

it("says the measure failed and tries again", async () => {
  await using screen = await mount({ status: "failed", measuredCount: 0, bytes: 0 }, true);
  expect(screen.container.textContent).toContain("Yunoo could not measure the space they take.");
  expect(screen.container.textContent).not.toContain("0 B");
  await screen.press("Try again");
  expect(mocks.command).toHaveBeenCalledExactlyOnceWith({ environmentId: "studio", input: {} });
});

it("says so when cleanup could not be turned on", async () => {
  await using screen = await mount({ reclaimable: { count: 5, bytes: 21 * GB } }, false);
  mocks.command.mockResolvedValue(
    AsyncResult.failure(Cause.fail(new Error("studio is not connected."))),
  );
  await screen.press("Turn on cleanup");
  expect(mocks.alert).toHaveBeenCalledExactlyOnceWith(
    "Could not save settings",
    "studio: studio is not connected.",
  );
});
