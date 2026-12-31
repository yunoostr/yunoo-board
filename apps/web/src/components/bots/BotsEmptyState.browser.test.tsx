import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import { BotsEmptyState } from "./BotsEmptyState";

vi.mock(import("~/state/bots"), async (original) => ({
  ...(await original()),
  useCanCreateBot: () => true,
}));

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
