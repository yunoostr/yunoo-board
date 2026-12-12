import type { EnvironmentId } from "@yunoo/contracts";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";

vi.mock(import("~/state/primaryEnvironment"), async (original) => {
  const { Atom } = await import("effect/reactivity");
  return {
    ...(await original()),
    primaryEnvironmentIdAtom: Atom.make("primary" as EnvironmentId | null),
  };
});
const bots = vi.hoisted(() => ({ loaded: false }));

vi.mock(import("~/state/bots"), async (original) => {
  const actual = await original();
  const { Atom } = await import("effect/reactivity");
  const allowed = Atom.make(true);
  return {
    ...actual,
    usePrimaryBots: () => ({ environmentId: null, bots: [], loaded: bots.loaded }),
    botEnvironment: {
      ...actual.botEnvironment,
      create: { ...actual.botEnvironment.create, permissionAtom: () => allowed },
    },
  };
});

import { SidebarProvider } from "../ui/sidebar";
import { SidebarBotsSection } from "../sidebar/SidebarBotsSection";
import { BotsEmptyState } from "./BotsEmptyState";

it("opens New bot, with the template's role when a template is picked", async () => {
  await using screen = await render(<BotsEmptyState />);
  await expect
    .element(screen.getByRole("link", { name: /Reviewer/ }))
    .toHaveAttribute("href", expect.stringContaining("role=Code+reviewer&color=%238b5cf6"));
  await expect
    .element(screen.getByRole("link", { name: /Team lead/ }))
    .toHaveAttribute("href", expect.stringContaining("color=%23e9e4da&template=team-lead"));
  await expect
    .element(screen.getByRole("link", { name: "Create my first bot" }))
    .toHaveAttribute("href", "/bots/new");
});

it("shows nothing in the sidebar until the bots are loaded", async () => {
  const props = {
    onOpenAll: vi.fn(),
    onOpenBot: vi.fn(),
    onOpenThread: vi.fn(),
    onCreateBot: vi.fn(),
  };
  bots.loaded = false;
  await using pending = await render(
    <SidebarProvider>
      <SidebarBotsSection {...props} />
    </SidebarProvider>,
  );
  expect(pending.container.textContent).not.toContain("Nobody here");
  bots.loaded = true;
  await using loaded = await render(
    <SidebarProvider>
      <SidebarBotsSection {...props} />
    </SidebarProvider>,
  );
  await expect.element(loaded.getByText("Nobody here")).toBeInTheDocument();
});
