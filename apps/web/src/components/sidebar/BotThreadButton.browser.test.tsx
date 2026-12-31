import { scopeThreadRef } from "@yunoo/client-runtime/environment";
import { EnvironmentId } from "@yunoo/contracts";
import { expect, it, vi } from "vite-plus/test";

import "~/index.css";
import { render } from "../../../test/render";
import { SharedTooltipProvider } from "../ui/shared-tooltip";
import {
  type BotThreadActions,
  BotThreadActionsContext,
  type BotThreadProject,
  BotThreadButton,
} from "./BotThreadButton";

const ENV = EnvironmentId.make("workshop");
type Thread = Parameters<typeof BotThreadButton>[0]["thread"];

const thread = (id: string, fields: object = {}) =>
  ({
    id,
    title: id,
    environmentId: ENV,
    projectId: "project",
    settledAt: null,
    archivedAt: null,
    deletedAt: null,
    settledOverride: null,
    source: { latestVisibleMessage: null, botId: "arthur" },
    lineage: {},
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    pendingSubagentRequest: null,
    latestRun: { status: "completed", completedAt: "2026-12-10T10:00:00.000Z" },
    lastVisitedAt: "2026-12-10T10:01:00.000Z",
    runtime: null,
    pullRequests: [],
    ...fields,
  }) as object as Thread;

const projectNamed = (name: string, color: "amber" | "blue"): BotThreadProject => ({
  project: {
    environmentId: ENV,
    workspaceRoot: `/work/${name}`,
    title: name,
    faviconPath: null,
    projectIcon: { kind: "monogram", text: "SV", color },
  },
  fallbacks: [],
  name,
});

const mount = (threads: ReadonlyArray<Thread>, actions: Partial<BotThreadActions> = {}) =>
  render(
    <SharedTooltipProvider>
      <BotThreadActionsContext
        value={{
          onContextMenu: vi.fn(),
          renamingThreadKey: null,
          renamingTitle: "",
          onRenameTitleChange: vi.fn(),
          onCommitRename: vi.fn(),
          onCancelRename: vi.fn(),
          projectOf: () => null,
          ...actions,
        }}
      >
        {threads.map((entry) => (
          <BotThreadButton
            key={entry.id}
            thread={entry}
            trailing={<span role="img" aria-label="Arthur" />}
            onOpenThread={vi.fn()}
          />
        ))}
      </BotThreadActionsContext>
    </SharedTooltipProvider>,
  );

it("gives each state its own dot", async () => {
  const ended = (status: string) => ({
    latestRun: { status, completedAt: "2026-12-10T10:00:00.000Z" },
  });
  const states = [
    ["Waiting for your answer", { hasPendingUserInput: true }],
    ["Failed", ended("failed")],
    ["Working", { runtime: { status: "running" } }],
    ["Stopped", ended("interrupted")],
    ["Replied", {}],
  ] as const;
  await using screen = await mount(states.map(([name, fields]) => thread(name, fields)));
  const shapes = new Set<string>();
  for (const [name] of states) {
    const dot = screen.getByTestId(`sidebar-bot-thread-${name}`).getByRole("img", { name });
    await expect.element(dot).toBeInTheDocument();
    shapes.add(dot.element().innerHTML);
  }
  // No two states differ by their color alone.
  expect(shapes.size).toBe(states.length);
});

it("sets the title of an unread thread in bold, and says so to a screen reader", async () => {
  await using screen = await mount([
    thread("news", { lastVisitedAt: "2026-12-10T09:00:00.000Z" }),
    thread("read"),
  ]);
  await expect
    .element(screen.getByTestId("sidebar-bot-thread-news"))
    .toHaveAccessibleName("Replied news Unread Arthur");
  await expect
    .element(screen.getByTestId("sidebar-bot-thread-read"))
    .toHaveAccessibleName("Replied read Arthur");
  const weight = (title: string) =>
    getComputedStyle(screen.getByText(title, { exact: true }).element()).fontWeight;
  expect(Number(weight("news"))).toBeGreaterThan(Number(weight("read")));
});

it("opens the thread list's menu on a right-click", async () => {
  const onContextMenu = vi.fn();
  await using screen = await mount([thread("parent")], { onContextMenu });
  screen
    .getByTestId("sidebar-bot-thread-parent")
    .element()
    .dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
  expect(onContextMenu).toHaveBeenCalledWith(
    scopeThreadRef(ENV, thread("parent").id),
    expect.objectContaining({ x: expect.any(Number), y: expect.any(Number) }),
    expect.anything(),
  );
});

it("shows a thread's project before the face of its bot, its name read aloud and on focus", async () => {
  // Same initials, told apart by their names.
  const projects = new Map<string, BotThreadProject>([
    ["prices", projectNamed("shop-window", "amber")],
    ["export", projectNamed("sales-view", "blue")],
  ]);
  await using screen = await mount([thread("prices"), thread("export"), thread("note")], {
    projectOf: ({ id }) => projects.get(id) ?? null,
  });
  const row = screen.getByTestId("sidebar-bot-thread-prices");
  await expect.element(row).toHaveAccessibleName("Replied prices shop-window Arthur");
  await expect
    .element(screen.getByTestId("sidebar-bot-thread-export"))
    .toHaveAccessibleName("Replied export sales-view Arthur");
  // A thread with no project shows no icon.
  await expect
    .element(screen.getByTestId("sidebar-bot-thread-project-note"))
    .not.toBeInTheDocument();
  // The tooltip renders outside the list, in the app's one shared popup.
  row.element().focus();
  await expect.poll(() => document.body.innerText).toContain("Replied\nshop-window");
});
