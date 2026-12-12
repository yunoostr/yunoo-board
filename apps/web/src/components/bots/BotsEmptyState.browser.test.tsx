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
vi.mock(import("~/state/bots"), async (original) => {
  const actual = await original();
  const { Atom } = await import("effect/reactivity");
  const allowed = Atom.make(true);
  return {
    ...actual,
    botEnvironment: {
      ...actual.botEnvironment,
      create: { ...actual.botEnvironment.create, permissionAtom: () => allowed },
    },
  };
});

import { BotsEmptyState } from "./BotsEmptyState";

it("opens New bot, with the template's role when a template is picked", async () => {
  await using screen = await render(<BotsEmptyState />);
  await expect
    .element(screen.getByRole("link", { name: /Reviewer/ }))
    .toHaveAttribute("href", expect.stringContaining("role=Code+reviewer"));
  await expect
    .element(screen.getByRole("link", { name: "Create my first bot" }))
    .toHaveAttribute("href", "/bots/new");
});
