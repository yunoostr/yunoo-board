import type { EnvironmentId } from "@yunoo/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../test/render";

vi.mock(import("~/state/bots"), async (importOriginal) => ({
  ...(await importOriginal()),
  usePrimaryBots: () => ({ environmentId: "primary" as EnvironmentId, bots: [], loaded: true }),
}));

import { WelcomeScreen } from "./WelcomeScreen";

it("closes even when storage refuses the write, and on Escape", async () => {
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new DOMException("quota", "QuotaExceededError");
  });
  {
    await using _screen = await render(<WelcomeScreen />);
    const create = page.getByRole("button", { name: "Create my first bot" });
    await expect.element(create).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  }
  await using _again = await render(<WelcomeScreen />);
  await expect.element(page.getByRole("dialog")).toBeInTheDocument();
  await userEvent.keyboard("{Escape}");
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  vi.restoreAllMocks();
});
