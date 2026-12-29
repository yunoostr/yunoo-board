import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";

const bots = vi.hoisted(() => ({ answered: false }));

vi.mock(import("~/state/bots"), async (original) => {
  return {
    ...(await original()),
    useSidebarBots: () => ({
      entries: [],
      lists: [],
      waiting: bots.answered ? [] : [{ key: "primary", label: null }],
      unanswered: [],
      notes: [],
      nobody: bots.answered,
    }),
    useBotMail: () => [],
    useCanCreateBot: () => true,
  };
});

import { SidebarProvider } from "../ui/sidebar";
import { SidebarBotsSection } from "../sidebar/SidebarBotsSection";
import { BotsEmptyState } from "./BotsEmptyState";

it("opens New bot, with the template's role when a template is picked", async () => {
  await using screen = await render(<BotsEmptyState />);
  await expect
    .element(screen.getByRole("link", { name: /Reviewer/ }))
    .toHaveAttribute(
      "href",
      expect.stringContaining("role=Code+reviewer&color=%238b5cf6&accessory=glasses"),
    );
  await expect
    .element(screen.getByRole("link", { name: /Team lead/ }))
    .toHaveAttribute(
      "href",
      expect.stringContaining("color=%23e9e4da&accessory=glasses&template=team-lead"),
    );
  await expect
    .element(screen.getByRole("link", { name: "Create my first bot" }))
    .toHaveAttribute("href", "/bots/new");
});

it("says there is nobody only once the server has answered", async () => {
  const props = {
    onOpenAll: vi.fn(),
    onOpenBot: vi.fn(),
    onOpenThread: vi.fn(),
    threadActions: {
      onContextMenu: vi.fn(),
      onGroupContextMenu: vi.fn(),
      renamingThreadKey: null,
      renamingTitle: "",
      onRenameTitleChange: vi.fn(),
      onCommitRename: vi.fn(),
      onCancelRename: vi.fn(),
      projectOf: vi.fn(() => null),
    },
    onCreateBot: vi.fn(),
    projectScope: null,
  };
  bots.answered = false;
  await using pending = await render(
    <SidebarProvider>
      <SidebarBotsSection {...props} />
    </SidebarProvider>,
  );
  await expect.element(pending.getByTestId("sidebar-bots-loading")).toBeInTheDocument();
  expect(pending.container.textContent).not.toContain("Nobody here");
  // Gone first: drawn again, it would shift the next screen, which is found by its place.
  await pending.unmount();
  bots.answered = true;
  await using loaded = await render(
    <SidebarProvider>
      <SidebarBotsSection {...props} />
    </SidebarProvider>,
  );
  await expect.element(loaded.getByText("Nobody here")).toBeInTheDocument();
  expect(loaded.container.querySelector("[data-testid=sidebar-bots-loading]")).toBeNull();
});
